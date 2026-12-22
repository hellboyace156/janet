import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { WORK } from "../../shared/work.ts";
import { Go, go } from "../main.tsx";
import { api, Area, Button, Empty, Fail, Field, Input, Loading, Panel, Select, Tag, useAct, useToast, when } from "../ui.tsx";

const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const BLANK = { name: "", aliases: [], domains: [], priority: 2, tone: "", avoid: "", colors: "", quote_template: "", quote_url: "", notes: "" };

function Form({ c, close }: { c: any; close: () => void }) {
  const act = useAct(), [f, set] = useState({ ...c, aliases: c.aliases.join(", "), domains: c.domains.join(", ") });
  const bind = (k: string) => ({ value: f[k], onChange: (e: { target: { value: string } }) => set({ ...f, [k]: e.target.value }) });
  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: "/clients", data: { ...f, aliases: list(f.aliases), domains: list(f.domains) }, done: "Đã lưu hồ sơ khách." }, { onSuccess: close }); }}>
      <Field label="Tên khách">{(id) => <Input id={id} required {...bind("name")} />}</Field>
      <Field label="Mức ưu tiên">{(id) => <Select id={id} {...bind("priority")}>{["1, việc chính", "2, khách trả phí", "3, việc riêng", "4, làm khi rảnh"].map((x, i) => <option key={x} value={i + 1}>{x}</option>)}</Select>}</Field>
      <Field label="Tên gọi khác" hint="Để nhận ra khách trong tin nhắn.">{(id) => <Input id={id} {...bind("aliases")} />}</Field>
      <Field label="Tên miền mail" hint="Dùng để nhận mail và bắt tên miền giả.">{(id) => <Input id={id} placeholder="khach.vn" {...bind("domains")} />}</Field>
      <Field label="Giọng điệu">{(id) => <Input id={id} placeholder="Trang trọng, ngắn" {...bind("tone")} />}</Field>
      <Field label="Từ cần tránh">{(id) => <Input id={id} {...bind("avoid")} />}</Field>
      <Field label="Màu thương hiệu">{(id) => <Input id={id} {...bind("colors")} />}</Field>
      <Field label="Link Sheet báo giá">{(id) => <Input id={id} type="url" placeholder="https://docs.google.com/…" {...bind("quote_url")} />}</Field>
      <div className="sm:col-span-2"><Field label="Mẫu báo giá" hint="JANET dựa vào mẫu này khi soạn nháp. Thiếu giá thì để trống cho bạn điền.">{(id) => <Area id={id} {...bind("quote_template")} />}</Field></div>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" kind="main" disabled={act.isPending}>Lưu</Button><Button kind="quiet" onClick={close}>Thôi</Button>
        {f.id && <Button kind="warn" className="sm:ml-auto" onClick={() => confirm(`Xoá hồ sơ ${f.name}?`) && act.mutate({ path: `/clients/${f.id}`, method: "DELETE", done: "Đã xoá." }, { onSuccess: close })}>Xoá</Button>}
      </div>
    </form>
  );
}

function Hub({ c }: { c: any }) {
  const q = useQuery({ queryKey: ["hub", c.id], queryFn: () => api(`/clients/${c.id}/hub`) }), toast = useToast(), act = useAct();
  const [find, setFind] = useState(c.name), [files, setFiles] = useState<any[] | null>(null), [busy, setBusy] = useState(false), [task, setTask] = useState("");
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const d = q.data;
  const search = () => { setBusy(true); api(`/drive?q=${encodeURIComponent(find)}`).then((r) => setFiles(r), (e) => toast(e.message, true)).finally(() => setBusy(false)); };
  const head = (t: string) => <h3 className="mb-1 text-sm font-semibold text-muted">{t}</h3>;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {(["mail", "message", "social", "quote", "report", "plan"] as const).map((k) => <Button key={k} small onClick={() => go(`/work?kind=${k}&client=${c.id}`)}>{WORK[k].label}</Button>)}
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="min-w-0">
          {head("Việc đang mở")}
          {d.tasks.length ? <ul className="divide-y divide-line">{d.tasks.map((t: any) => <li key={t.id} className="flex items-center gap-2 py-1.5"><span className="min-w-0 flex-1 text-sm"><b className="font-medium">{t.title}</b>{t.due && <span className="text-muted"> · {when(t.due)}</span>}</span><Button small aria-label={`Xong: ${t.title}`} onClick={() => act.mutate({ path: `/tasks/${t.id}`, data: { action: "done" }, done: "Xong." })}><Check size={15} aria-hidden /></Button></li>)}</ul> : <p className="text-sm text-muted">Chưa có.</p>}
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: "/tasks-bulk", data: { client_id: c.id, items: [{ title: task }] } }, { onSuccess: () => setTask("") }); }}>
            <Input aria-label={`Việc mới cho ${c.name}`} placeholder="Việc mới cho khách này" value={task} onChange={(e) => setTask(e.target.value)} /><Button type="submit" disabled={!task.trim()}>Thêm</Button>
          </form>
        </div>
        <div className="min-w-0">
          {head("Đã soạn gần đây")}
          {d.works.length ? <ul className="space-y-1">{d.works.map((w: any) => <li key={w.id}><Go to={`/work?id=${w.id}&client=${c.id}`} className="block truncate text-sm font-medium text-accent hover:underline">{w.title}</Go></li>)}</ul> : <p className="text-sm text-muted">Chưa có.</p>}
        </div>
        <div className="min-w-0">
          {head("Ghi chú")}
          {d.notes.length ? <ul className="space-y-1">{d.notes.map((n: any) => <li key={n.id} className="text-sm [overflow-wrap:anywhere]">{n.url ? <a href={n.url} target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">{n.title}</a> : n.title}</li>)}</ul> : <p className="text-sm text-muted">Chưa có. Nhắn "ghi nhớ: {c.name} …" để thêm.</p>}
        </div>
        <div className="min-w-0">
          {head("File trong Drive")}
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); search(); }}><Input aria-label="Tìm file" value={find} onChange={(e) => setFind(e.target.value)} /><Button type="submit" disabled={busy || !find.trim()}>Tìm</Button></form>
          {files && (files.length ? <ul className="mt-2 space-y-1">{files.map((f) => <li key={f.id}><a href={f.webViewLink} target="_blank" rel="noreferrer" className="block truncate text-sm font-medium text-accent hover:underline">{f.name}</a></li>)}</ul> : <p className="mt-2 text-sm text-muted">Không thấy file nào.</p>)}
        </div>
      </div>
      {!!d.mails.length && <div>{head("Mail gần đây")}<ul className="space-y-1">{d.mails.map((m: any) => <li key={m.id} className="truncate text-sm"><a className="font-medium hover:underline" target="_blank" rel="noreferrer" href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(m.account)}#all/${m.thread_id}`}>{m.subject || "(không có tiêu đề)"}</a> <span className="text-muted">· {m.from_name}</span></li>)}</ul></div>}
    </div>
  );
}

export function Clients() {
  const q = useQuery({ queryKey: ["clients"], queryFn: () => api("/clients") }), [open, setOpen] = useState<number | "new" | null>(null), [hub, setHub] = useState<number | null>(null);
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  return (
    <div className="space-y-5">
      <Button kind="main" onClick={() => setOpen("new")}>Thêm khách</Button>
      {open === "new" && <Panel title="Khách mới"><Form c={BLANK} close={() => setOpen(null)} /></Panel>}
      <Panel title="Khách của bạn" note="Việc, bản soạn, ghi chú, file và mail tách theo từng khách.">
        {q.data.length ? (
          <ul className="divide-y divide-line">
            {q.data.map((c: any) => (
              <li key={c.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><p className="font-medium">{c.name} <Tag>Ưu tiên {c.priority}</Tag></p><p className="text-sm text-muted">{[c.domains.join(", "), c.tone].filter(Boolean).join(" · ") || "Chưa có tên miền và giọng điệu"}</p></div>
                  <div className="flex gap-2"><Button small kind={hub === c.id ? "main" : "plain"} onClick={() => { setHub(hub === c.id ? null : c.id); setOpen(null); }}>Làm việc</Button><Button small kind="quiet" onClick={() => { setOpen(open === c.id ? null : c.id); setHub(null); }}>Sửa</Button></div>
                </div>
                {hub === c.id && <div className="mt-3 border-t border-line pt-4"><Hub c={c} /></div>}
                {open === c.id && <div className="mt-3 border-t border-line pt-4"><Form c={c} close={() => setOpen(null)} /></div>}
              </li>
            ))}
          </ul>
        ) : <Empty>Chưa có khách nào. Thêm tên và tên miền mail để JANET phân loại đúng.</Empty>}
      </Panel>
    </div>
  );
}
