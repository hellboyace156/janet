import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { api, Button, Fail, Input, Linked, Loading, useToast } from "../ui.tsx";

const HINTS = ["còn gì", "bản tin", "nhắc 3h chiều mai gọi khách", "chờ Nova gửi ảnh, thứ 6", "hoàn tác", "trợ giúp"];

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
  const say = (who: string, t: string, k: string | number) => (
    <div key={k} className={`max-w-[88%] whitespace-pre-line rounded-xl border px-3.5 py-2 text-sm [overflow-wrap:anywhere] ${who === "owner" ? "ml-auto rounded-br-sm border-accent bg-tint" : "rounded-bl-sm border-line bg-surface"}`}>{who === "owner" ? t : <Linked text={t} />}</div>
  );
  return (
    <div className="flex h-[calc(100dvh-11rem)] flex-col md:h-[calc(100dvh-8rem)]">
      <div ref={end} className="flex flex-1 flex-col gap-2 overflow-y-auto" aria-live="polite">
        {!chat.length && !mine && <p className="m-auto max-w-xs text-center text-sm text-muted">Nói với JANET như nhắn trên Zalo: giao việc, hỏi còn gì, dời, xoá lịch.</p>}
        {chat.map((m) => say(m.role, m.text, m.id))}
        {mine && <>{say("owner", mine, "me")}<p className="text-sm text-muted">JANET đang xử lý…</p></>}
      </div>
      <div className="my-2 flex gap-1.5 overflow-x-auto pb-1">
        {HINTS.map((x) => <Button key={x} small onClick={() => (x.includes(" ") && /\d|Nova/.test(x) ? setText(x) : send(x))}>{x}</Button>)}
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <Input aria-label="Tin nhắn" value={text} onChange={(e) => setText(e.target.value)} placeholder="Nhắn cho JANET…" />
        <Button type="submit" kind="main" aria-label="Gửi" disabled={!text.trim() || !!mine}><Send size={18} aria-hidden /></Button>
      </form>
    </div>
  );
}
