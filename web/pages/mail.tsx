import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CATEGORIES } from "../../shared/config.ts";
import { Go, type State } from "../main.tsx";
import { api, Button, day, Empty, Fail, Loading, money, Panel, Select, Tag, useAct, useToast, when } from "../ui.tsx";

export function MailPage({ s }: { s: State }) {
  const [cat, setCat] = useState(""), act = useAct(), toast = useToast();
  const q = useQuery({ queryKey: ["mail", cat], queryFn: () => api(`/mail${cat ? `?category=${cat}` : ""}`), placeholderData: (p: any) => p });
  const ren = useQuery({ queryKey: ["renewals"], queryFn: () => api("/renewals") });
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (p.get("error")) toast(p.get("error")!, true);
    if (p.get("connected")) toast("Đã nối mail. JANET đọc mail mới từ bây giờ.");
    if (location.search) history.replaceState(null, "", "/mail");
  }, [toast]);
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const d = q.data;
  const connect = () => api("/google/start").then((r) => { location.href = r.url; }, (e) => toast(e.message, true));
  return (
    <div className="space-y-5">
      <Panel title="Tài khoản mail" note="JANET đọc, gắn nhãn và tạo bản nháp. Trong mã không có lệnh gửi hay xoá mail." action={d.google ? <Button small kind="main" onClick={connect}>Nối tài khoản</Button> : undefined}>
        {!d.google && <Empty>Cần Client ID của Google trước. <Go to="/settings" className="font-semibold text-accent underline">Nhập trong Cài đặt</Go></Empty>}
        {d.google && !d.accounts.length && <Empty>Chưa nối tài khoản nào. Nên bắt đầu bằng mail cá nhân; mail công ty thì hỏi chính sách công ty trước.</Empty>}
        <ul className="divide-y divide-line">
          {d.accounts.map((a: any) => {
            const scan = a.scan_state && JSON.parse(a.scan_state);
            return (
              <li key={a.id} className="flex flex-wrap items-center gap-2 py-3">
                <div className="min-w-0 flex-1 basis-60">
                  <p className="truncate font-medium">{a.email}</p>
                  <p className={`text-sm ${a.error ? "text-warn" : "text-muted"}`}>{a.error ?? (!a.enabled ? "Đang tạm dừng" : scan ? `Đang tìm loại việc, đã đọc ${scan.read} mail` : a.last_scan ? `Đọc lần cuối ${when(a.last_scan)}` : "Sẽ đọc trong vài phút")}</p>
                </div>
                <Button small disabled={!!scan || !a.enabled} onClick={() => act.mutate({ path: `/accounts/${a.id}`, data: { action: "discover" }, done: `Bắt đầu đọc ${s.config!.discoverDays} ngày mail. Xong sẽ báo.` })}>Tìm loại việc</Button>
                <Button small onClick={() => act.mutate({ path: `/accounts/${a.id}`, data: { action: "toggle" } })}>{a.enabled ? "Tạm dừng" : "Bật lại"}</Button>
                <Button small kind="warn" onClick={() => confirm(`Ngắt ${a.email}? Danh sách mail đã phân loại của tài khoản này sẽ bị xoá khỏi JANET. Mail thật không bị ảnh hưởng.`) && act.mutate({ path: `/accounts/${a.id}`, data: { action: "remove" }, done: "Đã ngắt." })}>Ngắt</Button>
              </li>
            );
          })}
        </ul>
      </Panel>
      <Panel title="Mail đã phân loại" note="Sửa loại một lần, mail sau từ người đó tự vào đúng chỗ." action={<Select aria-label="Lọc theo loại" className="!w-auto" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Tất cả</option>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}>
        {d.mails.length ? (
          <ul className="divide-y divide-line">
            {d.mails.map((m: any) => (
              <li key={m.id} className="grid gap-x-4 gap-y-1 py-3 sm:grid-cols-[minmax(0,1fr)_11.5rem]">
                <div className="min-w-0">
                  <a className="font-medium hover:underline [overflow-wrap:anywhere]" target="_blank" rel="noreferrer" href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(m.account)}#all/${m.thread_id}`}>{m.subject || "(không có tiêu đề)"}</a>
                  <p className="truncate text-sm text-muted">{m.from_name} · {when(m.date)}{m.client ? ` · ${m.client}` : ""}</p>
                  {m.risk && <p className="mt-1 text-sm"><Tag warn>Dấu hiệu lừa đảo</Tag> {m.risk}</p>}
                  <p className="line-clamp-2 text-sm">{m.summary}</p>
                </div>
                <div>
                  <Select aria-label={`Loại của ${m.subject}`} value={m.category} onChange={(e) => act.mutate({ path: `/mail/${m.id}/category`, data: { category: e.target.value }, done: `Đã nhớ cho mọi mail từ ${m.from_addr}.` })}>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
                  <p className="mt-1 text-xs text-muted">Theo {m.decided_by}</p>
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>Chưa có mail nào ở mục này.</Empty>}
      </Panel>
      <Panel title="Sổ gia hạn" note="Trích từ mail bằng mã. Dịch vụ tự gia hạn chỉ ghi vào đây và gom báo ngày 1 và 15.">
        {ren.data?.length ? (
          <div className="overflow-x-auto"><table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="text-muted"><tr>{["Dịch vụ", "Hạn", "Số tiền", "Kiểu", ""].map((h) => <th key={h} className="pb-2 pr-3 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">{ren.data.map((r: any) => (
              <tr key={r.id} className={r.status === "open" ? "" : "text-muted"}>
                <td className="py-2 pr-3 font-medium">{r.url ? <a href={r.url} target="_blank" rel="noreferrer" className="hover:underline">{r.service}</a> : r.service}{r.client && <span className="font-normal text-muted"> · {r.client}</span>}</td>
                <td className="pr-3 tabular-nums">{day(r.due)}</td>
                <td className="pr-3 tabular-nums">{money(r.amount, r.currency) || "chưa rõ"}{r.prev_amount != null && r.amount > r.prev_amount && <> <Tag warn>tăng từ {money(r.prev_amount, r.currency)}</Tag></>}</td>
                <td className="pr-3">{r.auto ? "Tự gia hạn" : "Cần thao tác"}</td>
                <td className="text-right"><Button small kind="quiet" aria-label={`Xoá ${r.service}`} onClick={() => confirm(`Xoá ${r.service} khỏi sổ?`) && act.mutate({ path: `/renewals/${r.id}`, method: "DELETE", done: "Đã xoá khỏi sổ." })}>Xoá</Button></td>
              </tr>))}</tbody>
          </table></div>
        ) : <Empty>Chưa có khoản nào. JANET tự ghi khi thấy mail gia hạn.</Empty>}
      </Panel>
      {!!d.rules.length && (
        <Panel title="Luật bạn đã dạy">
          <ul className="flex flex-wrap gap-2">{d.rules.map((r: any) => <li key={r.id} className="flex items-center gap-2 rounded-lg bg-sunk py-1 pl-3 pr-1 text-sm"><span>{r.pattern} → {(CATEGORIES as any)[r.category]}</span><Button small kind="quiet" aria-label={`Xoá luật ${r.pattern}`} onClick={() => act.mutate({ path: `/rules/${r.id}`, method: "DELETE", done: "Đã xoá luật." })}>Xoá</Button></li>)}</ul>
        </Panel>
      )}
    </div>
  );
}
