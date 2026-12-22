import type { Category } from "../../shared/config.ts";
import type { Row } from "../lib/core.ts";
import { distance, key, norm } from "../lib/text.ts";
import { toUtc } from "../lib/time.ts";

export interface MailHead { addr: string; name: string; domain: string; replyDomain?: string; subject: string; snippet: string; bulk: boolean }

export const FREEMAIL = new Set(["gmail.com", "yahoo.com", "yahoo.com.vn", "outlook.com", "hotmail.com", "icloud.com", "live.com", "proton.me"]);
const SOCIAL = /(^|\.)(facebookmail\.com|facebook\.com|meta\.com|instagram\.com|tiktok\.com|linkedin\.com|tripadvisor\.com|e\.tripadvisor\.com|youtube\.com|business\.google\.com|zalo\.me|pinterest\.com|x\.com)$/;
const SOCIAL_FROM = /^(businessprofile-noreply|google-?maps-noreply|ads-noreply|ads-account-noreply)@/;
const QUOTE = /\b(bao gia|xin gia|chao gia|quotation|request for quote|rfq|quote request|(send|need|get|request) (me |us )?(a |your )?(quote|pricing|price list))\b/;
const RENEW = /\b(gia han|het han|sap het han|renew(al|s|ed)?|expir(e|es|ed|ing|ation)|auto-?renew|subscription|thanh toan khong thanh cong|payment (failed|declined|was unsuccessful))\b/;
const ACT = /\b(giup|nho (anh|chi|em|ban)|vui long|can gap|phan hoi|xac nhan|duyet|chinh sua|cap nhat giup|deadline|hoa don|please|could you|can you|let me know|urgent|asap|invoice|approve|feedback)\b/;
const MACHINE = /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|alerts?|support|info|newsletter|news|hello|team)@/;

/** Rules first. sure = false marks the few mails worth asking the AI about. */
export function classify(m: MailHead, rules: Row[], clientDomains: Set<string>): { category: Category; by: string; sure: boolean; rule?: number } {
  const text = norm(`${m.subject} ${m.snippet}`), subject = norm(m.subject);
  const pick = (kind: string, ok: (p: string) => boolean) => rules.find((r) => r.kind === kind && ok(r.pattern));
  const own = pick("addr", (p) => p === m.addr) ?? pick("domain", (p) => p === m.domain) ?? pick("keyword", (p) => key(m.subject).includes(p));
  if (own) return { category: own.category, by: "luật của bạn", sure: true, rule: own.id };
  if (SOCIAL.test(m.domain) || SOCIAL_FROM.test(m.addr)) return { category: "social", by: "người gửi", sure: true };
  if (RENEW.test(subject) || (!m.bulk && RENEW.test(text) && MACHINE.test(m.addr))) return { category: "renewal", by: "từ khoá", sure: true };
  if (m.bulk) return { category: "newsletter", by: "header bản tin", sure: true };
  if (QUOTE.test(text) && !MACHINE.test(m.addr)) return { category: "quote", by: "từ khoá", sure: true };
  if (MACHINE.test(m.addr)) return { category: "other", by: "địa chỉ tự động", sure: false };
  if (clientDomains.has(m.domain) || ACT.test(text) || m.subject.includes("?")) return { category: "action", by: clientDomains.has(m.domain) ? "khách hàng" : "từ khoá", sure: true };
  return { category: "other", by: "chưa rõ", sure: false };
}

const BANK = /(doi|thay doi|cap nhat|moi)\s+(so\s+)?(tai khoan|stk)|(so\s+)?(tai khoan|stk)\s+(ngan hang\s+)?moi|(new|change[ds]?|updated?)\s+(our\s+)?(bank|account|payment)\s+(details|account|information)/;
const PRESS = /(chuyen (khoan|tien) (gap|ngay)|thanh toan (gap|ngay)|urgent(ly)? (payment|transfer|wire)|wire transfer|gift card)/;

/** Payment-fraud signs, by code only. Returns the reasons to show, or null. */
export function riskOf(m: MailHead, clients: Row[]): string | null {
  const text = norm(`${m.subject} ${m.snippet}`), why: string[] = [];
  const bank = BANK.test(text), press = PRESS.test(text);
  let fake = false;
  for (const c of clients) {
    for (const d of c.domains as string[]) {
      const x = distance(d, m.domain);
      if (x === 1 || (x === 2 && d.length > 8)) { fake = true; why.push(`tên miền ${m.domain} gần giống ${d} của ${c.name}`); }
    }
    if (c.domains.length && !c.domains.includes(m.domain) && key(m.name).includes(key(c.name)) && FREEMAIL.has(m.domain)) { fake = true; why.push(`ghi tên ${c.name} nhưng gửi từ ${m.domain}`); }
  }
  if (bank) why.push("nhắc tới đổi số tài khoản");
  if (press) why.push("giục chuyển tiền gấp");
  if (m.replyDomain && m.replyDomain !== m.domain && (bank || press)) why.push(`trả lời sẽ về ${m.replyDomain}, khác nơi gửi`);
  return fake || bank || (press && why.length > 1) ? [...new Set(why)].join("; ") : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export function findDate(text: string, tz: string, now: number): number | null {
  const n = norm(text), found: number[] = [];
  const push = (y: number, m: number, d: number) => {
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) found.push(toUtc(y, m, d, 9, 0, tz));
  };
  for (const m of n.matchAll(/\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/g)) push(+m[1], +m[2], +m[3]);
  for (const m of n.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d)\b/g)) +m[2] > 12 ? push(+m[3], +m[1], +m[2]) : push(+m[3], +m[2], +m[1]);
  for (const m of n.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?,? (20\d\d)\b/g)) push(+m[3], MONTHS.indexOf(m[1]) + 1, +m[2]);
  for (const m of n.matchAll(/\b(\d{1,2}) (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,? (20\d\d)\b/g)) push(+m[3], MONTHS.indexOf(m[2]) + 1, +m[1]);
  for (const m of n.matchAll(/ngay (\d{1,2}) thang (\d{1,2}),?(?: nam)? (20\d\d)/g)) push(+m[3], +m[2], +m[1]);
  // The nearest date from yesterday on: mails also mention the invoice date and past periods.
  return found.filter((t) => t > now - 86_400_000).sort((a, b) => a - b)[0] ?? null;
}

export function findAmount(text: string): { amount: number; currency: string } | null {
  const n = text.normalize("NFC");
  const vnd = /(\d{1,3}(?:[.,]\d{3})+|\d{4,})\s*(?:₫|đ(?![\p{L}])|vnd|vnđ|đồng)/iu.exec(n) ?? /(?:₫|vnd|vnđ)\s*(\d{1,3}(?:[.,]\d{3})+|\d{4,})/iu.exec(n);
  if (vnd) return { amount: +vnd[1].replace(/[.,]/g, ""), currency: "VND" };
  const x = /(?:US\$|\$|USD)\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/.exec(n) ?? /(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*USD/.exec(n);
  if (x) return { amount: +x[1].replace(/,/g, ""), currency: "USD" };
  const e = /€\s*(\d+(?:[.,]\d{1,2})?)/.exec(n);
  return e ? { amount: +e[1].replace(",", "."), currency: "EUR" } : null;
}

export function renewalFlags(text: string) {
  const n = norm(text);
  const failed = /(payment (failed|declined|was unsuccessful)|thanh toan khong thanh cong|khong the thanh toan|update your (payment|card)|cap nhat (phuong thuc )?thanh toan|has expired|da het han|action required|se bi (tam )?(ngung|khoa))/.test(n);
  const auto = /(auto-?renew|automatically renew|renews? automatically|tu dong gia han|will be charged|se duoc tru|has been renewed|da duoc gia han|thanh toan thanh cong|payment (received|successful))/.test(n);
  // Unclear mails count as needing a look: a missed expiry costs more than one extra question.
  return { auto: auto && !failed, needsAction: failed || !auto };
}
