import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Send, X } from "lucide-react";
import { CATEGORIES, type Category } from "../../shared/config.ts";
import { Go, type State } from "../main.tsx";
import { api, Area, Button, day, Empty, Fail, Input, Linked, Loading, money, Panel, Tag, useAct, useToast, when } from "../ui.tsx";

function Card({ p }: { p: any }) {
  const act = useAct(), toast = useToast(), [text, setText] = useState<string | null>(null);
  const done = p.status === "approved";
  return (
    <li className={`rise rounded-xl border p-4 ${done ? "border-line bg-sunk/50" : "border-line bg-surface"}`}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-sm font-medium text-muted">{p.id}</span>
        <h3 className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{p.title}</h3>
        {p.client && <Tag>{p.client}</Tag>}
      </div>
      <p className="mt-1 whitespace-pre-line text-sm [overflow-wrap:anywhere]"><Linked text={done ? p.result : p.body} /></p>
      {p.prompt && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer font-medium text-accent">Prompt sẵn dùng</summary>
          <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-sunk p-3 font-sans">{p.prompt}</pre>
          <Button small className="mt-2" onClick={() => navigator.clipboard.writeText(p.prompt).then(() => toast("Đã chép prompt."), () => toast("Trình duyệt không cho chép.", true))}><Copy size={14} aria-hidden /> Chép</Button>
        </details>
      )}
      {!done && text === null && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button small kind="main" disabled={act.isPending} onClick={() => act.mutate({ path: `/proposals/${p.id}`, data: { action: "approve" } })}><Check size={16} aria-hidden /> {act.isPending ? "Đang làm…" : p.kind === "quote" || p.kind === "followup" ? "Soạn nháp" : "Duyệt"}</Button>
          <Button small onClick={() => setText("")}>Sửa</Button>
          <Button small kind="quiet" disabled={act.isPending} onClick={() => act.mutate({ path: `/proposals/${p.id}`, data: { action: "dismiss" } })}>Bỏ qua</Button>
        </div>
      )}
      {text !== null && (
        <div className="mt-3 space-y-2">
          <Area autoFocus aria-label="Cách làm" rows={2} placeholder="Dặn cách làm. JANET ghi vào playbook để lần sau làm theo." value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-2">
            <Button small kind="main" disabled={!text.trim()} onClick={() => act.mutate({ path: `/proposals/${p.id}`, data: { action: "edit", text } }, { onSuccess: () => setText(null) })}>Lưu cách làm</Button>
            <Button small kind="quiet" onClick={() => setText(null)}>Thôi</Button>
          </div>
        </div>
      )}
    </li>
  );
}

function Talk({ chat }: { chat: any[] }) {
  const qc = useQueryClient(), toast = useToast(), [text, setText] = useState(""), [mine, setMine] = useState<string | null>(null), end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (end.current) end.current.scrollTop = end.current.scrollHeight; }, [chat, mine]);
  const send = async (t: string) => {
    if (!t.trim() || mine) return;
    setMine(t); setText("");
    try { await api("/chat", { text: t }); } catch (e) { toast((e as Error).message, true); setText(t); }
    await qc.invalidateQueries();
    setMine(null);
  };
  const say = (who: string, t: string, k: string | number) => (
    <div key={k} className={`max-w-[88%] whitespace-pre-line rounded-2xl px-3.5 py-2 text-sm [overflow-wrap:anywhere] ${who === "owner" ? "ml-auto rounded-br-md bg-accent text-on-accent" : "rounded-bl-md bg-sunk"}`}>{who === "owner" ? t : <Linked text={t} />}</div>
  );
  return (
    <Panel title="Nói với JANET" className="lg:sticky lg:top-7">
      <div ref={end} className="flex max-h-[46vh] min-h-32 flex-col gap-2 overflow-y-auto" aria-live="polite">
        {!chat.length && !mine && <p className="text-sm text-muted">Gõ như nhắn trên Zalo. Ví dụ: nhắc 3h chiều mai gọi khách.</p>}
        {chat.map((m) => say(m.role, m.text, m.id))}
        {mine && <>{say("owner", mine, "me")}<p className="text-sm text-muted">Đang xử lý…</p></>}
      </div>
      <div className="my-3 flex flex-wrap gap-1.5">
        {["việc", "bản tin", "trợ giúp"].map((x) => <Button key={x} small onClick={() => send(x)}>{x}</Button>)}
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <Input aria-label="Tin nhắn" value={text} onChange={(e) => setText(e.target.value)} placeholder="ghi nhớ: …, hỏi: …" />
        <Button type="submit" kind="main" aria-label="Gửi" disabled={!text.trim() || !!mine}><Send size={18} aria-hidden /></Button>
      </form>
    </Panel>
  );
}

export function Today({ s }: { s: State }) {
  const q = useQuery({ queryKey: ["today"], queryFn: () => api("/today"), refetchInterval: 60_000 }), act = useAct(), [task, setTask] = useState("");
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const d = q.data, now = Date.now();
  const mails = d.mails.filter((m: any) => m.n).map((m: any) => `${CATEGORIES[m.category as Category]} ${m.n}`).join(" · ");
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="min-w-0 space-y-5">
        {!s.paired && <p className="rounded-xl bg-warn-tint px-4 py-3 text-sm text-warn">JANET chưa ghép với Zalo nên chưa nhắc được trên điện thoại. <Go to="/settings" className="font-semibold underline">Ghép trong Cài đặt</Go></p>}
        <Panel title="Chờ bạn quyết" note={mails ? `Mail 24 giờ qua: ${mails}` : undefined}>
          {d.learnings.map((l: any) => (
            <div key={l.id} className="mb-3 rounded-xl bg-tint p-4">
              <p className="font-medium">{l.text}</p>
              <p className="text-sm text-muted">Dựa trên {l.evidence}</p>
              <div className="mt-2 flex gap-2">
                <Button small kind="main" onClick={() => act.mutate({ path: `/learnings/${l.id}`, data: { yes: true } })}>Đúng</Button>
                <Button small onClick={() => act.mutate({ path: `/learnings/${l.id}`, data: { yes: false } })}>Sai</Button>
              </div>
            </div>
          ))}
          {d.proposals.length ? <ul className="space-y-3">{d.proposals.map((p: any) => <Card key={p.id} p={p} />)}</ul> : !d.learnings.length && <Empty>Không có gì chờ. Khi có mail cần xử lý, đề xuất sẽ hiện ở đây và trên Zalo.</Empty>}
        </Panel>
        <Panel title="Việc">
          <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: "/tasks", data: { text: task } }, { onSuccess: () => setTask("") }); }}>
            <Input aria-label="Việc mới" placeholder="9h mai gửi báo cáo tháng" value={task} onChange={(e) => setTask(e.target.value)} />
            <Button type="submit" kind="main" disabled={!task.trim() || act.isPending}>Thêm</Button>
          </form>
          {d.tasks.length ? (
            <ol className="relative ml-1.5 border-l-2 border-line">
              {d.tasks.map((t: any) => {
                const late = t.due && t.due < now;
                return (
                  <li key={t.id} className="relative flex items-start gap-2 py-2 pl-5">
                    <span aria-hidden className={`absolute -left-[7px] top-4 h-3 w-3 rounded-full border-2 border-surface ${late ? "bg-warn" : t.due ? "bg-accent" : "bg-muted"}`} />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium [overflow-wrap:anywhere]">{t.title}</p>
                      <p className={`text-sm ${late ? "font-medium text-warn" : "text-muted"}`}>{t.due ? `${late ? "Trễ, " : ""}${when(t.due)}` : "Chưa có giờ"}{t.client ? ` · ${t.client}` : ""}</p>
                    </div>
                    <Button small aria-label={`Xong: ${t.title}`} onClick={() => act.mutate({ path: `/tasks/${t.id}`, data: { action: "done" }, done: "Xong." })}><Check size={16} aria-hidden /></Button>
                    <Button small kind="quiet" aria-label={`Bỏ: ${t.title}`} onClick={() => act.mutate({ path: `/tasks/${t.id}`, data: { action: "dropped" }, done: "Đã bỏ việc." })}><X size={16} aria-hidden /></Button>
                  </li>
                );
              })}
            </ol>
          ) : <Empty>Chưa có việc nào. Gõ giờ và việc vào ô trên.</Empty>}
        </Panel>
        {!!d.renewals.length && (
          <Panel title="Khoản sắp đến hạn" note="Trong 14 ngày tới.">
            <ul className="divide-y divide-line">{d.renewals.map((r: any) => <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2"><span className="font-medium">{r.service}</span><span className="text-sm text-muted">{day(r.due)} · {money(r.amount, r.currency) || "chưa rõ số tiền"}{!r.auto && " · cần thao tác"}</span></li>)}</ul>
          </Panel>
        )}
      </div>
      <Talk chat={d.chat} />
    </div>
  );
}
