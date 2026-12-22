import type { Config } from "../../shared/config.ts";
import { aiJson, aiReady, all, AppError, asData, getSetting, randomCode, run, sha, type Env } from "../lib/core.ts";
import { clip, key, norm, redact } from "../lib/text.ts";
import { DAY, local, MIN, parseWhen, showDate, showTime, toUtc } from "../lib/time.ts";
import { answer, contextPack, detectClient, forget, listClients, remember, search } from "./brain.ts";
import { persona } from "./profile.ts";
import { approve, dismiss, edit, latestPending } from "./proposals.ts";
import { decideLearning, morningBrief } from "./rhythm.ts";
import { accountFor, calendarEvents, driveSearch } from "../lib/google.ts";
import { makeWork } from "./work.ts";
import { addTaskFromText, finishTask, moveAllToTomorrow, moveTask, openTasks, taskLine } from "./tasks.ts";

export const HELP = `Làm giúp:
soạn mail xin lịch họp khách Nova · soạn 3 bài đăng về menu mới
tìm file báo giá

Các câu dùng ngay, không tốn AI:
nhắc 3h chiều mai gọi khách · tạo lịch 10h mai họp
việc · xong 4 · dời 4 9h mai · dời hết · bỏ việc 4
ghi nhớ: ... · hỏi: ... · quên 12
duyệt 7 · sửa 7: ... · bỏ 7
đúng 3 · sai 3
bản tin · đăng nhập`;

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

  if (/^(xem )?(viec|viec hom nay|danh sach viec|cac viec|con gi|con viec gi|lich)\??$/.test(n)) {
    const t = await openTasks(env);
    return t.length ? t.slice(0, 15).map((x) => taskLine(x, cfg.tz)).join("\n") : "Không có việc nào đang mở.";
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
    let events = "";
    const acc = await accountFor(env, "calendar");
    if (acc)
      try {
        const start = w && !w.hasTime ? local(w.at, cfg.tz) : local(Date.now(), cfg.tz);
        const from = w && !w.hasTime ? toUtc(start.y, start.m, start.d, 0, 0, cfg.tz) : Date.now();
        const list = await calendarEvents(env, acc, from, from + (w && !w.hasTime ? DAY : 7 * DAY));
        if (list.length) events = `\nTrên Google Calendar:\n${list.slice(0, 10).map((e) => `${e.start?.dateTime ? showTime(Date.parse(e.start.dateTime), cfg.tz) : e.start?.date} ${clip(redact(e.summary ?? "Bận"), 80)}`).join("\n")}`;
      } catch { events = "\nChưa đọc được Google Calendar."; }
    return (same.length ? `${head}${same.length} việc.\n${same.slice(0, 15).map((x) => taskLine(x, cfg.tz)).join("\n")}` : `${head}chưa có việc nào trong sổ của ${cfg.me}.`) + events;
  }
  if (/^doi (het|tat ca)$/.test(n)) {
    const c = await moveAllToTomorrow(env, cfg);
    return c ? `Đã dời ${c} việc sang 9:00 mai.` : "Không có việc nào cần dời.";
  }
  if ((m = /^bo viec\s+(\d+)$/.exec(n))) return `Đã bỏ việc: ${(await finishTask(env, +m[1], "dropped")).title}.`;
  if ((m = /^(xong|done)(?:\s+(?:viec\s+)?(\d+))?$/.exec(n))) {
    let id = m[2] ? +m[2] : Number(await getSetting(env, "last_task"));
    if (!m[2]) {
      const open = await openTasks(env);
      if (!open.some((t) => t.id === id)) {
        if (open.length !== 1) return open.length ? `Việc nào xong?\n${open.slice(0, 8).map((t) => taskLine(t, cfg.tz)).join("\n")}` : "Không có việc nào đang mở.";
        id = open[0].id;
      }
    }
    return `Xong: ${(await finishTask(env, id)).title}.`;
  }
  if ((m = /^doi\s+(?:viec\s+)?(\d+)\s+/.exec(n))) {
    const w = parseWhen(text.slice(m[0].length), Date.now(), cfg.tz);
    if (!w) return "Chưa hiểu giờ mới. Ví dụ: dời 4 9h mai.";
    const t = await moveTask(env, +m[1], w.at);
    return `Đã dời "${t.title}" sang ${showTime(w.at, cfg.tz)}.`;
  }
  // "tạo lịch 10h mai họp" makes a reminder (and a calendar event once Google is connected). "lịch mai có gì" stays a question.
  if ((arg = after(/^(?:(?:tao|dat|len|them|ghi)\s+(?:giup\s+)?(?:(?:toi|minh|anh|chi|em)\s+)?(?:lich|nhac|hen|viec|cong viec)(?:\s+(?:nhac|hen|viec))?|lich|hen)\s*[:\s]\s*/)) !== null && arg) {
    const w = parseWhen(arg, Date.now(), cfg.tz);
    const asks = /\?|\b(co gi|gi khong|khong|nao|the nao|bao nhieu)\s*$/.test(n);
    if (w && w.rest && !asks && !/^(co|co gi|gi)$/.test(norm(w.rest))) return addTaskFromText(env, cfg, arg, true);
    if (/^lich (hom nay|nay)/.test(n)) return morningBrief(env, cfg, false);
  }
  if ((arg = after(/^(nhac|them viec|viec)\s*(?:viec\s+)?(?:(?:toi|minh|anh|chi|em|giup)\s+)*[:\s]?\s*/)) !== null && arg) return addTaskFromText(env, cfg, arg);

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
  const tasks = (await openTasks(env)).slice(0, 8);
  const got = await aiJson<{ reply?: string; do?: string; text?: string }>(env, cfg, {
    kind: "trò chuyện", system: await persona(env, cfg), max: 1500,
    prompt: `${nodes.length ? asData("ghi_chu", contextPack(nodes, 2000)) : ""}
${asData("viec_dang_mo", tasks.map((t) => taskLine(t, cfg.tz)).join("\n") || "(không có việc nào)")}
Thẻ <viec_dang_mo> là toàn bộ lịch và việc có thật. Hội thoại cũ không chứng minh một lịch đã được tạo. Không nói có lịch hay việc nào ngoài thẻ đó.
${asData("hoi_thoai_truoc", talk.map((t) => `${t.role === "owner" ? "Chủ nhân" : "JANET"}: ${clip(t.text, 300)}`).join("\n"))}
Bây giờ là ${showTime(Date.now(), cfg.tz)}.
Chủ nhân vừa nhắn: ${text}
Trả về JSON {"reply":"câu trả lời","do":"none|task|note","text":"..."}. Chỉ dùng "task" khi chủ nhân nhờ nhắc hoặc giao việc: text là "giờ + việc", ví dụ "15h mai gọi khách". Chỉ dùng "note" khi chủ nhân nhờ ghi nhớ: text là nội dung. Còn lại dùng "none".`,
  });
  if (got.do === "task" && got.text) return addTaskFromText(env, cfg, got.text);
  if (got.do === "note" && got.text) return remember(env, cfg, got.text);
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
