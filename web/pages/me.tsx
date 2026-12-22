import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { GROUPS, QUESTIONS } from "../../shared/questions.ts";
import { go, type State } from "../main.tsx";
import { api, Area, Button, Empty, Fail, Loading, Panel, Switch, Tag, useAct } from "../ui.tsx";

const show = (key: string, value: string) => QUESTIONS.find((q) => q.id === key)?.options?.find((o) => o.value === value)?.label || value;

function Fact({ f }: { f: any }) {
  const act = useAct(), [v, setV] = useState<string | null>(null), q = QUESTIONS.find((x) => x.id === f.key);
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-sm text-muted">{q?.title ?? "Thói quen"}{f.evidence ? ` · ${f.evidence}` : ""}</p>
          <p className="whitespace-pre-line font-medium [overflow-wrap:anywhere]">{show(f.key, f.value)}</p>
        </div>
        {/* Answers with choices are edited in the form, where they also update the settings. */}
        <Button small onClick={() => (q ? go("/onboarding") : setV(f.value))}>Sửa</Button>
        <Button small kind="warn" onClick={() => act.mutate({ path: `/facts/${f.id}`, data: { remove: true }, done: "Đã xoá." })}>Xoá</Button>
      </div>
      {v !== null && <div className="mt-2 space-y-2"><Area aria-label="Nội dung" rows={2} value={v} onChange={(e) => setV(e.target.value)} /><Button small kind="main" onClick={() => act.mutate({ path: `/facts/${f.id}`, data: { value: v }, done: "Đã lưu." }, { onSuccess: () => setV(null) })}>Lưu</Button></div>}
    </li>
  );
}

export function Me({ s }: { s: State }) {
  const q = useQuery({ queryKey: ["profile"], queryFn: () => api("/profile") }), act = useAct();
  if (q.error) return <Fail error={q.error} />;
  if (!q.data) return <Loading />;
  const facts = q.data.facts.filter((f: any) => f.status !== "rejected"), told = facts.filter((f: any) => f.layer === "declared"), wait = q.data.learnings.filter((l: any) => l.status === "pending"), ok = q.data.learnings.filter((l: any) => l.status === "approved");
  return (
    <div className="space-y-5">
      <Panel title="Bạn đã nói với JANET" note="Khi điều JANET đoán khác với điều bạn nói, lời bạn luôn thắng." action={<Button small kind="main" onClick={() => go("/onboarding")}>Trả lời lại</Button>}>
        {told.length ? GROUPS.map((g) => {
          const rows = told.filter((f: any) => f.grp === g.id);
          return rows.length ? <div key={g.id} className="mt-3 first:mt-0"><h3 className="font-semibold text-accent">{g.title}</h3><ul className="divide-y divide-line">{rows.map((f: any) => <Fact key={f.id} f={f} />)}</ul></div> : null;
        }) : <Empty>Chưa có gì. Trả lời vài câu để JANET nói đúng giọng và nhắc đúng lúc.</Empty>}
      </Panel>
      <Panel title="JANET đang đoán" note="Chỉ đếm cách làm việc và giao tiếp. Không đoán sức khoẻ, tâm lý, tiền bạc, tôn giáo, chính trị hay đời tư.">
        <Switch on={s.config!.inference} set={(v) => act.mutate({ path: "/config", data: { inference: v }, done: v ? "Đã bật phần đoán." : "Đã tắt và xoá các điều đang đoán." })} label="Cho phép đoán thêm" />
        {wait.map((l: any) => (
          <div key={l.id} className="mt-2 rounded-xl bg-tint p-4"><p className="font-medium">{l.text}</p><p className="text-sm text-muted">Dựa trên {l.evidence}</p>
            <div className="mt-2 flex gap-2"><Button small kind="main" onClick={() => act.mutate({ path: `/learnings/${l.id}`, data: { yes: true } })}>Đúng</Button><Button small onClick={() => act.mutate({ path: `/learnings/${l.id}`, data: { yes: false } })}>Sai</Button></div></div>
        ))}
        {!wait.length && <p className="text-sm text-muted">Không có điều nào chờ xác nhận.</p>}
      </Panel>
      {!!ok.length && <Panel title="Quy tắc bạn đã duyệt"><ul className="divide-y divide-line">{ok.map((l: any) => <li key={l.id} className="flex items-start gap-3 py-2"><span className="flex-1">{l.text} <Tag>{l.evidence}</Tag></span><Button small kind="warn" onClick={() => act.mutate({ path: `/learnings/${l.id}/remove`, done: "Đã bỏ quy tắc." })}>Bỏ</Button></li>)}</ul></Panel>}
      <Panel title="Xoá hồ sơ" note="Xoá mọi câu trả lời và điều đã đoán. Việc, mail và bộ não không đổi."><Button kind="warn" onClick={() => confirm("Xoá toàn bộ hồ sơ về bạn?") && act.mutate({ path: "/profile/reset", done: "Đã xoá hồ sơ." })}>Xoá toàn bộ hồ sơ</Button></Panel>
    </div>
  );
}
