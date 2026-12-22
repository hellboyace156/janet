import { all, AppError, getSecret, getSetting, setSecret, setSetting, one, run, type Env, type Row } from "./core.ts";
import { clip } from "./text.ts";

// gmail.modify covers reading, labels and drafts. drive.readonly finds files; drive.file writes only files JANET creates.
// JANET contains no code that sends, deletes or trashes anything.
const G = "https://www.googleapis.com/auth/";
const SCOPES = ["openid", "email", `${G}gmail.modify`, `${G}calendar.events`, `${G}drive.readonly`, `${G}drive.file`];
const NEEDS = { gmail: `${G}gmail.modify`, calendar: `${G}calendar.events`, drive: `${G}drive.file` } as const;
export type Service = keyof typeof NEEDS;
const cache = new Map<number, { token: string; until: number }>();
const oauthBase = (env: Env) => env.GOOGLE_OAUTH ?? "https://oauth2.googleapis.com";

export async function googleClient(env: Env) {
  const id = (await getSetting(env, "google_client_id")) ?? env.GOOGLE_CLIENT_ID ?? null;
  const secret = (await getSecret(env, "google_client_secret")) ?? env.GOOGLE_CLIENT_SECRET ?? null;
  return id && secret ? { id, secret } : null;
}

/** Reads the file Google offers for download after creating the OAuth client, so nothing is copied by hand. */
export async function saveClientFile(env: Env, origin: string, text: string) {
  let j: Row;
  try { j = JSON.parse(text); } catch { throw new AppError("Đây không phải file JSON tải từ Google."); }
  if (j.installed) throw new AppError("File này là loại Desktop. Tạo lại OAuth Client loại Web application rồi tải file mới.");
  const w = j.web;
  if (!w?.client_id || !w?.client_secret) throw new AppError("File không có Client ID và Client Secret. Tải lại đúng file của OAuth Client.");
  if (!(w.redirect_uris ?? []).includes(`${origin}/oauth/google`)) throw new AppError(`OAuth Client chưa có địa chỉ chuyển hướng ${origin}/oauth/google. Thêm vào trong Google Cloud rồi tải lại file.`);
  await setSetting(env, "google_client_id", String(w.client_id));
  await setSecret(env, "google_client_secret", String(w.client_secret));
}

export async function authUrl(env: Env, origin: string, state: string) {
  const c = await googleClient(env);
  if (!c) throw new AppError("Chưa chuẩn bị đăng nhập Google. Làm bước một lần trong Cài đặt.");
  return "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: c.id, redirect_uri: `${origin}/oauth/google`, response_type: "code", scope: SCOPES.join(" "), access_type: "offline", prompt: "consent select_account", state });
}

async function tokenCall(env: Env, body: Record<string, string>): Promise<Row> {
  const c = await googleClient(env);
  const res = await fetch(`${oauthBase(env)}/token`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ client_id: c?.id ?? "", client_secret: c?.secret ?? "", ...body }),
  });
  const data = (await res.json().catch(() => ({}))) as Row;
  if (!res.ok)
    throw new AppError(data.error === "invalid_grant" ? "Google đã hết hạn kết nối. Đăng nhập lại; nếu cứ 7 ngày lại hết thì chuyển ứng dụng Google sang In production." : `Google từ chối: ${clip(String(data.error_description ?? data.error ?? res.status), 160)}`, 502);
  return data;
}

export async function connect(env: Env, origin: string, code: string) {
  const t = await tokenCall(env, { grant_type: "authorization_code", code, redirect_uri: `${origin}/oauth/google` });
  if (!t.refresh_token) throw new AppError("Google không trả về quyền truy cập lâu dài. Đăng nhập lại.");
  if (!String(t.scope ?? "").includes("gmail.modify")) throw new AppError("Bạn chưa đánh dấu quyền Gmail ở màn hình của Google.");
  const api = env.GOOGLE_API ?? "https://gmail.googleapis.com";
  const me = (await (await fetch(`${api}/gmail/v1/users/me/profile`, { headers: { authorization: `Bearer ${t.access_token}` } })).json()) as Row;
  if (!me.emailAddress) throw new AppError("Không đọc được địa chỉ mail. Kiểm tra Gmail API đã bật trong Google Cloud chưa.", 502);
  await run(env, "INSERT INTO accounts (email, history_id, created) VALUES (?, ?, ?) ON CONFLICT (email) DO UPDATE SET error = NULL, enabled = 1", me.emailAddress, String(me.historyId), Date.now());
  const acc = (await one(env, "SELECT id FROM accounts WHERE email = ?", me.emailAddress))!;
  await setSecret(env, `google:${acc.id}`, t.refresh_token);
  await setSetting(env, `google_scopes:${acc.id}`, String(t.scope));
  cache.set(acc.id, { token: t.access_token, until: Date.now() + 50 * 60_000 });
  return { id: acc.id as number, email: me.emailAddress as string };
}

/** What each connected account was allowed to do. Accounts linked before scopes were recorded had mail and calendar. */
export async function googleAccounts(env: Env) {
  const rows = await all(env, "SELECT a.id, a.email, a.enabled, a.error, s.value scopes FROM accounts a LEFT JOIN settings s ON s.key = 'google_scopes:' || a.id ORDER BY a.id");
  return rows.map((r) => {
    const has = (k: Service) => (r.scopes ? String(r.scopes).split(" ").includes(NEEDS[k]) : k !== "drive");
    return { id: r.id as number, email: r.email as string, enabled: !!r.enabled, error: r.error as string | null, gmail: has("gmail"), calendar: has("calendar"), drive: has("drive") };
  });
}
export const accountFor = async (env: Env, need: Service) => (await googleAccounts(env)).find((a) => a.enabled && a[need])?.id ?? null;

async function access(env: Env, id: number) {
  const hit = cache.get(id);
  if (hit && hit.until > Date.now()) return hit.token;
  const refresh = await getSecret(env, `google:${id}`);
  if (!refresh) throw new AppError("Tài khoản mail này chưa được kết nối.");
  const t = await tokenCall(env, { grant_type: "refresh_token", refresh_token: refresh });
  cache.set(id, { token: t.access_token, until: Date.now() + (Number(t.expires_in ?? 3600) - 120) * 1000 });
  return t.access_token as string;
}

export class GoogleError extends AppError {}

export async function google(env: Env, account: number, path: string, body?: unknown): Promise<Row> {
  const base = env.GOOGLE_API ?? (path.startsWith("/gmail") ? "https://gmail.googleapis.com" : "https://www.googleapis.com");
  const res = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST", signal: AbortSignal.timeout(20000),
    headers: { authorization: `Bearer ${await access(env, account)}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) cache.delete(account);
  const data = (await res.json().catch(() => ({}))) as Row;
  if (!res.ok) throw new GoogleError(`Google lỗi ${res.status}: ${clip(String(data.error?.message ?? ""), 160)}`, res.status);
  return data;
}

export const header = (m: Row, name: string): string => (m.payload?.headers ?? []).find((h: Row) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

export function address(v: string) {
  const m = /^\s*"?(.*?)"?\s*<([^<>\s]+@[^<>\s]+)>\s*$/.exec(v);
  const addr = (m ? m[2] : (/[^\s<>,;]+@[^\s<>,;]+/.exec(v)?.[0] ?? "")).toLowerCase();
  return { addr, name: clip((m ? m[1] : "") || addr, 80), domain: addr.split("@")[1] ?? "" };
}

const decode = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
export function bodyText(m: Row, cap = 8000): string {
  const find = (p: Row, type: string): string | null => {
    if (p?.mimeType === type && p.body?.data) return p.body.data;
    for (const x of p?.parts ?? []) {
      const r = find(x, type);
      if (r) return r;
    }
    return null;
  };
  const plain = find(m.payload, "text/plain");
  if (plain) return clip(decode(plain.slice(0, 40000 - (40000 % 4))), cap);
  const html = find(m.payload, "text/html");
  if (!html) return m.snippet ?? "";
  return clip(decode(html.slice(0, 80000)).replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim(), cap);
}

const b64 = (s: string) => {
  let bin = "";
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin);
};
const line = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** Saves a draft reply inside the original thread. It stays in Drafts until the owner sends it. */
export async function createDraft(env: Env, account: number, d: { to: string; subject: string; text: string; threadId?: string; messageId?: string }) {
  const mime = [
    ...(d.to ? [`To: ${line(d.to)}`] : []), `Subject: =?UTF-8?B?${b64(line(d.subject))}?=`,
    ...(d.messageId ? [`In-Reply-To: ${line(d.messageId)}`, `References: ${line(d.messageId)}`] : []),
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
    b64(d.text).replace(/.{76}/g, "$&\r\n"),
  ].join("\r\n");
  const raw = btoa(mime).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return google(env, account, "/gmail/v1/users/me/drafts", { message: { raw, ...(d.threadId ? { threadId: d.threadId } : {}) } });
}

export async function addCalendar(env: Env, account: number, tz: string, title: string, at: number, big: boolean) {
  const minutes = big ? [1440, 120] : [60];
  return google(env, account, "/calendar/v3/calendars/primary/events", {
    summary: title, start: { dateTime: new Date(at).toISOString(), timeZone: tz }, end: { dateTime: new Date(at + 30 * 60_000).toISOString(), timeZone: tz },
    reminders: { useDefault: false, overrides: minutes.map((m) => ({ method: "popup", minutes: m })) },
  });
}
export const calendarEvents = async (env: Env, account: number, from: number, to: number) =>
  ((await google(env, account, `/calendar/v3/calendars/primary/events?${new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "20" })}`)).items ?? []) as Row[];

/** Creates a Google Doc from plain text. Needs only access to files JANET makes itself. */
export async function createDoc(env: Env, account: number, name: string, text: string): Promise<string> {
  const edge = "janet" + crypto.randomUUID().replace(/-/g, "");
  const body = [`--${edge}`, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify({ name: line(name), mimeType: "application/vnd.google-apps.document" }), `--${edge}`, "Content-Type: text/plain; charset=UTF-8", "", text, `--${edge}--`, ""].join("\r\n");
  const res = await fetch(`${env.GOOGLE_API ?? "https://www.googleapis.com"}/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink`, {
    method: "POST", signal: AbortSignal.timeout(20000), headers: { authorization: `Bearer ${await access(env, account)}`, "content-type": `multipart/related; boundary=${edge}` }, body,
  });
  const data = (await res.json().catch(() => ({}))) as Row;
  if (!res.ok || !data.id) throw new GoogleError(`Google lỗi ${res.status}: ${clip(String(data.error?.message ?? ""), 160)}`, 502);
  return data.webViewLink ?? `https://docs.google.com/document/d/${data.id}/edit`;
}

export async function driveSearch(env: Env, account: number, query: string) {
  const q = query.replace(/[\\']/g, " ").trim().slice(0, 100);
  if (!q) return [] as Row[];
  const params = new URLSearchParams({ q: `(name contains '${q}' or fullText contains '${q}') and trashed = false`, pageSize: "8", fields: "files(id,name,mimeType,webViewLink,modifiedTime)", supportsAllDrives: "true", includeItemsFromAllDrives: "true" });
  return ((await google(env, account, `/drive/v3/files?${params}`)).files ?? []) as Row[];
}
