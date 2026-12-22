import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, FileText, ListChecks, Mail, Sparkles, Trash2 } from "lucide-react";
import { WORK, type WorkKind } from "../../shared/work.ts";
import type { State } from "../main.tsx";
import { api, Area, Button, Empty, Fail, Field, Input, Loading, Panel, Select, Tag, useAct, useToast, when } from "../ui.tsx";

const local = (ts: number | null) => (ts ? new Date(ts - new Date(ts).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "");

function Steps({ plan, done, calendar }: { plan: { steps: { title: string; due: number | null }[]; client_id: number | null; goal: string }; done: () => void; calendar: boolean }) {
  const act = useAct(), [rows, set] = useState(plan.steps.map((s) => ({ ...s, on: true }))), [cal, setCal] = useState(calendar);
  const patch = (i: number, p: Partial<(typeof rows)[number]>) => set(rows.map((r, j) => (i === j ? { ...r, ...p } : r)));
  const picked = rows.filter((r) => r.on && r.title.trim());
  return (
    <Panel title="Các bước đề xuất" note="Sửa, bỏ chọn rồi thêm vào danh sách việc.">
      <ul className="space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={r.on} aria-label={`Chọn bước ${i + 1}`} onChange={(e) => patch(i, { on: e.target.checked })} />
            <Input aria-label={`Bước ${i + 1}`} className="min-w-0 flex-1 basis-56" value={r.title} onChange={(e) => patch(i, { title: e.target.value })} />
            <Input aria-label={`Giờ bước ${i + 1}`} type="datetime-local" className="!w-auto" value={local(r.due)} onChange={(e) => patch(i, { due: e.target.value ? new Date(e.target.value).getTime() : null })} />
          </li>
        ))}
      </ul>
      {calendar && <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={cal} onChange={(e) => setCal(e.target.checked)} /> Thêm cả vào Google Calendar</label>}
      <Button kind="main" className="mt-3" disabled={!picked.length || act.isPending} onClick={() => act.mutate({ path: "/tasks-bulk", data: { items: picked, client_id: plan.client_id, calendar: cal, goal: plan.goal } }, { onSuccess: done })}>Thêm {picked.length} việc</Button>
    </Panel>
  );
}

function Result({ id, close }: { id: number; close: () => void }) {
  const q = useQuery({ queryKey: ["work", id], queryFn: () => api(`/works/${id}`) }), act = useAct(), toast = useToast();
  const [text, setText] = useState(""), [how, setHow] = useState(""), [to, setTo] = useState("");
  useEffect(() => { if (q.data) setText(q.data.output); }, [q.data?.output]);
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const w = q.data, changed = text !== w.output;
  const run = async (data: unknown, then?: () => void) => {
    if (changed) await api(`/works/${id}`, { action: "save", output: text });
    act.mutate({ path: `/works/${id}`, data }, { onSuccess: then });
  };
  return (
    <Panel title={w.title} note={<>{WORK[w.kind as WorkKind]?.label}{w.client ? ` · ${w.client}` : ""} · {when(w.updated)}</>} action={<Button small kind="quiet" aria-label="Xoá bản soạn" onClick={() => confirm("Xoá bản soạn này?") && act.mutate({ path: `/works/${id}`, method: "DELETE", done: "Đã xoá." }, { onSuccess: close })}><Trash2 size={16} aria-hidden /></Button>}>
      <Area aria-label="Nội dung" rows={Math.min(22, Math.max(8, text.split("\n").length + 2))} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button small kind="main" onClick={() => navigator.clipboard.writeText(text).then(() => toast("Đã chép."), () => toast("Trình duyệt không cho chép.", true))}><Copy size={15} aria-hidden /> Chép</Button>
        <Button small disabled={act.isPending} onClick={() => run({ action: "doc" })}><FileText size={15} aria-hidden /> Tạo Google Doc</Button>
        {(w.kind === "mail" || w.kind === "quote" || w.kind === "report") && <><Input aria-label="Người nhận" type="email" placeholder="Người nhận (có thể bỏ trống)" className="!min-h-9 !w-auto flex-1 basis-48 text-sm" value={to} onChange={(e) => setTo(e.target.value)} /><Button small disabled={act.isPending} onClick={() => run({ action: "draft", to })}><Mail size={15} aria-hidden /> Lưu nháp Gmail</Button></>}
        {changed && <Button small onClick={() => act.mutate({ path: `/works/${id}`, data: { action: "save", output: text } })}>Lưu sửa</Button>}
      </div>
      {w.link && <p className="mt-2 text-sm"><a className="font-semibold text-accent underline" href={w.link} target="_blank" rel="noreferrer">Mở Google Doc</a></p>}
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void run({ action: "refine", instruction: how }, () => setHow("")); }}>
        <Input aria-label="Yêu cầu sửa" placeholder="Bảo JANET sửa: ngắn hơn, trang trọng hơn, thêm ưu đãi…" value={how} onChange={(e) => setHow(e.target.value)} />
        <Button type="submit" disabled={!how.trim() || act.isPending}>{act.isPending ? "Đang làm…" : "Sửa"}</Button>
      </form>
    </Panel>
  );
}

export function WorkPage({ s }: { s: State }) {
  const params = new URLSearchParams(location.search), qc = useQueryClient(), toast = useToast();
  const [kind, setKind] = useState<WorkKind>(() => (Object.hasOwn(WORK, params.get("kind") ?? "") ? (params.get("kind") as WorkKind) : "mail"));
  const [client, setClient] = useState(params.get("client") ?? ""), [lang, setLang] = useState(""), [request, setRequest] = useState(params.get("q") ?? "");
  const [open, setOpen] = useState<number | null>(Number(params.get("id")) || null), [busy, setBusy] = useState(""), [plan, setPlan] = useState<any>(null);
  const clients = useQuery({ queryKey: ["clients"], queryFn: () => api("/clients") });
  const works = useQuery({ queryKey: ["works", client], queryFn: () => api(`/works${client ? `?client=${client}` : ""}`) });
  const agenda = useQuery({ queryKey: ["agenda"], queryFn: () => api("/agenda") });
  const go = async (what: "work" | "plan") => {
    setBusy(what);
    try {
      if (what === "plan") setPlan({ ...(await api("/plan", { request, client_id: client || null })), goal: request.trim().slice(0, 120) });
      else { setOpen((await api("/works", { kind, request, client_id: client || null, language: lang })).id); await qc.invalidateQueries({ queryKey: ["works"] }); }
    } catch (e) { toast((e as Error).message, true); }
    setBusy("");
  };
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="min-w-0 space-y-5">
        <Panel>
          <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Loại việc">
            {Object.entries(WORK).map(([k, v]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k as WorkKind)} className={`min-h-9 rounded-full border px-3 text-sm font-medium ${kind === k ? "border-accent bg-tint text-accent" : "border-line text-muted hover:text-ink"}`}>{v.label}</button>)}
          </div>
          <Area aria-label="Yêu cầu" rows={4} placeholder={WORK[kind].hint} value={request} onChange={(e) => setRequest(e.target.value)} />
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Cho khách">{(id) => <Select id={id} value={client} onChange={(e) => setClient(e.target.value)}><option value="">Không chọn / tự nhận ra</option>{(clients.data ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
            <Field label="Ngôn ngữ">{(id) => <Select id={id} value={lang || WORK[kind].lang} onChange={(e) => setLang(e.target.value)}><option value="vi">Tiếng Việt</option><option value="en">English</option></Select>}</Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button kind="main" disabled={!request.trim() || !!busy} onClick={() => go("work")}><Sparkles size={17} aria-hidden /> {busy === "work" ? "Đang soạn…" : "Soạn"}</Button>
            <Button disabled={!request.trim() || !!busy} onClick={() => go("plan")}><ListChecks size={17} aria-hidden /> {busy === "plan" ? "Đang chia…" : "Chia thành việc"}</Button>
          </div>
          <p className="mt-2 text-xs text-muted">Nội dung gửi qua Gemini gói miễn phí, Google được dùng để cải thiện sản phẩm. Đừng dán mật khẩu hay dữ liệu nhạy cảm của khách.</p>
        </Panel>
        {plan && <Steps key={JSON.stringify(plan)} plan={plan} calendar={!!agenda.data?.connected} done={() => setPlan(null)} />}
        {open && <Result key={open} id={open} close={() => setOpen(null)} />}
      </div>
      <Panel title="Đã soạn" note={client ? "Của khách đang chọn." : undefined}>
        {works.data?.length ? (
          <ul className="-mx-2 max-h-[70vh] space-y-0.5 overflow-y-auto">
            {works.data.map((w: any) => (
              <li key={w.id}><button type="button" onClick={() => setOpen(w.id)} className={`w-full rounded-lg px-2 py-2 text-left ${open === w.id ? "bg-tint" : "hover:bg-sunk"}`}>
                <span className="line-clamp-2 text-sm font-medium">{w.title}</span>
                <span className="text-xs text-muted"><Tag>{WORK[w.kind as WorkKind]?.label}</Tag> {w.client ? `${w.client} · ` : ""}{when(w.updated)}</span>
              </button></li>
            ))}
          </ul>
        ) : <Empty>Bản soạn sẽ nằm ở đây, theo từng khách.</Empty>}
      </Panel>
    </div>
  );
}
