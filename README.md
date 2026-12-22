# JANET

Trợ lý công việc cá nhân chạy trong tài khoản Cloudflare của chính bạn, nói chuyện qua Zalo và trang web. Mỗi người một bản, dữ liệu của ai nằm ở người đó.

JANET nhắc việc, lọc mail, ghi nhớ theo từng khách và chuẩn bị sẵn bản nháp. JANET **không gửi mail, không xoá, không thanh toán**: trong mã không có lệnh làm những việc đó.

## Cài đặt

Cần: tài khoản GitHub và Cloudflare. Zalo, Gemini và Google thêm lúc nào cũng được.

1. Bấm nút Deploy.
   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hellboyace156/janet)
2. Khi được hỏi, đặt hai giá trị bí mật:
   - `SETUP_CODE`: từ 12 ký tự, dùng một lần để mở trang cài đặt.
   - `APP_KEY`: từ 24 ký tự ngẫu nhiên, dùng để mã hoá khoá. Đặt một lần rồi giữ nguyên; đổi thì phải nhập lại các khoá.
3. Mở `https://<tên-worker>.workers.dev/setup`, nhập `SETUP_CODE`, khoá [Gemini](https://aistudio.google.com/apikey) và token bot [Zalo](https://bot.zaloplatforms.com). Trang tự khoá sau khi xong.
4. Gửi mã ghép cho bot trên Zalo. Từ đó JANET chỉ nghe lời bạn.
5. Trả lời 18 câu làm quen.

6. Bật nút cập nhật (một lần): Cloudflare không chép workflow vào repo của bạn. Trong repo vừa tạo, chọn Add file, đặt tên `.github/workflows/update.yml`, dán nội dung của [file này](https://github.com/hellboyace156/janet/blob/main/.github/workflows/update.yml) rồi Commit.

Đăng nhập lần sau: nhắn `đăng nhập` cho JANET trên Zalo và mở link nhận được. Mất Zalo: đổi `SETUP_CODE` trong Cloudflare, trang `/setup` mở lại một lần, dữ liệu vẫn còn.

### Nối Google qua Apps Script (Lịch, Drive, Doc, nháp Gmail)

**Cài đặt > Tài khoản Google**: chép mã script, dán vào [script.new](https://script.new), Deploy dạng **Web app** (Execute as: Me, Who has access: Anyone), rồi dán link `/exec` vào JANET. Không cần Google Cloud. Mã ở [apps-script/janet-bridge.gs](apps-script/janet-bridge.gs); nó không chứa khoá, chỉ nhận lệnh từ JANET đã ghép đầu tiên. Mỗi tài khoản Google một script.

Đăng nhập bằng Google Cloud OAuth (mục Nâng cao) chỉ cần khi bật quét mail (tắt mặc định).

## Làm việc với JANET

- Trang **Soạn**: mail, tin nhắn, bài social, quảng cáo, báo giá, báo cáo, trả lời review, kế hoạch, tóm tắt. Lưu thành Google Doc hoặc nháp Gmail.
- **Chia thành việc**: một mục tiêu thành các bước có giờ, bạn chọn rồi mới thêm.
- Trang **Khách**: việc, bản soạn, ghi chú, file Drive và mail của từng khách.

## Câu lệnh

| Nhắn | JANET làm |
| --- | --- |
| `soạn mail ...`, `tìm file ...` | Soạn nháp, tìm file trong Drive |
| `nhắc 3h chiều mai gọi khách`, `tạo lịch 10h mai họp` | Ghi việc và nhắc trước. Thêm `quan trọng` để nhắc trước 1 ngày và 2 giờ |
| `việc`, `xong 4`, `dời 4 9h mai`, `dời hết`, `bỏ việc 4` | Xem và xử lý việc |
| `ghi nhớ: ... #thẻ`, `hỏi: ...`, `hỏi tất cả: ...`, `quên 12` | Bộ não |
| `duyệt 7`, `sửa 7: ...`, `bỏ 7` | Trả lời đề xuất |
| `đúng 3`, `sai 3` | Xác nhận điều JANET học được |
| `bản tin`, `đăng nhập`, `trợ giúp` | |

Các lệnh này là mã thuần, không gọi AI. Câu nào không khớp mới chuyển cho Gemini.

## Dữ liệu đi đâu

- Mọi thứ nằm trong D1 của bạn. Khoá được mã hoá AES-GCM.
- Mail chỉ lưu tóm tắt ngắn và link về bản gốc. Số thẻ, mã OTP, mật khẩu bị xoá trước khi lưu.
- **Gemini gói miễn phí: Google được dùng nội dung gửi lên để cải thiện sản phẩm.** Vì vậy phần cho AI đọc mail tắt sẵn. Câu bạn hỏi tự do và ghi chú liên quan vẫn được gửi khi có khoá Gemini.
- Ghi nhớ tách theo từng khách. Hỏi không nêu tên khách thì JANET chỉ báo có mục ở khách nào, không đọc nội dung.

## Phát triển

```sh
cp .dev.vars.example .dev.vars   # điền hai giá trị
npm install
npm run dev
npm test                          # 7 nhóm kiểm thử đơn vị, 30 bước chạy thật với Zalo/Google/Gemini giả lập
```

Ra bản mới: tăng số trong `version.json` và `package.json`, thêm migration mới nếu đổi bảng, không sửa migration cũ. Đặt `UPDATE_REPO` trong `wrangler.jsonc` thành `owner/repo` của repo mẫu để các bản đã cài nhận thông báo, và chạy `Update JANET` trong tab Actions để cập nhật.
