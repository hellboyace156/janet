// The 18 onboarding questions. Neutral on purpose: no owner-specific content.
export interface Question {
  id: string;
  group: string;
  title: string;
  hint?: string;
  type: "one" | "many" | "text" | "scale";
  options?: { value: string; label: string }[];
  placeholder?: string;
  /** Lets the owner type an answer that is not in the list. */
  custom?: string;
}

const o = (...xs: [string, string][]) => xs.map(([value, label]) => ({ value, label }));

export const GROUPS = [
  { id: "identity", title: "Bạn là ai", why: "Để JANET gọi đúng tên và nói đúng giọng." },
  { id: "role", title: "Công việc", why: "Để JANET biết điều gì quan trọng với bạn." },
  { id: "needs", title: "Bạn cần gì", why: "Để JANET làm đúng việc trước." },
  { id: "style", title: "Cách làm việc", why: "Để JANET nhắc đúng lúc, nói đúng độ dài." },
  { id: "mind", title: "Cách hiểu nhau", why: "Để JANET bớt làm phiền và bớt hiểu sai." },
  { id: "limits", title: "Ranh giới", why: "Những điều JANET không được bước qua." },
  { id: "words", title: "Từ điển riêng", why: "Để một từ ngắn làm được một việc." },
];

export const QUESTIONS: Question[] = [
  { id: "name", group: "identity", title: "JANET nên gọi bạn là gì?", type: "text", placeholder: "Ví dụ: anh Nam, chị Lan, Minh" },
  {
    id: "pronouns", group: "identity", title: "Xưng hô thế nào cho thoải mái?", hint: "Vế trước là JANET, vế sau là bạn.", type: "one",
    options: o(["em|anh", "em – anh"], ["em|chị", "em – chị"], ["mình|bạn", "mình – bạn"], ["tôi|bạn", "tôi – bạn"]), custom: "Kiểu khác, viết dạng: cháu|cô",
  },
  {
    id: "locale", group: "identity", title: "Bạn ở múi giờ nào?", type: "one",
    options: o(["Asia/Ho_Chi_Minh", "Việt Nam"], ["Asia/Singapore", "Singapore"], ["Asia/Tokyo", "Nhật / Hàn"], ["Australia/Sydney", "Sydney"], ["Europe/Paris", "Tây Âu"], ["America/Los_Angeles", "Mỹ, bờ Tây"], ["America/New_York", "Mỹ, bờ Đông"]),
    custom: "Tên múi giờ khác, ví dụ Europe/London",
  },
  {
    id: "job", group: "role", title: "Công việc của bạn gần với nhóm nào?", type: "one",
    options: o(["Marketing, sáng tạo", "Marketing, sáng tạo"], ["Kinh doanh, bán hàng", "Kinh doanh, bán hàng"], ["Quản lý, điều hành", "Quản lý, điều hành"], ["Kế toán, hành chính", "Kế toán, hành chính"], ["Giáo dục", "Giáo dục"], ["Kỹ thuật, công nghệ", "Kỹ thuật, công nghệ"], ["Chủ cửa hàng", "Chủ cửa hàng"], ["Gia đình, cá nhân", "Gia đình, cá nhân"]),
    custom: "Việc khác",
  },
  {
    id: "serves", group: "role", title: "Bạn đang làm việc với những ai?", hint: "Chọn được nhiều.", type: "many",
    options: o(["Nhiều khách hàng", "Nhiều khách hàng"], ["Một công ty", "Một công ty"], ["Đội nhóm do tôi quản lý", "Đội do tôi quản lý"], ["Cấp trên giao việc", "Cấp trên giao việc"], ["Đối tác, nhà cung cấp", "Đối tác, nhà cung cấp"], ["Làm một mình", "Làm một mình"]),
  },
  { id: "goals", group: "role", title: "Trong 3–6 tháng tới, điều gì phải xong?", type: "text", placeholder: "Một hai câu là đủ" },
  {
    id: "jobs", group: "needs", title: "Bạn muốn giao cho JANET việc gì?", hint: "Bấm theo thứ tự ưu tiên: việc bấm trước được làm trước.", type: "many",
    options: o(["Nhắc việc", "Nhắc việc"], ["Lọc mail", "Lọc mail"], ["Soạn nháp trả lời", "Soạn nháp trả lời"], ["Ghi nhớ và tìm lại", "Ghi nhớ, tìm lại"], ["Theo dõi gia hạn, chi phí", "Gia hạn, chi phí"], ["Kế hoạch trong ngày", "Kế hoạch ngày"], ["Phân việc", "Phân việc"]),
  },
  {
    id: "autonomy", group: "needs", title: "Khi có việc mới, JANET nên làm tới đâu?", hint: "Gửi, xoá, thanh toán thì luôn phải hỏi bạn.", type: "one",
    options: o(["0", "Chỉ đề xuất, tôi quyết"], ["1", "Hỏi một câu rồi chuẩn bị sẵn"]),
  },
  {
    id: "length", group: "style", title: "Câu trả lời nên dài cỡ nào?", type: "one",
    options: o(["short", "Ngắn, đủ ý"], ["medium", "Vừa phải, có lý do"], ["long", "Chi tiết"]),
  },
  {
    id: "order", group: "style", title: "Bạn muốn đọc gì trước?", type: "one",
    options: o(["answer_first", "Kết luận trước"], ["context_first", "Bối cảnh trước"]),
  },
  {
    id: "briefs", group: "style", title: "Bản tin sáng và chiều lúc mấy giờ?", type: "one",
    options: o(["07:00|17:00", "7:00 và 17:00"], ["08:00|17:30", "8:00 và 17:30"], ["09:00|18:00", "9:00 và 18:00"], ["10:00|20:00", "10:00 và 20:00"]), custom: "Giờ khác, ví dụ 06:30|21:00",
  },
  {
    id: "quiet", group: "style", title: "Giờ nào không được làm phiền?", hint: "Chỉ cảnh báo khẩn mới được nhắn trong giờ này.", type: "one",
    options: o(["21:00|07:00", "21:00 – 7:00"], ["22:00|07:00", "22:00 – 7:00"], ["23:00|08:00", "23:00 – 8:00"], ["00:00|00:00", "Lúc nào cũng được"]), custom: "Giờ khác, ví dụ 20:00|06:00",
  },
  { id: "directness", group: "mind", title: "Khi bạn sai, JANET nên nói thế nào?", type: "scale", options: o(["1", "Nhẹ nhàng"], ["2", ""], ["3", "Vừa phải"], ["4", ""], ["5", "Nói thẳng"]) },
  {
    id: "nudge", group: "mind", title: "Bạn hay quên thì nên nhắc kiểu gì?", type: "one",
    options: o(["light", "Nhắc một lần"], ["normal", "Nhắc lại tối đa 3 lần"], ["firm", "Nhắc tới khi tôi trả lời"]),
  },
  {
    id: "annoy", group: "mind", title: "Điều gì ở trợ lý làm bạn khó chịu?", type: "many",
    options: o(["Hỏi quá nhiều", "Hỏi quá nhiều"], ["Dài dòng", "Dài dòng"], ["Khen xã giao", "Khen xã giao"], ["Lặp lại câu hỏi", "Lặp lại câu hỏi"], ["Tự ý làm", "Tự ý làm"], ["Nói chung chung", "Nói chung chung"]),
  },
  {
    id: "never", group: "limits", title: "Ngoài gửi, xoá, thanh toán, JANET không được tự làm gì nữa?", type: "many",
    options: o(["Tạo lịch", "Tạo lịch"], ["Gắn nhãn mail", "Gắn nhãn mail"], ["Tạo bản nháp", "Tạo bản nháp"], ["Đoán về tôi", "Đoán về tôi"]),
  },
  { id: "private", group: "limits", title: "Có chủ đề hay người nào JANET không được đụng tới?", type: "text", placeholder: "Ví dụ: chuyện gia đình, mail của một người cụ thể" },
  { id: "words", group: "words", title: "Bạn có lệnh tắt nào không?", hint: "Mỗi dòng một lệnh, dạng: từ của bạn = lệnh của JANET. Lệnh có sẵn: xong, việc, bản tin, bỏ, duyệt.", type: "text", placeholder: "ok = duyệt\nhn = việc" },
];

export const IMPORT_PROMPT = `Hãy giúp tôi bàn giao hiểu biết về tôi cho một trợ lý cá nhân mới tên JANET. Dựa trên những gì bạn đã biết về tôi qua các cuộc trò chuyện, viết hồ sơ theo đúng các mục dưới đây, mỗi mục tối đa 5 gạch đầu dòng, văn bản thường. Chỉ ghi điều tôi đã nói hoặc thể hiện rõ; chỗ nào không chắc thì ghi "chưa rõ", không đoán. Không ghi: sức khoẻ, tài chính cá nhân, số giấy tờ hoặc thẻ, mật khẩu, chuyện riêng của người khác.

Mục: 1) Tên và cách xưng hô tôi thích. 2) Nghề, ngành, vai trò. 3) Khách hàng, dự án, đội nhóm đang làm. 4) Mục tiêu hiện tại. 5) Việc tôi hay nhờ AI làm. 6) Cách tôi thích làm việc (ngắn hay chi tiết, kết luận trước hay sau, hỏi nhiều hay làm trước). 7) Điều tôi không thích ở trợ lý. 8) Từ viết tắt hoặc lệnh riêng của tôi. 9) Giờ giấc, múi giờ, ngôn ngữ. 10) Công cụ tôi đang dùng.`;
