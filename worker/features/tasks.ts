import type { Config } from "../../shared/config.ts";
import { all, AppError, insert, logEvent, notify, one, run, setSetting, type Env, type Row } from "../lib/core.ts";
import { accountFor, addCalendar } from "../lib/google.ts";
import { clip, norm, redact } from "../lib/text.ts";
import { DAY, HOUR, inWindow, local, MIN, parseWhen, showTime, toUtc } from "../lib/time.ts";
import { detectClient, listClients } from "./brain.ts";

/** Big things: 1 day and 2 hours ahead. Small things: 1 hour, or 15 minutes when time is short. Always at the due time. */
export function nextReminder(due: number, big: boolean, now: number, created = now): number {
  const before = big ? [DAY, 2 * HOUR] : due - created > 3 * HOUR ? [HOUR] : [15 * MIN];
  return [...before.map((b) => due - b), due].find((t) => t > now + 30_000) ?? due;
}

export async function addTask(env: Env, t: { title: string; due?: number | null; big?: boolean; client_id?: number | null; source?: string }) {
  const now = Date.now(), title = clip(redact(t.title).trim(), 200);
  if (!title) throw new AppError("Việc cần có tên.");
  const id = await insert(env, "INSERT INTO tasks (title, client_id, due, big, next_remind, source, created) VALUES (?,?,?,?,?,?,?)",
    title, t.client_id ?? null, t.due ?? null, t.big ? 1 : 0, t.due ? nextReminder(t.due, !!t.big, now) : null, t.source ?? "owner", now);
  await logEvent(env, "task_add", id, { due: t.due ?? null });
  return id;
}

/** Puts a task on Google Calendar when an account allows it. Returns the sentence to show. */
export async function toCalendar(env: Env, cfg: Config, id: number, title: string, at: number, big: boolean) {
  const acc = await accountFor(env, "calendar");
  if (!acc) return "";
  try {
    const ev = await addCalendar(env, acc, cfg.tz, title, at, big);
    await run(env, "UPDATE tasks SET calendar_id = ? WHERE id = ?", ev.id ?? null, id);
    return "\nĐã thêm vào Google Calendar.";
  } catch { return "\nChưa thêm được vào Google Calendar."; }
}

export async function addTaskFromText(env: Env, cfg: Config, text: string, calendar = false): Promise<string> {
  const big = /(^|\s)(quan trong|viec lon|su kien lon)(\s|$|[:,])/.test(norm(text)) || text.includes("!!");
  const clean = text.replace(/!!/g, " ").replace(/\s*[,(]?\s*(quan trọng|việc lớn|sự kiện lớn)\)?\s*/giu, " ").trim();
  const when = parseWhen(clean, Date.now(), cfg.tz);
  const title = (when?.rest || clean).replace(/^(là|về|phải|vào|để)\s+/iu, "");
  if (when && when.at < Date.now()) return `Mốc ${showTime(when.at, cfg.tz)} đã qua. Nhắn lại giờ khác giúp ${cfg.me}.`;
  const client = detectClient(await listClients(env), title);
  const id = await addTask(env, { title, due: when?.at ?? null, big, client_id: client?.id });
  if (!when) return `Đã ghi việc ${id}: ${title}. Chưa có giờ; nhắn "dời ${id} 9h mai" để đặt nhắc.`;
  const note = calendar ? await toCalendar(env, cfg, id, title, when.at, big) : "";
  return `Đã ghi việc ${id}: ${title}, ${showTime(when.at, cfg.tz)}.\nNhắc lần đầu ${showTime(nextReminder(when.at, big, Date.now()), cfg.tz)}.${note}`;
}

export async function finishTask(env: Env, id: number, status: "done" | "dropped" = "done") {
  const t = await one(env, "SELECT * FROM tasks WHERE id = ? AND status = 'open'", id);
  if (!t) throw new AppError(`Không có việc ${id} đang mở.`, 404);
  await run(env, "UPDATE tasks SET status = ?, done_at = ?, next_remind = NULL WHERE id = ?", status, Date.now(), id);
  await logEvent(env, status === "done" ? "task_done" : "task_drop", id);
  return t;
}

export async function moveTask(env: Env, id: number, due: number) {
  const t = await one(env, "SELECT * FROM tasks WHERE id = ? AND status = 'open'", id);
  if (!t) throw new AppError(`Không có việc ${id} đang mở.`, 404);
  if (due <= Date.now()) throw new AppError("Giờ mới phải ở phía trước.");
  await run(env, "UPDATE tasks SET due = ?, nudges = 0, next_remind = ? WHERE id = ?", due, nextReminder(due, !!t.big, Date.now()), id);
  await logEvent(env, "task_move", id);
  return t;
}

export const openTasks = (env: Env) =>
  all(env, "SELECT t.*, c.name client, COALESCE(c.priority, 3) priority FROM tasks t LEFT JOIN clients c ON c.id = t.client_id WHERE t.status = 'open' ORDER BY t.due IS NULL, t.due, priority LIMIT 100");

export const taskLine = (t: Row, tz: string) => `${t.id}. ${t.title}${t.client ? ` · ${t.client}` : ""}${t.due ? ` · ${showTime(t.due, tz)}${t.due < Date.now() ? " (trễ)" : ""}` : ""}`;

export const endOfDay = (tz: string, now = Date.now()) => {
  const l = local(now, tz);
  return toUtc(l.y, l.m, l.d + 1, 0, 0, tz);
};

export async function moveAllToTomorrow(env: Env, cfg: Config) {
  const l = local(Date.now(), cfg.tz), at = toUtc(l.y, l.m, l.d + 1, 9, 0, cfg.tz);
  const late = (await openTasks(env)).filter((t) => t.due && t.due < endOfDay(cfg.tz)).slice(0, 15);
  for (const t of late) await moveTask(env, t.id, at);
  return late.length;
}

/** Runs every minute. Claims each reminder before sending so an overlapping run cannot send it twice. */
export async function runReminders(env: Env, cfg: Config) {
  const now = Date.now();
  const due = await all(env, "SELECT * FROM tasks WHERE status = 'open' AND next_remind IS NOT NULL AND next_remind <= ? ORDER BY next_remind LIMIT 6", now);
  const quiet = inWindow(local(now, cfg.tz).hm, cfg.quietFrom, cfg.quietTo);
  for (const t of due) {
    const atDue = now >= t.due - 30_000, first = atDue && t.nudges === 0;
    // Follow-up nudges wait for the end of quiet hours; the time the owner chose does not.
    if (quiet && !first) {
      await run(env, "UPDATE tasks SET next_remind = ? WHERE id = ?", now + 10 * MIN, t.id);
      continue;
    }
    const nudges = atDue ? t.nudges + 1 : 0;
    const max = { light: 1, normal: 3, firm: 40 }[cfg.nudge];
    const next = !atDue ? nextReminder(t.due, !!t.big, now, t.created) : nudges >= max ? null : now + (nudges === 1 ? 30 * MIN : 2 * HOUR);
    const claim = await run(env, "UPDATE tasks SET nudges = ?, next_remind = ? WHERE id = ? AND next_remind = ?", nudges, next, t.id, t.next_remind);
    if (!claim.meta.changes) continue;
    await setSetting(env, "last_task", String(t.id));
    const head = !atDue ? `Sắp tới: ${t.title}, ${showTime(t.due, cfg.tz)}.` : nudges === 1 ? `Đến giờ: ${t.title}.` : nudges === 2 ? `${cfg.me} nhắc lại: ${t.title}. Việc này xong chưa ${cfg.you}?` : `Việc này vẫn đang treo: ${t.title}. Làm tiếp, dời hay bỏ?`;
    await notify(env, cfg, `${head[0].toUpperCase()}${head.slice(1)}\nTrả lời: xong ${t.id} · dời ${t.id} 3h chiều · bỏ việc ${t.id}`, { urgent: first });
  }
}
