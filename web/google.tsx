import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Upload } from "lucide-react";
import script from "../apps-script/janet-bridge.gs?raw";
import { api, Button, Fail, Input, Loading, Panel, Tag, useAct, useToast } from "./ui.tsx";

export const useGoogle = () => useQuery({ queryKey: ["google"], queryFn: () => api<{ ready: boolean; redirect: string; accounts: any[] }>("/google") });

export function GoogleButton({ label = "Đăng nhập với Google" }: { label?: string }) {
  const toast = useToast(), [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={busy} onClick={() => { setBusy(true); api("/google/start").then((r) => { location.href = r.url; }, (e) => { toast(e.message, true); setBusy(false); }); }}
      className="inline-flex min-h-11 items-center gap-3 rounded-lg border border-line bg-white px-4 font-medium text-[#1f1f1f] shadow-sm hover:bg-[#f7f8f8]">
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
        <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
        <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18z" />
        <path fill="#FBBC05" d="M3.96 10.71a5.4 5.4 0 0 1 0-3.42V4.96H.96a9 9 0 0 0 0 8.08l3-2.33z" />
        <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.59C13.47.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58z" />
      </svg>
      {label}
    </button>
  );
}

/** Only needed once per install: Google requires every app to identify itself. */
function Prepare({ redirect }: { redirect: string }) {
  const act = useAct(), toast = useToast(), [over, setOver] = useState(false);
  const take = (f?: File) => {
    if (!f) return;
    if (f.size > 8000) return toast("File này không giống file tải từ Google.", true);
    f.text().then((t) => act.mutate({ path: "/keys", data: { google_json: t }, done: "Xong. Bấm Đăng nhập với Google." }));
  };
  const link = (href: string, text: string) => <a href={href} target="_blank" rel="noreferrer" className="font-semibold text-accent underline underline-offset-2">{text}</a>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Làm một lần duy nhất (khoảng 5 phút). Sau đó chỉ còn nút đăng nhập.</p>
      <ol className="list-decimal space-y-1.5 pl-5 text-sm">
        <li>{link("https://console.cloud.google.com/projectcreate", "Tạo project")} tên JANET.</li>
        <li>{link("https://console.cloud.google.com/flows/enableapi?apiid=gmail.googleapis.com,calendar-json.googleapis.com,drive.googleapis.com", "Bật Gmail, Lịch, Drive")} bằng một lần bấm.</li>
        <li>{link("https://console.cloud.google.com/auth/overview", "Khai báo màn hình đồng ý")}: chọn External, điền tên và mail, rồi ở mục Audience bấm <b>Publish app</b>.</li>
        <li>{link("https://console.cloud.google.com/auth/clients/create", "Tạo OAuth Client")} loại <b>Web application</b>, thêm địa chỉ chuyển hướng bên dưới, rồi bấm <b>Download JSON</b>.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 break-all rounded bg-sunk px-2 py-1 text-sm">{redirect}</code>
        <Button small onClick={() => navigator.clipboard.writeText(redirect).then(() => toast("Đã chép."), () => toast("Trình duyệt không cho chép.", true))}><Copy size={14} aria-hidden /> Chép</Button>
      </div>
      <label onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]); }}
        className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center ${over ? "border-accent bg-tint" : "border-line hover:bg-sunk"}`}>
        <Upload size={22} aria-hidden className="text-accent" />
        <span className="font-medium">{act.isPending ? "Đang kiểm tra…" : "Thả file JSON vừa tải vào đây, hoặc bấm để chọn"}</span>
        <input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => { take(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
    </div>
  );
}

function Bridge({ open }: { open: boolean }) {
  const act = useAct(), toast = useToast(), [url, setUrl] = useState("");
  const copy = () => navigator.clipboard.writeText(script).then(() => toast("Đã chép mã."), () => toast("Trình duyệt không cho chép.", true));
  return (
    <details open={open}>
      <summary className="font-semibold text-accent">Nối một tài khoản Google (khoảng 3 phút)</summary>
      <ol className="mt-3 list-decimal space-y-3 pl-5 text-sm">
        <li>
          <p>Chép mã, rồi mở trang script mới, xoá chữ có sẵn, dán vào và bấm Lưu.</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <Button small kind="main" onClick={copy}><Copy size={14} aria-hidden /> Chép mã</Button>
            <a className="inline-flex min-h-9 items-center rounded-lg border border-line px-3 font-medium" href="https://script.new" target="_blank" rel="noreferrer">Mở script.new</a>
          </div>
        </li>
        <li>Bấm <b>Deploy</b> &gt; <b>New deployment</b> &gt; loại <b>Web app</b>. Execute as: <b>Me</b>. Who has access: <b>Anyone</b>. Bấm Deploy rồi cho phép quyền. Màn hình "Google hasn't verified this app": chọn Advanced, rồi Go to (tên script).</li>
        <li>
          <p>Chép <b>Web app URL</b> (kết thúc bằng /exec) dán vào đây.</p>
          <form className="mt-1.5 flex gap-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: "/bridge", data: { url } }, { onSuccess: () => setUrl("") }); }}>
            <Input aria-label="Web app URL" placeholder="https://script.google.com/macros/s/…/exec" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button type="submit" kind="main" disabled={!url.trim() || act.isPending}>{act.isPending ? "Đang nối…" : "Nối"}</Button>
          </form>
        </li>
      </ol>
      <p className="mt-2 text-xs text-muted">Script nằm trong tài khoản của bạn, chạy bằng quyền của bạn. Mã không có lệnh gửi mail hay xoá mail, file; chỉ xoá lịch sau khi bạn xác nhận. Google sẽ hỏi quyền rộng (toàn bộ Gmail, Drive, Lịch) vì script cần tạo nháp và tìm file.</p>
    </details>
  );
}

export function GooglePanel() {
  const q = useGoogle(), act = useAct();
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const d = q.data;
  const yes = (on: boolean, name: string) => <Tag warn={!on}>{on && <Check size={11} className="mr-0.5 inline" aria-hidden />}{on ? name : `chưa có ${name}`}</Tag>;
  return (
    <Panel title="Tài khoản Google" note="Lịch, Drive, Google Doc và nháp mail.">
      {!!d.accounts.length && (
        <ul className="mb-3 divide-y divide-line">
          {d.accounts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 py-2.5">
              <div className="min-w-0 flex-1 basis-56">
                <p className="truncate font-medium">{a.email}</p>
                <p className="flex flex-wrap gap-1.5"><Tag>{a.bridge ? "qua Apps Script" : "đăng nhập Google"}</Tag>{yes(a.calendar, "Lịch")}{yes(a.drive, "Drive")}{yes(a.gmail, "Gmail")}{!a.enabled && <Tag warn>tạm dừng</Tag>}</p>
                {a.error && <p className="text-sm text-late">{a.error}</p>}
              </div>
              <Button small kind="warn" onClick={() => confirm(`Ngắt ${a.email} khỏi JANET? Mail, lịch và file thật không bị ảnh hưởng.`) && act.mutate({ path: `/accounts/${a.id}`, data: { action: "remove" }, done: "Đã ngắt." })}>Ngắt</Button>
            </li>
          ))}
        </ul>
      )}
      <Bridge open={!d.accounts.length} />
      <details className="mt-3">
        <summary className="text-sm text-muted">Nâng cao: đăng nhập bằng Google Cloud (chỉ cần khi quét mail)</summary>
        <div className="mt-3">{d.ready ? <GoogleButton /> : <Prepare redirect={d.redirect} />}</div>
      </details>
    </Panel>
  );
}
