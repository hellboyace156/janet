import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { State } from "../main.tsx";
import { go } from "../main.tsx";
import { api, Button, Fail, Field, Input } from "../ui.tsx";

const Shell = ({ title, lead, children }: { title: string; lead: ReactNode; children?: ReactNode }) => (
  <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
    <img src="/icon.svg" alt="JANET" className="mb-6 h-14 w-14" />
    <h1 className="text-[28px] font-semibold leading-tight">{title}</h1>
    <div className="mb-7 mt-2 text-muted">{lead}</div>
    {children}
  </main>
);
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noreferrer" className="font-medium text-accent underline underline-offset-2">{children}</a>;

export function Setup({ s }: { s: State }) {
  const qc = useQueryClient();
  const [f, set] = useState({ code: "", gemini: "", zalo: "" });
  const [busy, setBusy] = useState(false), [error, setError] = useState<Error | null>(null);
  const [pair, setPair] = useState<{ bot: string; code: string } | null>(null);
  const next = async () => { await qc.invalidateQueries(); go("/onboarding"); };

  if (pair) return (
    <Shell title="Còn một bước: ghép với Zalo" lead={`Mở Zalo, vào bot ${pair.bot} và gửi đúng mã này. JANET sẽ chỉ nghe lời người gửi mã.`}>
      <p className="mb-6 select-all rounded-2xl border border-line bg-surface py-6 text-center text-4xl font-semibold tracking-[0.2em]">{pair.code}</p>
      <Button kind="main" onClick={next}>Tiếp tục làm quen</Button>
    </Shell>
  );
  if (s.codeIssues.length) return (
    <Shell title="Mã bí mật chưa đạt" lead="Sửa trong Cloudflare rồi tải lại trang này.">
      <ul className="mb-4 space-y-2">
        {s.codeIssues.map((x) => <li key={x.name} className="rounded-xl bg-warn-tint px-4 py-3 text-warn"><b>{x.name}</b> {x.why === "missing" ? "chưa có" : "đang quá ngắn"}. Cần từ {x.min} ký tự.</li>)}
      </ul>
      <p className="text-sm text-muted">Chọn Worker JANET, mở Settings, mục Runtime variables and secrets. Bấm vào tên mã, nhập giá trị mới, giữ kiểu Secret rồi Deploy.</p>
    </Shell>
  );
  if (!s.setupOpen) return (
    <Shell title="Trang cài đặt đã khoá" lead="Mã cài đặt chỉ dùng được một lần.">
      <Button kind="main" onClick={() => go("/")}>Vào JANET</Button>
      <p className="mt-6 text-sm text-muted">Mất quyền đăng nhập? Đổi SETUP_CODE trong Cloudflare sang giá trị mới, trang này sẽ mở lại một lần. Dữ liệu vẫn giữ nguyên.</p>
    </Shell>
  );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api("/setup", f);
      if (r.zalo) setPair(r.zalo); else await next();
    } catch (x) { setError(x as Error); }
    setBusy(false);
  };
  const bind = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => set({ ...f, [k]: e.target.value }) });
  return (
    <Shell title="Cài JANET của riêng bạn" lead="Khoá được mã hoá và nằm trong Cloudflare của bạn. Không ai khác thấy được.">
      <form onSubmit={submit} className="space-y-5">
        <Field label="Mã cài đặt" hint="SETUP_CODE bạn đã đặt lúc tạo.">{(id) => <Input id={id} type="password" required autoComplete="off" {...bind("code")} />}</Field>
        <Field label="Khoá Gemini (thêm sau cũng được)" hint={<>Lấy miễn phí ở <Out href="https://aistudio.google.com/apikey">Google AI Studio</Out>. Ở gói miễn phí, Google được dùng nội dung gửi lên để cải thiện sản phẩm.</>}>{(id) => <Input id={id} type="password" autoComplete="off" {...bind("gemini")} />}</Field>
        <Field label="Token bot Zalo (thêm sau cũng được)" hint={<>Tạo bot ở <Out href="https://bot.zaloplatforms.com">Zalo Bot Platform</Out>, token có dạng số:chuỗi chữ.</>}>{(id) => <Input id={id} type="password" autoComplete="off" {...bind("zalo")} />}</Field>
        {error && <Fail error={error} />}
        <Button type="submit" kind="main" disabled={busy} className="w-full">{busy ? "Đang kiểm tra khoá…" : "Cài đặt"}</Button>
      </form>
    </Shell>
  );
}

export function Login() {
  const qc = useQueryClient();
  const [code, setCode] = useState(() => location.hash.slice(1)), [error, setError] = useState<Error | null>(null);
  const enter = async (value: string) => {
    try {
      await api("/login", { code: value.replace(/^.*#/, "") });
      history.replaceState(null, "", "/");
      await qc.invalidateQueries();
      go("/");
    } catch (e) { setError(e as Error); }
  };
  // The code sits after #, which browsers never send to a server and link previews never open.
  useEffect(() => { if (location.hash.length > 1) history.replaceState(null, "", "/login"); }, []);
  return (
    <Shell title="Đăng nhập" lead={<>Nhắn <b>đăng nhập</b> cho JANET trên Zalo, rồi mở link nhận được hoặc dán vào đây.</>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void enter(code); }}>
        <Field label="Link hoặc mã">{(id) => <Input id={id} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" required />}</Field>
        {error && <Fail error={error} />}
        <Button type="submit" kind="main" className="w-full">Vào JANET</Button>
      </form>
      <p className="mt-6 text-sm text-muted">Chưa ghép Zalo? Đổi SETUP_CODE trong Cloudflare rồi mở trang /setup.</p>
    </Shell>
  );
}
