import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { api, Button, Fail, Input, Linked, Loading, useToast } from "../ui.tsx";

/** General actions. "send" runs at once, "fill" starts the sentence for the owner to finish. */
const HINTS: { label: string; send?: string; fill?: string }[] = [
  { label: "Việc cần làm", send: "còn gì" },
  { label: "Tạo nhắc nhở", fill: "nhắc " },
  { label: "Tạo lịch", fill: "tạo lịch " },
  { label: "Dời lịch", send: "còn gì" },
  { label: "Đang chờ", fill: "chờ " },
  { label: "Hoàn tác", send: "hoàn tác" },
  { label: "Trợ giúp", send: "trợ giúp" },
];

const TASK = /^\[(\d+)\] (.+?) - (.+?)( \(trễ\))?$/;
const HEAD = /^[\p{Lu}\s]{3,}(\(\d+\))?$/u;

/** A reply from JANET: headings, one card per task with its buttons, plain text for the rest. */
function Reply({ text, send }: { text: string; send?: (t: string) => void }) {
  return (
    <div className="space-y-2">
      {text.split("\n").filter((l) => l.trim()).map((line, i) => {
        const task = TASK.exec(line);
        if (task) {
          const [, n, at, name, late] = task;
          return (
            <div key={i} className="rounded-lg border border-line bg-sunk/50 p-2.5">
              <p className={`flex items-center gap-2 text-xs font-semibold tabular-nums ${late ? "text-late" : "text-accent"}`}>
                <span className="grid h-5 min-w-5 place-items-center rounded-full border border-current px-1">{n}</span>{at}{late ? " · trễ" : ""}
              </p>
              <p className="mt-1 font-medium">{name}</p>
              {send && (
                <div className="mt-2 flex gap-1.5">
                  <Button small kind="main" onClick={() => send(`xong ${n}`)}>Xong</Button>
                  <Button small onClick={() => send(`dời ${n} 9h mai`)}>Mai 9h</Button>
                  <Button small kind="quiet" onClick={() => send(`xoá ${n}`)}>Xoá</Button>
                </div>
              )}
            </div>
          );
        }
        if (HEAD.test(line)) return <p key={i} className="hud-title pt-1 text-xs font-semibold tracking-wide text-muted">{line}</p>;
        return <p key={i} className={line.startsWith("Trả lời:") ? "text-xs text-muted" : ""}><Linked text={line} /></p>;
      })}
    </div>
  );
}

const clockTime = (ts: number) => new Date(ts).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
const dayLabel = (ts: number) => {
  const days = Math.round((new Date(ts).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return days === 0 ? "Hôm nay" : days === -1 ? "Hôm qua" : new Date(ts).toLocaleDateString("vi-VN");
};

export function ChatPage() {
  const q = useQuery({ queryKey: ["today"], queryFn: () => api("/today"), refetchInterval: 30_000 });
  const qc = useQueryClient(), toast = useToast(), [text, setText] = useState(""), [mine, setMine] = useState<string | null>(null), end = useRef<HTMLDivElement>(null);
  const chat: any[] = q.data?.chat ?? [];
  useEffect(() => { if (end.current) end.current.scrollTop = end.current.scrollHeight; }, [chat.length, mine]);
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const send = async (t: string) => {
    if (!t.trim() || mine) return;
    setMine(t); setText("");
    try { await api("/chat", { text: t }); } catch (e) { toast((e as Error).message, true); setText(t); }
    await qc.invalidateQueries();
    setMine(null);
  };
  const input = () => document.getElementById("chat-input") as HTMLInputElement | null;
  // Numbers restart each day, so only today's last list gets buttons.
  const actionable = [...chat].reverse().find((m) => m.role === "janet" && /^\[\d+\] /m.test(m.text) && dayLabel(m.ts) === "Hôm nay")?.id;
  const bubble = (who: string, body: ReactNode, ts?: number) => (
    <div className={`max-w-[92%] whitespace-pre-line rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed [overflow-wrap:anywhere] sm:max-w-[34rem] ${who === "owner" ? "self-end rounded-br-sm border-accent bg-tint" : "self-start rounded-bl-sm border-line bg-surface"}`}>
      {body}
      {ts && <p className="mt-1 text-right text-[11px] text-muted">{clockTime(ts)}</p>}
    </div>
  );
  return (
    <div className="flex h-[calc(100dvh-11rem)] flex-col md:h-[calc(100dvh-8rem)]">
      <div ref={end} className="flex flex-1 flex-col gap-3 overflow-y-auto" aria-live="polite">
        {!chat.length && !mine && <p className="m-auto max-w-xs text-center text-sm text-muted">Nói với JANET như nhắn trên Zalo: giao việc, hỏi còn gì, dời, xoá lịch.</p>}
        {chat.map((m, i) => (
          <Fragment key={m.id}>
            {(!i || dayLabel(m.ts) !== dayLabel(chat[i - 1].ts)) && <p className="self-center text-xs text-muted">{dayLabel(m.ts)}</p>}
            {bubble(m.role, m.role === "owner" ? m.text : <Reply text={m.text} send={m.id === actionable && !mine ? send : undefined} />, m.ts)}
          </Fragment>
        ))}
        {mine && <>{bubble("owner", mine)}<p className="text-sm text-muted">JANET đang xử lý…</p></>}
      </div>
      <div className="my-2 flex gap-1.5 overflow-x-auto pb-1">
        {HINTS.map((x) => <Button key={x.label} small onClick={() => { if (x.send) return void send(x.send); setText(x.fill!); input()?.focus(); }}>{x.label}</Button>)}
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <Input id="chat-input" aria-label="Tin nhắn" value={text} onChange={(e) => setText(e.target.value)} placeholder="Nhắn cho JANET…" />
        <Button type="submit" kind="main" aria-label="Gửi" disabled={!text.trim() || !!mine}><Send size={18} aria-hidden /></Button>
      </form>
    </div>
  );
}
