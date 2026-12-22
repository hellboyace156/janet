import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { BarChart3, BookOpen, Brain, CalendarCheck, Mail, Menu, MessageSquare, PenLine, Settings as Cog, UserRound, UsersRound } from "lucide-react";
import type { Config } from "../shared/config.ts";
import { api, Fail, Loading, ToastProvider } from "./ui.tsx";
import { Login, Setup } from "./pages/enter.tsx";
import { Onboarding } from "./pages/onboarding.tsx";
import { Today } from "./pages/today.tsx";
import { WorkPage } from "./pages/work.tsx";
import { MailPage } from "./pages/mail.tsx";
import { Playbook } from "./pages/playbook.tsx";
import { BrainPage } from "./pages/brain.tsx";
import { Clients } from "./pages/clients.tsx";
import { Me } from "./pages/me.tsx";
import { SettingsPage } from "./pages/settings.tsx";
import { ChatPage } from "./pages/chat.tsx";
import { Report } from "./pages/report.tsx";
import "./styles.css";

export interface State { version: string; setupOpen: boolean; configured: boolean; codeIssues: { name: string; min: number; why: string }[]; signedIn: boolean; onboarded?: boolean; paired?: boolean; config?: Config }

const setTheme = () => {
  let t: string | null = null;
  try { t = localStorage.getItem("theme"); } catch { /* storage may be blocked */ }
  // The dark HUD is JANET's own look; light and "follow the device" are choices in Settings.
  document.documentElement.dataset.theme = t === "light" || (t === "system" && !matchMedia("(prefers-color-scheme: dark)").matches) ? "light" : "dark";
};
setTheme();
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", setTheme);

export const go = (to: string) => {
  history.pushState(null, "", to);
  dispatchEvent(new PopStateEvent("popstate"));
  scrollTo(0, 0);
};
const usePath = () => {
  const [p, set] = useState(location.pathname);
  useEffect(() => {
    const f = () => set(location.pathname);
    addEventListener("popstate", f);
    return () => removeEventListener("popstate", f);
  }, []);
  return p;
};
export const Go = ({ to, children, ...p }: { to: string; children: ReactNode; className?: string; "aria-current"?: "page" }) => (
  <a href={to} {...p} onClick={(e: MouseEvent) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); go(to); } }}>{children}</a>
);

type Page = { to: string; label: string; icon: typeof Cog; page: (p: { s: State }) => ReactNode; main?: boolean; mail?: boolean };
const PAGES: Page[] = [
  { to: "/", label: "Hôm nay", icon: CalendarCheck, page: Today, main: true },
  { to: "/chat", label: "JANET", icon: MessageSquare, page: ChatPage, main: true },
  { to: "/report", label: "Báo cáo", icon: BarChart3, page: Report, main: true },
  { to: "/work", label: "Soạn", icon: PenLine, page: WorkPage },
  { to: "/clients", label: "Khách", icon: UsersRound, page: Clients },
  { to: "/brain", label: "Kiến thức", icon: Brain, page: BrainPage },
  { to: "/mail", label: "Mail", icon: Mail, page: MailPage, mail: true },
  { to: "/playbook", label: "Playbook", icon: BookOpen, page: Playbook, mail: true },
  { to: "/me", label: "Về bạn", icon: UserRound, page: Me },
  { to: "/settings", label: "Cài đặt", icon: Cog, page: SettingsPage },
];

function App() {
  const path = usePath();
  const state = useQuery({ queryKey: ["state"], queryFn: () => api<State>("/state") });
  if (state.error) return <main className="mx-auto max-w-md p-6"><Fail error={state.error} /></main>;
  if (!state.data) return <Loading />;
  const s = state.data;
  if (path === "/setup" || (!s.configured && !s.signedIn)) return <Setup s={s} />;
  if (!s.signedIn) return <Login />;
  if (path === "/onboarding") return <Onboarding s={s} />;
  const pages = PAGES.filter((p) => !p.mail || s.config?.mailScan);
  const extra = pages.filter((p) => !p.main);
  const cur = pages.find((p) => p.to === path) ?? (path === "/more" ? null : pages[0]);
  const item = (p: Pick<Page, "to" | "label" | "icon">, on: boolean, cls = "") => (
    <Go key={p.to} to={p.to} aria-current={on ? "page" : undefined}
      className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium md:flex-none md:flex-row md:gap-3 md:rounded-md md:px-3 md:py-2.5 md:text-[15px] ${on ? "text-accent md:bg-tint" : "text-muted hover:text-ink md:hover:bg-sunk"} ${cls}`}>
      <p.icon size={20} aria-hidden /> <span className="max-w-full truncate">{p.label}</span>
    </Go>
  );
  return (
    <div className="mx-auto max-w-6xl md:grid md:grid-cols-[12rem_minmax(0,1fr)] md:gap-6 md:px-5">
      <nav aria-label="Trang" className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:sticky md:top-0 md:h-screen md:flex-col md:gap-1 md:border-0 md:bg-transparent md:py-6">
        <div className="mb-5 hidden items-center gap-2.5 px-3 md:flex">
          <img src="/icon.svg" alt="" className="h-8 w-8" />
          <span className="font-hud text-lg font-semibold tracking-[0.25em]">JANET</span>
        </div>
        {pages.filter((p) => p.main).map((p) => item(p, p === cur))}
        <div className="mx-3 my-2 hidden border-t border-line md:block" />
        {extra.map((p) => item(p, p === cur, "max-md:hidden"))}
        {item({ to: "/more", label: "Thêm", icon: Menu }, path === "/more" || (!!cur && !cur.main), "md:hidden")}
      </nav>
      <main className="min-w-0 px-4 pb-28 pt-4 md:px-0 md:pb-12 md:pt-6">
        {cur?.to !== "/" && <h1 className="mb-4 text-2xl font-semibold">{cur?.label ?? "Thêm"}</h1>}
        {cur ? <cur.page s={s} /> : (
          <ul className="grid grid-cols-2 gap-3">
            {extra.map((p) => <li key={p.to}><Go to={p.to} className="hud-panel flex flex-col items-center gap-2 py-6 font-medium"><p.icon size={24} aria-hidden className="text-accent" />{p.label}</Go></li>)}
          </ul>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 1 } } })}>
    <ToastProvider><App /></ToastProvider>
  </QueryClientProvider>,
);
