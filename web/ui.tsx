import { createContext, useCallback, useContext, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

export async function api<T = any>(path: string, data?: unknown, method?: string): Promise<T> {
  const res = await fetch("/api" + path, {
    method: method ?? (data === undefined ? "GET" : "POST"),
    headers: { "x-janet": "1", ...(data === undefined ? {} : { "content-type": "application/json" }) },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const out: any = await res.json().catch(() => ({ error: "Mất kết nối với JANET." }));
  if (!res.ok) throw new Error(out.error ?? "Có lỗi xảy ra.");
  return out;
}

const Toast = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(Toast);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [t, set] = useState<{ text: string; bad?: boolean; n: number } | null>(null);
  const show = useCallback((text: string, bad?: boolean) => {
    const n = Date.now();
    set({ text, bad, n });
    setTimeout(() => set((c) => (c?.n === n ? null : c)), bad ? 7000 : 4000);
  }, []);
  return (
    <Toast.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-20 z-50 flex justify-center md:bottom-6">
        {t && <div key={t.n} className={`rise max-w-lg whitespace-pre-line rounded-xl px-4 py-3 text-sm font-medium shadow-lg ${t.bad ? "bg-warn-tint text-warn" : "bg-ink text-bg"}`}>{t.text}</div>}
      </div>
    </Toast.Provider>
  );
}

/** Runs a write, refreshes everything on screen, and says what happened. */
export function useAct() {
  const qc = useQueryClient(), toast = useToast();
  return useMutation({
    mutationFn: ({ path, data, method }: { path: string; data?: unknown; method?: string; done?: string }) => api(path, method === "DELETE" ? undefined : (data ?? {}), method ?? "POST"),
    onSuccess: (r: any, v) => {
      const text = r?.message ?? v.done;
      if (text) toast(text);
      return qc.invalidateQueries();
    },
    onError: (e) => toast(e.message, true),
  });
}

type Kind = "main" | "plain" | "quiet" | "warn";
const KINDS: Record<Kind, string> = {
  main: "bg-accent text-on-accent hover:brightness-110",
  plain: "border border-line bg-surface hover:bg-sunk",
  quiet: "text-muted hover:bg-sunk hover:text-ink",
  warn: "border border-line text-warn hover:bg-warn-tint",
};
export const Button = ({ kind = "plain", small, className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; small?: boolean }) => (
  <button type="button" {...p} className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors ${small ? "min-h-9 px-3 text-sm" : "min-h-11 px-4"} ${KINDS[kind]} ${className}`} />
);

export const Panel = ({ title, note, action, children, className = "" }: { title?: string; note?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`rounded-2xl border border-line bg-surface p-4 sm:p-5 ${className}`}>
    {(title || action) && (
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          {title && <h2 className="text-[17px] font-semibold leading-snug">{title}</h2>}
          {note && <p className="mt-0.5 max-w-prose text-sm text-muted">{note}</p>}
        </div>
        {action}
      </div>
    )}
    {children}
  </section>
);

const box = "w-full rounded-lg border border-line bg-surface px-3 text-ink focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent";
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      {children(id)}
      {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
    </div>
  );
}
export const Input = ({ className = "", ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={`${box} min-h-11 ${className}`} />;
export const Area = ({ className = "", ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea rows={4} {...p} className={`${box} py-2 ${className}`} />;
export const Select = ({ className = "", ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={`${box} min-h-11 ${className}`} />;

export const Switch = ({ on, set, label, note, disabled }: { on: boolean; set: (v: boolean) => void; label: string; note?: ReactNode; disabled?: boolean }) => (
  <div className="flex items-start justify-between gap-4 py-2">
    <div className="min-w-0">
      <div className="font-medium">{label}</div>
      {note && <div className="max-w-prose text-sm text-muted">{note}</div>}
    </div>
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => set(!on)} className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-muted/50"}`}>
      <span className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-surface shadow transition-transform ${on ? "translate-x-5" : ""}`} />
    </button>
  </div>
);

export const Tag = ({ children, warn }: { children: ReactNode; warn?: boolean }) => <span className={`inline-block rounded-md px-1.5 py-0.5 text-xs font-medium ${warn ? "bg-warn-tint text-warn" : "bg-sunk text-muted"}`}>{children}</span>;
export const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-xl bg-sunk/60 px-4 py-5 text-sm text-muted">{children}</p>;
export const Loading = () => <p className="py-8 text-center text-sm text-muted" role="status">Đang tải…</p>;
export const Fail = ({ error }: { error: Error }) => <p className="rounded-xl bg-warn-tint px-4 py-3 text-sm text-warn" role="alert">{error.message}</p>;

/** Makes links in plain text clickable without rendering any HTML. */
export const Linked = ({ text }: { text: string }) => (
  <>
    {text.split(/(https?:\/\/[^\s]+)/).map((x, i) => (i % 2 ? <a key={i} href={x} target="_blank" rel="noreferrer" className="break-all font-medium text-accent underline underline-offset-2">{x.includes("mail.google.com") ? "Mở mail gốc" : x.length > 60 ? x.slice(0, 57) + "…" : x}</a> : x))}
  </>
);

export const when = (ts: number | null) => {
  if (!ts) return "";
  const d = new Date(ts), days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  const hm = d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  return days === 0 ? `${hm} hôm nay` : days === 1 ? `${hm} mai` : days === -1 ? `${hm} hôm qua` : `${hm} ${d.toLocaleDateString("vi-VN", { day: "numeric", month: "numeric" })}`;
};
export const day = (ts: number | null) => (ts ? new Date(ts).toLocaleDateString("vi-VN") : "chưa rõ");
export const money = (n: number | null, cur: string) => (n == null ? "" : cur === "VND" ? `${n.toLocaleString("vi-VN")} đ` : `${n.toLocaleString("en-US")} ${cur}`);
