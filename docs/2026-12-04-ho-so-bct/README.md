# Hồ sơ thông báo website: làm theo thứ tự (dành cho chủ)

Không phải tư vấn pháp lý. Phiên làm việc KHÔNG tạo tài khoản, KHÔNG nộp hồ sơ, KHÔNG ghi dữ liệu thật. Mọi bước dưới đây là việc của chủ.
Chi tiết căn cứ và bảng rà: [../2026-12-03-bo-cong-thuong/README.md](../2026-12-03-bo-cong-thuong/README.md). Số Điều/Khoản trích qua trang trung gian, chưa đối chiếu bản gốc chính phủ: mở văn bản gốc kiểm lại trước khi nộp.

**Thủ tục đúng (NĐ 248/2026, hiệu lực 01/07/2026):** THÔNG BÁO website bán hàng, UBND cấp tỉnh xác nhận qua Cổng dịch vụ công quốc gia, 03 ngày làm việc. Không dùng bộ hồ sơ 15/11 cho phần thủ tục (viết theo NĐ 52/2013 và 85/2021, đã hết hiệu lực); chỉ dùng được bảng khai báo và link chính sách.

## Bước 0 — Nhánh code này (việc của người triển khai, không phải chủ)

Nhánh `feat/tubu-w194` (thử gộp, chưa push) gồm: sửa dẫn luật trong chính sách bảo mật mặc định (W106) và nút tải tờ khai Mẫu 01 điền sẵn trong Quản trị + khối "đơn vị vận hành" trên trang Về Tubu Tree web (W108). Cần deploy nhánh này thì bước 2 và 5 mới dùng được nút/khối đó. Chữ pháp lý nháp W107 (`feat/tubu-w107`) **chưa gộp** vì chờ chủ duyệt: xem bước 3.

## Bước 1 — Chủ trả lời 4 câu (ghi lại bằng chữ)

| # | Câu hỏi | Căn cứ | Vì sao hỏi |
|---|---|---|---|
| 1 | Người đại diện theo pháp luật của công ty là ai (họ tên, chức danh)? Người chịu trách nhiệm quản lý vận hành website là ai? | Điều 4, Mẫu 01 | Chân trang và tờ khai cần; chưa nhập thì không hiện |
| 2 | Giá niêm yết đã gồm VAT chưa? (a) đã gồm, (b) chưa gồm | Điều 8 khoản 1 | Chưa có câu trong điều khoản. Phiên làm việc không tự khẳng định sự thật về thuế |
| 3 | Khiếu nại: phản hồi ban đầu trong bao nhiêu giờ/ngày, giải quyết dự kiến trong bao nhiêu ngày? | Điều 7 | Hiện chỉ có thời hạn 24 giờ cho đổi trả |
| 4 | Tạm khoá / chấm dứt dịch vụ: thông báo cho khách thế nào và có hiệu lực sau bao lâu? Hoàn tiền ra sao? | Điều 16 | Chưa có mục riêng trong điều khoản đang chạy |

## Bước 2 — Nhập thông tin công ty vào Quản trị

Quản trị → Cấu hình → "Thông tin cửa hàng & chính sách":
- Nhập `company.representative` (câu 1). Chưa nhập thì chân trang không hiện người đại diện.
- Bấm "Tải tờ khai thông báo (Mẫu 01)" (có sau khi deploy bước 0): tải `to-khai-thong-bao-mau-01.md` điền sẵn từ các ô đã lưu. Nút chỉ đọc, không ghi gì.

## Bước 3 — Dán lại chữ chính sách đã lưu (`legal.*`)

Bản đã LƯU trên Quản trị ghi đè bản nháp trong code; sửa ở Quản trị có tác dụng ngay, không cần deploy. Đây là ghi dữ liệu thật: chủ tự làm hoặc cho phép từng việc.

1. `legal.bao-mat`: bản đã lưu vẫn dẫn NĐ 52/2013 và 85/2021. Thay bằng chữ dẫn Luật TMĐT 122/2025/QH15 và NĐ 248/2026/NĐ-CP (chữ mới nằm trong `docs/legal-drafts/bao-mat.md` của nhánh này). Kiểm: `grep -c "52/2013"` trên nội dung đã lưu phải in **0** (lệnh trong bộ 15/11 đã đảo so với trước).
2. `legal.dieu-khoan`: điền câu trả lời 2, 3, 4 vào điều khoản. Bản có sẵn các chỗ `[CHỦ ĐIỀN: ...]` và mục "Tạm khoá và chấm dứt sử dụng dịch vụ" nằm ở W107 (`docs/legal-drafts/dieu-khoan.md`, nhánh `feat/tubu-w107`, **chưa gộp**). Câu mẫu VAT nếu chọn (a): "Giá niêm yết đã bao gồm thuế giá trị gia tăng (nếu có). Phí vận chuyển hiển thị riêng trước khi bạn đặt hàng." Chọn (b) thì cần chữ khác, chủ cung cấp. Đổi dòng "Hiệu lực từ ngày ..." ở đầu bài sang ngày thật khi dán.
3. Chưa rà đủ câu so với văn bản gốc: Điều 5 (chính sách bảo mật ≥ 8 nhóm), Điều 10 (điểm tích luỹ không đổi ra tiền mặt), Điều 14 (chi phí hoàn trả).

## Bước 4 — Nộp trên Cổng dịch vụ công quốc gia

1. Chuẩn bị: tài khoản Cổng DVC quốc gia, giấy ĐKDN, chữ ký số/xác thực của người đại diện, file logo website, tờ khai Mẫu 01 (bước 2), giấy phép nếu ngành có điều kiện.
2. Nộp trực tuyến theo màn hình Cổng (các bước giao diện chưa đọc được trong phiên này: trang online.gov.vn là trang động). Cơ quan xác nhận: UBND cấp tỉnh.
3. Tờ khai hỏi: chủ quản, người đại diện, người quản lý vận hành, địa chỉ website, chủ tên miền, logo, đơn vị hosting, ứng dụng theo hệ điều hành, loại hàng, ngôn ngữ, link các chính sách. Đối chiếu danh sách ô với tờ khai thật trên Cổng trước khi nộp.
4. Phản hồi trong 03 ngày làm việc kể từ khi hồ sơ đầy đủ: xác nhận, yêu cầu làm rõ, hoặc từ chối. Không làm rõ trong 60 ngày thì hồ sơ tự chấm dứt. Phí: chưa xác minh.
5. Giữ `/merchant` đóng với khách: mở gian hàng bên thứ ba công khai sẽ chuyển Tubu Tree sang nhóm nền tảng trung gian (thủ tục ĐĂNG KÝ khác).

## Bước 5 — Dán link huy hiệu

Sau khi được xác nhận: nhận "biểu tượng xác nhận điện tử"; bấm vào dẫn về trang công bố. Dán đường dẫn vào Quản trị → Cấu hình → `company.bct_notice_url` (chỉ nhận https `online.gov.vn` hoặc `*.gov.vn`). Huy hiệu hiện ở chân trang web, Mini App và trang Về Tubu Tree. **Không dán link khi chưa được xác nhận.** Huy hiệu hiện là ô chữ; muốn đúng hình logo chính thức thì gửi file logo từ Cổng cho wave sau.

## Bước 6 — Chụp ảnh lưu hồ sơ

- [ ] Chân trang web (máy tính + điện thoại): tên DN, MST, địa chỉ, hotline, email, người đại diện.
- [ ] Trang Về Tubu Tree: khối đơn vị vận hành, huy hiệu (sau khi duyệt).
- [ ] 5 trang chính sách, không còn "BẢN NHÁP".
- [ ] Trang thanh toán: dòng đồng ý 5 chính sách trên nút Đặt hàng.

## Danh sách ô CHỦ ĐIỀN

| Ô | Nơi điền | Trạng thái |
|---|---|---|
| Người đại diện (họ tên, chức danh) | Quản trị `company.representative` | chưa có |
| Người chịu trách nhiệm quản lý vận hành | Mẫu 01 (tờ khai) | chưa có trong cấu hình |
| VAT: gồm / chưa gồm | `legal.dieu-khoan` mục 3 | chưa có (câu hỏi 2) |
| Thời hạn phản hồi + giải quyết khiếu nại | `legal.dieu-khoan` | chưa có (câu hỏi 3) |
| Thông báo + hiệu lực chấm dứt dịch vụ | `legal.dieu-khoan` | chưa có (câu hỏi 4) |
| Ngày hiệu lực điều khoản | đầu `legal.dieu-khoan` | đang ghi 31/10/2026 |
| Chủ tên miền, đơn vị hosting, ngành hàng, ngày nộp | Mẫu 01 | `[CHƯA CÓ]` trong tờ khai |
| File logo website | Mẫu 01 | chưa có |
| Link xác nhận của UBND tỉnh | `company.bct_notice_url` | sau khi được duyệt |
| Phí nộp hồ sơ (nếu có) | Cổng DVC | chưa xác minh |
