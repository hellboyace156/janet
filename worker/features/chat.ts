import type { Config } from "../../shared/config.ts";
import { aiJson, aiReady, all, AppError, asData, getSetting, randomCode, run, setSetting, sha, type Env } from "../lib/core.ts";
import { clip, json, key, norm, redact } from "../lib/text.ts";
import { DAY, local, MIN, parseWhen, showDate, showTime, toUtc } from "../lib/time.ts";
import { answer, contextPack, detectClient, forget, listClients, remember, search } from "./brain.ts";
import { persona } from "./profile.ts";
import { approve, dismiss, edit, latestPending } from "./proposals.ts";
import { decideLearning, morningBrief } from "./rhythm.ts";
import { accountFor, calendarEvents, driveSearch, updateCalendar } from "../lib/google.ts";
import { makeWork } from "./work.ts";
import { addTaskFromText, finishTask, moveAllToTomorrow, moveTask, openTasks, removeEvent, freshNumbers, numberTasks, overview, taskByNumber, taskLine, taskList, undo, updateTask } from "./tasks.ts";

export const HELP = `Làm giúp:
soạn mail xin lịch họp khách Nova · soạn 3 bài đăng về menu mới
tìm file báo giá

Các câu dùng ngay, không tốn AI:
nhắc 3h chiều mai gọi khách · tạo lịch 10h mai họp
chờ Nova gửi ảnh, thứ 6
còn gì · xong 1 · dời 1 9h mai · xoá 1
sửa việc 1: tên mới · dời hết · hoàn tác
xoá lịch họp Nova · đổi lịch họp Nova sang 3h mai
ghi nhớ: ... · hỏi: ... · quên 12
duyệt 7 · sửa 7: ... · bỏ 7
đúng 3 · sai 3
bản tin · đăng nhập`;

// Anything that removes a calendar event is asked first and runs only on a clear yes within 10 minutes.
interface Pending { event: string; title: string; task?: number; until: number }
async function askDelete(env: Env, p: Omit<Pending, "until">) {
  await setSetting(env, "confirm", JSON.stringify({ ...p, until: Date.now() + 10 * MIN }));
  return `Xoá "${p.title}" khỏi Google Calendar? Nhắn "ok" để xoá, "không" để giữ.`;
}

async function upcoming(env: Env, cfg: Config, words: string) {
  const acc = await accountFor(env, "calendar");
  if (!acc) throw new AppError("Chưa nối Google Calendar. Vào Cài đặt trên web.");
  const now = Date.now(), w = parseWhen(words, now, cfg.tz);
  const rest = norm(w?.rest ?? words).split(" ").filter((x) => x && !["lich", "cuoc", "buoi", "luc", "ngay"].includes(x));
  const list = (await calendarEvents(env, acc, now - 2 * 3600_000, now + 45 * DAY)).filter((e) => {
    const at = Date.parse(e.start?.dateTime ?? e.start?.date);
    const name = norm(e.summary ?? "");
    return rest.every((x) => name.includes(x)) && (!w || (w.hasTime ? Math.abs(at - w.at) < 60_000 : local(at, cfg.tz).date === local(w.at, cfg.tz).date));
  });
  return { acc, list };
}
const eventLine = (e: any, tz: string) => `${e.start?.dateTime ? showTime(Date.parse(e.start.dateTime), tz) : e.start?.date} ${clip(redact(e.summary ?? "Bận"), 80)}`;
const pickOne = (list: any[], tz: string) => (list.length ? `Có ${list.length} lịch khớp, nói rõ hơn tên hoặc giờ:\n${list.slice(0, 8).map((e) => eventLine(e, tz)).join("\n")}` : "Không thấy lịch nào khớp trong 45 ngày tới.");

/** Commands are plain code. The AI is only reached when nothing matches. */
export async function handle(env: Env, cfg: Config, raw: string, opts: { origin: string; zalo: boolean }): Promise<string> {
  let text = raw.normalize("NFC").trim();
  const swap = cfg.shortcuts[key(text)];
  if (swap) text = swap;
  else {
    const m = /^(\S+)(\s+[\s\S]*)$/.exec(text), first = m && cfg.shortcuts[key(m[1])];
    if (m && first) text = first + m[2];
  }
  const n = norm(text);
  // norm keeps offsets, so the argument is cut from the original text with its marks.
  const after = (re: RegExp) => { const m = re.exec(n); return m ? text.slice(m[0].length).trim() : null; };
  let m: RegExpExecArray | null, arg: string | null;

  if (/^(tro giup|help|menu|\?)$/.test(n)) return HELP;
  if (/^(dang nhap|login)$/.test(n)) {
    if (!opts.zalo) return "Bạn đang đăng nhập rồi.";
    const code = randomCode(20);
    await run(env, "INSERT INTO login_codes (hash, expires) VALUES (?, ?)", await sha(code), Date.now() + 10 * MIN);
    return `Mở để đăng nhập, dùng một lần trong 10 phút:\n${opts.origin}/login#${code}`;
  }
  if ((arg = after(/^(ghi nho|nho giup|note)\s*[:\s]\s*/)) !== null) return arg ? remember(env, cfg, arg) : "Ghi thêm nội dung sau dấu hai chấm.";
  if ((arg = after(/^hoi tat ca\s*[:\s]\s*/)) !== null && arg) return answer(env, cfg, arg, true);
  if ((arg = after(/^hoi\s*[:\s]\s*/)) !== null && arg) return answer(env, cfg, arg);
  if ((m = /^quen\s+#?(\d+)$/.exec(n))) return `Đã quên hẳn mục "${await forget(env, +m[1])}".`;

  const pending = json<Pending | null>(await getSetting(env, "confirm"), null);
  if (pending) {
    // Judged on the words as typed: a personal shortcut must not turn "ok" into something else.
    const said = norm(raw.normalize("NFC").trim().replace(/[.!]+$/, ""));
    await run(env, "DELETE FROM settings WHERE key = 'confirm'");
    if (pending.until > Date.now() && /^(ok|oke|okie|co|dong y|xoa|xoa di|yes|xac nhan)$/.test(said)) {
      await removeEvent(env, pending.event);
      if (pending.task && (await openTasks(env)).some((t) => t.id === pending.task)) await finishTask(env, pending.task, "dropped");
      return `Đã xoá lịch: ${pending.title}.`;
    }
    if (/^(khong|ko|thoi|huy|no)$/.test(said)) return "Giữ nguyên, không xoá.";
  }
  if (/^(hoan tac|undo)$/.test(n)) return undo(env, cfg);
  if ((m = /^(?:xoa|huy)\s+lich\s+(.+)$/.exec(n))) {
    const words = text.slice(text.length - m[1].length);
    const no = /^\d+$/.test(m[1]) ? +m[1] : 0, id = no ? await taskByNumber(env, no) : 0;
    const task = no ? (await openTasks(env)).find((t) => t.id === id) : null;
    if (/^\d+$/.test(m[1])) return task?.calendar_id ? askDelete(env, { event: task.calendar_id, title: task.title, task: task.id }) : "Việc này không có lịch trên Google. Nhắn \"bỏ việc " + m[1] + "\" để bỏ.";
    const { list } = await upcoming(env, cfg, words);
    return list.length === 1 ? askDelete(env, { event: list[0].id, title: eventLine(list[0], cfg.tz) }) : pickOne(list, cfg.tz);
  }
  if ((m = /^(?:doi|sua)\s+lich\s+(.+?)\s+(?:sang|thanh|qua)\s+(.+)$/.exec(n))) {
    const at = n.indexOf(m[1]), words = text.slice(at, at + m[1].length), target = text.slice(text.length - m[2].length);
    const w = parseWhen(target, Date.now(), cfg.tz);
    const { acc, list } = await upcoming(env, cfg, words);
    if (list.length !== 1) return pickOne(list, cfg.tz);
    const linked = (await openTasks(env)).find((t) => t.calendar_id === list[0].id);
    if (linked) return w ? `Đã đổi "${linked.title}" sang ${showTime(w.at, cfg.tz)}.${(await moveTask(env, cfg, linked.id, w.at)).note}` : "Chưa hiểu giờ mới.";
    await updateCalendar(env, acc, cfg.tz, list[0].id, w ? { at: w.at } : { title: target });
    return w ? `Đã dời lịch "${list[0].summary}" sang ${showTime(w.at, cfg.tz)}.` : `Đã đổi tên lịch thành "${target}".`;
  }
  if ((m = /^sua\s+(?:viec|nhac)\s+(\d+)\s*[:\s]\s*/.exec(n))) {
    const note = await updateTask(env, cfg, await taskByNumber(env, +m[1]), { title: text.slice(m[0].length) });
    return `Đã đổi tên việc ${m[1]}.${note}`;
  }
  // "chờ Nova gửi ảnh, thứ 6": something another person owes, told apart from "dời" by its marks.
  if ((m = /^(?:đang\s+chờ|chờ|đợi)\s*[:\s]\s*(.+)$/isu.exec(text))) {
    const who = /^(.{1,40}?)\s+(?:gửi|trả|duyệt|phản hồi|xác nhận|chốt|báo|chuyển|làm|cấp)(?=\s|$)/iu.exec(m[1])?.[1];
    return addTaskFromText(env, cfg, m[1], { kind: "wait", waiting_on: who });
  }
  if (/^(xem )?(viec|viec hom nay|danh sach viec|cac viec|con gi|con viec gi|con viec gi khong|lich)\??$/.test(n)) {
    const t = await openTasks(env);
    return t.length ? overview(env, cfg, t) : "Không có việc nào đang mở.";
  }
  if ((arg = after(/^tim\s+(?:giup\s+)?(?:(?:toi|minh|anh|chi|em)\s+)?(?:file|tai lieu)\s*[:\s]\s*/)) !== null && arg) {
    const acc = await accountFor(env, "drive");
    if (!acc) return "Chưa đăng nhập Google hoặc chưa cho phép Drive. Vào Cài đặt trên web để đăng nhập.";
    const files = await driveSearch(env, acc, arg);
    return files.length ? files.map((f) => `${f.name}\n${f.webViewLink}`).join("\n\n") : `Không thấy file nào khớp "${arg}" trong Drive.`;
  }
  if (/^(soan|viet)(\s+giup)?(\s+(toi|minh|anh|chi|em))?\s*[:\s]\s*\S/.test(n)) {
    const kind = /\b(mail|email)\b/.test(n) ? "mail" : /bao gia/.test(n) ? "quote" : /\b(bai dang|bai social|bai viet|caption)\b/.test(n) ? "social" : /tin nhan/.test(n) ? "message" : "free";
    const w = await makeWork(env, cfg, { kind, request: text, language: "vi", quick: true });
    return `${w.output}\n\nSửa tiếp hoặc lưu thành Google Doc: ${opts.origin}/work?id=${w.id}`;
  }
  // Questions about the schedule are answered from stored tasks, never by the AI.
  if (/^(check|kiem tra|xem|coi)\s+(giup\s+)?(lai\s+)?(lich|viec)\b/.test(n) || /^(lich|mai|ngay mai|tuan nay|sap toi)\b.*\b(co|con)\s+(\S+\s+)?(lich|viec|gi)\b/.test(n) || /^(anh|toi|minh|chi|em)?\s*(co|con)\s+(viec|lich)\s+(gi|nao)\b/.test(n)) {
    const w = parseWhen(text, Date.now(), cfg.tz), t = await openTasks(env);
    const same = w && !w.hasTime ? t.filter((x) => x.due && local(x.due, cfg.tz).date === local(w.at, cfg.tz).date) : t;
    const head = w && !w.hasTime ? showDate(w.at, cfg.tz) + ": " : "";
    await freshNumbers(env, cfg);
    let events = "";
    const acc = await accountFor(env, "calendar");
    if (acc)
      try {
        const start = w && !w.hasTime ? local(w.at, cfg.tz) : local(Date.now(), cfg.tz);
        const from = w && !w.hasTime ? toUtc(start.y, start.m, start.d, 0, 0, cfg.tz) : Date.now();
        const list = await calendarEvents(env, acc, from, from + (w && !w.hasTime ? DAY : 7 * DAY));
        if (list.length) events = `\nTrên Google Calendar:\n${list.slice(0, 10).map((e) => `${e.start?.dateTime ? showTime(Date.parse(e.start.dateTime), cfg.tz) : e.start?.date} ${clip(redact(e.summary ?? "Bận"), 80)}`).join("\n")}`;
      } catch { events = "\nChưa đọc được Google Calendar."; }
    return (same.length ? `${head}${same.length} việc.\n\n${await taskList(env, cfg, same.slice(0, 15))}` : `${head}chưa có việc nào trong sổ của ${cfg.me}.`) + events;
  }
  if (/^doi (het|tat ca)$/.test(n)) {
    const c = await moveAllToTomorrow(env, cfg);
    return c ? `Đã dời ${c} việc sang 9:00 mai.` : "Không có việc nào cần dời.";
  }
  if ((m = /^(?:xoa(?:\s+(?:viec|nhac))?|bo\s+(?:viec|nhac))\s+(\d+)$/.exec(n))) {
    const t = await finishTask(env, await taskByNumber(env, +m[1]), "dropped");
    return t.calendar_id ? `Đã bỏ việc: ${t.title}.\n${await askDelete(env, { event: t.calendar_id, title: t.title })}` : `Đã bỏ việc: ${t.title}. Nhắn "hoàn tác" nếu nhầm.`;
  }
  if ((m = /^(xong|done)(?:\s+(?:viec\s+)?(\d+))?$/.exec(n))) {
    let id = m[2] ? await taskByNumber(env, +m[2]) : Number(await getSetting(env, "last_task"));
    if (!m[2]) {
      const open = await openTasks(env);
      if (!open.some((t) => t.id === id)) {
        if (open.length !== 1) return open.length ? (await freshNumbers(env, cfg), `Việc nào xong?\n\n${await taskList(env, cfg, open.slice(0, 8))}`) : "Không có việc nào đang mở.";
        id = open[0].id;
      }
    }
    return `Xong: ${(await finishTask(env, id)).title}.`;
  }
  if ((m = /^doi\s+(?:viec\s+)?(\d+)\s+/.exec(n))) {
    const w = parseWhen(text.slice(m[0].length), Date.now(), cfg.tz);
    if (!w) return "Chưa hiểu giờ mới. Ví dụ: dời 4 9h mai.";
    const t = await moveTask(env, cfg, await taskByNumber(env, +m[1]), w.at);
    return `Đã dời "${t.title}" sang ${showTime(w.at, cfg.tz)}.${t.note}`;
  }
  // "tạo lịch 10h mai họp" makes a reminder (and a calendar event once Google is connected). "lịch mai có gì" stays a question.
  if ((arg = after(/^(?:(?:tao|dat|len|them|ghi)\s+(?:giup\s+)?(?:(?:toi|minh|anh|chi|em)\s+)?(?:lich|nhac|hen|viec|cong viec)(?:\s+(?:nhac|hen|viec))?|lich|hen)\s*[:\s]\s*/)) !== null && arg) {
    const w = parseWhen(arg, Date.now(), cfg.tz);
    const asks = /\?|\b(co gi|gi khong|khong|nao|the nao|bao nhieu)\s*$/.test(n);
    const kind = /^(tao|dat|len|them|ghi)?\s*(giup\s+)?((toi|minh|anh|chi|em)\s+)?(lich|hen)\s*(nhac)?/.exec(n)?.[0].includes("nhac") ? "remind" as const : /\b(lich|hen)\b/.test(n.slice(0, n.length - norm(arg).length)) ? "event" as const : undefined;
    if (w && w.rest && !asks && !/^(co|co gi|gi)$/.test(norm(w.rest))) return addTaskFromText(env, cfg, arg, { kind });
    if (/^lich (hom nay|nay)/.test(n)) return morningBrief(env, cfg, false);
  }
  // A question that merely starts with "việc" or "nhắc" is talk, not a new task.
  const question = /\?\s*$|\b(the nao|lam sao|ra sao|khi nao|bao gio|la gi|duoc khong|dung khong)\b/.test(n);
  if (!question && (arg = after(/^(nhac|them viec|viec)\s*(?:viec\s+)?(?:(?:toi|minh|anh|chi|em|giup)\s+)*[:\s]?\s*/)) !== null && arg) {
    const timed = !!parseWhen(arg, Date.now(), cfg.tz);
    return addTaskFromText(env, cfg, arg, { kind: /^nhac/.test(n) && timed ? "remind" : undefined });
  }

  if ((m = /^(duyet|bo qua|bo|1|3)(?:\s+(\d+))?$/.exec(n))) {
    const id = m[2] ? +m[2] : await latestPending(env);
    return m[1] === "duyet" || m[1] === "1" ? approve(env, cfg, id) : dismiss(env, id);
  }
  if ((m = /^sua(?:\s+(\d+))?\s*[:\s]\s*/.exec(n))) return edit(env, m[1] ? +m[1] : await latestPending(env), text.slice(m[0].length));
  if ((m = /^(dung|sai)\s+(\d+)$/.exec(n))) return decideLearning(env, +m[2], m[1] === "dung");
  if (/^(xem |cho xem )?(ban tin|tin sang|brief)( hom nay| sang nay| hom nay the nao)?$|^hom nay (co |lam )?(viec )?gi( khong)?( vay| the)?\??$/.test(n)) return morningBrief(env, cfg, false);

  if (!(await aiReady(env))) return `${cfg.me[0].toUpperCase()}${cfg.me.slice(1)} chưa hiểu câu này vì chưa có khoá Gemini.\n\n${HELP}`;
  const client = detectClient(await listClients(env), text);
  const { nodes } = await search(env, text, { clientId: client?.id ?? null }, 4);
  // Past error messages are left out, or the AI repeats a problem that is already solved.
  const talk = (await all(env, "SELECT role, text FROM chat WHERE role = 'owner' OR text NOT LIKE 'Gemini %' ORDER BY id DESC LIMIT 7")).reverse();
  const tasks = (await openTasks(env)).slice(0, 20), numbers = await numberTasks(env, cfg, tasks.map((t) => t.id));
  const got = await aiJson<{ reply?: string; do?: string; text?: string; id?: number; who?: string }>(env, cfg, {
    kind: "trò chuyện", system: await persona(env, cfg), max: 1500,
    prompt: `${nodes.length ? asData("ghi_chu", contextPack(nodes, 2000)) : ""}
${asData("viec_dang_mo", tasks.map((t, i) => taskLine(t, numbers[i], cfg.tz)).join("\n") || "(không có việc nào)")}
Thẻ <viec_dang_mo> là toàn bộ lịch và việc có thật. Hội thoại cũ không chứng minh một lịch đã được tạo. Không nói có lịch hay việc nào ngoài thẻ đó.
${asData("hoi_thoai_truoc", talk.map((t) => `${t.role === "owner" ? "Chủ nhân" : "JANET"}: ${clip(t.text, 300)}`).join("\n"))}
Bây giờ là ${showTime(Date.now(), cfg.tz)}.
Chủ nhân vừa nhắn: ${text}
Trả về JSON {"reply":"câu trả lời","do":"none|task|event|wait|note|done|move|delete","id":0,"text":"...","who":""}.
task: nhờ nhắc hoặc giao việc, text là "giờ + việc". event: cuộc hẹn, họp, sự kiện cần giữ giờ, text là "giờ + tên". wait: chờ người khác, who là người đó, text là "việc + giờ nhắc nếu có". note: nhờ ghi nhớ.
done, move, delete: chỉ khi chủ nhân nói rõ về một việc trong thẻ, id là số của việc đó; move thì text là giờ mới. Không chắc việc nào thì dùng "none" và hỏi lại.`,
  });
  const target = tasks[numbers.indexOf(Number(got.id))];
  if (got.do === "task" && got.text) return addTaskFromText(env, cfg, got.text);
  if (got.do === "event" && got.text) return addTaskFromText(env, cfg, got.text, { kind: "event" });
  if (got.do === "wait" && got.text) return addTaskFromText(env, cfg, got.text, { kind: "wait", waiting_on: got.who });
  if (got.do === "note" && got.text) return remember(env, cfg, got.text);
  if (got.do === "done" && target) return `Xong: ${(await finishTask(env, target.id)).title}. Nhắn "hoàn tác" nếu nhầm.`;
  if (got.do === "move" && target && got.text) {
    const w = parseWhen(got.text, Date.now(), cfg.tz);
    if (w) return `Đã dời "${target.title}" sang ${showTime(w.at, cfg.tz)}.${(await moveTask(env, cfg, target.id, w.at)).note} Nhắn "hoàn tác" nếu nhầm.`;
  }
  if (got.do === "delete" && target) {
    if (target.calendar_id) return askDelete(env, { event: target.calendar_id, title: target.title, task: target.id });
    return `Đã bỏ việc: ${(await finishTask(env, target.id, "dropped")).title}. Nhắn "hoàn tác" nếu nhầm.`;
  }
  return String(got.reply || "Chưa có câu trả lời.");
}

/** Stores both sides of the talk and turns errors into plain sentences. */
export async function converse(env: Env, cfg: Config, text: string, opts: { origin: string; zalo: boolean; msgId?: string }) {
  const input = clip(text, 4000);
  const ins = await run(env, "INSERT OR IGNORE INTO chat (msg_id, role, text, ts) VALUES (?, 'owner', ?, ?)", opts.msgId ?? null, redact(input), Date.now());
  if (!ins.meta.changes) return null; // Zalo delivered the same message twice
  let reply: string;
  try {
    reply = await handle(env, cfg, input, opts);
  } catch (e) {
    if (!(e instanceof AppError)) console.error("handle", (e as Error).message);
    reply = e instanceof AppError ? e.message : "Có lỗi khi xử lý. Thử lại giúp nhé.";
  }
  // Login links are never kept in history.
  await run(env, "INSERT INTO chat (role, text, ts) VALUES ('janet', ?, ?)", reply.includes("/login#") ? "Đã gửi link đăng nhập." : redact(reply), Date.now());
  return reply;
}
