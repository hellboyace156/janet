import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Brain, CalendarCheck, Mail, PenLine, Settings as Cog, UsersRound } from "lucide-react";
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
import "./styles.css";

export interface State { version: string; setupOpen: boolean; configured: boolean; codeIssues: { name: string; min: number; why: string }[]; signedIn: boolean; onboarded?: boolean; paired?: boolean; config?: Config }

const setTheme = () => {
  let t: string | null = null;
  try { t = localStorage.getItem("theme"); } catch { /* storage may be blocked */ }
  document.documentElement.dataset.theme = t === "dark" || t === "light" ? t : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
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

const NAV = [
  { to: "/", label: "Hôm nay", icon: CalendarCheck, page: Today },
  { to: "/work", label: "Soạn", icon: PenLine, page: WorkPage },
  { to: "/clients", label: "Khách", icon: UsersRound, page: Clients },
  { to: "/brain", label: "Kiến thức", icon: Brain, page: BrainPage },
  { to: "/mail", label: "Mail", icon: Mail, page: MailPage },
  { to: "/settings", label: "Cài đặt", icon: Cog, page: SettingsPage },
];
/** Set up once and rarely opened, so they live under Cài đặt instead of the main menu. */
const MORE = [
  { to: "/playbook", label: "Playbook", page: Playbook },
  { to: "/me", label: "Về bạn", page: Me },
];

function App() {
  const path = usePath();
  const state = useQuery({ queryKey: ["state"], queryFn: () => api<State>("/state") });
  if (state.error) return <main className="mx-auto max-w-md p-6"><Fail error={state.error} /></main>;
  if (!state.data) return <Loading />;
  const s = state.data;
  if (path === "/setup" || (!s.configured && !s.signedIn)) return <Setup s={s} />;
  if (!s.signedIn) return <Login />;
  if (!s.onboarded || path === "/onboarding") return <Onboarding s={s} />;
  const more = MORE.find((n) => n.to === path);
  const cur = more ? NAV[NAV.length - 1] : NAV.find((n) => n.to === path) ?? NAV[0], Page = (more ?? cur).page;
  return (
    <div className="mx-auto max-w-6xl md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-6 md:px-5">
      <nav aria-label="Trang" className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:sticky md:top-0 md:h-screen md:flex-col md:gap-1 md:border-0 md:bg-transparent md:py-6">
        <div className="mb-5 hidden items-center gap-2.5 px-3 md:flex">
          <img src="/icon.svg" alt="" className="h-8 w-8" />
          <span className="text-lg font-semibold">JANET</span>
        </div>
        {NAV.map((n) => (
          <Go key={n.to} to={n.to} aria-current={n === cur ? "page" : undefined}
            className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium md:flex-none md:flex-row md:gap-3 md:rounded-lg md:px-3 md:py-2.5 md:text-[15px] ${n === cur ? "text-accent md:bg-tint" : "text-muted hover:text-ink md:hover:bg-sunk"}`}>
            <n.icon size={20} aria-hidden /> <span className="max-w-full truncate">{n.label}</span>
          </Go>
        ))}
      </nav>
      <main className="min-w-0 px-4 pb-28 pt-5 md:px-0 md:pb-12 md:pt-7">
        <h1 className="mb-4 text-2xl font-semibold">{(more ?? cur).label}</h1>
        <Page s={s} />
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 1 } } })}>
    <ToastProvider><App /></ToastProvider>
  </QueryClientProvider>,
);
