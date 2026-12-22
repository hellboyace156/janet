import { DEFAULTS, type Config } from "../../shared/config.ts";
import { QUESTIONS } from "../../shared/questions.ts";
import { aiJson, all, AppError, asData, patchConfig, run, setSetting, type Env } from "../lib/core.ts";
import { clip, key, redact } from "../lib/text.ts";
import { validTz } from "../lib/time.ts";

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const pair = (v: string) => {
  const [a, b] = v.split("|").map((x) => x.trim());
  return a && b ? [a, b] : null;
};

type Answers = Record<string, string | string[]>;

/** Turns onboarding answers into settings with plain code. */
export function toConfig(a: Answers): Partial<Config> {
  const c: Partial<Config> = {};
  const s = (id: string) => (typeof a[id] === "string" ? (a[id] as string).trim() : "");
  const list = (id: string) => (Array.isArray(a[id]) ? (a[id] as string[]) : []);
  const p = pair(s("pronouns"));
  if (p) { c.me = clip(p[0], 20); c.you = clip(p[1], 20); }
  if (s("name")) c.owner = clip(s("name"), 40);
  else if (p) c.owner = c.you;
  if (s("locale") && validTz(s("locale"))) c.tz = s("locale");
  if (s("autonomy") === "0" || s("autonomy") === "1") c.autonomy = +s("autonomy") as 0 | 1;
  if (["short", "medium", "long"].includes(s("length"))) c.length = s("length") as Config["length"];
  if (["answer_first", "context_first"].includes(s("order"))) c.order = s("order") as Config["order"];
  if (["light", "normal", "firm"].includes(s("nudge"))) c.nudge = s("nudge") as Config["nudge"];
  const brief = pair(s("briefs")), quiet = pair(s("quiet"));
  if (brief && brief.every((x) => HM.test(x))) [c.morning, c.evening] = brief;
  if (quiet && quiet.every((x) => HM.test(x))) [c.quietFrom, c.quietTo] = quiet;
  if (a.never) {
    c.inference = !list("never").includes("Đoán về tôi");
    c.gmailLabels = !list("never").includes("Gắn nhãn mail");
  }
  if (s("words")) {
    const m: Record<string, string> = {};
    for (const line of s("words").split("\n")) {
      const [k, v] = line.split("=").map((x) => x?.trim());
      if (k && v) m[key(k)] = v;
    }
    c.shortcuts = m;
  }
  return c;
}

export async function saveAnswers(env: Env, answers: Answers) {
  const now = Date.now(), batch: D1PreparedStatement[] = [], clean: Answers = {};
  for (const q of QUESTIONS) {
    const raw = answers[q.id];
    if (raw === undefined || raw === null) continue;
    const value = Array.isArray(raw) ? raw.map((x) => clip(redact(String(x)), 120)).slice(0, 12) : clip(redact(String(raw)), 600).trim();
    clean[q.id] = value;
    const text = Array.isArray(value) ? value.join(", ") : value;
    batch.push(text
      ? env.DB.prepare("INSERT INTO facts (grp, key, value, layer, updated) VALUES (?, ?, ?, 'declared', ?) ON CONFLICT (key, layer) DO UPDATE SET value = excluded.value, status = 'active', updated = excluded.updated").bind(q.group, q.id, text, now)
      : env.DB.prepare("DELETE FROM facts WHERE key = ? AND layer = 'declared'").bind(q.id));
  }
  if (batch.length) await env.DB.batch(batch);
  const cfg = await patchConfig(env, toConfig(clean));
  await setSetting(env, "onboarded", String(now));
  return cfg;
}

/** Reads a profile written by another AI and pre-fills the form. Nothing is saved here; the owner reviews first. */
export async function importProfile(env: Env, cfg: Config, text: string): Promise<Answers> {
  if (text.trim().length < 40) throw new AppError("Đoạn dán quá ngắn để đọc.");
  const spec = QUESTIONS.map((q) => `- ${q.id} (${q.type === "many" ? "mảng" : "chuỗi"}): ${q.title}${q.options ? ` Chọn trong: ${q.options.map((o) => o.value).join(" ; ")}${q.custom ? " ; hoặc tự viết" : ""}` : ""}`).join("\n");
  const got = await aiJson<Record<string, unknown>>(env, cfg, {
    kind: "làm quen", smart: true,
    system: "Bạn trích thông tin thành JSON. Chỉ ghi điều có nói rõ trong dữ liệu. Không rõ thì bỏ khoá đó. Không ghi sức khoẻ, tài chính cá nhân, tôn giáo, chính trị, đời tư.",
    prompt: `${asData("ho_so", clip(text, 12000))}\n\nTrả về một JSON với các khoá sau, giá trị đúng kiểu và đúng lựa chọn:\n${spec}`,
  });
  const out: Answers = {};
  for (const q of QUESTIONS) {
    const v = got?.[q.id], ok = new Set(q.options?.map((o) => o.value));
    if (q.type === "many" && Array.isArray(v)) out[q.id] = v.map(String).filter((x) => ok.has(x));
    else if (typeof v === "string" || typeof v === "number") {
      const s = redact(String(v)).trim();
      if (s && !/^chưa rõ/i.test(s) && (q.type === "text" || ok.has(s) || q.custom)) out[q.id] = clip(s, 600);
    }
  }
  return out;
}

const LEN = { short: "Trả lời ngắn, tối đa khoảng 5 dòng.", medium: "Trả lời vừa phải, kèm lý do chính.", long: "Trả lời chi tiết, chia ý rõ." };

/** The base prompt, about 200 words, built by code so the whole profile is never resent. */
export async function persona(env: Env, cfg: Config): Promise<string> {
  const facts = await all(env, "SELECT key, value, layer FROM facts WHERE status = 'active' AND (layer = 'declared' OR ?) ORDER BY layer LIMIT 40", cfg.inference ? 1 : 0);
  const f = Object.fromEntries([...facts].reverse().map((x) => [x.key, x.value]));
  const rules = await all(env, "SELECT text FROM learnings WHERE status = 'approved' ORDER BY id DESC LIMIT 5");
  const direct = +(f.directness ?? 3);
  return clip([
    `Bạn là JANET, trợ lý công việc cá nhân của ${cfg.owner}. Xưng "${cfg.me}", gọi chủ nhân là "${cfg.you}". Dùng ${cfg.language}, văn bản thường, không Markdown.`,
    LEN[cfg.length], cfg.order === "answer_first" ? "Nói kết luận trước, giải thích sau." : "Nói bối cảnh trước, kết luận sau.",
    direct >= 4 ? "Khi chủ nhân sai hoặc có rủi ro thì nói thẳng." : "Khi chủ nhân sai hoặc có rủi ro thì vẫn phải nói, bằng giọng nhẹ nhàng.",
    f.job ? `Nghề: ${f.job}.` : "", f.serves ? `Làm việc với: ${f.serves}.` : "", f.goals ? `Mục tiêu: ${clip(f.goals, 200)}.` : "",
    f.annoy ? `Tránh: ${f.annoy}.` : "", f.private ? `Không đề cập: ${clip(f.private, 200)}.` : "", f.active_hours ? `Thói quen: ${f.active_hours}.` : "",
    rules.length ? `Quy tắc đã được duyệt: ${rules.map((r) => r.text).join(" ")}` : "",
    "Không bịa. Không biết thì nói chưa biết. Không bao giờ nói là đã gửi, xoá hay thanh toán: bạn không có quyền làm việc đó.",
  ].filter(Boolean).join(" "), 1600);
}

export const resetProfile = async (env: Env) => {
  await run(env, "DELETE FROM facts");
  const { owner, you, me, length, order, nudge, shortcuts } = DEFAULTS;
  await patchConfig(env, { owner, you, me, length, order, nudge, shortcuts });
};
