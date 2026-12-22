import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, Button, Empty, Fail, Loading, Panel } from "../ui.tsx";

export function Report() {
  const [days, setDays] = useState(7);
  const q = useQuery({ queryKey: ["report", days], queryFn: () => api(`/report?days=${days}`) });
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const d = q.data, peak = Math.max(1, ...d.byDay.map((x: any) => x.done));
  const widest = Math.max(1, ...d.clients.map((c: any) => c.done + c.open));
  const tile = (label: string, value: string | number, bad = false) => (
    <div className="hud-panel p-3">
      <div className={`font-hud text-3xl font-semibold tabular-nums ${bad ? "text-late" : "text-accent"}`}>{value}</div>
      <div className="text-sm text-muted">{label}</div>
    </div>
  );
  const short = (iso: string) => `${+iso.slice(8)}/${+iso.slice(5, 7)}`;
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {[7, 30, 90].map((n) => <Button key={n} small kind={n === days ? "main" : "plain"} aria-pressed={n === days} onClick={() => setDays(n)}>{n} ngày</Button>)}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {tile("Việc đã xong", d.done)}
        {tile("Xong đúng hẹn", d.onTime == null ? "–" : `${d.onTime}%`)}
        {tile("Đang trễ", d.late, d.late > 0)}
        {tile("Lần dời", d.moved)}
        {tile("Đang chờ người khác", d.waiting)}
      </div>
      <Panel title="Việc xong mỗi ngày" note={`Thêm mới ${d.added}, hoàn thành ${d.done} trong ${d.days} ngày.`}>
        <div className="flex h-32 items-end gap-px sm:gap-1">
          {d.byDay.map((x: any) => (
            <div key={x.date} className="flex h-full flex-1 flex-col justify-end" title={`${short(x.date)}: ${x.done} việc`} aria-label={`${short(x.date)}: ${x.done} việc`}>
              {d.days <= 14 && x.done > 0 && <span className="text-center text-xs text-muted">{x.done}</span>}
              <div className={`rounded-t ${x.done ? "bg-accent" : "bg-sunk"}`} style={{ height: x.done ? `${(x.done / peak) * 80}%` : "2px" }} />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-xs text-muted"><span>{short(d.byDay[0].date)}</span><span>{short(d.byDay[d.byDay.length - 1].date)}</span></div>
      </Panel>
      <Panel title="Theo khách">
        {d.clients.length ? (
          <ul className="space-y-3">
            {d.clients.map((c: any) => (
              <li key={c.name}>
                <div className="flex flex-wrap justify-between gap-2 text-sm">
                  <span className="font-medium">{c.name}</span>
                  <span className="text-muted">xong {c.done} · còn {c.open}{c.late ? <span className="text-late"> · trễ {c.late}</span> : null}</span>
                </div>
                <div className="mt-1 flex h-2 gap-0.5" style={{ width: `${((c.done + c.open) / widest) * 100}%` }}>
                  {c.done > 0 && <span className="rounded-full bg-accent" style={{ flex: c.done }} />}
                  {c.open > 0 && <span className="rounded-full bg-muted/40" style={{ flex: c.open }} />}
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>Chưa có việc nào trong khoảng này.</Empty>}
      </Panel>
      <Panel title="Tiến độ mục tiêu">
        {d.goals.length ? (
          <ul className="space-y-3">
            {d.goals.map((g: any) => (
              <li key={g.name}>
                <div className="flex justify-between gap-3 text-sm"><span className="min-w-0 font-medium [overflow-wrap:anywhere]">{g.name}</span><span className="shrink-0 tabular-nums text-muted">{g.done}/{g.total}</span></div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-sunk"><div className="h-full rounded-full bg-accent" style={{ width: `${(g.done / g.total) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        ) : <Empty>Mục tiêu chia thành việc trong mục Soạn sẽ hiện tiến độ ở đây.</Empty>}
      </Panel>
      {!!d.stuck.length && (
        <Panel title="Dời nhiều lần" note="Nên chia nhỏ, giao lại hoặc bỏ.">
          <ul className="divide-y divide-line">{d.stuck.map((t: any) => <li key={t.id} className="flex justify-between gap-3 py-2"><span>{t.title}</span><span className="shrink-0 text-warn">{t.moves} lần</span></li>)}</ul>
        </Panel>
      )}
    </div>
  );
}
