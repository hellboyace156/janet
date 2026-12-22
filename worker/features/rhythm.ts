// The daily and weekly rhythm: briefs, renewals digest, weekly learning, updates, clean-up.
import { CATEGORIES, type Category, type Config } from "../../shared/config.ts";
import pkg from "../../version.json";
import { aiJson, aiReady, all, AppError, asData, flushOutbox, logEvent, notify, one, run, type Env, type Row } from "../lib/core.ts";
import { accountFor, calendarEvents } from "../lib/google.ts";
import { clip, json, redact } from "../lib/text.ts";
import { DAY, HOUR, local, MIN, showDate, toUtc } from "../lib/time.ts";
import { discoverStep, findFollowups, scanAccount, scanDue, showMoney } from "./mail.ts";
import { endOfDay, openTasks, runReminders, freshNumbers, taskList } from "./tasks.ts";

/** Free stretches of 45 minutes or more between 9:00 and 18:00. */
export function freeSlots(busy: [number, number][], from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  let at = from;
  for (const [a, b] of [...busy].sort((x, y) => x[0] - y[0])) {
    if (a - at >= 45 * MIN) out.push([at, Math.min(a, to)]);
    at = Math.max(at, b);
    if (at >= to) break;
  }
  if (to - at >= 45 * MIN) out.push([at, to]);
  return out.filter(([a, b]) => b - a >= 45 * MIN);
}

async function mailDigest(env: Env, mark = true) {
  const rows = await all(env, "SELECT category, COUNT(*) n FROM mails WHERE briefed = 0 GROUP BY category");
  if (mark) await run(env, "UPDATE mails SET briefed = 1 WHERE briefed = 0");
  return rows.map((r) => `${CATEGORIES[r.category as Category] ?? r.category}: ${r.n}`).join(" · ");
}
const pendingLine = async (env: Env) => {
  const rows = await all(env, "SELECT id, title FROM proposals WHERE status = 'pending' ORDER BY priority, id LIMIT 6");
  return rows.length ? `Chờ bạn quyết (${rows.length}${rows.length === 6 ? "+" : ""}):\n${rows.map((r) => `[${r.id}] ${r.title}`).join("\n")}` : "";
};

export async function morningBrief(env: Env, cfg: Config, mark = true): Promise<string> {
  const now = Date.now(), l = local(now, cfg.tz), end = endOfDay(cfg.tz), tasks = await openTasks(env);
  const mine = tasks.filter((t) => t.kind !== "wait"), waiting = tasks.filter((t) => t.kind === "wait");
  const today = mine.filter((t) => t.due && t.due < end).sort((a, b) => a.priority - b.priority || a.due - b.due);
  const loose = mine.filter((t) => !t.due).sort((a, b) => a.priority - b.priority).slice(0, 3);
  await freshNumbers(env, cfg);
  const parts = [`Chào buổi ${l.h < 11 ? "sáng" : l.h < 13 ? "trưa" : l.h < 18 ? "chiều" : "tối"} ${cfg.owner}.`];
  const acc = await accountFor(env, "calendar");
  if (acc)
    try {
      const ev = (await calendarEvents(env, acc, now, end)).filter((e) => e.start?.dateTime);
      const hm = (t: number) => local(t, cfg.tz).hm;
      if (ev.length) parts.push(`Lịch hôm nay:\n${ev.slice(0, 8).map((e) => `${hm(Date.parse(e.start.dateTime))} ${clip(redact(e.summary ?? "Bận"), 80)}`).join("\n")}`);
      const from = Math.max(now, toUtc(l.y, l.m, l.d, 9, 0, cfg.tz)), to = toUtc(l.y, l.m, l.d, 18, 0, cfg.tz);
      const free = from < to ? freeSlots(ev.map((e) => [Date.parse(e.start.dateTime), Date.parse(e.end.dateTime)]), from, to) : [];
      if (free.length && (today.length || loose.length)) parts.push(`Khung trống: ${free.slice(0, 3).map(([a, b]) => `${hm(a)}–${hm(b)}`).join(", ")}. Nên làm trước: ${(today[0] ?? loose[0]).title}.`);
    } catch { /* the brief is still useful without the calendar */ }
  if (today.length) parts.push(`VIỆC HÔM NAY\n\n${await taskList(env, cfg, today.slice(0, 8))}`);
  else parts.push("Hôm nay chưa có việc nào có hạn.");
  if (loose.length) parts.push(`CHƯA CÓ GIỜ\n\n${await taskList(env, cfg, loose)}`);
  if (waiting.length) parts.push(`ĐANG CHỜ\n\n${await taskList(env, cfg, waiting.slice(0, 6))}`);
  const pend = await pendingLine(env), mails = await mailDigest(env, mark);
  if (pend) parts.push(pend);
  if (mails) parts.push(`Mail mới. ${mails}`);
  // Owner's rule: renewals are gathered twice a month instead of one reminder each.
  if (l.d === 1 || l.d === 15) {
    const due = await all(env, "SELECT r.*, c.name client FROM renewals r LEFT JOIN clients c ON c.id = r.client_id WHERE r.status = 'open' AND r.due BETWEEN ? AND ? ORDER BY r.due LIMIT 15", now - DAY, now + 17 * DAY);
    if (due.length) parts.push(`Khoản sắp đến hạn:\n${due.map((r) => `${showDate(r.due, cfg.tz)} ${r.service}${r.client ? ` · ${r.client}` : ""}${r.amount ? `: ${showMoney(r.amount, r.currency)}` : ""}${r.auto ? "" : " (cần thao tác)"}`).join("\n")}`);
  }
  return parts.join("\n\n");
}

export async function eveningBrief(env: Env, cfg: Config): Promise<string> {
  const l = local(Date.now(), cfg.tz), start = toUtc(l.y, l.m, l.d, 0, 0, cfg.tz);
  const done = (await one(env, "SELECT COUNT(*) n FROM tasks WHERE status = 'done' AND done_at >= ?", start))!.n;
  const left = (await openTasks(env)).filter((t) => t.kind !== "wait" && t.due && t.due < endOfDay(cfg.tz));
  if (left.length) await freshNumbers(env, cfg);
  const parts = [`Cuối ngày: xong ${done} việc${left.length ? `, còn ${left.length}` : ""}.`];
  if (left.length) parts.push(`${await taskList(env, cfg, left.slice(0, 8))}\n\nNhắn "dời hết" để chuyển sang 9:00 mai.`);
  const pend = await pendingLine(env), mails = await mailDigest(env);
  if (pend) parts.push(pend);
  if (mails) parts.push(`Mail mới. ${mails}`);
  return parts.join("\n\n");
}

// ---- weekly learning: code counts, the owner decides
interface Candidate { key: string; text: string; evidence: string; action: Row }

export async function learn(env: Env, cfg: Config) {
  const since = Date.now() - 30 * DAY, out: Candidate[] = [];
  const pb = await all(env, `SELECT b.id, b.name, b.level, SUM(p.status = 'approved' AND json_extract(p.payload, '$.edit') IS NULL) ok, SUM(p.status = 'dismissed') no, COUNT(*) n
    FROM proposals p JOIN playbook b ON b.id = p.playbook_id WHERE p.created > ? AND b.status = 'active' GROUP BY b.id`, since);
  for (const b of pb) {
    if (b.no >= 3 && b.ok === 0) out.push({ key: `mute:${b.id}`, text: `Bạn bỏ cả ${b.no} đề xuất loại "${b.name}". Ngừng đề xuất loại này?`, evidence: `${b.no} lần bỏ, 0 lần duyệt trong 30 ngày`, action: { do: "mute", id: b.id } });
    if (b.ok >= 5 && b.no === 0 && b.level === 0) out.push({ key: `level:${b.id}`, text: `Bạn luôn duyệt "${b.name}" không sửa. Chuẩn bị sẵn phiên làm việc cho loại này?`, evidence: `${b.ok} lần duyệt không sửa`, action: { do: "level", id: b.id } });
  }
  for (const s of await all(env, `SELECT m.from_addr a, COUNT(*) n FROM proposals p JOIN mails m ON m.id = p.mail_id WHERE p.playbook_id IS NULL AND p.created > ? GROUP BY a HAVING n >= 3 AND SUM(p.status = 'dismissed') = n LIMIT 5`, since))
    out.push({ key: `sender:${s.a}`, text: `Mail từ ${s.a} lần nào bạn cũng bỏ qua. Xếp vào loại Khác từ nay?`, evidence: `${s.n} đề xuất đều bị bỏ`, action: { do: "rule", addr: s.a, category: "other" } });
  if (cfg.inference) {
    // Working habits only, counted from when the owner writes. Never health, money, beliefs or private life.
    const hours = new Map<number, number>();
    const msgs = await all(env, "SELECT ts FROM chat WHERE role = 'owner' AND ts > ? ORDER BY id DESC LIMIT 300", since);
    for (const m of msgs) { const h = local(m.ts, cfg.tz).h; hours.set(h, (hours.get(h) ?? 0) + 1); }
    if (msgs.length >= 30) {
      const sum = (h: number) => [0, 1, 2].reduce((n, i) => n + (hours.get((h + i) % 24) ?? 0), 0);
      const best = [...Array(24).keys()].sort((a, b) => sum(b) - sum(a))[0];
      if (sum(best) / msgs.length >= 0.5) out.push({ key: `hours:${best}`, text: `Bạn hay nhắn trong khoảng ${best}:00 đến ${(best + 3) % 24}:00, đúng không?`, evidence: `${sum(best)}/${msgs.length} tin trong 30 ngày`, action: { do: "fact", key: "active_hours", value: `Hay làm việc với JANET từ ${best}:00 đến ${(best + 3) % 24}:00`, confidence: +(sum(best) / msgs.length).toFixed(2) } });
    }
  }
  const edits = await all(env, "SELECT ref, detail FROM events WHERE kind = 'edit' AND ts > ? ORDER BY id DESC LIMIT 30", since);
  if (edits.length >= 3 && (await aiReady(env)))
    try {
      const got = await aiJson<{ rule: string; from: string[] }[]>(env, cfg, {
        kind: "học hằng tuần", system: "Bạn rút quy tắc làm việc từ các lần chủ nhân sửa đề xuất. Chỉ nói về cách làm việc và cách giao tiếp. Chỉ trả về JSON.",
        prompt: `${asData("lan_sua", edits.map((e) => `${e.ref}: ${json<Row>(e.detail, {}).text ?? ""}`).join("\n"))}\nTìm tối đa 2 điều lặp lại ở ít nhất 2 lần sửa. Trả về [{"rule":"một câu ngắn","from":["mã lần sửa"]}]. Không có thì trả về [].`,
      });
      const refs = new Set(edits.map((e) => String(e.ref)));
      for (const g of (Array.isArray(got) ? got : []).slice(0, 2)) {
        const from = [...new Set((g.from ?? []).map(String))].filter((x) => refs.has(x));
        // A rule without at least two real edits behind it is dropped.
        if (typeof g.rule === "string" && from.length >= 2) out.push({ key: `rule:${clip(g.rule.toLowerCase(), 80)}`, text: clip(redact(g.rule), 200), evidence: `các đề xuất ${from.join(", ")}`, action: { do: "rule_text" } });
      }
    } catch { /* counting alone is enough */ }
  // UNIQUE key keeps anything already refused from coming back.
  for (const c of out.slice(0, 5)) await run(env, "INSERT OR IGNORE INTO learnings (key, text, evidence, action, created) VALUES (?,?,?,?,?)", c.key, c.text, c.evidence, JSON.stringify(c.action), Date.now());
  const rows = await all(env, "SELECT * FROM learnings WHERE status = 'pending' ORDER BY id DESC LIMIT 5");
  if (rows.length) await notify(env, cfg, `Điều mới ${cfg.me} học được:\n${rows.map((r) => `${r.id}. ${r.text}\n(dựa trên ${r.evidence})`).join("\n")}\nTrả lời: đúng ${rows[0].id} hoặc sai ${rows[0].id}`);
  await logEvent(env, "learn", null, { found: out.length });
  return rows.length;
}

export async function decideLearning(env: Env, id: number, yes: boolean) {
  const l = await one(env, "SELECT * FROM learnings WHERE id = ? AND status = 'pending'", id);
  if (!l) throw new AppError(`Không có điều cần xác nhận số ${id}.`, 404);
  const a = json<Row>(l.action, {}), now = Date.now();
  if (yes) {
    if (a.do === "mute") await run(env, "UPDATE playbook SET status = 'ignored', updated = ? WHERE id = ?", now, a.id);
    if (a.do === "level") await run(env, "UPDATE playbook SET level = 1, updated = ? WHERE id = ?", now, a.id);
    if (a.do === "rule") await run(env, "INSERT INTO rules (kind, pattern, category, created) VALUES ('addr', ?, ?, ?) ON CONFLICT (kind, pattern) DO UPDATE SET category = excluded.category", a.addr, a.category, now);
    // Confirmed by the owner, so it becomes a declared fact.
    if (a.do === "fact") await run(env, "INSERT INTO facts (grp, key, value, layer, evidence, updated) VALUES ('style', ?, ?, 'declared', ?, ?) ON CONFLICT (key, layer) DO UPDATE SET value = excluded.value, updated = excluded.updated", a.key, a.value, l.evidence, now);
  }
  await run(env, "UPDATE learnings SET status = ? WHERE id = ?", yes ? "approved" : "rejected", id);
  await logEvent(env, yes ? "learn_yes" : "learn_no", id);
  return yes ? "Đã nhớ và áp dụng từ nay." : "Đã bỏ, sẽ không đoán lại điều này.";
}

// ---- updates and clean-up
const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
export async function checkUpdate(env: Env, cfg: Config) {
  const repo = env.UPDATE_REPO?.trim();
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return;
  const res = await fetch(`https://raw.githubusercontent.com/${repo}/main/version.json`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) return;
  const v = (await res.json()) as Row;
  if (!/^\d+\.\d+\.\d+$/.test(v.version) || !newer(v.version, pkg.version)) return;
  const told = await one(env, "SELECT value FROM settings WHERE key = 'update_seen'");
  if (told?.value === v.version) return;
  await run(env, "INSERT INTO settings (key, value) VALUES ('update_seen', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", v.version);
  await notify(env, cfg, `JANET có bản ${v.version} (đang dùng ${pkg.version}). ${clip(String(v.notes ?? ""), 200)}\nCập nhật: mở repo JANET của bạn trên GitHub, tab Actions, chạy "Update JANET". Chưa thấy mục đó thì làm bước 6 trong https://github.com/${repo}#readme`);
}

async function cleanUp(env: Env, cfg: Config) {
  const now = Date.now(), old = now - cfg.retentionDays * DAY;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM events WHERE ts < ?").bind(old), env.DB.prepare("DELETE FROM chat WHERE ts < ?").bind(now - 60 * DAY),
    env.DB.prepare("DELETE FROM mails WHERE date < ? AND id NOT IN (SELECT mail_id FROM proposals WHERE status = 'pending' AND mail_id IS NOT NULL)").bind(old),
    env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(now), env.DB.prepare("DELETE FROM login_codes WHERE expires < ?").bind(now), env.DB.prepare("DELETE FROM oauth_states WHERE expires < ?").bind(now),
    env.DB.prepare("DELETE FROM nodes_fts WHERE rowid IN (SELECT id FROM nodes WHERE expires < ?)").bind(now), env.DB.prepare("DELETE FROM nodes WHERE expires < ?").bind(now),
    env.DB.prepare("DELETE FROM links WHERE a NOT IN (SELECT id FROM nodes) OR b NOT IN (SELECT id FROM nodes)"),
    // An approval cut off mid-way goes back to waiting.
    env.DB.prepare("UPDATE proposals SET status = 'pending' WHERE status = 'working' AND created < ?").bind(now - HOUR),
    env.DB.prepare("UPDATE renewals SET status = 'past' WHERE status = 'open' AND due < ?").bind(now - 30 * DAY),
  ]);
}

/** Runs once a minute: reminders every time, then at most one heavier job. */
export async function tick(env: Env, cfg: Config, only?: string) {
  await flushOutbox(env, cfg).catch(() => {});
  await runReminders(env, cfg);
  const now = Date.now(), l = local(now, cfg.tz);
  const state = Object.fromEntries((await all(env, "SELECT * FROM jobs")).map((j) => [j.name, j]));
  // A job is due once per mark, but not if its time passed more than 4 hours ago (nobody wants the morning brief at night).
  const at = (hm: string) => { const [h, m] = hm.split(":").map(Number); const t = toUtc(l.y, l.m, l.d, h, m, cfg.tz); return now >= t && now < t + 4 * HOUR; };
  const daily = (name: string, hm: string) => at(hm) && state[name]?.mark !== l.date;
  // Script-connected accounts have no mail reading, so they are never scanned.
  const accounts = cfg.mailScan ? await all(env, "SELECT * FROM accounts WHERE enabled = 1 AND id NOT IN (SELECT CAST(substr(key, 15) AS INTEGER) FROM settings WHERE key LIKE 'google_scopes:%' AND value = 'bridge') ORDER BY last_scan IS NOT NULL, last_scan") : [];
  const jobs: { name: string; due: boolean; mark: string; go: () => Promise<unknown> }[] = [
    { name: "morning", due: daily("morning", cfg.morning), mark: l.date, go: async () => notify(env, cfg, await morningBrief(env, cfg)) },
    { name: "evening", due: daily("evening", cfg.evening), mark: l.date, go: async () => notify(env, cfg, await eveningBrief(env, cfg)) },
    { name: "learn", due: cfg.learnEvery !== "off" && daily("learn", "16:00") && (cfg.learnEvery === "week" ? l.dow === 5 : l.d === 1), mark: l.date, go: () => learn(env, cfg) },
    ...accounts.filter((a) => scanDue(a, cfg, now)).map((a) => ({
      name: `scan:${a.id}`, due: (state[`scan:${a.id}`]?.next_run ?? 0) <= now, mark: "", go: async () => {
        try {
          const r = await scanAccount(env, cfg, a);
          // Backlog: come back next minute instead of waiting for the next round.
          if (r.more) await run(env, "UPDATE accounts SET last_scan = NULL WHERE id = ?", a.id);
        } catch (e) {
          const msg = (e as Error).message;
          if (a.error !== msg) await notify(env, cfg, `Không đọc được mail ${a.email}: ${msg}`);
          await run(env, "UPDATE accounts SET error = ?, last_scan = ? WHERE id = ?", msg, now, a.id);
          throw e;
        }
      },
    })),
    ...accounts.map((a) => ({ name: `followup:${a.id}`, due: daily(`followup:${a.id}`, "10:00"), mark: l.date, go: () => findFollowups(env, cfg, a) })),
    ...accounts.filter((a) => a.scan_state).map((a) => ({ name: `discover:${a.id}`, due: (state[`discover:${a.id}`]?.next_run ?? 0) <= now, mark: "", go: () => discoverStep(env, cfg, a) })),
    { name: "update", due: daily("update", "11:00"), mark: l.date, go: () => checkUpdate(env, cfg) },
    { name: "clean", due: daily("clean", "03:00"), mark: l.date, go: () => cleanUp(env, cfg) },
  ];
  const job = only ? jobs.find((j) => j.name === only) : jobs.find((j) => j.due);
  if (!job) return null;
  // Claimed before running: a crash means a missed brief, never the same brief every minute.
  await run(env, "INSERT INTO jobs (name, last_run, mark) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET last_run = excluded.last_run, mark = excluded.mark", job.name, now, job.mark);
  let error: string | null = null;
  try {
    await job.go();
  } catch (e) {
    error = clip((e as Error).message, 200);
  }
  await run(env, "UPDATE jobs SET error = ?, next_run = ? WHERE name = ?", error, error ? now + 15 * MIN : 0, job.name);
  return { job: job.name, error };
}
