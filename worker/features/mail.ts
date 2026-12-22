import { CATEGORIES, type Category, type Config } from "../../shared/config.ts";
import { aiJson, aiReady, all, AppError, asData, logEvent, notify, one, run, setSetting, type Env, type Row } from "../lib/core.ts";
import { address, bodyText, google, GoogleError, header } from "../lib/google.ts";
import { clip, json, key, norm, redact } from "../lib/text.ts";
import { DAY, MIN, showDate } from "../lib/time.ts";
import { detectClient, listClients, saveNode } from "./brain.ts";
import { classify, findAmount, findDate, FREEMAIL, renewalFlags, riskOf, type MailHead } from "./classify.ts";
import { addProposal, card, fillPrompt } from "./proposals.ts";

const HEADS = ["From", "To", "Subject", "Reply-To", "List-Unsubscribe", "Precedence"];
const metaQuery = "format=metadata&" + HEADS.map((h) => `metadataHeaders=${h}`).join("&") + "&fields=id,threadId,internalDate,snippet,labelIds,payload/headers";
const PER_TICK = 4;

export function readHead(m: Row): MailHead {
  const from = address(header(m, "From"));
  return {
    ...from, replyDomain: address(header(m, "Reply-To")).domain || undefined, subject: clip(header(m, "Subject"), 200),
    snippet: String(m.snippet ?? "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"),
    bulk: !!header(m, "List-Unsubscribe") || /bulk|list/i.test(header(m, "Precedence")),
  };
}

/** Lists new inbox messages without skipping any: the bookmark only moves past records already handled. */
async function newMessages(env: Env, acc: Row) {
  try {
    const h = await google(env, acc.id, `/gmail/v1/users/me/history?${new URLSearchParams({ startHistoryId: acc.history_id, historyTypes: "messageAdded", labelId: "INBOX", maxResults: "50" })}`);
    const ids: string[] = [];
    let mark = String(h.historyId), more = !!h.nextPageToken;
    if (more && h.history?.length) mark = String(h.history.at(-1).id);
    for (const rec of h.history ?? []) {
      if (ids.length >= PER_TICK) { more = true; break; }
      for (const x of rec.messagesAdded ?? []) if (!x.message.labelIds?.some((l: string) => l === "SENT" || l === "DRAFT" || l === "SPAM")) ids.push(x.message.id);
      if (ids.length >= PER_TICK) mark = String(rec.id);
    }
    if (ids.length < PER_TICK && !h.nextPageToken) { mark = String(h.historyId); more = false; }
    return { ids: [...new Set(ids)], mark, more };
  } catch (e) {
    if (!(e instanceof GoogleError) || e.status !== 404) throw e;
    // The bookmark is too old for Gmail. Catch up on the last two days; known messages are skipped.
    const [p, l] = await Promise.all([google(env, acc.id, "/gmail/v1/users/me/profile"), google(env, acc.id, "/gmail/v1/users/me/messages?q=in:inbox%20newer_than:2d&maxResults=20")]);
    return { ids: (l.messages ?? []).map((m: Row) => m.id) as string[], mark: String(p.historyId), more: false };
  }
}

export const matchPlaybook = (lines: Row[], h: MailHead) =>
  lines.find((l) => l.senders.some((s: string) => s === h.addr || s === h.domain)) ?? lines.find((l) => l.keywords.some((k: string) => k && key(h.subject).includes(key(k))));

export async function scanAccount(env: Env, cfg: Config, acc: Row): Promise<{ count: number; more: boolean }> {
  const { ids: found, mark, more } = await newMessages(env, acc);
  const known = found.length ? new Set((await all(env, `SELECT gmail_id FROM mails WHERE account_id = ? AND gmail_id IN (${found.map(() => "?").join(",")})`, acc.id, ...found)).map((r) => r.gmail_id)) : new Set();
  const fresh = found.filter((x) => !known.has(x)), ids = fresh.slice(0, PER_TICK);
  const leftover = fresh.length > ids.length;
  if (!ids.length) {
    await run(env, "UPDATE accounts SET history_id = ?, last_scan = ?, error = NULL WHERE id = ?", mark, Date.now(), acc.id);
    return { count: 0, more };
  }
  const [clients, rules, lines] = [await listClients(env), await all(env, "SELECT * FROM rules LIMIT 500"), await activeLines(env)];
  const domains = new Set(clients.flatMap((c) => c.domains as string[]));
  const mails: { raw: Row; h: MailHead; r: ReturnType<typeof classify>; line?: Row; client: Row | null }[] = [];
  for (const raw of await Promise.all(ids.map((id) => google(env, acc.id, `/gmail/v1/users/me/messages/${id}?${metaQuery}`).catch((e) => {
    if (e instanceof GoogleError && e.status === 404) return null; // removed since it was listed
    throw e;
  })))) {
    if (!raw) continue;
    const h = readHead(raw), r = classify(h, rules, domains), line = matchPlaybook(lines, h);
    if (line) Object.assign(r, { category: line.category, by: "playbook", sure: true });
    mails.push({ raw, h, r, line, client: clients.find((c) => c.domains.includes(h.domain)) ?? detectClient(clients, `${h.subject} ${h.name}`) });
  }

  // One cheap call for the unclear ones, only when the owner allowed mail excerpts to go to the AI.
  const unsure = mails.filter((m) => !m.r.sure);
  if (unsure.length && cfg.aiMail && (await aiReady(env)))
    try {
      const got = await aiJson<{ i: number; c: string }[]>(env, cfg, {
        kind: "phân loại mail", system: "Bạn phân loại email. Chỉ trả về JSON.",
        prompt: `${asData("mail", unsure.map((m, i) => `${i}. Từ ${m.h.addr} | ${m.h.subject} | ${clip(m.h.snippet, 180)}`).join("\n"))}\nTrả về mảng [{"i":số,"c":"loại"}]. Loại: ${Object.entries(CATEGORIES).map(([k, v]) => `${k} (${v})`).join(", ")}.`,
      });
      for (const x of Array.isArray(got) ? got : []) if (unsure[x.i] && Object.hasOwn(CATEGORIES, x.c)) Object.assign(unsure[x.i].r, { category: x.c, by: "AI" });
    } catch { /* stays "other" and shows up in the brief */ }

  const cards: number[] = [];
  for (const m of mails) {
    const { h, r, client, raw } = m, risk = riskOf(h, clients), date = +raw.internalDate || Date.now();
    const ins = await run(env, "INSERT OR IGNORE INTO mails (account_id, gmail_id, thread_id, from_addr, from_name, subject, summary, date, category, decided_by, client_id, risk) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      acc.id, raw.id, raw.threadId, h.addr, h.name, redact(h.subject), clip(redact(h.snippet), 200), date, r.category, r.by, client?.id ?? null, risk);
    if (!ins.meta.changes) continue;
    const id = ins.meta.last_row_id, url = mailUrl(acc.email, raw.threadId);
    if (risk) await notify(env, cfg, `Cẩn thận: mail "${clip(redact(h.subject), 80)}" từ ${h.addr} có dấu hiệu lừa đảo.\nLý do: ${risk}.\nGọi điện xác nhận bằng số cũ trước khi chuyển tiền.\n${url}`, { urgent: true });
    if (r.rule) await run(env, "UPDATE rules SET hits = hits + 1 WHERE id = ?", r.rule);
    const base = { client_id: client?.id ?? null, mail_id: id, priority: client?.priority ?? 3 };
    // A mail with fraud signs never becomes a ready-to-approve card.
    if (risk) continue;
    if (r.category === "quote" || r.category === "action") {
      const l = m.line, summary = clip(redact(h.snippet), 200);
      const prompt = l?.prompt ? fillPrompt(l.prompt, { viec: h.subject, khach: client?.name ?? "chưa rõ", cach_lam: l.steps, tom_tat: summary, nguoi_gui: h.name }) : "";
      const plan = l ? `Theo playbook "${l.name}": ${l.who_kind === "owner" ? `${cfg.you} làm` : `giao ${l.who || (l.who_kind === "agent" ? "AI" : "đội")}`}${l.tool ? `, dùng ${l.tool}` : ""}.${l.steps ? `\n${clip(l.steps, 200)}` : ""}`
        : r.category === "quote" ? `${cfg.me} soạn nháp trả lời trong Gmail để ${cfg.you} xem nhé?` : `Loại việc này chưa có cách làm. "duyệt" để ghi thành việc, hoặc "sửa" kèm cách làm để ${cfg.me} nhớ.`;
      cards.push(await addProposal(env, { ...base, kind: r.category, title: h.subject || `Mail từ ${h.name}`, body: `Từ ${h.name}: ${summary}\n${plan}\n${url}`, prompt, playbook_id: l?.id }));
      if (l) await run(env, "UPDATE playbook SET examples = examples + 1 WHERE id = ?", l.id);
    } else if (r.category === "renewal") {
      const p = await handleRenewal(env, cfg, acc, raw, h, base, url);
      if (p) cards.push(p);
    } else if (r.category === "social") {
      const node = await saveNode(env, { type: "mail", title: `${h.name}: ${h.subject}`, body: h.snippet, tags: ["social", h.domain.split(".").at(-2) ?? ""], client_id: client?.id, url, source: "mail", importance: 1, expires: Date.now() + cfg.retentionDays * DAY });
      await run(env, "UPDATE mails SET node_id = ? WHERE id = ?", node.id, id);
      if (/(tu choi|disapproved|rejected|suspended|vo hieu hoa|bi khoa|restricted|1[- ]star|1 sao|2 sao)/.test(norm(`${h.subject} ${h.snippet}`))) await notify(env, cfg, `${client ? client.name + ": " : ""}${redact(h.subject)}\n${clip(redact(h.snippet), 160)}\n${url}`);
    }
  }
  if (cfg.gmailLabels) await labelAll(env, acc, mails.map((m) => ({ id: m.raw.id, category: m.r.category }))).catch(() => {});
  if (cards.length) {
    const rows = await all(env, `SELECT p.*, c.name client FROM proposals p LEFT JOIN clients c ON c.id = p.client_id WHERE p.id IN (${cards.map(() => "?").join(",")}) ORDER BY p.priority, p.id`, ...cards);
    await setSetting(env, "last_proposal", String(rows[0].id));
    await notify(env, cfg, rows.map(card).join("\n\n"));
  }
  // The bookmark moves only when everything listed has been stored.
  await run(env, "UPDATE accounts SET history_id = ?, last_scan = ?, error = NULL WHERE id = ?", leftover && mails.length ? acc.history_id : mark, Date.now(), acc.id);
  return { count: mails.length, more: more || leftover };
}

export const mailUrl = (email: string, thread: string) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${thread}`;

async function handleRenewal(env: Env, cfg: Config, acc: Row, raw: Row, h: MailHead, base: { client_id: number | null; mail_id: number; priority: number }, url: string) {
  const full = await google(env, acc.id, `/gmail/v1/users/me/messages/${raw.id}?format=full`);
  const text = `${h.subject}\n${bodyText(full, 6000)}`;
  const due = findDate(text, cfg.tz, Date.now()), money = findAmount(text), flags = renewalFlags(text);
  const service = clip(h.name === h.addr ? h.domain : h.name, 80);
  const old = await one(env, "SELECT * FROM renewals WHERE service = ? AND client_id IS ? AND status = 'open' ORDER BY id DESC LIMIT 1", service, base.client_id);
  if (old) await run(env, "UPDATE renewals SET prev_amount = CASE WHEN ?1 IS NOT NULL AND amount IS NOT NULL AND ?1 <> amount THEN amount ELSE prev_amount END, amount = COALESCE(?1, amount), currency = COALESCE(?2, currency), due = COALESCE(?3, due), auto = ?4, url = ?5, updated = ?6 WHERE id = ?7",
    money?.amount ?? null, money?.currency ?? null, due, flags.auto ? 1 : 0, url, Date.now(), old.id);
  else await run(env, "INSERT INTO renewals (service, client_id, amount, currency, due, auto, url, updated) VALUES (?,?,?,?,?,?,?,?)", service, base.client_id, money?.amount ?? null, money?.currency ?? null, due, flags.auto ? 1 : 0, url, Date.now());
  const up = old?.amount && money && money.currency === old.currency && money.amount > old.amount;
  if (up) await notify(env, cfg, `${service} tăng giá: ${showMoney(old!.amount, old!.currency)} lên ${showMoney(money!.amount, money!.currency)}.\n${url}`);
  if (!flags.needsAction && cfg.renewalMode === "smart") return null;
  return addProposal(env, {
    ...base, kind: "renewal", title: `Gia hạn ${service}`, payload: { due },
    body: `${money ? showMoney(money.amount, money.currency) + ", " : ""}${due ? `hạn ${showDate(due, cfg.tz)}` : "chưa đọc được ngày hạn"}. ${flags.auto ? "Dịch vụ tự gia hạn." : "Có vẻ cần thao tác tay."}\nTạo việc và nhắc trước 2 ngày nhé?\n${url}`,
  });
}

export const showMoney = (n: number, cur: string) => (cur === "VND" ? `${Math.round(n).toLocaleString("vi-VN")} đ` : `${n.toLocaleString("en-US")} ${cur}`);

async function labelAll(env: Env, acc: Row, items: { id: string; category: Category }[]) {
  const map = json<Record<string, string>>(acc.labels, {});
  const need = [...new Set(items.map((i) => i.category))].filter((c) => c !== "other" && !map[c]);
  if (need.length) {
    const have = (await google(env, acc.id, "/gmail/v1/users/me/labels")).labels as Row[];
    for (const c of need) {
      const name = `JANET/${CATEGORIES[c].replaceAll("/", "-")}`;
      map[c] = have.find((l) => l.name === name)?.id ?? (await google(env, acc.id, "/gmail/v1/users/me/labels", { name, labelListVisibility: "labelShow", messageListVisibility: "show" })).id;
    }
    await run(env, "UPDATE accounts SET labels = ? WHERE id = ?", JSON.stringify(map), acc.id);
  }
  for (const c of new Set(items.map((i) => i.category)))
    if (map[c]) await google(env, acc.id, "/gmail/v1/users/me/messages/batchModify", { ids: items.filter((i) => i.category === c).map((i) => i.id), addLabelIds: [map[c]] });
}

/** The owner's correction becomes a rule for that sender, so the AI is needed less over time. */
export async function recategorize(env: Env, mailId: number, category: string) {
  if (!Object.hasOwn(CATEGORIES, category)) throw new AppError("Loại mail không hợp lệ.");
  const m = await one(env, "SELECT * FROM mails WHERE id = ?", mailId);
  if (!m) throw new AppError("Không tìm thấy mail.", 404);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO rules (kind, pattern, category, created) VALUES ('addr', ?, ?, ?) ON CONFLICT (kind, pattern) DO UPDATE SET category = excluded.category").bind(m.from_addr, category, Date.now()),
    env.DB.prepare("UPDATE mails SET category = ?, decided_by = 'luật của bạn' WHERE from_addr = ?").bind(category, m.from_addr),
  ]);
  await logEvent(env, "mail_fix", mailId, { from: m.category, to: category });
}

export const activeLines = async (env: Env) =>
  (await all(env, "SELECT * FROM playbook WHERE status = 'active' LIMIT 200")).map((l) => ({ ...l, senders: json<string[]>(l.senders, []), keywords: json<string[]>(l.keywords, []) }) as Row);

// ---- waiting for a reply
export async function findFollowups(env: Env, cfg: Config, acc: Row) {
  const q = `in:sent older_than:${cfg.followupDays}d newer_than:${cfg.followupDays + 7}d`;
  const sent = (await google(env, acc.id, `/gmail/v1/users/me/messages?${new URLSearchParams({ q, maxResults: "15" })}`)).messages ?? [];
  const seen = new Set((await all(env, "SELECT json_extract(payload, '$.thread_id') t FROM proposals WHERE kind = 'followup' ORDER BY id DESC LIMIT 200")).map((r) => r.t));
  const threads = [...new Set<string>(sent.map((m: Row) => m.threadId))].filter((t) => !seen.has(t)).slice(0, 8);
  const clients = await listClients(env), made: number[] = [];
  for (const t of await Promise.all(threads.map((id) => google(env, acc.id, `/gmail/v1/users/me/threads/${id}?format=metadata&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=From`)))) {
    const last = t.messages?.at(-1);
    if (!last?.labelIds?.includes("SENT") || made.length >= 3) continue;
    const to = address(header(last, "To")), text = norm(last.snippet ?? "");
    if (!to.addr || to.addr === acc.email || /no-?reply/.test(to.addr) || !/\?|bao gia|phan hoi|xac nhan|cho em|cho minh|let me know|confirm|please|quote|proposal/.test(text)) continue;
    const client = clients.find((c) => c.domains.includes(to.domain)) ?? detectClient(clients, header(last, "Subject"));
    const days = Math.floor((Date.now() - +last.internalDate) / DAY);
    made.push(await addProposal(env, {
      kind: "followup", title: `Chờ ${to.name} trả lời: ${header(last, "Subject")}`, client_id: client?.id, priority: client?.priority, payload: { account_id: acc.id, thread_id: t.id },
      body: `Gửi ${days} ngày trước, chưa có phản hồi. Soạn nháp nhắc lại nhé?\n${mailUrl(acc.email, t.id)}`,
    }));
  }
  if (made.length) {
    const rows = await all(env, `SELECT p.*, c.name client FROM proposals p LEFT JOIN clients c ON c.id = p.client_id WHERE p.id IN (${made.map(() => "?").join(",")})`, ...made);
    await setSetting(env, "last_proposal", String(made[0]));
    await notify(env, cfg, rows.map(card).join("\n\n"));
  }
  return made.length;
}

// ---- discovering kinds of work in past mail
export async function startDiscovery(env: Env, id: number, days: number) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM discover WHERE account_id = ?").bind(id),
    env.DB.prepare("UPDATE accounts SET scan_state = ? WHERE id = ?").bind(JSON.stringify({ days, page: "", read: 0 }), id),
  ]);
}

/** One small slice per tick. Only headers and the preview line are read, never full mails. */
export async function discoverStep(env: Env, cfg: Config, acc: Row) {
  const st = json<{ days: number; page: string; read: number }>(acc.scan_state, { days: 90, page: "", read: 0 });
  const list = await google(env, acc.id, `/gmail/v1/users/me/messages?${new URLSearchParams({ q: `newer_than:${st.days}d -in:sent -in:drafts -in:chats`, maxResults: "30", ...(st.page ? { pageToken: st.page } : {}) })}`);
  const ids = (list.messages ?? []).map((m: Row) => m.id) as string[];
  const [clients, rules] = [await listClients(env), await all(env, "SELECT * FROM rules LIMIT 500")];
  const domains = new Set(clients.flatMap((c) => c.domains as string[]));
  const raws = (await Promise.all(ids.map((id) => google(env, acc.id, `/gmail/v1/users/me/messages/${id}?${metaQuery}`).catch(() => null)))).filter(Boolean) as Row[];
  const rows = raws.map((raw) => {
    const h = readHead(raw);
    return { g: raw.id, a: FREEMAIL.has(h.domain) ? h.addr : h.domain, n: h.name, s: clip(redact(h.subject), 100), c: classify(h, rules, domains).category };
  });
  if (rows.length) await run(env, "INSERT OR IGNORE INTO discover (account_id, gmail_id, addr, name, subject, category) SELECT ?1, value ->> 'g', value ->> 'a', value ->> 'n', value ->> 's', value ->> 'c' FROM json_each(?2)", acc.id, JSON.stringify(rows));
  st.read += ids.length;
  st.page = list.nextPageToken ?? "";
  if (st.page) return void (await run(env, "UPDATE accounts SET scan_state = ? WHERE id = ?", JSON.stringify(st), acc.id));

  const groups = await all(env, `SELECT addr, category, COUNT(*) n, MIN(name) name, MIN(subject) s1, MAX(subject) s2 FROM discover WHERE account_id = ? AND category NOT IN ('newsletter') AND addr <> ''
    GROUP BY addr, category HAVING n >= 3 ORDER BY n DESC LIMIT 30`, acc.id);
  const taken = new Set((await all(env, "SELECT senders FROM playbook")).flatMap((r) => json<string[]>(r.senders, [])));
  const fresh = groups.filter((g) => !taken.has(g.addr));
  let names: string[] = [];
  if (fresh.length && cfg.aiMail && (await aiReady(env)))
    try {
      names = await aiJson<string[]>(env, cfg, { kind: "khám phá", system: "Bạn đặt tên ngắn cho nhóm công việc. Chỉ trả về JSON.", prompt: `${asData("nhom", fresh.map((g, i) => `${i}. ${g.addr}: ${g.s1} | ${g.s2}`).join("\n"))}\nTrả về mảng ${fresh.length} chuỗi, đúng thứ tự, mỗi chuỗi là tên loại việc 2 đến 6 từ tiếng Việt.` });
    } catch { /* plain names are fine */ }
  const now = Date.now();
  if (fresh.length)
    await env.DB.batch(fresh.map((g, i) => env.DB.prepare("INSERT INTO playbook (name, category, senders, examples, samples, updated) VALUES (?,?,?,?,?,?)").bind(
      clip(redact(typeof names?.[i] === "string" && names[i] ? names[i] : `${CATEGORIES[g.category as Category]}: ${g.name || g.addr}`), 80), g.category, JSON.stringify([g.addr]), g.n, JSON.stringify([...new Set([g.s1, g.s2])]), now)));
  await env.DB.batch([env.DB.prepare("DELETE FROM discover WHERE account_id = ?").bind(acc.id), env.DB.prepare("UPDATE accounts SET scan_state = NULL WHERE id = ?").bind(acc.id)]);
  await logEvent(env, "discover", acc.id, { read: st.read, groups: fresh.length });
  await notify(env, cfg, `Đọc xong ${st.read} mail trong ${st.days} ngày của ${acc.email}. Có ${fresh.length} loại việc mới, xem ở trang Playbook để gộp, đổi tên và dặn cách làm.`);
}

export const scanDue = (acc: Row, cfg: Config, now: number) => !acc.last_scan || now - acc.last_scan >= cfg.scanMinutes * MIN - 20_000;
export const removeAccount = (env: Env, id: number) => env.DB.batch([
  env.DB.prepare("DELETE FROM accounts WHERE id = ?").bind(id), env.DB.prepare("DELETE FROM secrets WHERE key IN (?, ?)").bind(`google:${id}`, `bridge:${id}`), env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(`google_scopes:${id}`), env.DB.prepare("DELETE FROM discover WHERE account_id = ?").bind(id),
]);
