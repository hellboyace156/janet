// JANET does the work: writes drafts with the client's context, refines them, and turns a goal into dated tasks.
import type { Config } from "../../shared/config.ts";
import { WORK, type WorkKind } from "../../shared/work.ts";
import { ai, aiJson, all, AppError, asData, insert, logEvent, one, run, type Env, type Row } from "../lib/core.ts";
import { accountFor, createDoc, createDraft } from "../lib/google.ts";
import { clip, redact } from "../lib/text.ts";
import { local, showTime, toUtc } from "../lib/time.ts";
import { contextPack, detectClient, listClients, search } from "./brain.ts";
import { persona } from "./profile.ts";

export const getWork = async (env: Env, id: number) => {
  const w = await one(env, "SELECT w.*, c.name client FROM works w LEFT JOIN clients c ON c.id = w.client_id WHERE w.id = ?", id);
  if (!w) throw new AppError("Không có bản soạn này.", 404);
  return w;
};

async function clientOf(env: Env, id: number | null | undefined, text: string) {
  const clients = await listClients(env);
  return id ? clients.find((c) => c.id === id) ?? null : detectClient(clients, text);
}
/** Only this client's profile and notes, plus shared notes. Nothing from other clients. */
async function context(env: Env, client: Row | null, request: string) {
  const { nodes } = await search(env, request, { clientId: client?.id ?? null }, 5);
  const profile = client
    ? [`Khách: ${client.name}.`, client.tone && `Giọng điệu: ${client.tone}.`, client.avoid && `Từ cần tránh: ${client.avoid}.`, client.notes && `Ghi chú: ${clip(client.notes, 800)}`, client.quote_template && `Mẫu báo giá:\n${clip(client.quote_template, 2000)}`].filter(Boolean).join("\n")
    : "";
  return [profile && asData("ho_so_khach", profile), nodes.length && asData("ghi_chu", contextPack(nodes, 2500))].filter(Boolean).join("\n");
}
const LANG = { en: "tiếng Anh", vi: "tiếng Việt" } as const;
const system = async (env: Env, cfg: Config) => `${await persona(env, cfg)}
Lúc này ${cfg.me} đang soạn sản phẩm công việc: chỉ trả về nội dung sản phẩm, không lời dẫn, không giới hạn độ dài như khi trò chuyện. Thiếu giá, số liệu hay tên thì để [cần điền: ...], không tự nghĩ ra.`;

export interface WorkInput { kind?: string; request: string; client_id?: number | null; language?: string; quick?: boolean }
export async function makeWork(env: Env, cfg: Config, input: WorkInput) {
  const request = clip(redact(input.request ?? "").trim(), 8000);
  if (request.length < 4) throw new AppError("Ghi rõ cần soạn gì.");
  const kind = (Object.hasOwn(WORK, input.kind ?? "") ? input.kind : "free") as WorkKind;
  const lang = input.language === "en" ? "en" : input.language === "vi" ? "vi" : WORK[kind].lang;
  const client = await clientOf(env, input.client_id, request);
  const output = (await ai(env, cfg, {
    kind: "soạn việc", smart: !input.quick, slow: !input.quick, max: 6000, system: await system(env, cfg),
    prompt: `${await context(env, client, request)}
${WORK[kind].ask}
Viết bằng ${LANG[lang]}${input.quick ? " trừ khi yêu cầu ghi ngôn ngữ khác" : ""}.
Yêu cầu của chủ nhân: ${request}`,
  })).trim();
  const now = Date.now(), title = clip(request.replace(/\s+/g, " "), 90);
  const id = await insert(env, "INSERT INTO works (kind, title, client_id, request, output, created, updated) VALUES (?,?,?,?,?,?,?)", kind, title, client?.id ?? null, request, output, now, now);
  await logEvent(env, "work", id, { kind });
  return getWork(env, id);
}

export async function refineWork(env: Env, cfg: Config, id: number, instruction: string) {
  const w = await getWork(env, id), how = clip(redact(instruction).trim(), 1000);
  if (!how) throw new AppError("Ghi cần sửa gì.");
  const client = await clientOf(env, w.client_id, "");
  const output = (await ai(env, cfg, {
    kind: "soạn việc", smart: true, slow: true, max: 6000, system: await system(env, cfg),
    prompt: `${await context(env, client, w.request)}
${asData("ban_hien_tai", w.output)}
Sửa bản trên theo yêu cầu, giữ nguyên ngôn ngữ nếu không được dặn khác. Trả về toàn bộ bản đã sửa.
Yêu cầu sửa: ${how}`,
  })).trim();
  await run(env, "UPDATE works SET output = ?, link = '', updated = ? WHERE id = ?", output, Date.now(), id);
  return getWork(env, id);
}

export async function workToDoc(env: Env, id: number) {
  const w = await getWork(env, id), acc = await accountFor(env, "drive");
  if (!acc) throw new AppError("Đăng nhập Google và cho phép Drive trong Cài đặt trước.");
  const url = await createDoc(env, acc, `${w.client ? w.client + " - " : ""}${clip(w.title, 70)}`, w.output);
  await run(env, "UPDATE works SET link = ? WHERE id = ?", url, id);
  return url;
}

export async function workToDraft(env: Env, id: number, to: string) {
  const w = await getWork(env, id), acc = await accountFor(env, "gmail");
  if (!acc) throw new AppError("Đăng nhập Google trong Cài đặt trước.");
  const addr = to.trim();
  if (addr && !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(addr)) throw new AppError("Địa chỉ người nhận chưa đúng.");
  const m = /^\s*(?:subject|tiêu đề)\s*:\s*(.+)\n+/iu.exec(w.output);
  await createDraft(env, acc, { to: addr, subject: m ? m[1] : w.title, text: m ? w.output.slice(m[0].length) : w.output });
  return "Đã lưu vào Thư nháp của Gmail. Bạn xem lại rồi tự bấm gửi.";
}

/** Turns a goal into dated steps. Nothing is saved until the owner picks them. */
export async function planSteps(env: Env, cfg: Config, input: { request: string; client_id?: number | null }) {
  const request = clip(redact(input.request ?? "").trim(), 4000);
  if (request.length < 4) throw new AppError("Ghi mục tiêu cần chia việc.");
  const client = await clientOf(env, input.client_id, request), now = Date.now();
  const got = await aiJson<{ title?: string; when?: string }[]>(env, cfg, {
    kind: "chia việc", smart: true, slow: true, max: 3000, system: "Bạn chia một mục tiêu công việc thành các bước làm được. Chỉ trả về JSON.",
    prompt: `${await context(env, client, request)}
Hôm nay là ${local(now, cfg.tz).date}, ${showTime(now, cfg.tz)}.
Mục tiêu: ${request}
Trả về mảng 3 đến 8 bước theo thứ tự: [{"title":"việc ngắn, bắt đầu bằng động từ","when":"YYYY-MM-DD HH:mm"}]. Giờ phải ở phía trước, trong giờ làm việc, hợp với hạn chót nếu mục tiêu có nêu. Viết bằng ${cfg.language}.`,
  });
  const steps = (Array.isArray(got) ? got : []).slice(0, 8).flatMap((s) => {
    const title = clip(String(s?.title ?? "").trim(), 160), m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)/.exec(String(s?.when ?? ""));
    if (!title) return [];
    const at = m ? toUtc(+m[1], +m[2], +m[3], +m[4], +m[5], cfg.tz) : null;
    return [{ title, due: at && at > now ? at : null }];
  });
  if (!steps.length) throw new AppError("Chưa chia được. Nói rõ mục tiêu hơn giúp nhé.");
  return { steps, client_id: client?.id ?? null };
}

export const listWorks = async (env: Env, clientId: number | null, limit = 30) =>
  all(env, `SELECT w.id, w.kind, w.title, w.client_id, w.link, w.updated, c.name client FROM works w LEFT JOIN clients c ON c.id = w.client_id ${clientId ? "WHERE w.client_id = ?" : ""} ORDER BY w.updated DESC LIMIT ?`, ...(clientId ? [clientId, limit] : [limit]));

export const clientHub = async (env: Env, id: number) => {
  const client = (await listClients(env)).find((c) => c.id === id);
  if (!client) throw new AppError("Không có khách này.", 404);
  return {
    client,
    tasks: await all(env, "SELECT * FROM tasks WHERE client_id = ? AND status = 'open' ORDER BY due IS NULL, due LIMIT 30", id),
    works: await listWorks(env, id, 10),
    notes: await all(env, "SELECT id, title, summary, url FROM nodes WHERE client_id = ? AND valid_to IS NULL ORDER BY created DESC LIMIT 12", id),
    mails: (await all(env, "SELECT m.id, m.subject, m.from_name, m.date, m.thread_id, a.email account FROM mails m JOIN accounts a ON a.id = m.account_id WHERE m.client_id = ? ORDER BY m.date DESC LIMIT 8", id)),
  };
};
