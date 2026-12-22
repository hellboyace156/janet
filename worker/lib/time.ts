import { norm } from "./text.ts";

export const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const fmts = new Map<string, Intl.DateTimeFormat>();
const fmt = (tz: string) => {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    fmts.set(tz, f);
  }
  return f;
};

export interface Local { y: number; m: number; d: number; h: number; mi: number; dow: number; date: string; hm: string }
const p2 = (n: number) => String(n).padStart(2, "0");

export function local(ts: number, tz: string): Local {
  const p: Record<string, number> = {};
  for (const x of fmt(tz).formatToParts(ts)) p[x.type] = +x.value;
  return {
    y: p.year, m: p.month, d: p.day, h: p.hour, mi: p.minute,
    dow: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay(),
    date: `${p.year}-${p2(p.month)}-${p2(p.day)}`, hm: `${p2(p.hour)}:${p2(p.minute)}`,
  };
}

/** Local wall-clock time to UTC ms. Day overflow is fine (d = 32 rolls over). */
export function toUtc(y: number, m: number, d: number, h: number, mi: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const off = (t: number) => {
    const l = local(t, tz);
    return Date.UTC(l.y, l.m - 1, l.d, l.h, l.mi) - t;
  };
  const first = guess - off(guess);
  return guess - off(first);
}

export const validTz = (tz: string) => {
  try {
    fmt(tz);
    return true;
  } catch {
    return false;
  }
};

/** True inside a window that may cross midnight. Equal ends mean "never". */
export const inWindow = (hm: string, from: string, to: string) => (from === to ? false : from < to ? hm >= from && hm < to : hm >= from || hm < to);

const DOW = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
export function showTime(ts: number, tz: string, now = Date.now()): string {
  const a = local(ts, tz), b = local(now, tz);
  const days = Math.round((Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(b.y, b.m - 1, b.d)) / DAY);
  const day = days === 0 ? "hôm nay" : days === 1 ? "ngày mai" : days === -1 ? "hôm qua" : `${DOW[a.dow]} ${a.d}/${a.m}${a.y !== b.y ? "/" + a.y : ""}`;
  return `${a.hm} ${day}`;
}
export const showDate = (ts: number, tz: string) => {
  const a = local(ts, tz);
  return `${a.d}/${a.m}/${a.y}`;
};

const WORD_DAY: Record<string, number> = { hai: 1, ba: 2, tu: 3, nam: 4, sau: 5, bay: 6, "2": 1, "3": 2, "4": 3, "5": 4, "6": 5, "7": 6 };

export interface When { at: number; rest: string; hasTime: boolean }

/** Reads Vietnamese time phrases with plain code: "3h chiều mai", "thứ 5 tuần sau", "26/12 9:30", "30 phút nữa". */
export function parseWhen(input: string, now: number, tz: string): When | null {
  const src = input.normalize("NFC");
  const n = norm(src);
  const cuts: [number, number][] = [];
  const cut = (m: RegExpExecArray) => cuts.push([m.index, m.index + m[0].length]);
  const rest = () => {
    let s = src;
    for (const [a, b] of cuts.sort((x, y) => y[0] - x[0])) s = s.slice(0, a) + " " + s.slice(b);
    return s.replace(/\s+/g, " ").replace(/^[\s,:-]+|[\s,:-]+$/g, "").trim();
  };

  const rel = /(?:\b(?:trong|sau)\s+)?\b(\d{1,3})\s*(phut|p|tieng|gio|ngay|tuan)\s+nua\b/.exec(n) ?? /\bsau\s+(\d{1,3})\s*(phut|p|tieng|gio|ngay|tuan)\b/.exec(n);
  if (rel) {
    cut(rel);
    const unit = { phut: MIN, p: MIN, tieng: HOUR, gio: HOUR, ngay: DAY, tuan: 7 * DAY }[rel[2]]!;
    return { at: now + +rel[1] * unit, rest: rest(), hasTime: unit < DAY };
  }

  const t = local(now, tz);
  let y = t.y, mo = t.m, d = t.d, hasDate = false;
  let m: RegExpExecArray | null;
  if ((m = /\b(?:ngay\s+)?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b/.exec(n)) && +m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12) {
    cut(m);
    d = +m[1]; mo = +m[2]; y = m[3] ? +m[3] : t.y;
    if (new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) return null;
    if (!m[3] && Date.UTC(y, mo - 1, d) < Date.UTC(t.y, t.m - 1, t.d)) y++;
    hasDate = true;
  } else if ((m = /\b(?:chu nhat|cn|thu\s+(hai|ba|tu|nam|sau|bay|[2-7]))\b(?:\s+tuan\s+(sau|toi|nay))?/.exec(n)) && /chủ|cn|thứ/i.test(src.slice(m.index, m.index + 4))) {
    cut(m);
    const target = m[1] ? WORD_DAY[m[1]] : 0;
    const iso = (x: number) => (x + 6) % 7;
    if (m[2] === "sau" || m[2] === "toi") d += 7 - iso(t.dow) + iso(target);
    else d += (target - t.dow + 7) % 7 || (m[2] === "nay" ? 0 : 7);
    hasDate = true;
  } else {
    const words: [RegExp, number, (o: string) => boolean][] = [
      [/\bngay mai\b/, 1, () => true],
      [/\bhom nay\b/, 0, () => true],
      [/\bngay (?:kia|mot)\b/, 2, () => true],
      [/\bmot\b/, 2, (o) => o.toLowerCase() === "mốt"],
      [/\bmai\b/, 1, (o) => o === "mai"],
    ];
    for (const [re, add, ok] of words) {
      // Skips look-alikes such as the name "Mai" and keeps looking for the day word.
      m = ([...n.matchAll(new RegExp(re, "g"))].find((x) => ok(src.slice(x.index, x.index + x[0].length))) as RegExpExecArray | undefined) ?? null;
      if (m) {
        cut(m);
        d += add;
        hasDate = true;
        break;
      }
    }
  }

  let h = 9, mi = 0, hasTime = false;
  const clock = /(?:\bluc\s+)?\b(\d{1,2})\s*(?:h|:|g(?=\d|\b)|gio\b)\s*(\d{2}(?![\/.-]\d))?(?:\s*(sang|trua|chieu|toi|dem)\b(\s+nay\b)?)?/.exec(n);
  if (clock && +clock[1] <= 24 && +(clock[2] ?? 0) < 60) {
    h = +clock[1]; mi = +(clock[2] ?? 0); hasTime = true;
    if (clock[4]) hasDate = true;
    let part: string | undefined = clock[3];
    if (part === "toi" && !/tối(\s+nay)?\s*$/i.test(src.slice(clock.index, clock.index + clock[0].length))) {
      clock[0] = clock[0].replace(/\s*toi$/, "");
      part = undefined;
    }
    if (part === "dem" && h === 12) h = 0;
    else if ((part === "chieu" || part === "toi" || part === "dem") && h < 12 && !(part === "dem" && h < 6)) h += 12;
    else if (part === "trua" && h < 6) h += 12;
    // "3h" alone almost always means the afternoon; the reply repeats the time so it can be corrected.
    else if (!part && h >= 1 && h < 7 && !/^0/.test(clock[1])) h += 12;
    cut(clock);
  } else {
    const part = /\b(sang|trua|chieu|toi)\b/.exec(n);
    const word = part ? src.slice(part.index, part.index + part[0].length).toLowerCase() : "";
    const hours: Record<string, number> = { "sáng": 9, "trưa": 12, "chiều": 15, "tối": 20 };
    if (part && word in hours) {
      h = hours[word]; hasTime = true;
      cut(part);
      const nay = /\bnay\b/.exec(n.slice(part.index, part.index + 12));
      if (nay) { cuts.push([part.index + nay.index, part.index + nay.index + 3]); hasDate = true; }
    }
  }
  if (!hasDate && !hasTime) return null;
  let at = toUtc(y, mo, d, h, mi, tz);
  if (!hasDate && at <= now) at = toUtc(y, mo, d + 1, h, mi, tz);
  return { at, rest: rest(), hasTime };
}
