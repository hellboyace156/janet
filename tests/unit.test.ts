import test from "node:test";
import assert from "node:assert/strict";
import { norm, redact } from "../worker/lib/text.ts";
import { inWindow, local, parseWhen, toUtc } from "../worker/lib/time.ts";
import { classify, findAmount, findDate, renewalFlags, riskOf, type MailHead } from "../worker/features/classify.ts";

const tz = "Asia/Ho_Chi_Minh";
const now = toUtc(2026, 12, 22, 13, 0, tz); // Tuesday
const at = (s: string) => {
  const w = parseWhen(s, now, tz);
  if (!w) return null;
  const l = local(w.at, tz);
  return `${l.date} ${l.hm} | ${w.rest}`;
};

test("Vietnamese time phrases", () => {
  const cases: [string, string | null][] = [
    ["3h chiều mai gọi khách", "2026-12-23 15:00 | gọi khách"],
    ["gọi chị Mai 9h sáng mai", "2026-12-23 09:00 | gọi chị Mai"],
    ["26/12 7:30 thi đấu cầu lông", "2026-12-26 07:30 | thi đấu cầu lông"],
    ["thứ 5 tuần sau họp đội", "2026-12-31 09:00 | họp đội"],
    ["thứ sáu 14h gửi báo cáo", "2026-12-25 14:00 | gửi báo cáo"],
    ["chủ nhật đi chợ", "2026-12-27 09:00 | đi chợ"],
    ["30 phút nữa uống nước", "2026-12-22 13:30 | uống nước"],
    ["10h gọi mẹ", "2026-12-23 10:00 | gọi mẹ"],
    ["16h gọi mẹ", "2026-12-22 16:00 | gọi mẹ"],
    ["8h tối nay xem lại menu", "2026-12-22 20:00 | xem lại menu"],
    ["tối mai ăn tối với khách", "2026-12-23 20:00 | ăn tối với khách"],
    ["5/1 gia hạn hosting", "2027-01-05 09:00 | gia hạn hosting"],
    ["9h30 mai cho tôi số liệu", "2026-12-23 09:30 | cho tôi số liệu"],
    ["mua một hộp trà", null],
    ["gửi 3 bản thiết kế", null],
  ];
  for (const [text, want] of cases) assert.equal(at(text), want, text);
});

test("daylight saving zones convert both ways", () => {
  for (const [m, h] of [[1, 9], [7, 9], [3, 12]] as const) {
    const l = local(toUtc(2026, m, 15, h, 0, "America/New_York"), "America/New_York");
    assert.equal(l.hm, `${String(h).padStart(2, "0")}:00`);
  }
  assert.ok(inWindow("23:00", "22:00", "07:00") && inWindow("06:59", "22:00", "07:00") && !inWindow("07:00", "22:00", "07:00") && !inWindow("12:00", "00:00", "00:00"));
});

test("norm keeps offsets", () => {
  const s = "Đặt lịch họp Tuần sau";
  assert.equal(norm(s), "dat lich hop tuan sau");
  assert.equal(norm(s).length, s.length);
});

test("secrets are removed, ordinary numbers stay", () => {
  for (const [s, gone] of [
    ["Mã OTP của bạn là 482913, hiệu lực 5 phút", "482913"], ["Your verification code: 123 456", "123 456"], ["G-558212 is your Google verification code", "558212"],
    ["Thẻ 4111 1111 1111 1111 hết hạn", "4111"], ["mật khẩu: Hoa@2026 nhé", "Hoa@2026"], ["password is hunter22", "hunter22"], ["mật khẩu là abc123", "abc123"], ["key AIzaSyA1234567890abcdefghijklmnopqrstuv", "AIzaSy"],
  ]) assert.ok(!redact(s).includes(gone), redact(s));
  for (const s of ["Báo giá 1.250.000đ cho 300 suất ngày 26/12/2026", "Gọi 0901234567 lúc 9:30", "Doanh thu 2026 tăng 1500", "Đơn 123456789012 đã giao"]) assert.equal(redact(s), s);
  assert.ok(redact("OTP 991823 cho giao dịch 2.500.000đ năm 2026").includes("2.500.000đ năm 2026"));
});

const mail = (p: Partial<MailHead>): MailHead => ({ addr: "a@b.vn", name: "A", domain: (p.addr ?? "a@b.vn").split("@")[1], subject: "", snippet: "", bulk: false, ...p });
const clients = [{ name: "Quán Sen", domains: ["quansen.vn"], aliases: [] }];
test("mail rules", () => {
  const c = (p: Partial<MailHead>, rules: any[] = []) => classify(mail(p), rules, new Set(["quansen.vn"])).category;
  assert.equal(c({ subject: "Xin báo giá thiết kế menu" }), "quote");
  assert.equal(c({ addr: "billing@host.com", subject: "Your subscription will renew soon" }), "renewal");
  assert.equal(c({ addr: "notification@facebookmail.com", subject: "New comment" }), "social");
  assert.equal(c({ subject: "Khuyến mãi tháng 12", bulk: true }), "newsletter");
  assert.equal(c({ addr: "lan@quansen.vn", subject: "Menu tết" }), "action");
  assert.equal(c({ subject: "Chào", snippet: "abc" }), "other");
  assert.equal(c({ addr: "x@y.com", subject: "Xin báo giá" }, [{ kind: "addr", pattern: "x@y.com", category: "other", id: 1 }]), "other");
});

test("payment fraud signs", () => {
  assert.match(riskOf(mail({ addr: "ketoan@quansenn.vn", subject: "Hoá đơn" }), clients)!, /gần giống quansen\.vn/);
  assert.match(riskOf(mail({ subject: "Thông báo đổi số tài khoản nhận tiền" }), clients)!, /đổi số tài khoản/);
  assert.match(riskOf(mail({ addr: "sen@gmail.com", name: "Quán Sen", subject: "Chào" }), clients)!, /gửi từ gmail\.com/);
  assert.equal(riskOf(mail({ addr: "lan@quansen.vn", subject: "Tài khoản quảng cáo tháng này" }), clients), null);
});

test("renewal details", () => {
  assert.deepEqual(findAmount("Tổng: 1.250.000 đ"), { amount: 1250000, currency: "VND" });
  assert.deepEqual(findAmount("You will be charged $1,299.50"), { amount: 1299.5, currency: "USD" });
  const d = (s: string) => { const t = findDate(s, tz, now); return t && local(t, tz).date; };
  assert.equal(d("Invoice 01/12/2026. Next payment January 5, 2027"), "2027-01-05");
  assert.equal(d("hết hạn ngày 3 tháng 1 năm 2027"), "2027-01-03");
  assert.equal(d("expires 2027-02-10"), "2027-02-10");
  assert.equal(d("không có ngày"), null);
  assert.deepEqual(renewalFlags("Your plan will auto-renew"), { auto: true, needsAction: false });
  assert.deepEqual(renewalFlags("Payment failed. Auto-renew is on"), { auto: false, needsAction: true });
});

test("a date right after the hour is not read as minutes", () => {
  const w = parseWhen("10h 25/12 gọi khách", Date.UTC(2026, 11, 22, 3), "Asia/Ho_Chi_Minh")!;
  assert.equal(new Date(w.at).toISOString(), "2026-12-25T03:00:00.000Z");
  assert.equal(w.rest, "gọi khách");
});
