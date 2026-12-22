import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Check, Copy, Plus, Sparkles } from "lucide-react";
import { go, Go, type State } from "../main.tsx";
import { api, Area, Button, Fail, Field, Input, Linked, Loading, Panel, Select, Sheet, Tag, useAct, useToast, when } from "../ui.tsx";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const startOfDay = (ts = Date.now()) => new Date(ts).setHours(0, 0, 0, 0);
const atHour = (dayOffset: number, h: number) => new Date(Date.now() + dayOffset * DAY).setHours(h, 0, 0, 0);
/** datetime-local wants local time without a zone. */
const toField = (ts: number | null) => (ts ? new Date(ts - new Date(ts).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "");
const KIND_LABEL: Record<string, string> = { event: "Lịch", remind: "Nhắc", todo: "Việc", wait: "Đang chờ" };

/** Done, move and drop all share one "undo" offer. */
function useTaskActions() {
  const qc = useQueryClient(), toast = useToast();
  const run = async (path: string, data: object, text: string, undoable = true) => {
    try {
      const r: any = await api(path, data);
      await qc.invalidateQueries();
      toast(r.message ?? text, false, undoable ? { label: "Hoàn tác", run: () => void run("/undo", {}, "Đã hoàn tác.", false) } : undefined);
      return true;
    } catch (e) { toast((e as Error).message, true); return false; }
  };
  return {
    done: (t: any) => run(`/tasks/${t.id}`, { action: "done" }, `Xong: ${t.title}`),
    move: (t: any, due: number) => run(`/tasks/${t.id}`, { action: "move", due }, "Đã dời."),
    drop: (t: any) => {
      const event = !!t.calendar_id && confirm(`Xoá luôn lịch "${t.title}" trên Google Calendar?\nBấm Huỷ để chỉ bỏ việc, giữ lịch.`);
      return run(`/tasks/${t.id}`, { action: "dropped", removeEvent: event }, event ? "Đã bỏ việc và xoá lịch." : "Đã bỏ việc.", !event);
    },
  };
}

const help = (t: any) => {
  const q = t.kind === "wait" ? `Soạn tin ngắn, lịch sự để nhắc ${t.waiting_on || "người phụ trách"} về việc: ${t.title}` : t.title;
  go(`/work?kind=free&q=${encodeURIComponent(q)}${t.client_id ? `&client=${t.client_id}` : ""}`);
};

function Snooze({ t, move, close }: { t: any; move: (t: any, due: number) => void; close: () => void }) {
  const [custom, set] = useState("");
  const options: [string, number][] = [["1 giờ nữa", Date.now() + HOUR], ...(new Date().getHours() < 14 ? [["Chiều nay 15:00", atHour(0, 15)] as [string, number]] : []), ["Mai 9:00", atHour(1, 9)], ["Thứ 2 tuần sau", atHour(((8 - new Date().getDay()) % 7) || 7, 9)]];
  return (
    <Sheet title={`Dời: ${t.title}`} close={close}>
      <div className="grid grid-cols-2 gap-2">{options.map(([label, at]) => <Button key={label} onClick={() => { move(t, at); close(); }}>{label}</Button>)}</div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); move(t, new Date(custom).getTime()); close(); }}>
        <Input type="datetime-local" aria-label="Giờ khác" value={custom} onChange={(e) => set(e.target.value)} />
        <Button type="submit" kind="main" disabled={!custom}>Dời</Button>
      </form>
    </Sheet>
  );
}

function TaskSheet({ t, clients, close }: { t: any; clients: any[]; close: () => void }) {
  const act = useAct(), actions = useTaskActions();
  const [f, set] = useState({ title: t.title, due: toField(t.due), kind: t.kind, client_id: t.client_id ?? "", waiting_on: t.waiting_on ?? "", notes: t.notes ?? "", big: !!t.big });
  const put = (k: string, v: unknown) => set((x) => ({ ...x, [k]: v }));
  const save = () => {
    const due = f.due ? new Date(f.due).getTime() : null;
    // An unchanged time is left out, so a task that is already late can still be edited.
    act.mutate({ path: `/tasks/${t.id}`, data: { action: "update", ...f, due: f.due === toField(t.due) ? undefined : due, client_id: f.client_id || null } }, { onSuccess: close });
  };
  return (
    <Sheet title="Sửa việc" close={close}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Tên">{(id) => <Input id={id} value={f.title} onChange={(e) => put("title", e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Loại">{(id) => <Select id={id} value={f.kind} onChange={(e) => put("kind", e.target.value)}>{Object.entries(KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>}</Field>
          <Field label="Khách">{(id) => <Select id={id} value={f.client_id} onChange={(e) => put("client_id", e.target.value)}><option value="">Việc chung</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
        </div>
        <Field label="Thời gian">{(id) => <Input id={id} type="datetime-local" value={f.due} onChange={(e) => put("due", e.target.value)} />}</Field>
        {f.kind === "wait" && <Field label="Đang chờ ai">{(id) => <Input id={id} value={f.waiting_on} onChange={(e) => put("waiting_on", e.target.value)} />}</Field>}
        <Field label="Ghi chú">{(id) => <Area id={id} rows={3} value={f.notes} onChange={(e) => put("notes", e.target.value)} />}</Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={f.big} onChange={(e) => put("big", e.target.checked)} /> Việc lớn: nhắc trước 1 ngày và 2 giờ</label>
        <div className="flex flex-wrap justify-between gap-2">
          <Button kind="warn" onClick={async () => { if (await actions.drop(t)) close(); }}>Bỏ việc</Button>
          <Button type="submit" kind="main" disabled={!f.title.trim() || act.isPending}>Lưu</Button>
        </div>
      </form>
    </Sheet>
  );
}

function EventSheet({ e, close }: { e: any | null; close: () => void }) {
  const act = useAct();
  const start = e ? Date.parse(e.start) : atHour(0, Math.min(23, new Date().getHours() + 1));
  const [title, setTitle] = useState(e?.title ?? ""), [at, setAt] = useState(toField(start));
  const [mins, setMins] = useState(e?.end ? Math.round((Date.parse(e.end) - start) / 60_000) : 60);
  const send = (data: object) => act.mutate({ path: "/events", data }, { onSuccess: close });
  if (e?.allDay) return <Sheet title={e.title} close={close}><p className="text-sm text-muted">Lịch cả ngày: sửa trên Google Calendar.</p></Sheet>;
  return (
    <Sheet title={e ? "Sửa lịch" : "Lịch mới"} close={close}>
      <form className="space-y-3" onSubmit={(x) => { x.preventDefault(); const s = new Date(at).getTime(); send({ id: e?.id, title, start: s, end: s + mins * 60_000 }); }}>
        <Field label="Tên">{(id) => <Input id={id} autoFocus={!e} value={title} onChange={(x) => setTitle(x.target.value)} />}</Field>
        <Field label="Bắt đầu">{(id) => <Input id={id} type="datetime-local" value={at} onChange={(x) => setAt(x.target.value)} />}</Field>
        <Field label="Kéo dài">{(id) => <Select id={id} value={mins} onChange={(x) => setMins(+x.target.value)}>{[...new Set([15, 30, 45, 60, 90, 120, 180, mins])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m} phút</option>)}</Select>}</Field>
        <div className="flex flex-wrap justify-between gap-2">
          {e ? <Button kind="warn" disabled={act.isPending} onClick={() => confirm(`Xoá "${e.title}" khỏi Google Calendar?`) && send({ action: "delete", id: e.id })}>Xoá lịch</Button> : <span />}
          <Button type="submit" kind="main" disabled={!title.trim() || !at || act.isPending}>{e ? "Lưu" : "Tạo lịch"}</Button>
        </div>
      </form>
    </Sheet>
  );
}

function Task({ t, now, open, snooze }: { t: any; now: number; open: () => void; snooze: () => void }) {
  const actions = useTaskActions(), late = t.due && t.due < now, wait = t.kind === "wait";
  return (
    <li className="flex items-start gap-3 py-2.5">
      <button type="button" aria-label={`Xong: ${t.title}`} onClick={() => actions.done(t)} className={`group mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 ${late ? "border-late" : "border-accent"} hover:bg-tint`}>
        <Check size={15} aria-hidden className="opacity-25 group-hover:opacity-100" />
      </button>
      <div className="min-w-0 flex-1">
        <button type="button" onClick={open} className="block w-full text-left font-medium [overflow-wrap:anywhere] hover:text-accent">{t.title}</button>
        <p className={`text-sm ${late ? "text-late" : "text-muted"}`}>
          {wait && <span className="font-medium text-warn">{t.waiting_on ? `Chờ ${t.waiting_on}` : "Đang chờ"} · </span>}
          {t.due ? `${late ? "Trễ, " : ""}${when(t.due)}` : "Chưa có giờ"}{t.client ? ` · ${t.client}` : ""}{t.calendar_id ? " · có lịch" : ""}
        </p>
      </div>
      <div className="flex shrink-0 gap-1">
        <Button small onClick={snooze}>Dời</Button>
        <Button small aria-label={`Làm giúp: ${t.title}`} title={wait ? "Soạn tin nhắc" : "Làm giúp"} onClick={() => help(t)}><Sparkles size={15} aria-hidden /><span className="max-sm:hidden">{wait ? "Soạn tin nhắc" : "Làm giúp"}</span></Button>
      </div>
    </li>
  );
}

/** One task at a time, the way the old JANET ran a session. */
function Focus({ queue, close }: { queue: any[]; close: () => void }) {
  const actions = useTaskActions(), [items, set] = useState(queue), [total] = useState(queue.length), [busy, setBusy] = useState(false);
  const t = items[0], finished = total - items.length;
  const step = async (f: () => Promise<boolean>) => { setBusy(true); if (await f()) set((x) => x.slice(1)); setBusy(false); };
  return (
    <section className="orbit flex min-h-[70dvh] flex-col p-5 text-center" aria-label="Làm từng việc">
      <div className="flex gap-1" aria-label={`${finished} trên ${total} việc`}>{Array.from({ length: total }, (_, i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${i < finished ? "bg-[#38e1ff]" : "bg-white/15"}`} />)}</div>
      {t ? (
        <div key={t.id} className="rise m-auto w-full max-w-md space-y-5 py-6">
          <p className="text-sm text-[#93bccb]">{t.client ?? "Việc chung"}{t.due ? ` · ${when(t.due)}` : ""}</p>
          <h2 className="text-3xl font-semibold leading-tight [overflow-wrap:anywhere]">{t.title}</h2>
          {t.notes && <p className="whitespace-pre-line text-sm text-[#93bccb]">{t.notes}</p>}
          <button type="button" disabled={busy} className="orb-btn gold w-full !min-h-14 text-lg" onClick={() => step(() => actions.done(t))}><Check aria-hidden /> Xong</button>
          <div className="grid grid-cols-3 gap-2">
            <button type="button" className="orb-btn" onClick={() => set((x) => [...x.slice(1), x[0]])}>Để sau</button>
            <button type="button" disabled={busy} className="orb-btn" onClick={() => step(() => actions.move(t, atHour(1, 9)))}>Mai 9h</button>
            <button type="button" className="orb-btn" onClick={() => help(t)}>Làm giúp</button>
          </div>
          {items.length > 1 && <p className="truncate text-sm text-[#93bccb]">Tiếp theo: {items[1].title}</p>}
        </div>
      ) : (
        <div className="m-auto space-y-4"><Check size={48} className="mx-auto text-[#38e1ff]" aria-hidden /><h2 className="text-2xl font-semibold">Xong hết rồi</h2></div>
      )}
      <button type="button" className="orb-btn mx-auto" onClick={close}>Thoát</button>
    </section>
  );
}

const Core = () => (
  <svg viewBox="0 0 200 200" className="core h-full w-full" aria-hidden>
    <g fill="none" stroke="#38e1ff">
      <circle cx="100" cy="100" r="94" strokeOpacity=".25" />
      <circle className="spin" cx="100" cy="100" r="84" strokeWidth="5" strokeDasharray="46 14 8 14" strokeOpacity=".75" />
      <circle className="spin rev" cx="100" cy="100" r="70" strokeWidth="2" strokeDasharray="3 8" />
      <circle cx="100" cy="100" r="57" strokeOpacity=".5" />
    </g>
    <circle className="pulse spin rev" cx="100" cy="100" r="63" fill="none" stroke="#ffb627" strokeWidth="3" strokeDasharray="30 368" />
    <circle className="pulse" cx="100" cy="100" r="50" fill="#38e1ff" fillOpacity=".14" />
    <text x="100" y="108" textAnchor="middle" fill="#eafcff" fontSize="23" letterSpacing="5" fontFamily="Chakra Petch, sans-serif">JANET</text>
  </svg>
);

type Group = { id: number | null; name: string };
const SPOTS = [[14, 22], [86, 20], [10, 66], [90, 64], [27, 88], [73, 88]];

function Hero({ s, mine, events, start, open }: { s: State; mine: any[]; events: number; start: () => void; open: (g: Group) => void }) {
  const now = Date.now(), end = startOfDay() + DAY, h = new Date().getHours();
  const late = mine.filter((t) => t.due && t.due < now).length, today = mine.filter((t) => t.due && t.due >= now && t.due < end).length;
  const groups = new Map<number | null, { id: number | null; name: string; n: number; rank: number }>();
  for (const t of mine) {
    const g = groups.get(t.client_id) ?? { id: t.client_id, name: t.client ?? "Chung", n: 0, rank: 0 };
    g.n++;
    g.rank = Math.max(g.rank, t.due && t.due < now ? 2 : t.due && t.due < end ? 1 : 0);
    groups.set(t.client_id, g);
  }
  const orbs = [...groups.values()].sort((a, b) => b.rank - a.rank || b.n - a.n).slice(0, SPOTS.length);
  const first = mine.find((t) => t.due && t.due < now) ?? mine.find((t) => t.due && t.due < end) ?? mine[0];
  return (
    <section className="orbit" aria-label="Tổng quan">
      <div className="px-4 pt-4 text-center">
        <h1 className="text-2xl font-semibold">{h < 11 ? "Chào buổi sáng" : h < 14 ? "Chào buổi trưa" : h < 18 ? "Chào buổi chiều" : "Chào buổi tối"}, {s.config?.owner}</h1>
        <p className="text-sm text-[#93bccb]">{late ? `${late} việc trễ · ` : ""}{today} việc còn hôm nay · {events} lịch</p>
      </div>
      <div className="relative mx-auto h-64 max-w-lg sm:h-72">
        <button type="button" onClick={() => go("/chat")} aria-label="Nói chuyện với JANET" className="absolute left-1/2 top-1/2 h-40 w-40 -translate-x-1/2 -translate-y-1/2 rounded-full sm:h-48 sm:w-48"><Core /></button>
        {orbs.map((g, i) => {
          return (
            <button key={String(g.id)} type="button" aria-haspopup="dialog" aria-label={`${g.name}: ${g.n} việc`} onClick={() => open({ id: g.id, name: g.name })}
              className={`orb ${g.rank === 2 ? "late" : g.rank === 1 ? "due" : ""}`} style={{ left: `clamp(46px, ${SPOTS[i][0]}%, calc(100% - 46px))`, top: `${SPOTS[i][1]}%`, animationDelay: `${-i * 1.1}s` }}>
              <span className="line-clamp-2 text-xs font-medium leading-tight">{g.name}</span>
              <span className="text-[11px] opacity-80">{g.n} việc</span>
            </button>
          );
        })}
      </div>
      <div className="space-y-2 px-4 pb-4 text-center">
        {mine.length ? (
          <>
            <button type="button" className="orb-btn gold w-full max-w-sm" onClick={start}>Làm từng việc</button>
            {first && <p className="truncate text-sm text-[#93bccb]">Nên bắt đầu: {first.title}</p>}
          </>
        ) : <p className="text-sm text-[#93bccb]">Không còn việc nào đang mở.</p>}
      </div>
    </section>
  );
}

function Proposal({ p }: { p: any }) {
  const act = useAct(), toast = useToast(), [text, setText] = useState<string | null>(null);
  return (
    <li className="space-y-2 py-3">
      <p className="font-medium [overflow-wrap:anywhere]">{p.title} {p.client && <Tag>{p.client}</Tag>}</p>
      <p className="whitespace-pre-line text-sm text-muted [overflow-wrap:anywhere]"><Linked text={p.body} /></p>
      {text === null ? (
        <div className="flex flex-wrap gap-2">
          <Button small kind="main" disabled={act.isPending} onClick={() => act.mutate({ path: `/proposals/${p.id}`, data: { action: "approve" } })}>{p.kind === "quote" || p.kind === "followup" ? "Soạn nháp" : "Duyệt"}</Button>
          {p.prompt && <Button small onClick={() => navigator.clipboard.writeText(p.prompt).then(() => toast("Đã chép prompt."), () => toast("Trình duyệt không cho chép.", true))}><Copy size={14} aria-hidden /> Prompt</Button>}
          <Button small onClick={() => setText("")}>Sửa</Button>
          <Button small kind="quiet" onClick={() => act.mutate({ path: `/proposals/${p.id}`, data: { action: "dismiss" } })}>Bỏ qua</Button>
        </div>
      ) : (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: `/proposals/${p.id}`, data: { action: "edit", text } }, { onSuccess: () => setText(null) }); }}>
          <Input autoFocus aria-label="Cách làm" placeholder="Dặn cách làm" value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" small kind="main" disabled={!text.trim()}>Lưu</Button>
        </form>
      )}
    </li>
  );
}

const KINDS: [string, string][] = [["", "Tự phân loại"], ["event", "Lịch"], ["remind", "Nhắc"], ["wait", "Đang chờ"]];

function AddBox() {
  const act = useAct(), [text, setText] = useState(""), [kind, setKind] = useState("");
  const submit = () => {
    const done = { onSuccess: () => { setText(""); setKind(""); } };
    // "chờ …" typed here means the same as on Zalo.
    if (!kind && /^(đang\s+chờ|chờ|đợi)\s/iu.test(text.trim())) return act.mutate({ path: "/chat", data: { text } }, done);
    act.mutate({ path: "/tasks", data: { text, kind: kind || undefined } }, done);
  };
  return (
    <form className="hud-panel space-y-2 p-3" onSubmit={(e) => { e.preventDefault(); if (text.trim()) submit(); }}>
      <div className="flex gap-2">
        <Input aria-label="Việc mới" placeholder="9h mai gửi báo cáo · chờ Nova gửi ảnh, thứ 6" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" kind="main" aria-label="Thêm" disabled={!text.trim() || act.isPending}><Plus size={18} aria-hidden /></Button>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Loại">
        {KINDS.map(([v, l]) => <button key={v} type="button" aria-pressed={kind === v} onClick={() => setKind(v)} className={`rounded-full border px-3 py-1 text-xs font-medium ${kind === v ? "border-accent bg-tint text-accent" : "border-line text-muted"}`}>{l}</button>)}
      </div>
    </form>
  );
}

export function Today({ s }: { s: State }) {
  const q = useQuery({ queryKey: ["today"], queryFn: () => api("/today"), refetchInterval: 60_000 });
  const agenda = useQuery({ queryKey: ["agenda"], queryFn: () => api("/agenda"), refetchInterval: 300_000 });
  const clients = useQuery({ queryKey: ["clients"], queryFn: () => api<any[]>("/clients") });
  const act = useAct(), actions = useTaskActions();
  const [group, setGroup] = useState<Group | null>(null);
  const [focus, setFocus] = useState<any[] | null>(null), [edit, setEdit] = useState<any>(null), [snooze, setSnooze] = useState<any>(null), [event, setEvent] = useState<any>(undefined);
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const d = q.data, now = Date.now(), end = startOfDay() + DAY;
  const mine = d.tasks.filter((t: any) => t.kind !== "wait"), waiting = d.tasks.filter((t: any) => t.kind === "wait");
  const events: any[] = (agenda.data?.events ?? []).filter((e: any) => e.allDay || Date.parse(e.start) < end);
  const connected = !!agenda.data?.connected;
  const groups = [
    { name: "Trễ", items: mine.filter((t: any) => t.due && t.due < now) },
    { name: "Hôm nay", items: mine.filter((t: any) => t.due && t.due >= now && t.due < end) },
    { name: "Chưa có giờ", items: mine.filter((t: any) => !t.due) },
  ].filter((g) => g.items.length);
  const later = mine.filter((t: any) => t.due && t.due >= end);
  const row = (t: any) => <Task key={t.id} t={t} now={now} open={() => setEdit(t)} snooze={() => setSnooze(t)} />;
  const asks = mine.find((t: any) => t.kind !== "event" && t.due && t.due < now - HOUR);
  const start = (only?: Group) => {
    const all = only ? mine.filter((t: any) => t.client_id === only.id) : mine;
    const pool = all.filter((t: any) => t.kind !== "event" && (!t.due || t.due < end));
    setGroup(null);
    setFocus(pool.length ? [...pool].sort((a: any, b: any) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.priority - b.priority) : all);
  };
  const inGroup = group ? mine.filter((t: any) => t.client_id === group.id) : [];
  if (focus) return <Focus queue={focus} close={() => setFocus(null)} />;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_23rem]">
      <div className="min-w-0 space-y-4 lg:order-1">
        <Hero s={s} mine={mine} events={events.length} start={() => start()} open={setGroup} />
        {!s.paired && <p className="rounded-lg bg-warn-tint px-4 py-3 text-sm text-warn">Chưa ghép Zalo nên chưa nhắc được trên điện thoại. <Go to="/settings" className="font-semibold underline">Ghép trong Cài đặt</Go></p>}
        {agenda.data && !connected && <p className="rounded-lg bg-tint px-4 py-3 text-sm">Nối Google để thấy, tạo, sửa và xoá lịch. <Go to="/settings" className="font-semibold text-accent underline">Nối trong Cài đặt</Go></p>}
        {asks && (
          <Panel title="JANET hỏi" note={`"${asks.title}" đã quá giờ (${when(asks.due)}). Xong chưa?`}>
            <div className="flex flex-wrap gap-2">
              <Button small kind="main" onClick={() => actions.done(asks)}>Xong rồi</Button>
              <Button small onClick={() => actions.move(asks, Date.now() + HOUR)}>1 giờ nữa</Button>
              <Button small onClick={() => actions.move(asks, atHour(1, 9))}>Mai 9h</Button>
              <Button small kind="quiet" onClick={() => actions.drop(asks)}>Bỏ</Button>
              {new Date().getHours() >= 17 && <Button small kind="quiet" onClick={() => act.mutate({ path: "/chat", data: { text: "dời hết" }, done: "Đã dời hết sang 9h mai." })}>Dời hết sang mai</Button>}
            </div>
          </Panel>
        )}
        <AddBox />
        <Panel title="Việc phải làm">
          {groups.map((g) => (
            <div key={g.name} className="mt-1">
              <h3 className={`text-sm font-semibold ${g.name === "Trễ" ? "text-late" : "text-muted"}`}>{g.name} · {g.items.length}</h3>
              <ul className="divide-y divide-line">{g.items.map(row)}</ul>
            </div>
          ))}
          {!groups.length && <p className="text-sm text-muted">Hôm nay chưa có việc nào.</p>}
          {!!later.length && <details className="mt-2"><summary className="text-sm font-semibold text-accent">Sắp tới · {later.length}</summary><ul className="divide-y divide-line">{later.map(row)}</ul></details>}
        </Panel>
      </div>
      <div className="min-w-0 space-y-4 lg:order-2">
        <Panel title="Lịch hôm nay" action={connected && <Button small onClick={() => setEvent(null)}><CalendarPlus size={15} aria-hidden /> Lịch mới</Button>}>
          {agenda.data?.error && <p className="text-sm text-warn">{agenda.data.error}</p>}
          {events.length ? (
            <ul className="divide-y divide-line">
              {events.map((e) => (
                <li key={e.id}>
                  <button type="button" onClick={() => setEvent(e)} className={`flex w-full gap-3 py-2 text-left hover:text-accent ${!e.allDay && Date.parse(e.end ?? e.start) < now ? "opacity-55" : ""}`}>
                    <span className="w-14 shrink-0 font-hud font-medium tabular-nums text-accent">{e.allDay ? "cả ngày" : new Date(e.start).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</span>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{e.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">{connected ? "Hôm nay không có lịch." : "Chưa nối Google Calendar."}</p>}
        </Panel>
        <Panel title="Đang chờ người khác">
          {waiting.length ? <ul className="divide-y divide-line">{waiting.map(row)}</ul> : <p className="text-sm text-muted">Gõ "chờ [ai] gửi [gì], thứ 6" để JANET theo dõi và nhắc.</p>}
        </Panel>
        {(!!d.proposals.filter((p: any) => p.status === "pending").length || !!d.learnings.length) && (
          <Panel title="Chờ bạn duyệt">
            <ul className="divide-y divide-line">
              {d.proposals.filter((p: any) => p.status === "pending").map((p: any) => <Proposal key={p.id} p={p} />)}
              {d.learnings.map((l: any) => (
                <li key={`l${l.id}`} className="flex flex-wrap items-center gap-2 py-3">
                  <p className="min-w-0 flex-1 basis-40 text-sm">{l.text}</p>
                  <Button small kind="main" onClick={() => act.mutate({ path: `/learnings/${l.id}`, data: { yes: true } })}>Đúng</Button>
                  <Button small kind="quiet" onClick={() => act.mutate({ path: `/learnings/${l.id}`, data: { yes: false } })}>Sai</Button>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
      {group && (
        <Sheet title={`${group.name} · ${inGroup.length} việc`} close={() => setGroup(null)}>
          {inGroup.length ? <ul className="max-h-[55dvh] divide-y divide-line overflow-y-auto">{inGroup.map(row)}</ul> : <p className="text-sm text-muted">Đã xong hết việc.</p>}
          {!!inGroup.length && <Button kind="main" className="w-full" onClick={() => start(group)}>Làm từng việc</Button>}
        </Sheet>
      )}
      {edit && <TaskSheet t={edit} clients={clients.data ?? []} close={() => setEdit(null)} />}
      {snooze && <Snooze t={snooze} move={actions.move} close={() => setSnooze(null)} />}
      {event !== undefined && <EventSheet e={event} close={() => setEvent(undefined)} />}
    </div>
  );
}
