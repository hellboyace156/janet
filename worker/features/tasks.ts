import type { Config } from "../../shared/config.ts";
import { all, AppError, getSetting, insert, logEvent, notify, one, run, setSetting, type Env, type Row } from "../lib/core.ts";
import { accountFor, addCalendar, deleteCalendar, updateCalendar } from "../lib/google.ts";
import { clip, json, norm, redact } from "../lib/text.ts";
import { DAY, HOUR, inWindow, local, MIN, parseWhen, showTime, toUtc } from "../lib/time.ts";
import { detectClient, listClients } from "./brain.ts";

export type Kind = "event" | "remind" | "todo" | "wait";
export const KINDS: Kind[] = ["event", "remind", "todo", "wait"];

/** Big things: 1 day and 2 hours ahead. Small things: 1 hour, or 15 minutes when time is short. Always at the due time. */
export function nextReminder(due: number, big: boolean, now: number, created = now): number {
  const before = big ? [DAY, 2 * HOUR] : due - created > 3 * HOUR ? [HOUR] : [15 * MIN];
  return [...before.map((b) => due - b), due].find((t) => t > now + 30_000) ?? due;
}

const ACTION = /^(gui|goi|nop|tra loi|tra|chuan bi|soan|viet|nhac|check|kiem tra|xem|dat|mua|len)\b/;
const SLOT = /\b(hop|gap|hen|meeting|phong van|su kien|sinh nhat|workshop|dao tao|training|buoi|giai|lich|an trua|an toi|an sang|demo|khai truong|thi dau)\b/;
/** Code decides: a time slot with people goes to the calendar, a single action is a reminder. */
export function classify(title: string, hasTime: boolean): Kind {
  if (!hasTime) return "todo";
  const n = norm(title);
  return SLOT.test(n) && !ACTION.test(n) ? "event" : "remind";
}

export interface NewTask { title: string; due?: number | null; big?: boolean; client_id?: number | null; source?: string; kind?: Kind; waiting_on?: string | null; notes?: string | null; goal?: string | null }

export async function addTask(env: Env, t: NewTask) {
  const now = Date.now(), title = clip(redact(t.title).trim(), 200);
  if (!title) throw new AppError("Việc cần có tên.");
  const kind = t.kind ?? classify(title, !!t.due);
  const id = await insert(env, "INSERT INTO tasks (title, client_id, due, big, next_remind, source, created, kind, waiting_on, notes, goal) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    title, t.client_id ?? null, t.due ?? null, t.big ? 1 : 0, t.due ? nextReminder(t.due, !!t.big, now) : null, t.source ?? "owner", now,
    kind, t.waiting_on ? clip(redact(t.waiting_on), 80) : null, t.notes ? clip(redact(t.notes), 2000) : null, t.goal ? clip(redact(t.goal), 120) : null);
  await logEvent(env, "task_add", id, { due: t.due ?? null, kind });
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

/** Keeps the linked calendar event in step with its task. */
async function syncCalendar(env: Env, cfg: Config, calendarId: string, patch: { title?: string; at?: number }) {
  const acc = await accountFor(env, "calendar");
  if (!acc) return "\nLịch trên Google chưa đổi vì chưa kết nối.";
  try {
    await updateCalendar(env, acc, cfg.tz, calendarId, patch);
    return "\nĐã đổi cả trên Google Calendar.";
  } catch { return "\nChưa đổi được trên Google Calendar."; }
}

export async function removeEvent(env: Env, calendarId: string) {
  const acc = await accountFor(env, "calendar");
  if (!acc) throw new AppError("Chưa kết nối Google Calendar.");
  await deleteCalendar(env, acc, calendarId);
  await run(env, "UPDATE tasks SET calendar_id = NULL WHERE calendar_id = ?", calendarId);
  await logEvent(env, "event_delete", null);
}

export async function addTaskFromText(env: Env, cfg: Config, text: string, opts: { kind?: Kind; calendar?: boolean; waiting_on?: string } = {}): Promise<string> {
  const big = /(^|\s)(quan trong|viec lon|su kien lon)(\s|$|[:,])/.test(norm(text)) || text.includes("!!");
  const clean = text.replace(/!!/g, " ").replace(/\s*[,(]?\s*(quan trọng|việc lớn|sự kiện lớn)\)?\s*/giu, " ").trim();
  const when = parseWhen(clean, Date.now(), cfg.tz);
  const title = (when?.rest || clean).replace(/^(là|về|phải|vào|để)\s+/iu, "").replace(/[,\s]*\bnhắc\s*$/iu, "").trim();
  if (when && when.at < Date.now()) return `Mốc ${showTime(when.at, cfg.tz)} đã qua. Nhắn lại giờ khác giúp ${cfg.me}.`;
  const kind = opts.kind === "event" && !when ? "todo" : opts.kind ?? classify(title, !!when);
  const client = detectClient(await listClients(env), title);
  const id = await addTask(env, { title, due: when?.at ?? null, big, client_id: client?.id, kind, waiting_on: opts.waiting_on });
  const word = kind === "wait" ? "việc đang chờ" : kind === "event" ? "lịch" : kind === "remind" ? "nhắc" : "việc";
  const [no] = await numberTasks(env, cfg, [id]);
  const line = taskLine({ id, title, kind, due: when?.at ?? null, waiting_on: opts.waiting_on, client: client?.name }, no, cfg.tz);
  if (!when) return `Đã ghi ${word}\n\n${line}\n\nNhắn "dời ${no} 9h mai" để đặt nhắc.`;
  const note = kind === "event" || opts.calendar ? await toCalendar(env, cfg, id, title, when.at, big) : "";
  return `Đã ghi ${word}\n\n${line}\n\nNhắc lần đầu: ${listTime(nextReminder(when.at, big, Date.now()), cfg.tz)}.${note}`;
}

// ---- one step of undo for the last change
const KEPT = ["title", "client_id", "due", "big", "status", "next_remind", "nudges", "done_at", "kind", "waiting_on", "notes", "moves"];
const remember = (env: Env, row: Row) => setSetting(env, "undo", JSON.stringify({ row, at: Date.now() }));

export async function undo(env: Env, cfg: Config) {
  const last = json<{ row: Row; at: number } | null>(await getSetting(env, "undo"), null);
  if (!last || Date.now() - last.at > HOUR) return "Không có gì để hoàn tác.";
  const now = await one(env, "SELECT * FROM tasks WHERE id = ?", last.row.id);
  if (!now) return "Không có gì để hoàn tác.";
  await run(env, `UPDATE tasks SET ${KEPT.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, ...KEPT.map((k) => last.row[k] ?? null), last.row.id);
  await run(env, "DELETE FROM settings WHERE key = 'undo'");
  const note = now.calendar_id && (now.due !== last.row.due || now.title !== last.row.title)
    ? await syncCalendar(env, cfg, now.calendar_id, { title: last.row.title, ...(last.row.due ? { at: last.row.due } : {}) }) : "";
  return `Đã hoàn tác: ${last.row.title}.${note}`;
}

const openTask = async (env: Env, id: number) => {
  const t = await one(env, "SELECT * FROM tasks WHERE id = ? AND status = 'open'", id);
  if (!t) throw new AppError(`Không có việc ${id} đang mở.`, 404);
  return t;
};

export async function finishTask(env: Env, id: number, status: "done" | "dropped" = "done") {
  const t = await openTask(env, id);
  await remember(env, t);
  await run(env, "UPDATE tasks SET status = ?, done_at = ?, next_remind = NULL WHERE id = ?", status, Date.now(), id);
  await logEvent(env, status === "done" ? "task_done" : "task_drop", id);
  return t;
}

export async function moveTask(env: Env, cfg: Config, id: number, due: number): Promise<Row> {
  const t = await openTask(env, id);
  if (due <= Date.now()) throw new AppError("Giờ mới phải ở phía trước.");
  await remember(env, t);
  await run(env, "UPDATE tasks SET due = ?, nudges = 0, next_remind = ?, moves = moves + 1, kind = ? WHERE id = ?", due, nextReminder(due, !!t.big, Date.now()), t.kind === "todo" ? "remind" : t.kind, id);
  await logEvent(env, "task_move", id);
  return { ...t, note: t.calendar_id ? await syncCalendar(env, cfg, t.calendar_id, { at: due }) : "" };
}

export interface TaskPatch { title?: string; due?: number | null; kind?: Kind; big?: boolean; client_id?: number | null; waiting_on?: string | null; notes?: string | null }

export async function updateTask(env: Env, cfg: Config, id: number, p: TaskPatch) {
  const t = await openTask(env, id), now = Date.now();
  const title = p.title === undefined ? t.title : clip(redact(p.title).trim(), 200);
  if (!title) throw new AppError("Việc cần có tên.");
  const due = p.due === undefined ? t.due : p.due, moved = due !== t.due;
  if (moved && due && due <= now) throw new AppError("Giờ mới phải ở phía trước.");
  const kind = p.kind ?? (moved && t.kind === "todo" && due ? classify(title, true) : t.kind);
  const big = p.big === undefined ? !!t.big : p.big;
  if (p.client_id && !(await one(env, "SELECT 1 FROM clients WHERE id = ?", p.client_id))) throw new AppError("Không có khách này.");
  await remember(env, t);
  const clean = (v: string | null | undefined, old: string | null, n: number) => (v === undefined ? old : v ? clip(redact(v), n) : null);
  await run(env, "UPDATE tasks SET title = ?, due = ?, kind = ?, big = ?, client_id = ?, waiting_on = ?, notes = ?, next_remind = ?, nudges = ?, moves = moves + ? WHERE id = ?",
    title, due, kind, big ? 1 : 0, p.client_id === undefined ? t.client_id : p.client_id, clean(p.waiting_on, t.waiting_on, 80), clean(p.notes, t.notes, 2000),
    moved || big !== !!t.big ? (due ? nextReminder(due, big, now) : null) : t.next_remind, moved ? 0 : t.nudges, moved && t.due ? 1 : 0, id);
  await logEvent(env, "task_edit", id);
  if (t.calendar_id && (moved || title !== t.title)) return syncCalendar(env, cfg, t.calendar_id, { title, ...(due ? { at: due } : {}) });
  if (!t.calendar_id && kind === "event" && due) return toCalendar(env, cfg, id, title, due, big);
  return "";
}

export const openTasks = (env: Env) =>
  all(env, "SELECT t.*, c.name client, COALESCE(c.priority, 3) priority FROM tasks t LEFT JOIN clients c ON c.id = t.client_id WHERE t.status = 'open' ORDER BY t.due IS NULL, t.due, priority LIMIT 100");

// ---- numbers the owner types. They start again every day, so they stay small.
interface Slots { date: string; ids: number[] }
const slots = async (env: Env) => json<Slots>(await getSetting(env, "slots"), { date: "", ids: [] });

/** Called before a whole list is written, so it reads 1, 2, 3 from the top. */
export const freshNumbers = (env: Env, cfg: Config) => setSetting(env, "slots", JSON.stringify({ date: local(Date.now(), cfg.tz).date, ids: [] }));

/** Between lists a task keeps its number. A new day also starts again at 1. */
export async function numberTasks(env: Env, cfg: Config, ids: number[]): Promise<number[]> {
  const today = local(Date.now(), cfg.tz).date, kept = await slots(env);
  const list = kept.date === today ? [...kept.ids] : [];
  const numbers = ids.map((id) => (list.includes(id) ? list.indexOf(id) : list.push(id) - 1) + 1);
  if (kept.date !== today || list.length !== kept.ids.length) await setSetting(env, "slots", JSON.stringify({ date: today, ids: list }));
  return numbers;
}

/** Until a new day shows its first list, yesterday's numbers still answer the last message. */
export async function taskByNumber(env: Env, n: number): Promise<number> {
  const id = (await slots(env)).ids[n - 1];
  if (!id) throw new AppError(`Không có việc số ${n}. Nhắn "còn gì" để xem danh sách.`, 404);
  return id;
}

export const listTime = (ts: number, tz: string, now = Date.now()) => {
  const a = local(ts, tz), b = local(now, tz);
  const days = Math.round((Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(b.y, b.m - 1, b.d)) / DAY);
  const two = (x: number) => String(x).padStart(2, "0");
  return `${a.hm} ${days === 0 ? "hôm nay" : days === 1 ? "ngày mai" : days === -1 ? "hôm qua" : `${two(a.d)}/${two(a.m)}/${a.y}`}`;
};

const capital = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
const taskName = (t: Row) => {
  if (t.kind !== "wait") return capital(t.title);
  const named = t.waiting_on && !norm(t.title).startsWith(norm(t.waiting_on));
  return `Chờ${named ? ` ${t.waiting_on}` : ""}: ${t.title}`;
};
/** "[1] 19:30 hôm nay - Gọi khách". The web chat reads this shape to draw its buttons. */
export const taskLine = (t: Row, n: number, tz: string) =>
  `[${n}] ${t.due ? listTime(t.due, tz) : "Chưa có giờ"} - ${taskName(t)}${t.client && !norm(t.title).includes(norm(t.client)) ? ` · ${t.client}` : ""}${t.due && t.due < Date.now() ? " (trễ)" : ""}`;

export async function taskList(env: Env, cfg: Config, tasks: Row[]) {
  const numbers = await numberTasks(env, cfg, tasks.map((t) => t.id));
  return tasks.map((t, i) => taskLine(t, numbers[i], cfg.tz)).join("\n\n");
}

export const replyHint = (n: number) => `Trả lời: xong ${n} · dời ${n} 9h mai · xoá ${n}`;

/** Sections in the order they need attention, numbered top to bottom. */
export async function overview(env: Env, cfg: Config, tasks: Row[]) {
  const now = Date.now(), end = endOfDay(cfg.tz), mine = tasks.filter((t) => t.kind !== "wait");
  const groups = [
    { name: "TRỄ", items: mine.filter((t) => t.due && t.due < now) },
    { name: "HÔM NAY", items: mine.filter((t) => t.due && t.due >= now && t.due < end) },
    { name: "SẮP TỚI", items: mine.filter((t) => t.due && t.due >= end) },
    { name: "CHƯA CÓ GIỜ", items: mine.filter((t) => !t.due) },
    { name: "ĐANG CHỜ", items: tasks.filter((t) => t.kind === "wait") },
  ].filter((g) => g.items.length);
  await freshNumbers(env, cfg);
  let room = 20;
  const parts: string[] = [];
  for (const g of groups) {
    const shown = g.items.slice(0, Math.max(room, 0));
    room -= shown.length;
    if (shown.length) parts.push(`${g.name} (${g.items.length})\n\n${await taskList(env, cfg, shown)}`);
  }
  const first = groups[0]?.items[0];
  if (first) parts.push(replyHint((await numberTasks(env, cfg, [first.id]))[0]));
  return parts.join("\n\n");
}

export const endOfDay = (tz: string, now = Date.now()) => {
  const l = local(now, tz);
  return toUtc(l.y, l.m, l.d + 1, 0, 0, tz);
};

export async function moveAllToTomorrow(env: Env, cfg: Config) {
  const l = local(Date.now(), cfg.tz), at = toUtc(l.y, l.m, l.d + 1, 9, 0, cfg.tz);
  // Calendar events keep their slot; only actions are pushed.
  const late = (await openTasks(env)).filter((t) => t.kind === "remind" && t.due && t.due < endOfDay(cfg.tz)).slice(0, 15);
  for (const t of late) await moveTask(env, cfg, t.id, at);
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
    // A calendar event is announced once; chasing it after it started makes no sense.
    const max = t.kind === "event" ? 1 : { light: 1, normal: 3, firm: 40 }[cfg.nudge];
    const next = !atDue ? nextReminder(t.due, !!t.big, now, t.created) : nudges >= max ? null : now + (nudges === 1 ? 30 * MIN : 2 * HOUR);
    const claim = await run(env, "UPDATE tasks SET nudges = ?, next_remind = ? WHERE id = ? AND next_remind = ?", nudges, next, t.id, t.next_remind);
    if (!claim.meta.changes) continue;
    await setSetting(env, "last_task", String(t.id));
    const head = !atDue ? "SẮP TỚI" : t.kind === "wait" ? "ĐANG CHỜ" : nudges === 1 ? "ĐẾN GIỜ" : nudges === 2 ? "NHẮC LẠI" : "VẪN CÒN TREO";
    const [no] = await numberTasks(env, cfg, [t.id]);
    await notify(env, cfg, `${head}\n\n${taskLine(t, no, cfg.tz)}\n\n${replyHint(no)}`, { urgent: first });
  }
}
