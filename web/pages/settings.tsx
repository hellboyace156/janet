import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { strToU8, zipSync } from "fflate";
import type { Config } from "../../shared/config.ts";
import { GooglePanel } from "../google.tsx";
import { Go, type State } from "../main.tsx";
import { api, Button, Empty, Fail, Field, Input, Loading, Panel, Select, Switch, useAct, useToast, when } from "../ui.tsx";

const save = (name: string, data: BlobPart, type: string) => {
  const url = URL.createObjectURL(new Blob([data], { type }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};
const stamp = () => new Date().toISOString().slice(0, 10);

/** One Markdown file per note, linked with [[name]]. */
function markdown(d: any) {
  const file = (n: any) => `${String(n.id).padStart(4, "0")} ${n.title.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60)}`;
  const names = new Map<number, string>(d.nodes.map((n: any) => [n.id, file(n)])), clients = new Map<number, string>(d.clients.map((c: any) => [c.id, c.name]));
  const area = (n: any) => (clients.get(n.client_id) ?? "Chung").replace(/[\\/:*?"<>|]/g, " ");
  const out: Record<string, Uint8Array> = {}, index: Record<string, string[]> = {};
  for (const n of d.nodes) {
    const links = d.links.filter((l: any) => l.a === n.id || l.b === n.id).map((l: any) => `- ${l.rel}: [[${names.get(l.a === n.id ? l.b : l.a)}]]`);
    out[`${area(n)}/${file(n)}.md`] = strToU8(`---\nid: ${n.id}\nclient: ${JSON.stringify(area(n))}\ntags: ${JSON.stringify(n.tags ? n.tags.split(",") : [])}\nfrom: ${new Date(n.valid_from).toISOString()}\nto: ${n.valid_to ? new Date(n.valid_to).toISOString() : ""}\nsource: ${n.url ?? ""}\n---\n\n# ${n.title}\n\n${n.body || n.summary}\n${links.length ? `\n## Liên kết\n${links.join("\n")}\n` : ""}`);
    if (!n.valid_to) (index[area(n)] ??= []).push(`- [[${file(n)}]]: ${n.summary}`);
  }
  out["INDEX.md"] = strToU8(`# Bộ não JANET\n\n${Object.entries(index).map(([k, v]) => `## ${k}\n${v.join("\n")}`).join("\n\n")}\n`);
  return zipSync(out);
}

function KeyForm({ title, note, ready, fields }: { title: string; note: ReactNode; ready: boolean; fields: { k: string; label: string }[] }) {
  const act = useAct(), [v, set] = useState<Record<string, string>>({});
  return (
    <form className="border-t border-line py-4 first:border-0 first:pt-0" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: "/keys", data: v, done: "Đã kiểm tra và lưu." }, { onSuccess: () => set({}) }); }}>
      <p className="font-medium">{title} <span className={`text-sm font-normal ${ready ? "text-accent" : "text-muted"}`}>{ready ? "đã có" : "chưa có"}</span></p>
      <p className="mb-2 max-w-prose text-sm text-muted">{note}</p>
      <div className="flex flex-wrap items-end gap-2">
        {fields.map((f) => <div key={f.k} className="flex-1 basis-56"><Field label={f.label}>{(id) => <Input id={id} type="password" autoComplete="off" value={v[f.k] ?? ""} onChange={(e) => set({ ...v, [f.k]: e.target.value })} />}</Field></div>)}
        <Button type="submit" disabled={act.isPending || fields.some((f) => !v[f.k]?.trim())}>{act.isPending ? "Đang kiểm tra…" : ready ? "Thay" : "Lưu"}</Button>
      </div>
    </form>
  );
}

export function SettingsPage({ s }: { s: State }) {
  const q = useQuery({ queryKey: ["system"], queryFn: () => api("/system") }), act = useAct(), toast = useToast(), c = s.config!, [wipe, setWipe] = useState("");
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem("theme") ?? "system"; } catch { return "system"; } });
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (p.get("error")) toast(p.get("error")!, true);
    if (p.get("connected")) toast("Đã đăng nhập Google.");
    if (location.search) history.replaceState(null, "", "/settings");
  }, [toast]);
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const d = q.data, has = (k: string) => d.keys.some((x: any) => x.key === k);
  const put = (patch: Partial<Config>) => act.mutate({ path: "/config", data: patch, done: "Đã lưu." });
  const time = (k: "morning" | "evening" | "quietFrom" | "quietTo", label: string) => <Field label={label}>{(id) => <Input id={id} type="time" key={c[k]} defaultValue={c[k]} onBlur={(e) => e.target.value && e.target.value !== c[k] && put({ [k]: e.target.value })} />}</Field>;
  const num = (k: "aiDailyCalls" | "scanMinutes" | "discoverDays" | "followupDays" | "retentionDays", label: string, hint?: string) => <Field label={label} hint={hint}>{(id) => <Input id={id} type="number" key={c[k]} defaultValue={c[k]} onBlur={(e) => +e.target.value !== c[k] && put({ [k]: +e.target.value })} />}</Field>;
  const pick = <K extends keyof Config>(k: K, label: string, opts: [Config[K], string][], hint?: string) => <Field label={label} hint={hint}>{(id) => <Select id={id} value={String(c[k])} onChange={(e) => put({ [k]: opts.find(([v]) => String(v) === e.target.value)![0] })}>{opts.map(([v, t]) => <option key={String(v)} value={String(v)}>{t}</option>)}</Select>}</Field>;
  const days: Record<string, number> = {};
  for (const u of d.usage) days[u.day] = (days[u.day] ?? 0) + u.tokens;
  const calls = d.usage.reduce((n: number, u: any) => n + u.calls, 0), tokens = d.usage.reduce((n: number, u: any) => n + u.tokens, 0), max = Math.max(1, ...Object.values(days)), decided = d.quality.ok + d.quality.edited + d.quality.no;
  const out = (kind: "json" | "md") => api("/export").then((x) => (kind === "json" ? save(`janet-${stamp()}.json`, JSON.stringify(x, null, 1), "application/json") : save(`janet-bo-nao-${stamp()}.zip`, markdown(x) as BlobPart, "application/zip")), (e) => toast(e.message, true));
  return (
    <div className="space-y-5">
      <GooglePanel />
      <Panel title="Thêm">
        <div className="flex flex-wrap gap-4 text-sm font-semibold text-accent">
          <Go to="/me" className="underline underline-offset-2">Về bạn: cách JANET xưng hô và làm việc</Go>
          <Go to="/playbook" className="underline underline-offset-2">Playbook: cách xử lý từng loại việc</Go>
        </div>
      </Panel>
      <Panel title="Kết nối khác" note="Khoá được mã hoá trước khi lưu và không bao giờ hiện lại.">
        {d.pairCode && !s.paired && <p className="mb-4 rounded-xl bg-tint p-4">Gửi mã <b className="select-all text-lg tracking-widest">{d.pairCode}</b> cho bot của bạn trên Zalo để ghép.</p>}
        <KeyForm title="Zalo" note={s.paired ? "Đã ghép. Thay token sẽ cần ghép lại." : "Dán token bot, JANET tự cài webhook rồi đưa mã ghép."} ready={has("zalo")} fields={[{ k: "zalo", label: "Token bot" }]} />
        <KeyForm title="Gemini" note="Chỉ cần cho trò chuyện tự do, soạn nháp và đọc hồ sơ. Nhắc việc, phân loại và tìm kiếm vẫn chạy khi không có khoá." ready={has("gemini")} fields={[{ k: "gemini", label: "Khoá API" }]} />
      </Panel>
      <Panel title="Quyền riêng tư">
        <Switch on={c.aiMail} set={(v) => (!v || confirm("Khi bật, JANET gửi tiêu đề và một phần nội dung mail sang Gemini để phân loại và soạn nháp. Số thẻ, mã OTP và mật khẩu được xoá trước.\n\nỞ gói Gemini miễn phí, Google được dùng nội dung này để cải thiện sản phẩm. Cân nhắc nếu mail có thông tin của khách.\n\nBật?")) && put({ aiMail: v })} label="Cho AI đọc trích đoạn mail" note="Đang tắt thì mail chỉ được phân loại bằng luật, bản nháp dùng mẫu có sẵn. Gemini gói miễn phí dùng nội dung gửi lên để cải thiện sản phẩm của Google." />
        <Switch on={c.gmailLabels} set={(v) => put({ gmailLabels: v })} label="Gắn nhãn JANET trong Gmail" />
      </Panel>
      <Panel title="Nhịp làm việc">
        <div className="grid gap-4 sm:grid-cols-2">
          {time("morning", "Bản tin sáng")}{time("evening", "Bản tin chiều")}{time("quietFrom", "Không làm phiền từ")}{time("quietTo", "đến")}
          {pick("nudge", "Khi việc bị bỏ quên", [["light", "Nhắc một lần"], ["normal", "Nhắc tối đa 3 lần"], ["firm", "Nhắc tới khi trả lời"]])}
          {pick("renewalMode", "Mail gia hạn", [["smart", "Tự gia hạn thì chỉ ghi sổ"], ["always", "Khoản nào cũng hỏi tạo lịch"]])}
          {pick("learnEvery", "Điều mới JANET học", [["week", "Mỗi thứ Sáu"], ["month", "Mỗi tháng"], ["off", "Tắt"]])}
          {num("scanMinutes", "Đọc mail mỗi (phút)")}{num("followupDays", "Nhắc mail chưa trả lời sau (ngày)")}{num("discoverDays", "Tìm loại việc trong (ngày)")}
          {num("retentionDays", "Giữ nhật ký và mail (ngày)")}
          <Field label="Giao diện">{(id) => <Select id={id} value={theme} onChange={(e) => { setTheme(e.target.value); try { localStorage.setItem("theme", e.target.value); } catch { /* storage may be blocked */ } document.documentElement.dataset.theme = e.target.value === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : e.target.value; }}><option value="system">Theo máy</option><option value="light">Sáng</option><option value="dark">Tối</option></Select>}</Field>
        </div>
      </Panel>
      <Panel title="AI và chất lượng" note={`30 ngày qua: ${calls} lượt gọi AI, ${tokens.toLocaleString("vi-VN")} token.${decided ? ` Bạn duyệt không cần sửa ${Math.round((d.quality.ok / decided) * 100)}% trong ${decided} đề xuất, phải dặn thêm ${d.quality.asked} lần.` : ""}`}>
        {tokens > 0 && <div className="mb-4 flex h-20 items-end gap-1" role="img" aria-label="Token mỗi ngày">{Object.entries(days).map(([k, v]) => <span key={k} title={`${k}: ${v.toLocaleString("vi-VN")} token`} className="max-w-6 flex-1 rounded-t bg-accent" style={{ height: `${Math.max(4, (v / max) * 100)}%` }} />)}</div>}
        <div className="grid gap-4 sm:grid-cols-3">
          {num("aiDailyCalls", "Tối đa lượt AI mỗi ngày")}
          {(["modelFast", "modelSmart"] as const).map((k) => <Field key={k} label={k === "modelFast" ? "Model rẻ" : "Model soạn nháp"}>{(id) => <Input id={id} key={c[k]} defaultValue={c[k]} onBlur={(e) => e.target.value.trim() !== c[k] && put({ [k]: e.target.value.trim() })} />}</Field>)}
        </div>
      </Panel>
      <Panel title="Hệ thống" note={`Phiên bản ${d.version}. Dữ liệu ${d.dbBytes ? (d.dbBytes / 1048576).toFixed(1) : "?"} MB trên 500 MB của gói miễn phí.${d.updateRepo ? "" : " Kiểm tra bản mới đang tắt vì chưa đặt UPDATE_REPO."}`}>
        {d.jobs.length ? <ul className="divide-y divide-line text-sm">{d.jobs.map((j: any) => <li key={j.name} className="flex flex-wrap justify-between gap-2 py-1.5"><span className="font-medium">{j.name}</span><span className={j.error ? "text-warn" : "text-muted"}>{j.error ?? `Chạy ${when(j.last_run)}`}</span></li>)}</ul> : <Empty>Chưa có việc nền nào chạy.</Empty>}
        <details className="mt-3 text-sm"><summary className="cursor-pointer font-medium text-accent">Nhật ký gần đây</summary><ul className="mt-2 max-h-64 overflow-auto">{d.events.map((e: any) => <li key={e.id} className="flex gap-3 py-0.5"><span className="shrink-0 text-muted">{when(e.ts)}</span><span className="[overflow-wrap:anywhere]">{e.kind} {e.ref}</span></li>)}</ul></details>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => out("json")}>Tải sao lưu</Button><Button onClick={() => out("md")}>Tải bộ não dạng Markdown</Button>
          <Button onClick={() => act.mutate({ path: "/logout" })}>Đăng xuất</Button><Button kind="warn" onClick={() => confirm("Đăng xuất mọi thiết bị?") && act.mutate({ path: "/logout-all" })}>Đăng xuất {d.sessions} thiết bị</Button>
        </div>
      </Panel>
      <Panel title="Xoá toàn bộ dữ liệu" note="Xoá việc, mail đã phân loại, bộ não, khách và hồ sơ. Không khôi phục được. Kết nối và khoá vẫn giữ.">
        <div className="flex flex-wrap gap-2"><Input aria-label="Gõ XOA HET để xác nhận" className="!w-56" placeholder="Gõ XOA HET" value={wipe} onChange={(e) => setWipe(e.target.value)} /><Button kind="warn" disabled={wipe !== "XOA HET"} onClick={() => act.mutate({ path: "/erase", data: { confirm: wipe }, done: "Đã xoá hết." }, { onSuccess: () => setWipe("") })}>Xoá hết</Button></div>
      </Panel>
    </div>
  );
}
