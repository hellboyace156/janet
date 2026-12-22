import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { CATEGORIES, type Config } from "../shared/config.ts";
import pkg from "../version.json";
import { ai, all, AppError, getConfig, getSecret, getSetting, insert, logEvent, one, patchConfig, randomCode, run, sameText, sendZalo, setSecret, setSetting, sha, zalo, type Env, type Row } from "./lib/core.ts";
import { accountFor, addCalendar, authUrl, calendarEvents, connect, driveSearch, googleAccounts, googleClient, pairBridge, saveClientFile, updateCalendar } from "./lib/google.ts";
import { clip, json, key, redact } from "./lib/text.ts";
import { DAY, HOUR, local, MIN, validTz } from "./lib/time.ts";
import { forget, linkNodes, listClients, saveNode, search } from "./features/brain.ts";
import { converse } from "./features/chat.ts";
import { recategorize, removeAccount, startDiscovery } from "./features/mail.ts";
import { importProfile, resetProfile, saveAnswers } from "./features/profile.ts";
import { approve, dismiss, edit } from "./features/proposals.ts";
import { decideLearning, tick } from "./features/rhythm.ts";
import { addTask, addTaskFromText, endOfDay, finishTask, KINDS, moveTask, openTasks, removeEvent, toCalendar, undo, updateTask, type Kind } from "./features/tasks.ts";
import { clientHub, getWork, listWorks, makeWork, planSteps, refineWork, workToDoc, workToDraft } from "./features/work.ts";

type C = Context<{ Bindings: Env }>;
const app = new Hono<{ Bindings: Env }>();
const COOKIE = "janet";

app.onError((e, c) => {
  if (e instanceof AppError) return c.json({ error: e.message }, e.status as 400);
  console.error(e.message);
  return c.json({ error: "Có lỗi phía máy chủ." }, 500);
});

const body = async (c: C): Promise<Row> => {
  const v = await c.req.json().catch(() => null);
  if (!v || typeof v !== "object") throw new AppError("Dữ liệu gửi lên không hợp lệ.");
  return v;
};
const id = (c: C) => {
  const n = Number(c.req.param("id"));
  if (!Number.isInteger(n) || n < 1) throw new AppError("Mã không hợp lệ.");
  return n;
};
const origin = (c: C) => new URL(c.req.url).origin;

async function startSession(c: C) {
  const token = randomCode(40);
  await run(c.env, "INSERT INTO sessions (hash, expires, created, ua) VALUES (?, ?, ?, ?)", await sha(token), Date.now() + 30 * DAY, Date.now(), clip(c.req.header("user-agent") ?? "", 160));
  setCookie(c, COOKIE, token, { httpOnly: true, secure: origin(c).startsWith("https"), sameSite: "Lax", path: "/", maxAge: 30 * 86400 });
}
const session = async (c: C) => {
  const token = getCookie(c, COOKIE);
  return token ? await one(c.env, "SELECT hash FROM sessions WHERE hash = ? AND expires > ?", await sha(token), Date.now()) : null;
};

/** Small counter kept in settings; stops guessing at /setup and /login. */
async function limit(env: Env, name: string, max: number) {
  const row = json<{ n: number; until: number }>(await getSetting(env, `limit:${name}`), { n: 0, until: 0 });
  const now = Date.now(), cur = row.until > now ? row : { n: 0, until: now + HOUR };
  if (cur.n >= max) throw new AppError("Thử sai quá nhiều lần. Đợi một giờ rồi thử lại.", 429);
  return { fail: () => setSetting(env, `limit:${name}`, JSON.stringify({ n: cur.n + 1, until: cur.until })) };
}

/** Open only while the current SETUP_CODE has never been used. Changing it in Cloudflare reopens setup. */
async function setupOpen(env: Env) {
  if (!env.SETUP_CODE || env.SETUP_CODE.length < 12) return false;
  return (await getSetting(env, "setup_used")) !== (await sha("setup:" + env.SETUP_CODE));
}

/** Says which secret is missing or too short, never how long it is. */
const codeIssues = (env: Env) =>
  ([["SETUP_CODE", 12], ["APP_KEY", 24]] as const).flatMap(([name, min]) => {
    const v = env[name];
    return !v ? [{ name, min, why: "missing" }] : v.length < min ? [{ name, min, why: "short" }] : [];
  });

// ---- open routes
app.get("/api/state", async (c) => {
  const [open, me] = await Promise.all([setupOpen(c.env), session(c)]);
  const base = { version: pkg.version, setupOpen: open, configured: !!(await getSetting(c.env, "setup_used")), codeIssues: codeIssues(c.env), signedIn: !!me };
  if (!me) return c.json(base);
  const cfg = await getConfig(c.env);
  return c.json({ ...base, onboarded: !!(await getSetting(c.env, "onboarded")), paired: !!(await getSetting(c.env, "zalo_chat")), config: cfg });
});

async function useZalo(env: Env, token: string, host: string) {
  const bot = await zalo(env, "getMe", {}, token);
  const secret = randomCode(40);
  // Saved before Zalo is told, so the first call already verifies.
  await setSetting(env, "hook_hash", await sha(secret));
  await setSecret(env, "zalo", token);
  await zalo(env, "setWebhook", { url: `${host}/hook/zalo`, secret_token: secret }, token);
  const code = randomCode(6);
  await setSetting(env, "pair_code", JSON.stringify({ code, until: Date.now() + DAY }));
  await run(env, "DELETE FROM settings WHERE key = 'zalo_chat'");
  return { bot: bot.account_name ?? bot.display_name ?? "bot", code };
}

app.post("/api/setup", async (c) => {
  if (!(await setupOpen(c.env))) throw new AppError("Trang cài đặt đã khoá.", 403);
  const b = await body(c), guard = await limit(c.env, "setup", 8);
  if (!(await sameText(String(b.code ?? ""), c.env.SETUP_CODE!))) {
    await guard.fail();
    throw new AppError("Mã cài đặt không đúng.", 403);
  }
  if (b.gemini) {
    await setSecret(c.env, "gemini", String(b.gemini).trim());
    try {
      await ai(c.env, await getConfig(c.env), { kind: "kiểm tra", system: "Trả lời đúng một từ.", prompt: "Trả lời: ok" });
    } catch (e) {
      await run(c.env, "DELETE FROM secrets WHERE key = 'gemini'");
      throw new AppError(`Khoá Gemini chưa dùng được. ${(e as Error).message}`);
    }
  }
  const z = b.zalo ? await useZalo(c.env, String(b.zalo).trim(), origin(c)) : null;
  // Locks the page. Two installs racing for the same code: only one wins.
  const mark = await sha("setup:" + c.env.SETUP_CODE);
  const lock = await run(c.env, "INSERT INTO settings (key, value) VALUES ('setup_used', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value <> excluded.value", mark);
  if (!lock.meta.changes) throw new AppError("Trang cài đặt đã khoá.", 403);
  await run(c.env, "DELETE FROM sessions");
  await startSession(c);
  await logEvent(c.env, "setup", null);
  return c.json({ ok: true, zalo: z });
});

app.post("/api/login", async (c) => {
  const guard = await limit(c.env, "login", 30), code = String((await body(c)).code ?? "").trim();
  const hit = await run(c.env, "DELETE FROM login_codes WHERE hash = ? AND expires > ?", await sha(code), Date.now());
  if (!hit.meta.changes) {
    await guard.fail();
    throw new AppError("Link đã dùng hoặc hết hạn. Nhắn \"đăng nhập\" cho JANET để lấy link mới.", 403);
  }
  await startSession(c);
  await logEvent(c.env, "login", null);
  return c.json({ ok: true });
});

app.post("/hook/zalo", async (c) => {
  const want = await getSetting(c.env, "hook_hash"), got = c.req.header("x-bot-api-secret-token") ?? "";
  if (!want || (await sha(got)) !== want) return c.text("no", 403);
  const b = (await c.req.json().catch(() => null)) as Row | null;
  const ev = b?.result ?? b, msg = ev?.message;
  if (!msg?.chat?.id || msg.from?.is_bot) return c.text("ok");
  const env = c.env, host = origin(c), chat = String(msg.chat.id);
  c.executionCtx.waitUntil((async () => {
    const owner = await getSetting(env, "zalo_chat"), text = String(msg.text ?? "");
    if (!owner) {
      const p = json<{ code: string; until: number } | null>(await getSetting(env, "pair_code"), null);
      if (!p || p.until < Date.now() || msg.chat.chat_type === "GROUP" || !key(text).split(" ").includes(p.code)) return;
      await setSetting(env, "zalo_chat", chat);
      await run(env, "DELETE FROM settings WHERE key = 'pair_code'");
      await sendZalo(env, 'Đã kết nối. JANET chỉ trả lời riêng bạn. Nhắn "trợ giúp" để xem các câu lệnh.');
      return;
    }
    if (chat !== owner) return; // strangers get silence
    if (ev.event_name !== "message.text.received" || !text) return void (await sendZalo(env, "Hiện JANET mới đọc được tin chữ."));
    const reply = await converse(env, await getConfig(env), text, { origin: host, zalo: true, msgId: String(msg.message_id ?? randomCode(12)) });
    if (reply) await sendZalo(env, reply);
  })().catch((e) => console.error("zalo", (e as Error).message)));
  return c.text("ok");
});

// ---- everything below needs a session; writes also need a header that other sites cannot send
app.use("/api/*", async (c, next) => {
  if (!(await session(c))) throw new AppError("Bạn cần đăng nhập.", 401);
  if (c.req.method !== "GET" && c.req.header("x-janet") !== "1") throw new AppError("Yêu cầu bị chặn.", 403);
  await next();
  c.header("cache-control", "no-store");
});

app.post("/api/logout", async (c) => {
  await run(c.env, "DELETE FROM sessions WHERE hash = ?", await sha(getCookie(c, COOKIE)!));
  deleteCookie(c, COOKIE, { path: "/" });
  return c.json({ ok: true });
});
app.post("/api/logout-all", async (c) => {
  await run(c.env, "DELETE FROM sessions");
  return c.json({ ok: true });
});

app.get("/api/today", async (c) => {
  const now = Date.now();
  const [tasks, proposals, learnings, renewals, mails, chat] = [
    await openTasks(c.env),
    await all(c.env, "SELECT p.*, c.name client FROM proposals p LEFT JOIN clients c ON c.id = p.client_id WHERE p.status = 'pending' OR (p.status = 'approved' AND p.decided > ?) ORDER BY p.status = 'approved', p.priority, p.id DESC LIMIT 40", now - DAY),
    await all(c.env, "SELECT * FROM learnings WHERE status = 'pending' ORDER BY id DESC LIMIT 5"),
    await all(c.env, "SELECT r.*, c.name client FROM renewals r LEFT JOIN clients c ON c.id = r.client_id WHERE r.status = 'open' AND r.due < ? ORDER BY r.due LIMIT 6", now + 14 * DAY),
    await all(c.env, "SELECT category, COUNT(*) n FROM mails WHERE date > ? GROUP BY category", now - DAY),
    await all(c.env, "SELECT id, role, text, ts FROM chat ORDER BY id DESC LIMIT 30"),
  ];
  return c.json({ tasks, proposals, learnings, renewals, mails, chat: chat.reverse() });
});
app.post("/api/chat", async (c) => {
  const text = String((await body(c)).text ?? "").trim();
  if (!text) throw new AppError("Tin nhắn đang trống.");
  return c.json({ reply: await converse(c.env, await getConfig(c.env), text, { origin: origin(c), zalo: false }) });
});

app.post("/api/tasks", async (c) => {
  const b = await body(c);
  const kind = KINDS.includes(b.kind) ? (b.kind as Kind) : undefined;
  return c.json({ message: await addTaskFromText(c.env, await getConfig(c.env), String(b.text ?? ""), { kind, waiting_on: kind === "wait" ? String(b.waiting_on ?? "") : undefined }) });
});
// Steps the owner ticked after "chia việc". Capped so one request stays inside the free plan.
app.post("/api/tasks-bulk", async (c) => {
  const b = await body(c), cfg = await getConfig(c.env), now = Date.now();
  const client = b.client_id ? (await one(c.env, "SELECT id FROM clients WHERE id = ?", Number(b.client_id)))?.id ?? null : null;
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 8);
  if (!items.length) throw new AppError("Chọn ít nhất một việc.");
  let n = 0, cal = 0;
  for (const i of items) {
    const due = Number.isFinite(i?.due) && i.due > now ? Number(i.due) : null, title = String(i?.title ?? "").trim();
    if (!title) continue;
    const task = await addTask(c.env, { title, due, client_id: client, source: "plan", goal: String(b.goal ?? "") || null });
    n++;
    if (due && b.calendar === true && (await toCalendar(c.env, cfg, task, title, due, false)).includes("Đã thêm")) cal++;
  }
  return c.json({ message: `Đã thêm ${n} việc${cal ? `, ${cal} việc vào Google Calendar` : ""}.` });
});

// ---- work: JANET writes, the owner reviews
const optional = (v: unknown) => (v ? Number(v) || null : null);
app.get("/api/works", async (c) => c.json(await listWorks(c.env, optional(c.req.query("client")))));
app.get("/api/works/:id", async (c) => c.json(await getWork(c.env, id(c))));
app.post("/api/works", async (c) => {
  const b = await body(c);
  return c.json(await makeWork(c.env, await getConfig(c.env), { kind: String(b.kind ?? ""), request: String(b.request ?? ""), client_id: optional(b.client_id), language: String(b.language ?? "") }));
});
app.post("/api/plan", async (c) => {
  const b = await body(c);
  return c.json(await planSteps(c.env, await getConfig(c.env), { request: String(b.request ?? ""), client_id: optional(b.client_id) }));
});
app.post("/api/works/:id", async (c) => {
  const b = await body(c), n = id(c);
  if (b.action === "refine") return c.json(await refineWork(c.env, await getConfig(c.env), n, String(b.instruction ?? "")));
  if (b.action === "save") {
    await getWork(c.env, n);
    await run(c.env, "UPDATE works SET output = ?, updated = ? WHERE id = ?", clip(String(b.output ?? ""), 30000), Date.now(), n);
    return c.json({ message: "Đã lưu." });
  }
  if (b.action === "doc") return c.json({ url: await workToDoc(c.env, n), message: "Đã tạo Google Doc." });
  if (b.action === "draft") return c.json({ message: await workToDraft(c.env, n, String(b.to ?? "")) });
  throw new AppError("Thao tác không hợp lệ.");
});
app.delete("/api/works/:id", async (c) => {
  await run(c.env, "DELETE FROM works WHERE id = ?", id(c));
  return c.json({ ok: true });
});
app.get("/api/clients/:id/hub", async (c) => c.json(await clientHub(c.env, id(c))));
app.get("/api/drive", async (c) => {
  const acc = await accountFor(c.env, "drive");
  if (!acc) throw new AppError("Đăng nhập Google và cho phép Drive trong Cài đặt trước.");
  return c.json(await driveSearch(c.env, acc, c.req.query("q") ?? ""));
});
app.get("/api/agenda", async (c) => {
  const acc = await accountFor(c.env, "calendar");
  if (!acc) return c.json({ connected: false, events: [] });
  const cfg = await getConfig(c.env), days = Math.min(14, Math.max(1, Number(c.req.query("days")) || 1));
  try {
    const l = local(Date.now(), cfg.tz), from = endOfDay(cfg.tz) - DAY;
    const events = await calendarEvents(c.env, acc, from, endOfDay(cfg.tz) + (days - 1) * DAY);
    return c.json({ connected: true, today: l.date, events: events.map((e) => ({ id: e.id, title: e.summary ?? "Bận", start: e.start?.dateTime ?? e.start?.date, end: e.end?.dateTime ?? e.end?.date, allDay: !e.start?.dateTime })) });
  } catch (e) {
    return c.json({ connected: true, events: [], error: (e as Error).message });
  }
});
// Events made on the web. The browser asks before it calls delete.
app.post("/api/events", async (c) => {
  const b = await body(c), cfg = await getConfig(c.env), acc = await accountFor(c.env, "calendar");
  if (!acc) throw new AppError("Nối Google trong Cài đặt trước.");
  const title = clip(redact(String(b.title ?? "")).trim(), 200), at = Number(b.start), end = Number(b.end);
  if (b.action === "delete") {
    await removeEvent(c.env, String(b.id));
    return c.json({ message: "Đã xoá lịch." });
  }
  if (!title || !Number.isFinite(at)) throw new AppError("Lịch cần có tên và giờ.");
  if (b.id) {
    // A linked task moves with its event, so its reminders follow the new time.
    const linked = await one(c.env, "SELECT id, due, title FROM tasks WHERE calendar_id = ? AND status = 'open'", String(b.id));
    if (linked && (linked.due !== at || linked.title !== title)) await updateTask(c.env, cfg, linked.id, { title, ...(linked.due !== at ? { due: at } : {}) });
    await updateCalendar(c.env, acc, cfg.tz, String(b.id), { title, at, ...(end > at ? { end } : {}) });
    return c.json({ message: "Đã sửa lịch." });
  }
  await addCalendar(c.env, acc, cfg.tz, title, at, false, end > at ? Math.round((end - at) / MIN) : 60);
  return c.json({ message: "Đã tạo lịch." });
});
app.post("/api/bridge", async (c) => {
  const r = await pairBridge(c.env, String((await body(c)).url ?? ""));
  return c.json({ message: `Đã nối ${r.email}.` });
});
app.post("/api/undo", async (c) => c.json({ message: await undo(c.env, await getConfig(c.env)) }));

app.get("/api/google", async (c) => c.json({ ready: !!(await googleClient(c.env).catch(() => null)), redirect: `${origin(c)}/oauth/google`, accounts: await googleAccounts(c.env) }));
app.post("/api/tasks/:id", async (c) => {
  const b = await body(c), n = id(c), cfg = await getConfig(c.env);
  if (b.action === "done" || b.action === "dropped") {
    const t = await finishTask(c.env, n, b.action);
    if (b.removeEvent === true && t.calendar_id) await removeEvent(c.env, t.calendar_id);
    return c.json({ ok: true });
  }
  if (b.action === "move" && Number.isFinite(b.due)) return c.json({ message: `Đã dời.${(await moveTask(c.env, cfg, n, b.due)).note}` });
  if (b.action === "update") {
    const p: Row = {};
    if (typeof b.title === "string") p.title = b.title;
    if (b.due === null || Number.isFinite(b.due)) p.due = b.due;
    if (KINDS.includes(b.kind)) p.kind = b.kind;
    if (typeof b.big === "boolean") p.big = b.big;
    if ("client_id" in b) p.client_id = Number(b.client_id) || null;
    for (const k of ["waiting_on", "notes"]) if (typeof b[k] === "string") p[k] = b[k];
    return c.json({ message: `Đã lưu.${await updateTask(c.env, cfg, n, p)}` });
  }
  throw new AppError("Thao tác không hợp lệ.");
});
app.post("/api/proposals/:id", async (c) => {
  const b = await body(c), cfg = await getConfig(c.env);
  if (b.action === "approve") return c.json({ message: await approve(c.env, cfg, id(c)) });
  if (b.action === "dismiss") return c.json({ message: await dismiss(c.env, id(c)) });
  if (b.action === "edit") return c.json({ message: await edit(c.env, id(c), String(b.text ?? "")) });
  throw new AppError("Thao tác không hợp lệ.");
});
app.post("/api/learnings/:id", async (c) => c.json({ message: await decideLearning(c.env, id(c), (await body(c)).yes === true) }));

// ---- onboarding and profile
app.get("/api/profile", async (c) => c.json({ facts: await all(c.env, "SELECT * FROM facts ORDER BY grp, id"), learnings: await all(c.env, "SELECT * FROM learnings ORDER BY id DESC LIMIT 50") }));
app.post("/api/onboarding", async (c) => c.json({ config: await saveAnswers(c.env, (await body(c)).answers ?? {}) }));
app.post("/api/onboarding/import", async (c) => c.json({ answers: await importProfile(c.env, await getConfig(c.env), String((await body(c)).text ?? "")) }));
app.post("/api/facts/:id", async (c) => {
  const b = await body(c), value = clip(redact(String(b.value ?? "")).trim(), 600);
  if (b.remove) {
    const f = await one(c.env, "SELECT * FROM facts WHERE id = ?", id(c));
    // A removed guess is remembered as refused so it is not guessed again.
    if (f?.layer === "inferred") await run(c.env, "UPDATE facts SET status = 'rejected', value = '' WHERE id = ?", f.id);
    else await run(c.env, "DELETE FROM facts WHERE id = ?", id(c));
  } else {
    if (!value) throw new AppError("Nội dung đang trống.");
    await run(c.env, "UPDATE facts SET value = ?, updated = ? WHERE id = ?", value, Date.now(), id(c));
  }
  return c.json({ ok: true });
});
app.post("/api/learnings/:id/remove", async (c) => {
  await run(c.env, "UPDATE learnings SET status = 'rejected' WHERE id = ?", id(c));
  return c.json({ ok: true });
});
app.post("/api/profile/reset", async (c) => {
  await resetProfile(c.env);
  return c.json({ ok: true });
});

// ---- clients
app.get("/api/clients", async (c) => c.json(await listClients(c.env)));
app.post("/api/clients", async (c) => {
  const b = await body(c), name = clip(String(b.name ?? "").trim(), 80);
  if (!name) throw new AppError("Khách cần có tên.");
  const list = (v: unknown) => JSON.stringify((Array.isArray(v) ? v : []).map((x) => clip(String(x).trim(), 80)).filter(Boolean).slice(0, 20));
  const domains = list((Array.isArray(b.domains) ? b.domains : []).map((d: string) => String(d).toLowerCase().replace(/^.*@|^https?:\/\/(www\.)?|\/.*$/g, "")));
  const text = (k: string, n: number) => clip(redact(String(b[k] ?? "")), n);
  const url = String(b.quote_url ?? "").trim();
  if (url && !/^https:\/\//.test(url)) throw new AppError("Link Sheet phải bắt đầu bằng https://");
  const vals = [name, list(b.aliases), domains, Math.min(4, Math.max(1, Number(b.priority) || 3)), text("tone", 300), text("avoid", 300), text("colors", 200), text("quote_template", 4000), url, text("notes", 2000)];
  if (b.id) await run(c.env, "UPDATE clients SET name=?, aliases=?, domains=?, priority=?, tone=?, avoid=?, colors=?, quote_template=?, quote_url=?, notes=? WHERE id=?", ...vals, Number(b.id));
  else await insert(c.env, "INSERT INTO clients (name, aliases, domains, priority, tone, avoid, colors, quote_template, quote_url, notes, created) VALUES (?,?,?,?,?,?,?,?,?,?,?)", ...vals, Date.now());
  return c.json({ ok: true });
});
app.delete("/api/clients/:id", async (c) => {
  const n = id(c), used = await one(c.env, "SELECT COUNT(*) n FROM nodes WHERE client_id = ?", n);
  // Otherwise this client's notes would become shared notes, visible from every other client.
  if (used?.n) throw new AppError(`Khách này còn ${used.n} mục trong bộ não. Xoá hoặc chuyển các mục đó trước.`, 409);
  await run(c.env, "DELETE FROM clients WHERE id = ?", n);
  return c.json({ ok: true });
});

// ---- mail
app.get("/api/mail", async (c) => {
  const cat = c.req.query("category"), ok = cat && Object.hasOwn(CATEGORIES, cat);
  return c.json({
    accounts: await all(c.env, "SELECT id, email, enabled, last_scan, error, scan_state FROM accounts ORDER BY id"),
    mails: await all(c.env, `SELECT m.*, c.name client, a.email account FROM mails m JOIN accounts a ON a.id = m.account_id LEFT JOIN clients c ON c.id = m.client_id ${ok ? "WHERE m.category = ?" : ""} ORDER BY m.date DESC LIMIT 100`, ...(ok ? [cat] : [])),
    rules: await all(c.env, "SELECT * FROM rules ORDER BY hits DESC LIMIT 100"),
  });
});
app.post("/api/mail/:id/category", async (c) => {
  await recategorize(c.env, id(c), String((await body(c)).category));
  return c.json({ ok: true });
});
app.delete("/api/rules/:id", async (c) => {
  await run(c.env, "DELETE FROM rules WHERE id = ?", id(c));
  return c.json({ ok: true });
});
app.get("/api/google/start", async (c) => {
  const state = randomCode(32);
  const url = await authUrl(c.env, origin(c), state);
  await run(c.env, "INSERT INTO oauth_states (state, expires) VALUES (?, ?)", state, Date.now() + 10 * MIN);
  return c.json({ url });
});
app.get("/oauth/google", async (c) => {
  const back = (q: string) => c.redirect(`/settings?${q}`);
  if (!(await session(c))) return c.redirect("/login");
  const used = await run(c.env, "DELETE FROM oauth_states WHERE state = ? AND expires > ?", c.req.query("state") ?? "", Date.now());
  if (!used.meta.changes || !c.req.query("code")) return back("error=" + encodeURIComponent("Kết nối bị huỷ hoặc hết hạn."));
  try {
    await connect(c.env, origin(c), c.req.query("code")!);
    return back("connected=1");
  } catch (e) {
    return back("error=" + encodeURIComponent(e instanceof AppError ? e.message : "Không kết nối được Google."));
  }
});
app.post("/api/accounts/:id", async (c) => {
  const b = await body(c);
  if (b.action === "remove") await removeAccount(c.env, id(c));
  else if (b.action === "toggle") await run(c.env, "UPDATE accounts SET enabled = 1 - enabled WHERE id = ?", id(c));
  else if (b.action === "scan") await run(c.env, "UPDATE accounts SET last_scan = NULL WHERE id = ?", id(c));
  else if (b.action === "discover") await startDiscovery(c.env, id(c), Math.min(365, Math.max(7, (await getConfig(c.env)).discoverDays)));
  else throw new AppError("Thao tác không hợp lệ.");
  return c.json({ ok: true });
});
app.get("/api/renewals", async (c) => c.json(await all(c.env, "SELECT r.*, c.name client FROM renewals r LEFT JOIN clients c ON c.id = r.client_id ORDER BY r.status = 'open' DESC, r.due IS NULL, r.due LIMIT 200")));
app.delete("/api/renewals/:id", async (c) => {
  await run(c.env, "DELETE FROM renewals WHERE id = ?", id(c));
  return c.json({ ok: true });
});

// ---- playbook
app.get("/api/playbook", async (c) => c.json({
  lines: (await all(c.env, "SELECT * FROM playbook ORDER BY status = 'suggested' DESC, status = 'active' DESC, examples DESC LIMIT 200")).map((l) => ({ ...l, senders: json(l.senders, []), keywords: json(l.keywords, []), samples: json(l.samples, []) })),
  scanning: await all(c.env, "SELECT email, scan_state FROM accounts WHERE scan_state IS NOT NULL"),
}));
app.post("/api/playbook", async (c) => {
  const b = await body(c), name = clip(redact(String(b.name ?? "")).trim(), 80);
  if (!name) throw new AppError("Loại việc cần có tên.");
  const list = (v: unknown) => JSON.stringify((Array.isArray(v) ? v : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean).slice(0, 30));
  const vals = [name, Object.hasOwn(CATEGORIES, b.category) ? b.category : "action", list(b.senders), list(b.keywords), ["owner", "person", "agent"].includes(b.who_kind) ? b.who_kind : "owner",
    clip(String(b.who ?? ""), 80), clip(String(b.tool ?? ""), 120), clip(redact(String(b.steps ?? "")), 2000), clip(redact(String(b.prompt ?? "")), 3000), clip(String(b.approval ?? ""), 300), b.level === 1 ? 1 : 0,
    ["suggested", "active", "ignored"].includes(b.status) ? b.status : "active", Date.now()];
  if (b.id) await run(c.env, "UPDATE playbook SET name=?, category=?, senders=?, keywords=?, who_kind=?, who=?, tool=?, steps=?, prompt=?, approval=?, level=?, status=?, updated=? WHERE id=?", ...vals, Number(b.id));
  else await insert(c.env, "INSERT INTO playbook (name, category, senders, keywords, who_kind, who, tool, steps, prompt, approval, level, status, updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", ...vals);
  return c.json({ ok: true });
});
app.post("/api/playbook/merge", async (c) => {
  const ids = [...new Set<number>(((await body(c)).ids ?? []).map(Number))].filter(Number.isInteger).slice(0, 20);
  if (ids.length < 2) throw new AppError("Chọn từ hai loại việc để gộp.");
  const q = ids.map(() => "?").join(","), rows = await all(c.env, `SELECT * FROM playbook WHERE id IN (${q}) ORDER BY examples DESC`, ...ids);
  if (rows.length < 2) throw new AppError("Không tìm thấy các loại việc này.", 404);
  const join = (k: string, n = 30) => JSON.stringify([...new Set(rows.flatMap((r) => json<string[]>(r[k], [])))].slice(0, n));
  const [keep, ...drop] = rows;
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE playbook SET senders = ?, keywords = ?, samples = ?, examples = ?, steps = ?, updated = ? WHERE id = ?").bind(join("senders"), join("keywords"), join("samples", 5), rows.reduce((n, r) => n + r.examples, 0), rows.map((r) => r.steps).filter(Boolean).join("\n"), Date.now(), keep.id),
    c.env.DB.prepare(`UPDATE proposals SET playbook_id = ? WHERE playbook_id IN (${drop.map(() => "?").join(",")})`).bind(keep.id, ...drop.map((d) => d.id)),
    c.env.DB.prepare(`DELETE FROM playbook WHERE id IN (${drop.map(() => "?").join(",")})`).bind(...drop.map((d) => d.id)),
  ]);
  return c.json({ id: keep.id });
});
app.post("/api/playbook/:id/split", async (c) => {
  const sender = String((await body(c)).sender ?? ""), l = await one(c.env, "SELECT * FROM playbook WHERE id = ?", id(c)), senders = json<string[]>(l?.senders, []);
  if (!l || !senders.includes(sender) || senders.length < 2) throw new AppError("Không tách được người gửi này.");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE playbook SET senders = ? WHERE id = ?").bind(JSON.stringify(senders.filter((s) => s !== sender)), l.id),
    c.env.DB.prepare("INSERT INTO playbook (name, category, senders, status, updated) VALUES (?, ?, ?, 'suggested', ?)").bind(`Việc từ ${sender}`, l.category, JSON.stringify([sender]), Date.now()),
  ]);
  return c.json({ ok: true });
});
app.delete("/api/playbook/:id", async (c) => {
  await run(c.env, "DELETE FROM playbook WHERE id = ?", id(c));
  return c.json({ ok: true });
});

// ---- brain
app.get("/api/brain", async (c) => {
  const q = c.req.query("q")?.trim(), client = c.req.query("client");
  if (q) return c.json(await search(c.env, q, { clientId: client && client !== "all" ? Number(client) : null, cross: !client || client === "all" }, 30));
  const where = !client || client === "all" ? "" : client === "none" ? "AND n.client_id IS NULL" : "AND n.client_id = ?";
  const nodes = await all(c.env, `SELECT n.*, c.name client FROM nodes n LEFT JOIN clients c ON c.id = n.client_id WHERE n.valid_to IS NULL ${where} ORDER BY n.created DESC LIMIT 80`, ...(where.includes("?") ? [Number(client)] : []));
  // The two-level index: one line per area, then the notes inside it.
  const areas = await all(c.env, "SELECT n.client_id id, c.name, COUNT(*) n FROM nodes n LEFT JOIN clients c ON c.id = n.client_id WHERE n.valid_to IS NULL GROUP BY n.client_id ORDER BY n DESC");
  const links = await all(c.env, "SELECT l.* FROM links l JOIN nodes x ON x.id = l.a JOIN nodes y ON y.id = l.b WHERE x.valid_to IS NULL AND y.valid_to IS NULL ORDER BY l.weight DESC LIMIT 200");
  return c.json({ nodes, areas, links });
});
app.get("/api/brain/:id", async (c) => {
  const node = await one(c.env, "SELECT n.*, c.name client FROM nodes n LEFT JOIN clients c ON c.id = n.client_id WHERE n.id = ?", id(c));
  if (!node) throw new AppError("Không có mục này.", 404);
  return c.json({ node, links: await all(c.env, "SELECT l.rel, l.weight, n.id, n.title, n.valid_to FROM links l JOIN nodes n ON n.id = CASE WHEN l.a = ?1 THEN l.b ELSE l.a END WHERE l.a = ?1 OR l.b = ?1 LIMIT 30", id(c)) });
});
app.post("/api/brain", async (c) => {
  const b = await body(c);
  const client = b.client_id ? Number(b.client_id) : null;
  if (client && !(await one(c.env, "SELECT 1 FROM clients WHERE id = ?", client))) throw new AppError("Không có khách này.");
  const url = String(b.url ?? "").trim();
  if (url && !/^https?:\/\//.test(url)) throw new AppError("Link phải bắt đầu bằng http.");
  return c.json(await saveNode(c.env, { title: String(b.title ?? ""), body: clip(String(b.body ?? ""), 6000), tags: Array.isArray(b.tags) ? b.tags.map(String) : [], client_id: client, url: url || null, importance: Math.min(3, Math.max(1, Number(b.importance) || 2)) }));
});
app.post("/api/brain/link", async (c) => {
  const b = await body(c);
  await linkNodes(c.env, Number(b.a), Number(b.b), String(b.rel || "liên quan"));
  return c.json({ ok: true });
});
app.delete("/api/brain/:id", async (c) => c.json({ title: await forget(c.env, id(c)) }));

// ---- progress report
app.get("/api/report", async (c) => {
  const cfg = await getConfig(c.env), days = Math.min(90, Math.max(7, Number(c.req.query("days")) || 7)), now = Date.now();
  const since = endOfDay(cfg.tz) - days * DAY;
  const done = await all(c.env, "SELECT t.done_at, t.due, t.moves, c.name client FROM tasks t LEFT JOIN clients c ON c.id = t.client_id WHERE t.status = 'done' AND t.done_at >= ? LIMIT 2000", since);
  const open = await openTasks(c.env);
  const moved = (await one(c.env, "SELECT COUNT(*) n FROM events WHERE kind = 'task_move' AND ts >= ?", since))!.n;
  const added = (await one(c.env, "SELECT COUNT(*) n FROM tasks WHERE created >= ?", since))!.n;
  const byDay = Array.from({ length: days }, (_, i) => ({ date: local(since + i * DAY + HOUR, cfg.tz).date, done: 0 }));
  const clients: Row = {};
  const of = (name: string | null) => (clients[name ?? "Việc chung"] ??= { name: name ?? "Việc chung", done: 0, open: 0, late: 0 });
  for (const t of done) {
    const d = byDay.find((x) => x.date === local(t.done_at, cfg.tz).date);
    if (d) d.done++;
    of(t.client).done++;
  }
  for (const t of open) {
    of(t.client).open++;
    if (t.due && t.due < now) of(t.client).late++;
  }
  const timed = done.filter((t) => t.due);
  const goals = await all(c.env, "SELECT goal name, COUNT(*) total, SUM(status = 'done') done FROM tasks WHERE goal IS NOT NULL AND status <> 'dropped' GROUP BY goal ORDER BY MAX(created) DESC LIMIT 12");
  return c.json({
    days, done: done.length, added, moved, late: open.filter((t) => t.due && t.due < now).length, waiting: open.filter((t) => t.kind === "wait").length,
    onTime: timed.length ? Math.round((timed.filter((t) => t.done_at <= t.due + DAY / 2).length / timed.length) * 100) : null,
    byDay, clients: Object.values(clients).sort((a: any, b: any) => b.open + b.done - a.open - a.done), goals,
    stuck: open.filter((t) => t.moves >= 2).slice(0, 8).map((t) => ({ id: t.id, title: t.title, moves: t.moves })),
  });
});

// ---- settings and system
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const CHECKS: Partial<Record<keyof Config, (v: any) => boolean>> = {
  tz: (v) => typeof v === "string" && validTz(v), length: (v) => ["short", "medium", "long"].includes(v), order: (v) => ["answer_first", "context_first"].includes(v),
  autonomy: (v) => v === 0 || v === 1, quietFrom: (v) => HM.test(v), quietTo: (v) => HM.test(v), morning: (v) => HM.test(v), evening: (v) => HM.test(v),
  nudge: (v) => ["light", "normal", "firm"].includes(v), inference: (v) => typeof v === "boolean", aiMail: (v) => typeof v === "boolean", gmailLabels: (v) => typeof v === "boolean",
  mailScan: (v) => typeof v === "boolean", aiDailyCalls: (v) => Number.isInteger(v) && v >= 0 && v <= 5000, scanMinutes: (v) => Number.isInteger(v) && v >= 5 && v <= 240, discoverDays: (v) => Number.isInteger(v) && v >= 7 && v <= 365,
  renewalMode: (v) => ["smart", "always"].includes(v), followupDays: (v) => Number.isInteger(v) && v >= 1 && v <= 30, learnEvery: (v) => ["week", "month", "off"].includes(v),
  retentionDays: (v) => Number.isInteger(v) && v >= 30 && v <= 730, modelFast: (v) => /^[\w.-]{3,60}$/.test(v), modelSmart: (v) => /^[\w.-]{3,60}$/.test(v),
  owner: (v) => typeof v === "string" && v.length > 0 && v.length <= 40, you: (v) => typeof v === "string" && v.length > 0 && v.length <= 20, me: (v) => typeof v === "string" && v.length > 0 && v.length <= 20,
};
app.post("/api/config", async (c) => {
  const b = await body(c), patch: Row = {};
  for (const [k, v] of Object.entries(b)) {
    const ok = CHECKS[k as keyof Config];
    if (!ok || !ok(v)) throw new AppError(`Giá trị của ${k} không hợp lệ.`);
    patch[k] = v;
  }
  const cfg = await patchConfig(c.env, patch);
  // Turning guesses off also removes the ones on file.
  if (patch.inference === false) await run(c.env, "DELETE FROM facts WHERE layer = 'inferred' AND status <> 'rejected'");
  return c.json(cfg);
});
app.post("/api/test/:what", async (c) => {
  const what = c.req.param("what"), cfg = await getConfig(c.env);
  if (what === "zalo") {
    if (!(await sendZalo(c.env, "JANET thử kết nối: nhận được tin này là Zalo đang chạy."))) throw new AppError("Chưa ghép Zalo.");
    return c.json({ message: "Đã gửi tin thử qua Zalo." });
  }
  if (what === "gemini") {
    await ai(c.env, cfg, { kind: "kiểm tra", system: "Trả lời đúng một từ.", prompt: "Trả lời: ok" });
    return c.json({ message: "Gemini trả lời bình thường." });
  }
  if (what === "google") {
    const acc = await accountFor(c.env, "calendar");
    if (!acc) throw new AppError("Chưa nối tài khoản Google.");
    const n = (await calendarEvents(c.env, acc, Date.now(), Date.now() + 7 * DAY)).length;
    return c.json({ message: `Google trả lời bình thường: ${n} lịch trong 7 ngày tới.` });
  }
  throw new AppError("Không có phép thử này.", 404);
});
app.post("/api/keys", async (c) => {
  const b = await body(c);
  if (b.google_json) {
    await saveClientFile(c.env, origin(c), String(b.google_json).slice(0, 8000));
    return c.json({ ok: true });
  }
  if (b.gemini) {
    const old = await getSecret(c.env, "gemini").catch(() => null);
    await setSecret(c.env, "gemini", String(b.gemini).trim());
    try {
      await ai(c.env, await getConfig(c.env), { kind: "kiểm tra", system: "Trả lời đúng một từ.", prompt: "Trả lời: ok" });
    } catch (e) {
      if (old) await setSecret(c.env, "gemini", old);
      else await run(c.env, "DELETE FROM secrets WHERE key = 'gemini'");
      throw e;
    }
    return c.json({ ok: true });
  }
  if (b.zalo) return c.json(await useZalo(c.env, String(b.zalo).trim(), origin(c)));
  throw new AppError("Chưa nhập khoá nào.");
});
app.get("/api/system", async (c) => {
  const cfg = await getConfig(c.env), since = local(Date.now() - 29 * DAY, cfg.tz).date, month = Date.now() - 30 * DAY;
  const size = await c.env.DB.prepare("SELECT COUNT(*) n FROM nodes").all();
  const today = local(Date.now(), cfg.tz).date;
  const counts = await one(c.env, "SELECT (SELECT COUNT(*) FROM tasks) tasks, (SELECT COUNT(*) FROM nodes WHERE valid_to IS NULL) notes, (SELECT COUNT(*) FROM clients) clients, (SELECT COUNT(*) FROM works) works, (SELECT COUNT(*) FROM chat) chat, (SELECT COUNT(*) FROM works WHERE link IS NOT NULL AND link <> '') docs");
  const health = {
    zaloLast: (await one(c.env, "SELECT MAX(ts) n FROM chat WHERE role = 'owner' AND msg_id IS NOT NULL"))!.n,
    aiToday: (await one(c.env, "SELECT COALESCE(SUM(calls), 0) n FROM usage WHERE day = ?", today))!.n,
    aiLimit: cfg.aiDailyCalls,
    aiError: await one(c.env, "SELECT ts, ref, detail FROM events WHERE kind = 'ai_error' ORDER BY id DESC LIMIT 1"),
    accounts: await googleAccounts(c.env),
  };
  const files = await all(c.env, "SELECT id, title, link, updated FROM works WHERE link IS NOT NULL AND link <> '' ORDER BY updated DESC LIMIT 20");
  const count = async (kinds: string[]) => (await one(c.env, `SELECT COUNT(*) n FROM events WHERE ts > ? AND kind IN (${kinds.map(() => "?").join(",")})`, month, ...kinds))!.n;
  const [ok, edited, no] = [await count(["approve"]), await count(["approve_edited"]), await count(["dismiss"])];
  const pair = json<{ code: string } | null>(await getSetting(c.env, "pair_code"), null);
  return c.json({
    counts, health, files, version: pkg.version, dbBytes: (size.meta as Row).size_after ?? null, usage: await all(c.env, "SELECT * FROM usage WHERE day >= ? ORDER BY day", since),
    quality: { ok, edited, no, asked: await count(["edit"]) }, jobs: await all(c.env, "SELECT * FROM jobs ORDER BY last_run DESC LIMIT 20"),
    events: await all(c.env, "SELECT * FROM events ORDER BY id DESC LIMIT 60"), keys: (await all(c.env, "SELECT key, updated FROM secrets")).filter((k) => !/^(google|bridge)/.test(String(k.key))),
    pairCode: pair?.code ?? null, sessions: (await one(c.env, "SELECT COUNT(*) n FROM sessions WHERE expires > ?", Date.now()))!.n, updateRepo: c.env.UPDATE_REPO || null,
  });
});
const TABLES = ["facts", "clients", "nodes", "links", "events", "tasks", "mails", "rules", "renewals", "playbook", "proposals", "learnings", "usage", "chat", "works"];
app.get("/api/export", async (c) => {
  const out: Row = { app: "janet", version: pkg.version, exported: new Date().toISOString(), config: await getConfig(c.env) };
  // Keys, sessions and mail connections are left out on purpose.
  for (const t of TABLES) out[t] = await all(c.env, `SELECT * FROM ${t} LIMIT 20000`);
  return c.json(out);
});
app.post("/api/erase", async (c) => {
  if ((await body(c)).confirm !== "XOA HET") throw new AppError("Gõ đúng XOA HET để xác nhận.");
  const keep = "('setup_used','hook_hash','zalo_chat','google_client_id')";
  await c.env.DB.batch([
    ...["works", "links", "nodes_fts", "nodes", "proposals", "mails", "renewals", "tasks", "facts", "events", "rules", "discover", "playbook", "learnings", "usage", "outbox", "chat", "jobs", "clients"].map((t) => c.env.DB.prepare(`DELETE FROM ${t}`)),
    c.env.DB.prepare(`DELETE FROM settings WHERE key NOT IN ${keep} AND key NOT LIKE 'google_scopes:%'`),
  ]);
  return c.json({ ok: true });
});

app.all("/api/*", () => { throw new AppError("Không có đường dẫn này.", 404); });

export { GeminiRelay } from "./relay.ts";

export default {
  fetch: app.fetch,
  async scheduled(_e: ScheduledController, env: Env) {
    if (!(await getSetting(env, "setup_used"))) return;
    await tick(env, await getConfig(env));
  },
} satisfies ExportedHandler<Env>;
