/** Lowercase without Vietnamese marks. Keeps length 1:1 with the NFC input so match offsets can be reused. */
export function norm(s: string): string {
  let out = "";
  for (const ch of s.normalize("NFC")) {
    const base = ch === "đ" || ch === "Đ" ? "d" : ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const low = base.toLowerCase();
    out += low.length === ch.length ? low : ch;
  }
  return out;
}

export const key = (s: string) => norm(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const luhn = (d: string) => {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = +d[d.length - 1 - i];
    if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
};

const OTP_WORDS = /(otp|ma xac (nhan|minh|thuc)|ma dang nhap|ma bao mat|verification code|security code|passcode|one[- ]time|login code|2fa|xac thuc)/;

/** Removes one-time codes, card numbers, passwords and API keys. Runs before anything is stored or sent to an AI. */
export function redact(input: string): string {
  let s = input.normalize("NFC");
  s = s.replace(/\b\d(?:[ -]?\d){12,18}\b/g, (m) => (luhn(m.replace(/\D/g, "")) ? "[đã xoá số thẻ]" : m));
  s = s.replace(/(mật khẩu|mat khau|password|passwd|pwd|pass)(\s*(?:là|la|is|của bạn là|mới)?\s*[:=]\s*|\s+(?:là|la|is)\s+)(\S+)/giu, "$1$2[đã xoá]");
  s = s.replace(/\b(AIza[\w-]{30,}|sk-[\w-]{16,}|gh[pousr]_\w{20,}|xox[abp]-[\w-]{10,}|ya29\.[\w-]{20,}|\d{6,}:[\w-]{20,})/g, "[đã xoá khoá]");
  const n = norm(s);
  if (OTP_WORDS.test(n)) {
    // Codes of 4-8 digits, optionally split in two, but not years, dates, times, or money.
    s = s.replace(/(?<![\d.,/:-])(?:[A-Z]-)?\d{3,4}[ -]?\d{1,4}(?![\d.,/:-]*\d)(?!\s*(?:đ|vnd|usd|\$|k\b|%))/giu, (m) => (/^(19|20)\d\d$/.test(m) ? m : "[đã xoá mã]"));
  }
  return s;
}

export const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

export function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 9;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

export const json = <T>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};
