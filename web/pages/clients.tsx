import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, Area, Button, Empty, Fail, Field, Input, Loading, Panel, Select, Tag, useAct } from "../ui.tsx";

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

export function Clients() {
  const q = useQuery({ queryKey: ["clients"], queryFn: () => api("/clients") }), [open, setOpen] = useState<number | "new" | null>(null);
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  return (
    <div className="space-y-5">
      <Button kind="main" onClick={() => setOpen("new")}>Thêm khách</Button>
      {open === "new" && <Panel title="Khách mới"><Form c={BLANK} close={() => setOpen(null)} /></Panel>}
      <Panel title="Hồ sơ khách" note="Ghi nhớ, mail và bản nháp được tách theo từng khách.">
        {q.data.length ? (
          <ul className="divide-y divide-line">
            {q.data.map((c: any) => (
              <li key={c.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><p className="font-medium">{c.name} <Tag>Ưu tiên {c.priority}</Tag></p><p className="text-sm text-muted">{[c.domains.join(", "), c.tone].filter(Boolean).join(" · ") || "Chưa có tên miền và giọng điệu"}</p></div>
                  <Button small onClick={() => setOpen(open === c.id ? null : c.id)}>Sửa</Button>
                </div>
                {open === c.id && <div className="mt-3 border-t border-line pt-4"><Form c={c} close={() => setOpen(null)} /></div>}
              </li>
            ))}
          </ul>
        ) : <Empty>Chưa có khách nào. Thêm tên và tên miền mail để JANET phân loại đúng.</Empty>}
      </Panel>
    </div>
  );
}
