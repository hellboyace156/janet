import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CATEGORIES } from "../../shared/config.ts";
import { api, Area, Button, Empty, Fail, Field, Input, Loading, Panel, Select, Tag, useAct } from "../ui.tsx";

const WHO: Record<string, string> = { owner: "Tôi tự làm", person: "Người trong đội", agent: "AI" };
const PROMPT = "Việc: {viec}\nKhách: {khach}\nCách làm: {cach_lam}\nTóm tắt mail: {tom_tat}";
const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

function Editor({ line, close }: { line: any; close: () => void }) {
  const act = useAct(), [f, set] = useState({ ...line, prompt: line.prompt || PROMPT, senders: line.senders.join(", "), keywords: line.keywords.join(", ") });
  const bind = (k: string) => ({ value: f[k], onChange: (e: { target: { value: string } }) => set({ ...f, [k]: e.target.value }) });
  const save = (status: string) => act.mutate({ path: "/playbook", data: { ...f, level: Number(f.level), senders: list(f.senders), keywords: list(f.keywords), status }, done: "Đã lưu cách làm." }, { onSuccess: close });
  return (
    <form className="mt-3 grid gap-4 border-t border-line pt-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save("active"); }}>
      <Field label="Tên loại việc">{(id) => <Input id={id} required {...bind("name")} />}</Field>
      <Field label="Nhóm mail">{(id) => <Select id={id} {...bind("category")}>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
      <Field label="Người gửi" hint="Địa chỉ hoặc tên miền, cách nhau bằng dấu phẩy.">{(id) => <Input id={id} {...bind("senders")} />}</Field>
      <Field label="Từ khoá trong tiêu đề">{(id) => <Input id={id} {...bind("keywords")} />}</Field>
      <Field label="Ai làm">{(id) => <Select id={id} {...bind("who_kind")}>{Object.entries(WHO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
      <Field label="Tên người hoặc AI">{(id) => <Input id={id} disabled={f.who_kind === "owner"} {...bind("who")} />}</Field>
      <Field label="Công cụ">{(id) => <Input id={id} placeholder="Google Sheet, Canva…" {...bind("tool")} />}</Field>
      <Field label="Khi bạn duyệt">{(id) => <Select id={id} {...bind("level")}><option value={0}>Tạo việc, đưa prompt</option><option value={1}>Thêm link mở sẵn phiên làm việc</option></Select>}</Field>
      <div className="sm:col-span-2"><Field label="Các bước" hint="Mỗi dòng một bước.">{(id) => <Area id={id} {...bind("steps")} />}</Field></div>
      <div className="sm:col-span-2"><Field label="Mẫu prompt" hint="Biến dùng được: {viec} {khach} {cach_lam} {tom_tat} {nguoi_gui}">{(id) => <Area id={id} {...bind("prompt")} />}</Field></div>
      <div className="sm:col-span-2"><Field label="Điểm phải hỏi bạn">{(id) => <Input id={id} placeholder="Trước khi báo giá cho khách" {...bind("approval")} />}</Field></div>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" kind="main" disabled={act.isPending}>Lưu và dùng</Button>
        {f.id && f.status !== "ignored" && <Button onClick={() => save("ignored")}>Không cần loại này</Button>}
        <Button kind="quiet" onClick={close}>Thôi</Button>
        {f.id && <Button kind="warn" className="sm:ml-auto" onClick={() => confirm(`Xoá "${f.name}"?`) && act.mutate({ path: `/playbook/${f.id}`, method: "DELETE", done: "Đã xoá." }, { onSuccess: close })}>Xoá</Button>}
      </div>
    </form>
  );
}

export function Playbook() {
  const q = useQuery({ queryKey: ["playbook"], queryFn: () => api("/playbook"), refetchInterval: 60_000 }), act = useAct();
  const [open, setOpen] = useState<number | "new" | null>(null), [pick, setPick] = useState<number[]>([]);
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const { lines, scanning } = q.data;
  const group = (st: string) => lines.filter((l: any) => l.status === st);
  const row = (l: any) => (
    <li key={l.id} className="py-3">
      <div className="flex flex-wrap items-start gap-3">
        <input type="checkbox" aria-label={`Chọn ${l.name}`} checked={pick.includes(l.id)} onChange={(e) => setPick(e.target.checked ? [...pick, l.id] : pick.filter((x) => x !== l.id))} className="mt-1 h-5 w-5 accent-[var(--accent)]" />
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-medium">{l.name} <Tag>{(CATEGORIES as any)[l.category]}</Tag></p>
          <p className="text-sm text-muted">{l.examples} mail · {l.status === "active" ? `${WHO[l.who_kind]}${l.who ? `: ${l.who}` : ""}${l.tool ? `, ${l.tool}` : ""}` : l.samples[0] ? `Ví dụ: ${l.samples[0]}` : l.senders[0]}</p>
          {l.senders.length > 1 && <p className="mt-1 flex flex-wrap gap-1.5 text-sm">{l.senders.map((x: string) => <button key={x} type="button" title="Tách thành loại riêng" onClick={() => confirm(`Tách ${x} thành loại việc riêng?`) && act.mutate({ path: `/playbook/${l.id}/split`, data: { sender: x }, done: "Đã tách." })} className="rounded-md bg-sunk px-2 py-0.5 hover:underline">{x} · tách</button>)}</p>}
        </div>
        <Button small onClick={() => setOpen(open === l.id ? null : l.id)}>{l.status === "suggested" ? "Dặn cách làm" : "Sửa"}</Button>
      </div>
      {open === l.id && <Editor line={l} close={() => setOpen(null)} />}
    </li>
  );
  return (
    <div className="space-y-5">
      {scanning.map((x: any) => <p key={x.email} className="rounded-xl bg-tint px-4 py-3 text-sm">Đang đọc {x.email} để tìm loại việc. Đã đọc {JSON.parse(x.scan_state).read} mail.</p>)}
      <div className="flex flex-wrap gap-2">
        <Button kind="main" onClick={() => setOpen("new")}>Thêm loại việc</Button>
        {pick.length > 1 && <Button onClick={() => act.mutate({ path: "/playbook/merge", data: { ids: pick }, done: "Đã gộp." }, { onSuccess: () => setPick([]) })}>Gộp {pick.length} loại</Button>}
      </div>
      {open === "new" && <Panel title="Loại việc mới"><Editor line={{ name: "", category: "action", senders: [], keywords: [], who_kind: "owner", who: "", tool: "", steps: "", prompt: "", approval: "", level: 0 }} close={() => setOpen(null)} /></Panel>}
      {!!group("suggested").length && <Panel title="JANET thấy các loại việc này" note="Gộp, đổi tên hoặc bỏ, rồi dặn cách làm từng loại."><ul className="divide-y divide-line">{group("suggested").map(row)}</ul></Panel>}
      <Panel title="Đang dùng">{group("active").length ? <ul className="divide-y divide-line">{group("active").map(row)}</ul> : <Empty>Chưa có cách làm nào. Vào trang Mail bấm "Tìm loại việc", hoặc tự thêm ở trên.</Empty>}</Panel>
      {!!group("ignored").length && <Panel title="Đã bỏ"><ul className="divide-y divide-line">{group("ignored").map(row)}</ul></Panel>}
    </div>
  );
}
