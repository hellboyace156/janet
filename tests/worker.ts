// Test entry only: the real worker plus a way to run one job now and to count database and network calls.
import app from "../worker/index.ts";
import { getConfig, type Env } from "../worker/lib/core.ts";
import { tick } from "../worker/features/rhythm.ts";

export { GeminiRelay } from "../worker/relay.ts";

export default {
  ...app,
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/hook/test/")) return app.fetch(req, env, ctx);
    let db = 0, net = 0;
    const real = globalThis.fetch;
    globalThis.fetch = ((...a: Parameters<typeof fetch>) => { net++; return real(...a); }) as typeof fetch;
    const counted = { ...env, DB: new Proxy(env.DB, { get: (t, k) => (k === "prepare" ? (s: string) => { db++; return t.prepare(s); } : (t as any)[k].bind(t)) }) };
    try {
      if (url.pathname === "/hook/test/sql") return Response.json((await env.DB.prepare(await req.text()).all()).results);
      const result = await tick(counted, await getConfig(counted), url.pathname.slice("/hook/test/".length) === "tick" ? undefined : decodeURIComponent(url.pathname.slice("/hook/test/".length)));
      return Response.json({ result, db, net });
    } finally {
      globalThis.fetch = real;
    }
  },
};
