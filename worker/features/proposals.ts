import type { Config } from "../../shared/config.ts";
import { ai, aiReady, all, AppError, asData, getSetting, insert, logEvent, one, run, setSetting, type Env, type Row } from "../lib/core.ts";
import { addCalendar, bodyText, createDraft, google, header } from "../lib/google.ts";
import { clip, json, redact } from "../lib/text.ts";
import { DAY, local, showTime, toUtc } from "../lib/time.ts";
import { contextPack, search } from "./brain.ts";
import { persona } from "./profile.ts";
import { addTask } from "./tasks.ts";

export interface ProposalInput {
  kind: "quote" | "action" | "renewal" | "followup"; title: string; client_id?: number | null; priority?: number; body?: string;
  prompt?: string; playbook_id?: number | null; mail_id?: number | null; payload?: Row;
}

export const addProposal = (env: Env, p: ProposalInput) =>
  insert(env, "INSERT INTO proposals (kind, title, client_id, priority, body, prompt, playbook_id, mail_id, payload, created) VALUES (?,?,?,?,?,?,?,?,?,?)",
    p.kind, clip(redact(p.title), 160), p.client_id ?? null, p.priority ?? 3, redact(p.body ?? ""), redact(p.prompt ?? ""), p.playbook_id ?? null, p.mail_id ?? null, JSON.stringify(p.payload ?? {}), Date.now());

export const card = (p: Row) => `[${p.id}] ${p.title}${p.client ? ` · ${p.client}` : ""}\n${p.body}\nTrả lời: duyệt ${p.id} · sửa ${p.id}: ... · bỏ ${p.id}`;

/** Fills a playbook prompt. Unknown variables stay visible instead of silently disappearing. */
export const fillPrompt = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{\{?\s*([\p{L}_]+)\s*\}?\}/gu, (m, k) => vars[k] ?? m);

const get = async (env: Env, id: number) => {
  const p = await one(env, "SELECT p.*, c.name client FROM proposals p LEFT JOIN clients c ON c.id = p.client_id WHERE p.id = ?", id);
  if (!p) throw new AppError(`Không có đề xuất ${id}.`, 404);
  if (p.status !== "pending") throw new AppError(`Đề xuất ${id} đã được xử lý.`, 409);
  return p;
};

export async function latestPending(env: Env): Promise<number> {
  const last = Number(await getSetting(env, "last_proposal"));
  const rows = await all(env, "SELECT id FROM proposals WHERE status = 'pending' ORDER BY id DESC LIMIT 20");
  if (rows.length === 1) return rows[0].id;
  if (rows.some((r) => r.id === last)) return last;
  throw new AppError(rows.length ? "Có nhiều đề xuất đang chờ. Ghi thêm số, ví dụ: duyệt " + rows[0].id : "Không có đề xuất nào đang chờ.");
}

async function draftReply(env: Env, cfg: Config, p: Row, goal: string, fallback: string): Promise<string> {
  const mail = p.mail_id ? await one(env, "SELECT * FROM mails WHERE id = ?", p.mail_id) : null;
  const data = json<Row>(p.payload, {});
  const account = mail?.account_id ?? data.account_id, thread = mail?.thread_id ?? data.thread_id;
  if (!account || !thread) throw new AppError("Không tìm thấy mail gốc để soạn trả lời.");
  const t = await google(env, account, `/gmail/v1/users/me/threads/${encodeURIComponent(thread)}?format=full`);
  const msg = (mail && t.messages?.find((m: Row) => m.id === mail.gmail_id)) ?? t.messages?.at(-1);
  if (!msg) throw new AppError("Mail gốc không còn trong hộp thư.");
  const client = p.client_id ? await one(env, "SELECT * FROM clients WHERE id = ?", p.client_id) : null;
  const edit = data.edit ? `\nChủ nhân dặn thêm: ${data.edit}` : "";
  let text = fallback + (client?.quote_template && p.kind === "quote" ? `\n\n${client.quote_template}` : "");
  if (cfg.aiMail && (await aiReady(env))) {
    const { nodes } = await search(env, `${p.title} ${mail?.subject ?? ""}`, { clientId: p.client_id }, 4);
    text = await ai(env, cfg, {
      kind: "soạn nháp", smart: true, max: 3000, system: await persona(env, cfg),
      prompt: `${asData("mail", clip(bodyText(msg), 6000))}\n${nodes.length ? asData("ghi_chu", contextPack(nodes, 2000)) : ""}
${client ? `Khách: ${client.name}. Giọng điệu: ${client.tone || "lịch sự, rõ ràng"}. Từ cần tránh: ${client.avoid || "không có"}.` : ""}
${p.kind === "quote" && client?.quote_template ? `Mẫu báo giá của khách này:\n${client.quote_template}` : ""}
Việc: ${goal}${edit}
Viết nội dung mail trả lời, cùng ngôn ngữ với mail gốc. Thiếu giá hoặc thông tin thì để [cần điền: ...], không tự nghĩ ra. Chỉ trả về nội dung mail.`,
    });
  }
  if (p.kind === "quote" && client?.quote_url && !text.includes(client.quote_url)) text += `\n\n[Sheet báo giá để đối chiếu, xoá dòng này trước khi gửi: ${client.quote_url}]`;
  const subject = header(msg, "Subject");
  await createDraft(env, account, {
    to: p.kind === "followup" ? header(msg, "To") : header(msg, "Reply-To") || header(msg, "From"),
    subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`, text, threadId: thread, messageId: header(msg, "Message-ID"),
  });
  return "Bản nháp đã nằm trong mục Thư nháp của Gmail. Xem, sửa rồi tự bấm gửi.";
}

export async function approve(env: Env, cfg: Config, id: number): Promise<string> {
  const p = await get(env, id), data = json<Row>(p.payload, {});
  // Claim first: a double tap must not create two drafts.
  const claim = await run(env, "UPDATE proposals SET status = 'working' WHERE id = ? AND status = 'pending'", id);
  if (!claim.meta.changes) throw new AppError(`Đề xuất ${id} đang được xử lý.`, 409);
  let result: string;
  try {
    if (p.kind === "quote") result = await draftReply(env, cfg, p, "Trả lời yêu cầu báo giá: tóm lại hạng mục, số lượng, hạn chót khách nêu; hỏi phần còn thiếu.", "Chào anh/chị,\n\nCảm ơn anh/chị đã liên hệ. Báo giá theo yêu cầu như sau:\n\n[cần điền: hạng mục, số lượng, đơn giá]");
    else if (p.kind === "followup") result = await draftReply(env, cfg, p, "Viết mail nhắc lại lịch sự, ngắn, vì chưa có phản hồi.", "Chào anh/chị,\n\nEm xin phép nhắc lại nội dung mail trước. Khi tiện, anh/chị phản hồi giúp em nhé.");
    else {
      const l = local(Date.now(), cfg.tz);
      const soon = toUtc(l.y, l.m, l.h < 16 ? l.d : l.d + 1, l.h < 16 ? l.h + 2 : 9, 0, cfg.tz);
      const due = p.kind === "renewal" && data.due ? Math.max(data.due - 2 * DAY, soon) : soon;
      const task = await addTask(env, { title: p.title, due, client_id: p.client_id, big: p.kind === "renewal", source: `proposal:${id}` });
      result = `Đã tạo việc ${task}, ${showTime(due, cfg.tz)}.`;
      const never = (await one(env, "SELECT value FROM facts WHERE key = 'never' AND layer = 'declared'"))?.value ?? "";
      const acc = p.kind === "renewal" && !never.includes("Tạo lịch") ? await one(env, "SELECT id FROM accounts WHERE enabled = 1 ORDER BY id LIMIT 1") : null;
      if (acc)
        try {
          const ev = await addCalendar(env, acc.id, cfg.tz, p.title, due, true);
          await run(env, "UPDATE tasks SET calendar_id = ? WHERE id = ?", ev.id ?? null, task);
          result += " Đã thêm vào Google Calendar.";
        } catch { result += " Chưa thêm được vào Google Calendar."; }
      if (p.prompt) {
        const pb = p.playbook_id ? await one(env, "SELECT level FROM playbook WHERE id = ?", p.playbook_id) : null;
        result += `\nPrompt sẵn dùng nằm ở trang Hôm nay.${(pb?.level ?? cfg.autonomy) >= 1 && p.prompt.length < 1500 ? `\nMở phiên làm việc: https://claude.ai/new?q=${encodeURIComponent(p.prompt)}` : ""}`;
      }
    }
  } catch (e) {
    await run(env, "UPDATE proposals SET status = 'pending' WHERE id = ?", id);
    throw e;
  }
  await run(env, "UPDATE proposals SET status = 'approved', result = ?, decided = ? WHERE id = ?", result, Date.now(), id);
  await logEvent(env, data.edit ? "approve_edited" : "approve", id, { playbook: p.playbook_id, kind: p.kind });
  return result;
}

export async function dismiss(env: Env, id: number) {
  const p = await get(env, id);
  await run(env, "UPDATE proposals SET status = 'dismissed', decided = ? WHERE id = ?", Date.now(), id);
  await logEvent(env, "dismiss", id, { playbook: p.playbook_id, kind: p.kind });
  return `Đã bỏ đề xuất ${id}.`;
}

/** An edit changes this proposal and teaches the playbook, so the same question is not asked twice. */
export async function edit(env: Env, id: number, text: string) {
  const p = await get(env, id), how = clip(redact(text).trim(), 600), now = Date.now();
  if (!how) throw new AppError("Ghi thêm cách sửa sau dấu hai chấm.");
  let pb = p.playbook_id as number | null;
  if (pb) await run(env, "UPDATE playbook SET steps = CASE WHEN steps = '' THEN ?1 ELSE steps || char(10) || ?1 END, updated = ?2 WHERE id = ?3 AND instr(steps, ?1) = 0", how, now, pb);
  else if (p.mail_id) {
    const m = (await one(env, "SELECT from_addr, from_name, category FROM mails WHERE id = ?", p.mail_id))!;
    pb = await insert(env, "INSERT INTO playbook (name, category, senders, steps, prompt, examples, samples, status, updated) VALUES (?, ?, ?, ?, ?, 1, ?, 'active', ?)",
      `Việc từ ${m.from_name}`, m.category, JSON.stringify([m.from_addr]), how, "Việc: {viec}\nKhách: {khach}\nCách làm: {cach_lam}\nTóm tắt mail: {tom_tat}", JSON.stringify([p.title]), now);
  }
  await run(env, "UPDATE proposals SET playbook_id = ?, body = body || char(10) || ?, payload = json_set(payload, '$.edit', ?) WHERE id = ?", pb, `Bạn dặn: ${how}`, how, id);
  await logEvent(env, "edit", id, { playbook: pb, text: how });
  await setSetting(env, "last_proposal", String(id));
  return `Đã sửa đề xuất ${id}${pb ? " và ghi vào playbook để lần sau làm theo" : ""}. Nhắn "duyệt ${id}" để làm.`;
}

