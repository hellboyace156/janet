import type { Config } from "../../shared/config.ts";
import { ai, aiReady, all, AppError, asData, insert, logEvent, one, run, type Env, type Row } from "../lib/core.ts";
import { clip, json, key, norm, redact } from "../lib/text.ts";
import { DAY, showDate } from "../lib/time.ts";
import { persona } from "./profile.ts";

export const listClients = async (env: Env) =>
  (await all(env, "SELECT * FROM clients ORDER BY priority, name")).map((c) => ({ ...c, aliases: json<string[]>(c.aliases, []), domains: json<string[]>(c.domains, []) }) as Row);

/** Finds the client named in a text. The longest matching name wins. */
export function detectClient(clients: Row[], text: string): Row | null {
  const hay = ` ${key(text)} `;
  let best: Row | null = null, len = 0;
  for (const c of clients)
    for (const name of [c.name, ...c.aliases]) {
      const k = key(name);
      if (k.length > len && hay.includes(` ${k} `)) { best = c; len = k.length; }
    }
  return best;
}

export interface NodeInput {
  client_id?: number | null; type?: string; title: string; summary?: string; body?: string; tags?: string[];
  url?: string | null; source?: string; importance?: number; layer?: string; expires?: number | null;
}

/**
 * Writes one small node. Same title for the same client means the same subject:
 * identical text is skipped, different text closes the old node and links to it.
 */
export async function saveNode(env: Env, n: NodeInput): Promise<{ id: number; state: "new" | "same" | "replaced"; old?: number }> {
  const title = clip(redact(n.title).trim(), 120), body = redact(n.body ?? "").trim(), summary = clip(redact(n.summary ?? n.body ?? "").replace(/\s+/g, " ").trim(), 240);
  if (!title) throw new AppError("Ghi chú đang trống.");
  const tags = [...new Set((n.tags ?? []).map((t) => key(t)).filter(Boolean))].slice(0, 12), client = n.client_id ?? null, now = Date.now();
  const same = await one(env, "SELECT id, body, summary FROM nodes WHERE title_key = ? AND client_id IS ? AND valid_to IS NULL ORDER BY id DESC LIMIT 1", key(title), client);
  if (same && same.body === body && same.summary === summary) return { id: same.id, state: "same" };
  const id = await insert(env,
    "INSERT INTO nodes (client_id, type, title, title_key, summary, body, tags, source, url, importance, layer, valid_from, expires, created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    client, n.type ?? "knowledge", title, key(title), summary, body, tags.join(","), n.source ?? "owner", n.url ?? null, n.importance ?? 2, n.layer ?? "declared", now, n.expires ?? null, now);
  const batch = [env.DB.prepare("INSERT INTO nodes_fts (rowid, title, summary, body, tags) VALUES (?,?,?,?,?)").bind(id, norm(title), norm(summary), norm(body), tags.join(" "))];
  if (same) {
    batch.push(env.DB.prepare("UPDATE nodes SET valid_to = ? WHERE id = ?").bind(now, same.id));
    batch.push(env.DB.prepare("INSERT OR IGNORE INTO links (a, b, rel) VALUES (?, ?, 'thay thế')").bind(id, same.id));
  }
  // Nodes sharing a tag are linked, never across two clients.
  if (tags.length)
    batch.push(env.DB.prepare(
      `INSERT OR IGNORE INTO links (a, b, rel) SELECT ?1, id, 'cùng chủ đề' FROM nodes WHERE id <> ?1 AND valid_to IS NULL AND (client_id IS ?2 OR client_id IS NULL)
       AND (${tags.slice(0, 4).map((_, i) => `',' || tags || ',' LIKE ?${i + 3}`).join(" OR ")}) ORDER BY id DESC LIMIT 4`,
    ).bind(id, client, ...tags.slice(0, 4).map((t) => `%,${t},%`)));
  await env.DB.batch(batch);
  return { id, state: same ? "replaced" : "new", old: same?.id };
}

const STOP = new Set("la co khong cho cua va the nao gi ai khi nao o dau bao nhieu toi ban minh anh chi em hoi ve cai nay kia da dang se duoc voi thi ma nhu nhung cac mot".split(" "));

/**
 * Search stays inside one client plus shared notes. Other clients are only reported by name,
 * never by content, unless the owner explicitly asks for everything.
 */
export async function search(env: Env, q: string, scope: { clientId: number | null; cross?: boolean }, limit = 5) {
  const words = [...new Set(key(q).split(" "))].filter((w) => w.length > 1 && !STOP.has(w)).slice(0, 12);
  if (!words.length) return { nodes: [] as Row[], elsewhere: [] as string[] };
  const now = Date.now();
  const rows = await all(env,
    `SELECT n.*, c.name client, bm25(nodes_fts, 5, 2, 1, 3) s FROM nodes_fts JOIN nodes n ON n.id = nodes_fts.rowid LEFT JOIN clients c ON c.id = n.client_id
     WHERE nodes_fts MATCH ? AND n.valid_to IS NULL AND (n.expires IS NULL OR n.expires > ?) ORDER BY s LIMIT 60`,
    words.map((w) => `"${w}"*`).join(" OR "), now);
  const allowed = rows.filter((r) => scope.cross || r.client_id === null || r.client_id === scope.clientId);
  const elsewhere = scope.cross ? [] : [...new Set(rows.filter((r) => !allowed.includes(r)).map((r) => r.client as string))];
  const score = (r: Row) => {
    const text = ` ${norm(`${r.title} ${r.summary} ${r.body} ${r.tags}`)}`;
    const hit = words.filter((w) => text.includes(w)).length / words.length;
    const fresh = Math.exp(-(now - r.valid_from) / (120 * DAY));
    return hit * 3 + Math.min(-r.s, 10) * 0.15 + r.importance * 0.3 + fresh * 0.6 + Math.min(r.used, 10) * 0.03 - (r.layer === "inferred" ? 0.8 : 0);
  };
  const ranked = allowed.map((r) => ({ ...r, score: score(r) }) as Row).sort((a, b) => b.score - a.score);
  const top = ranked.filter((r) => r.score > ranked[0].score * 0.45).slice(0, limit);
  if (top.length && top.length < limit) {
    const near = await all(env,
      `SELECT DISTINCT n.*, c.name client FROM links l JOIN nodes n ON n.id = CASE WHEN l.a = ?1 THEN l.b ELSE l.a END LEFT JOIN clients c ON c.id = n.client_id
       WHERE (l.a = ?1 OR l.b = ?1) AND l.rel <> 'thay thế' AND n.valid_to IS NULL AND (n.client_id IS NULL OR n.client_id IS ?2) ORDER BY l.weight DESC LIMIT 2`,
      top[0].id, scope.cross ? top[0].client_id : scope.clientId);
    for (const n of near) if (top.length < limit && !top.some((t) => t.id === n.id)) top.push({ ...n, near: true });
  }
  return { nodes: top, elsewhere };
}

/** Short, capped text given to the AI. Token use does not grow with the size of the brain. */
export const contextPack = (nodes: Row[], cap = 3200) => {
  let out = "";
  for (const n of nodes) {
    const line = `[#${n.id}] ${n.title}${n.client ? ` (${n.client})` : ""}: ${clip(n.body || n.summary, 700)}\n`;
    if (out.length + line.length > cap) break;
    out += line;
  }
  return out;
};

export async function answer(env: Env, cfg: Config, question: string, cross = false): Promise<string> {
  const clients = await listClients(env);
  const client = detectClient(clients, question);
  const { nodes, elsewhere } = await search(env, question, { clientId: client?.id ?? null, cross });
  const other = elsewhere.length ? `\nCó mục liên quan ở: ${elsewhere.join(", ")}. Nêu tên khách trong câu hỏi, hoặc gõ "hỏi tất cả: ..." để tìm chung.` : "";
  await logEvent(env, "ask", client?.id ?? null, { found: nodes.length });
  if (!nodes.length) return `Chưa có mục nào về việc này.${other}`;
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE nodes SET used = used + 1, last_used = ? WHERE id IN (${nodes.map(() => "?").join(",")})`).bind(now, ...nodes.map((n) => n.id)),
    // Links between notes that are used together grow stronger.
    ...(nodes.length > 1 ? [env.DB.prepare("UPDATE links SET weight = MIN(weight + 0.1, 5) WHERE (a = ?1 AND b = ?2) OR (a = ?2 AND b = ?1)").bind(nodes[0].id, nodes[1].id)] : []),
  ]);
  const list = nodes.map((n) => `#${n.id} ${n.title}${n.client ? ` · ${n.client}` : ""}\n${clip(n.body || n.summary, 260)}${n.url ? `\n${n.url}` : ""}`).join("\n\n");
  if (await aiReady(env)) {
    try {
      const text = await ai(env, cfg, {
        kind: "hỏi", system: await persona(env, cfg), max: 1200,
        prompt: `${asData("ghi_chu", contextPack(nodes))}\n\nTrả lời câu hỏi sau chỉ dựa vào ghi chú, dẫn mã ghi chú dạng [#12]. Không có trong ghi chú thì nói chưa có.\nCâu hỏi: ${question}`,
      });
      const urls = nodes.filter((n) => n.url && text.includes(`#${n.id}`)).map((n) => `#${n.id}: ${n.url}`);
      return text.trim() + (urls.length ? "\n" + urls.join("\n") : "") + other;
    } catch { /* fall through to the plain list */ }
  }
  return list + other;
}

export async function remember(env: Env, cfg: Config, text: string) {
  const tags = [...text.matchAll(/#([\p{L}\p{N}_-]+)/gu)].map((m) => m[1]);
  const clean = text.replace(/#([\p{L}\p{N}_-]+)/gu, "").replace(/\s+/g, " ").trim();
  const client = detectClient(await listClients(env), text);
  const cut = /^(.{4,80}?)(?:\s*[:=]\s+|\s+là\s+)(.+)$/su.exec(clean);
  const res = await saveNode(env, { title: cut ? cut[1] : clip(clean, 80), body: clean, tags, client_id: client?.id ?? null, url: /https?:\/\/\S+/.exec(text)?.[0] ?? null });
  await logEvent(env, "remember", res.id, { state: res.state });
  const where = client ? ` vào ${client.name}` : "";
  if (res.state === "same") return `Mục này đã có: #${res.id}.`;
  if (res.state === "replaced") return `Đã cập nhật${where}: #${res.id}. Bản cũ #${res.old} vẫn giữ lại trong lịch sử, đóng ngày ${showDate(Date.now(), cfg.tz)}.`;
  return `Đã nhớ${where}: #${res.id}.`;
}

/** Forgetting removes the node, its search text, its links, older versions and any mail summary behind it. */
export async function forget(env: Env, id: number) {
  const node = await one(env, "SELECT id, title FROM nodes WHERE id = ?", id);
  if (!node) throw new AppError(`Không có mục #${id}.`, 404);
  const chain = (await all(env, "WITH RECURSIVE v(id) AS (SELECT ? UNION SELECT l.b FROM links l JOIN v ON l.a = v.id WHERE l.rel = 'thay thế') SELECT id FROM v LIMIT 90", id)).map((r) => r.id);
  const marks = chain.map(() => "?").join(",");
  await env.DB.batch([
    env.DB.prepare(`UPDATE mails SET summary = '', subject = '[đã quên]', node_id = NULL WHERE node_id IN (${marks})`).bind(...chain),
    env.DB.prepare(`DELETE FROM nodes_fts WHERE rowid IN (${marks})`).bind(...chain),
    env.DB.prepare(`DELETE FROM links WHERE a IN (${marks})`).bind(...chain),
    env.DB.prepare(`DELETE FROM links WHERE b IN (${marks})`).bind(...chain),
    env.DB.prepare(`DELETE FROM nodes WHERE id IN (${marks})`).bind(...chain),
    env.DB.prepare(`DELETE FROM chat WHERE instr(text, ?) > 0`).bind(node.title),
  ]);
  await logEvent(env, "forget", id);
  return node.title as string;
}

export async function linkNodes(env: Env, a: number, b: number, rel: string) {
  const rows = await all(env, "SELECT id, client_id FROM nodes WHERE id IN (?, ?)", a, b);
  if (rows.length !== 2) throw new AppError("Cần hai mục khác nhau và đang tồn tại.");
  const [x, y] = rows;
  if (x.client_id && y.client_id && x.client_id !== y.client_id) throw new AppError("Không nối hai mục của hai khách khác nhau.");
  await run(env, "INSERT OR IGNORE INTO links (a, b, rel) VALUES (?, ?, ?)", a, b, clip(rel, 40));
}
