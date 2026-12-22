/** Kinds of work JANET can write. `lang` is the usual language of the result. */
export const WORK = {
  mail: { label: "Mail", lang: "en", hint: "Gửi khách lịch sửa website tuần sau, xin xác nhận trước thứ Sáu", ask: "Viết một mail. Dòng đầu là \"Subject: ...\", một dòng trống, rồi nội dung mail." },
  message: { label: "Tin nhắn", lang: "vi", hint: "Nhắn khách xin ảnh món mới để đăng bài", ask: "Viết một tin nhắn ngắn gửi qua Zalo hoặc WhatsApp, không tiêu đề." },
  social: { label: "Bài social", lang: "vi", hint: "3 bài giới thiệu set menu Giáng sinh", ask: "Viết 3 phương án bài đăng mạng xã hội khác nhau về góc nhìn, mỗi bài có lời kêu gọi hành động và vài hashtag." },
  ads: { label: "Quảng cáo", lang: "en", hint: "Google Ads cho nhà hàng steak, nhắm khách đặt bàn", ask: "Viết nội dung quảng cáo: 10 tiêu đề tối đa 30 ký tự, 4 mô tả tối đa 90 ký tự (định dạng Google Ads), và 2 đoạn primary text cho Facebook." },
  quote: { label: "Báo giá", lang: "en", hint: "Báo giá chăm sóc website và chạy ads 3 tháng", ask: "Soạn báo giá rõ hạng mục, phạm vi, thời gian, điều khoản. Chỗ nào chưa có giá thì ghi [cần điền: ...]." },
  report: { label: "Báo cáo", lang: "en", hint: "Dán số liệu tháng này vào đây", ask: "Viết báo cáo gửi khách từ số liệu được cung cấp: kết quả chính, so sánh, nhận xét, việc tiếp theo. Chỉ dùng số có trong yêu cầu, không tự nghĩ ra số." },
  review: { label: "Trả lời review", lang: "en", hint: "Dán review 2 sao của khách vào đây", ask: "Viết câu trả lời công khai cho review: cảm ơn, ghi nhận đúng điểm khách nêu, không tranh cãi, không hứa bồi thường." },
  plan: { label: "Kế hoạch", lang: "vi", hint: "Kế hoạch marketing tháng 1 cho quán cà phê mới", ask: "Lập kế hoạch: mục tiêu, việc theo tuần, người làm, cách đo kết quả, rủi ro." },
  summary: { label: "Tóm tắt", lang: "vi", hint: "Dán ghi chú họp hoặc đoạn chat dài vào đây", ask: "Tóm tắt nội dung được dán: quyết định đã chốt, việc cần làm (ai, hạn), câu còn bỏ ngỏ." },
  free: { label: "Khác", lang: "vi", hint: "Cần JANET làm gì?", ask: "Làm đúng yêu cầu." },
} as const;
export type WorkKind = keyof typeof WORK;
