import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { GROUPS, IMPORT_PROMPT, QUESTIONS, type Question } from "../../shared/questions.ts";
import { go, type State } from "../main.tsx";
import { api, Area, Button, Input, useToast } from "../ui.tsx";

type Answers = Record<string, string | string[]>;
const SPLIT: Record<string, string[]> = { jobs: [], serves: [], annoy: [], never: [] };

function Ask({ q, value, set }: { q: Question; value: string | string[] | undefined; set: (v: string | string[]) => void }) {
  const list = Array.isArray(value) ? value : [], one = typeof value === "string" ? value : "";
  const known = q.options?.some((o) => o.value === one);
  return (
    <fieldset className="border-t border-line py-5 first:border-0 first:pt-0">
      <legend className="float-left mb-1 w-full text-[17px] font-medium">{q.title}</legend>
      <div className="clear-both">
        {q.hint && <p className="mb-2 text-sm text-muted">{q.hint}</p>}
        {q.type === "text" && (q.id === "name" ? <Input aria-label={q.title} value={one} placeholder={q.placeholder} onChange={(e) => set(e.target.value)} /> : <Area aria-label={q.title} rows={q.id === "words" ? 3 : 2} value={one} placeholder={q.placeholder} onChange={(e) => set(e.target.value)} />)}
        {q.type === "scale" && (
          <div>
            <div className="grid grid-cols-5 gap-2">
              {q.options!.map((o) => <button key={o.value} type="button" aria-pressed={one === o.value} aria-label={`${o.value} trên 5`} onClick={() => set(one === o.value ? "" : o.value)} className={`min-h-11 rounded-lg border font-medium ${one === o.value ? "border-accent bg-accent text-on-accent" : "border-line bg-surface hover:bg-sunk"}`}>{o.value}</button>)}
            </div>
            <div className="mt-1 flex justify-between text-sm text-muted"><span>{q.options![0].label}</span><span>{q.options!.at(-1)!.label}</span></div>
          </div>
        )}
        {(q.type === "one" || q.type === "many") && (
          <div className="flex flex-wrap gap-2">
            {q.options!.map((o) => {
              const at = list.indexOf(o.value), on = q.type === "many" ? at >= 0 : one === o.value;
              return (
                <button key={o.value} type="button" aria-pressed={on} onClick={() => set(q.type === "many" ? (on ? list.filter((x) => x !== o.value) : [...list, o.value]) : on ? "" : o.value)}
                  className={`flex min-h-11 items-center gap-2 rounded-full border px-4 text-left font-medium transition-colors ${on ? "border-accent bg-tint text-accent" : "border-line bg-surface hover:bg-sunk"}`}>
                  {on && (q.id === "jobs" ? <span className="text-sm">{at + 1}</span> : <Check size={16} aria-hidden />)}{o.label}
                </button>
              );
            })}
          </div>
        )}
        {q.custom && <Input className="mt-2" aria-label={`${q.title} ${q.custom}`} placeholder={q.custom} value={known ? "" : one} onChange={(e) => set(e.target.value)} />}
      </div>
    </fieldset>
  );
}

export function Onboarding({ s }: { s: State }) {
  const qc = useQueryClient(), toast = useToast();
  const saved = useQuery({ queryKey: ["profile"], queryFn: () => api("/profile") });
  const [a, setA] = useState<Answers>({}), [step, setStep] = useState(-1), [busy, setBusy] = useState(false), [paste, setPaste] = useState(""), [filled, setFilled] = useState(false);
  useEffect(() => {
    if (!saved.data) return;
    const v: Answers = {};
    for (const f of saved.data.facts) {
      if (f.layer !== "declared") continue;
      const q = QUESTIONS.find((x) => x.id === f.key);
      // Some choices contain a comma, so match known options instead of splitting.
      if (q) v[f.key] = q.id in SPLIT ? q.options!.filter((o) => f.value.includes(o.value)).sort((x, y) => f.value.indexOf(x.value) - f.value.indexOf(y.value)).map((o) => o.value) : f.value;
    }
    setA((cur) => ({ ...v, ...cur }));
  }, [saved.data]);
  const move = (n: number) => { setStep(n); scrollTo(0, 0); };
  const save = async (answers: Answers) => {
    setBusy(true);
    try {
      await api("/onboarding", { answers });
      await qc.invalidateQueries();
      toast("Đã lưu hồ sơ.");
      go("/");
    } catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };
  const read = async () => {
    setBusy(true);
    try {
      const r = await api("/onboarding/import", { text: paste });
      setA((cur) => ({ ...cur, ...r.answers }));
      setFilled(true);
      toast(`Đã điền sẵn ${Object.keys(r.answers).length} câu. Xem lại từng câu trước khi lưu.`);
      move(0);
    } catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };

  if (step < 0) return (
    <main className="mx-auto max-w-2xl px-5 py-10">
      <h1 className="text-[28px] font-semibold leading-tight">Trước khi làm việc, JANET muốn hiểu bạn</h1>
      <p className="mb-7 mt-2 max-w-prose text-muted">18 câu, khoảng 4 phút, câu nào cũng bỏ qua được. Bạn xem, sửa hay xoá mọi thứ ở trang Về bạn.</p>
      <div className="flex flex-wrap gap-2">
        <Button kind="main" onClick={() => move(0)}>Trả lời từng câu</Button>
        {!s.onboarded && <Button onClick={() => save({})} disabled={busy}>Để sau</Button>}
        {s.onboarded && <Button onClick={() => go("/me")}>Quay lại</Button>}
      </div>
      <section className="mt-10 border-t border-line pt-6">
        <h2 className="text-lg font-semibold">Hoặc để AI bạn đang dùng giới thiệu bạn</h2>
        <p className="mb-3 mt-1 max-w-prose text-muted">Gửi đoạn dưới cho ChatGPT hay AI khác, rồi dán câu trả lời vào đây. JANET điền sẵn, bạn duyệt lại từng câu. Cách này cần khoá Gemini.</p>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-xl bg-sunk p-3 font-sans text-sm">{IMPORT_PROMPT}</pre>
        <Button small className="mb-4 mt-2" onClick={() => navigator.clipboard.writeText(IMPORT_PROMPT).then(() => toast("Đã chép."), () => toast("Trình duyệt không cho chép. Bôi đen rồi chép tay.", true))}><Copy size={15} aria-hidden /> Chép đoạn này</Button>
        <Area aria-label="Hồ sơ do AI khác viết" rows={6} placeholder="Dán câu trả lời vào đây" value={paste} onChange={(e) => setPaste(e.target.value)} />
        <Button className="mt-2" disabled={busy || paste.trim().length < 40} onClick={read}>{busy ? "Đang đọc…" : "Điền sẵn giúp tôi"}</Button>
      </section>
    </main>
  );
  const g = GROUPS[step], last = step === GROUPS.length - 1;
  return (
    <main className="mx-auto max-w-2xl px-5 pb-32 pt-8">
      <div className="mb-6 flex gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={GROUPS.length} aria-valuenow={step + 1} aria-label="Tiến độ">
        {GROUPS.map((x, i) => <span key={x.id} className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-accent" : "bg-line"}`} />)}
      </div>
      <div key={g.id} className="rise">
        <h1 className="text-2xl font-semibold">{g.title}</h1>
        <p className="mb-6 text-muted">{g.why}{filled && " Các câu đã điền sẵn là do AI đọc hộ, hãy sửa nếu sai."}</p>
        {QUESTIONS.filter((q) => q.group === g.id).map((q) => <Ask key={q.id} q={q} value={a[q.id]} set={(v) => setA({ ...a, [q.id]: v })} />)}
      </div>
      <div className="fixed inset-x-0 bottom-0 border-t border-line bg-surface">
        <div className="mx-auto flex max-w-2xl justify-between gap-2 px-5 py-3">
          <Button kind="quiet" onClick={() => move(step - 1)}>Quay lại</Button>
          <Button kind="main" disabled={busy} onClick={() => (last ? save(a) : move(step + 1))}>{last ? "Lưu hồ sơ" : "Tiếp"}</Button>
        </div>
      </div>
    </main>
  );
}
