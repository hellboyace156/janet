import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, Area, Button, day, Empty, Fail, Field, Input, Linked, Loading, Panel, Select, Tag, useAct } from "../ui.tsx";

const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** The selected note in the middle, its neighbours around it. */
function Web({ node, links, pick }: { node: any; links: any[]; pick: (id: number) => void }) {
  const near = links.slice(0, 8), W = 340, H = 230, cx = W / 2, cy = H / 2;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mx-auto w-full max-w-md" role="group" aria-label="Các mục liên kết">
      {near.map((n, i) => {
        const a = (i / near.length) * Math.PI * 2 - Math.PI / 2, x = cx + Math.cos(a) * 118, y = cy + Math.sin(a) * 82;
        return (
          <g key={n.id + n.rel} opacity={n.valid_to ? 0.55 : 1}>
            <line x1={cx} y1={cy} x2={x} y2={y} stroke="var(--line)" strokeWidth={1 + Math.min(n.weight, 4)} strokeDasharray={n.valid_to ? "4 4" : undefined} />
            <g role="button" tabIndex={0} aria-label={n.title} onClick={() => pick(n.id)} onKeyDown={(e) => e.key === "Enter" && pick(n.id)}>
              <circle cx={x} cy={y} r="9" fill="var(--tint)" stroke="var(--accent)" strokeWidth="2" />
              <text x={x} y={y + 23} textAnchor="middle" fontSize="11" fill="var(--ink)">{short(n.title, 18)}</text>
            </g>
          </g>
        );
      })}
      <circle cx={cx} cy={cy} r="15" fill="var(--accent)" />
      <text x={cx} y={cy + 30} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--ink)" stroke="var(--surface)" strokeWidth="4" paintOrder="stroke">{short(node.title, 26)}</text>
    </svg>
  );
}

function Detail({ id, pick }: { id: number; pick: (id: number | null) => void }) {
  const q = useQuery({ queryKey: ["node", id], queryFn: () => api(`/brain/${id}`) }), act = useAct();
  if (q.error) return <Panel><Fail error={q.error} /></Panel>;
  if (!q.data) return <Panel><Loading /></Panel>;
  const { node: n, links } = q.data;
  return (
    <Panel title={n.title} action={<Button small kind="quiet" onClick={() => pick(null)}>Đóng</Button>} className="lg:sticky lg:top-7">
      <p className="mb-2 flex flex-wrap gap-1.5"><Tag>#{n.id}</Tag><Tag>{n.client ?? "Chung"}</Tag>{n.layer === "inferred" && <Tag warn>Suy đoán</Tag>}{n.valid_to && <Tag warn>Bản cũ, đóng {day(n.valid_to)}</Tag>}</p>
      <p className="whitespace-pre-line text-sm [overflow-wrap:anywhere]"><Linked text={n.body || n.summary} /></p>
      {n.url && <p className="mt-2 text-sm"><Linked text={n.url} /></p>}
      <p className="mt-2 text-sm text-muted">Ghi {day(n.created)} · dùng {n.used} lần{n.expires ? ` · hết hạn ${day(n.expires)}` : ""}</p>
      {links.length ? <Web node={n} links={links} pick={pick} /> : <p className="mt-3 text-sm text-muted">Chưa nối với mục nào. Ghi cùng một #thẻ để JANET tự nối.</p>}
      <Button small kind="warn" className="mt-3" onClick={() => confirm(`Quên hẳn "${n.title}"? Bản cũ, liên kết và tóm tắt mail của mục này cũng bị xoá.`) && act.mutate({ path: `/brain/${n.id}`, method: "DELETE", done: "Đã quên hẳn mục này." }, { onSuccess: () => pick(null) })}>Quên mục này</Button>
    </Panel>
  );
}

export function BrainPage() {
  const [client, setClient] = useState("all"), [text, setText] = useState(""), [find, setFind] = useState(""), [sel, setSel] = useState<number | null>(null), [add, setAdd] = useState(false);
  const [f, setF] = useState({ title: "", body: "", tags: "", url: "", client_id: "" }), act = useAct();
  const clients = useQuery({ queryKey: ["clients"], queryFn: () => api("/clients") });
  const q = useQuery({ queryKey: ["brain", client, find], queryFn: () => api(`/brain?${new URLSearchParams({ client, ...(find ? { q: find } : {}) })}`), placeholderData: (p: any) => p });
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const bind = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  return (
    <div className={`grid items-start gap-5 ${sel ? "lg:grid-cols-[minmax(0,1fr)_23rem]" : ""}`}>
      {sel && <div className="lg:order-2"><Detail id={sel} pick={(x) => { setSel(x); scrollTo({ top: 0 }); }} /></div>}
      <div className="min-w-0 space-y-5">
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setFind(text.trim()); }}>
          <Input aria-label="Tìm trong bộ não" className="flex-1 basis-52" placeholder="Tìm không cần dấu" value={text} onChange={(e) => { setText(e.target.value); if (!e.target.value) setFind(""); }} />
          <Select aria-label="Khách" className="flex-1 basis-36 sm:!w-auto sm:flex-none" value={client} onChange={(e) => setClient(e.target.value)}>
            <option value="all">Mọi khách</option><option value="none">Chung</option>{clients.data?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Button type="submit">Tìm</Button><Button kind="main" onClick={() => setAdd(!add)}>Ghi nhớ</Button>
        </form>
        {add && (
          <Panel title="Ghi một mục mới" note="Trùng tên với mục cũ của cùng khách thì mục cũ được đóng lại, không mất.">
            <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: "/brain", data: { ...f, tags: f.tags.split(",").map((x) => x.trim()) }, done: "Đã nhớ." }, { onSuccess: () => { setAdd(false); setF({ title: "", body: "", tags: "", url: "", client_id: "" }); } }); }}>
              <Field label="Tên mục">{(id) => <Input id={id} required {...bind("title")} />}</Field>
              <Field label="Khách">{(id) => <Select id={id} {...bind("client_id")}><option value="">Chung</option>{clients.data?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
              <div className="sm:col-span-2"><Field label="Nội dung">{(id) => <Area id={id} required {...bind("body")} />}</Field></div>
              <Field label="Thẻ">{(id) => <Input id={id} placeholder="menu, giá" {...bind("tags")} />}</Field>
              <Field label="Link bản gốc">{(id) => <Input id={id} type="url" placeholder="https://" {...bind("url")} />}</Field>
              <div><Button type="submit" kind="main" disabled={act.isPending}>Lưu</Button></div>
            </form>
          </Panel>
        )}
        <Panel title={find ? `Kết quả cho "${find}"` : "Mới ghi gần đây"} note={q.data.areas?.length ? q.data.areas.map((a: any) => `${a.name ?? "Chung"} ${a.n}`).join(" · ") : undefined}>
          {!!q.data.elsewhere?.length && <p className="mb-2 text-sm text-muted">Có mục liên quan ở: {q.data.elsewhere.join(", ")}.</p>}
          {q.data.nodes.length ? (
            <ul className="divide-y divide-line">
              {q.data.nodes.map((n: any) => (
                <li key={n.id}>
                  <button type="button" onClick={() => setSel(n.id)} className={`w-full rounded-lg px-2 py-3 text-left hover:bg-sunk ${sel === n.id ? "bg-tint" : ""}`}>
                    <span className="flex flex-wrap items-baseline gap-x-2"><span className="font-medium [overflow-wrap:anywhere]">{n.title}</span><span className="text-sm text-muted">{n.client ?? "Chung"} · {day(n.created)}</span></span>
                    <span className="line-clamp-2 text-sm">{n.summary}</span>
                    {n.tags && <span className="mt-1 flex flex-wrap gap-1">{n.tags.split(",").map((t: string) => <Tag key={t}>#{t}</Tag>)}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : <Empty>{find ? "Không có mục nào khớp." : 'Bộ não đang trống. Nhắn "ghi nhớ: ..." trên Zalo hoặc bấm Ghi nhớ.'}</Empty>}
        </Panel>
      </div>
    </div>
  );
}
