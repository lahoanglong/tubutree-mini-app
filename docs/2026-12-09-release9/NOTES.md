# Ghi chú phát hành #9 cho chủ (dự kiến trước 10/12, sau bản #8)

Bản này không đổi cơ sở dữ liệu. Mọi tính năng mới đều TẮT sẵn. Khi lên, khách gần như không thấy khác gì, trừ hai chỗ ghi rõ bên dưới. Hướng dẫn kỹ thuật từng bước ở `RUNBOOK.md` cùng thư mục. Bản #9 nằm trên bản #8, nên chỉ lên sau khi #8 đã lên.

## Có thể thấy ngay khi lên bản
- **Báo giá đổi lúc đặt hàng (W273).** Khi một món Giờ vàng hết suất đúng lúc khách bấm đặt, giá món đó đổi về giá thường. Trước đây khách chỉ thấy câu chung chung. Giờ khách thấy đúng món nào đổi, ví dụ: "Giờ vàng đã hết suất — giá Nước rửa chén giờ là 50.000đ (trước 35.000đ)", kèm nút "Bỏ món" (nếu còn món khác) và nút "Cập nhật giá mới". Hệ thống không tự đổi giá hay tự đặt thay khách. **Cần chủ duyệt chữ**: câu "đã hết suất" cũng hiện khi Giờ vàng hết giờ chứ không hết suất, nên có thể nói sai nguyên nhân; đề xuất câu "Giờ vàng đã kết thúc hoặc hết suất".
- **Mini App khi mạng yếu (W267).** Nếu mạng rớt giữa lúc đặt hàng, Mini App nhớ lần đặt chưa rõ kết quả và kiểm tra lại, không đặt trùng đơn. Muốn khách có điều này cần dựng gói Mini App mới (không bắt buộc; Mini cũ vẫn chạy).

## Quan trọng cho 12.12 (W264, khách không thấy)
Đã soát mọi mốc giờ quanh nửa đêm 12.12 giờ Việt Nam (mã giảm giá, Giờ vàng, combo, hộp định kỳ, điểm hết hạn, các cron). Sửa được 3 lỗi thật:
- Admin nhập ngày trần cho mã giảm giá qua API ("12/12") từng bị hiểu là 7 giờ sáng, làm mã "hết hạn 12/12" chết lúc 7 giờ sáng. Nay hết đúng 23:59:59 ngày 12/12 giờ VN. Form web admin vốn gửi đúng nên không bị ảnh hưởng.
- Đợt Giờ vàng và combo nhập mốc thiếu múi giờ nay bị từ chối kèm câu báo (trước đây âm thầm lệch tới 7 giờ).
- Điểm cộng lúc 0–7 giờ sáng giờ VN, cuối tháng, từng bị tính hạn lệch 1–3 ngày. Đã sửa cho điểm cộng MỚI; điểm cũ giữ nguyên.
Phần còn lại đã đúng và có thêm 18 bài kiểm thử giả đồng hồ chặn lỗi quay lại.

## Tính năng mới, đang TẮT (từ nhóm T1/T2; danh sách chốt ở W290)
- **Cảnh báo tự động 12.12 (W281).** Cứ 5 phút kiểm 3 chỉ số: thanh toán cổng lỗi, lỗi máy chủ, đơn tụt so cùng giờ hôm qua. Vượt ngưỡng thì báo quản trị viên trong app, chống lặp 30 phút, không gửi khách. Bật ở Cấu hình, Bật/tắt tính năng. **Đề xuất bật tối 11/12.** Cần chủ chốt ngưỡng (đề xuất: lỗi cổng 20%, 20 lỗi máy chủ, đơn tụt 50%). Lưu ý: 12.12 đơn tăng nên cảnh báo "đơn tụt" khó nổ; kênh chỉ là thông báo trong app.
- **Tắt khẩn cờ tới mọi máy chủ trong vài giây (W285).** Hiện tắt cờ có thể chậm tới 60 giây ở máy chủ khác. Cờ mới giúp tới ngay. Chỉ cần khi chạy từ 2 máy chủ API.
- **Đếm lỗi máy chủ dùng chung (W286).** Trang Theo dõi 12.12 và cảnh báo thấy tổng lỗi của mọi máy chủ khi chọn kho Redis ở tab Cấu hình. Mặc định vẫn đếm trong bộ nhớ như cũ.
- **Công tắc Hỏi đáp cho câu trả lời của khách (W279).** Nay bật/tắt được ở trang Bật/tắt tính năng (trước phải nhờ kỹ thuật). Danh sách nhóm được tính là chuyên gia vẫn chỉnh ở tab Cấu hình.
- **Giảm tin nhắn thừa (W270).** Gộp thông báo "Giờ vàng bắt đầu" thành một tin cho mỗi khách mỗi khung; nhắc giỏ bỏ quên tối đa một tin mỗi 24 giờ. Mặc định TẮT. Câu "sắp hết hàng" chưa có tác dụng cho đến khi sửa mẫu tin (cần thêm bước riêng).

## Việc nhỏ, không ảnh hưởng khách
- Đặt đơn quá tải trả thêm báo "thử lại sau 2 giây" ở mọi lỗi 503 (W288), sửa vài ghi chú sai trong mã.
- Thêm bài kiểm thử: đối chiếu số trang Theo dõi 12.12 với dữ liệu mẫu, chặn cờ mới mặc định bật, kiểm công tắc tắt khẩn thật sự tắt, ảnh 375px hộp báo giá đổi, sửa hai bài kiểm thử cũ hay đỏ (không phải lỗi thật).

## Rủi ro
- **Thấp, không có thay đổi cơ sở dữ liệu.** Lúc lên bản hệ thống ngừng khoảng 25 giây.
- Bản này chưa chạy lại toàn bộ bài kiểm thử đồng thời sau lần gộp cuối của T1: xem done của W290 trước khi lên.

## Hoàn tác
- Tính năng mới: tắt ở Cấu hình, Bật/tắt tính năng, có hiệu lực ngay, không mất dữ liệu.
- Cả bản: quay về hai gói cũ (web và API) của #8 mà kỹ thuật đã giữ sẵn, mất vài phút, không cần khôi phục dữ liệu. Quay #9 không làm mất #8.

## Việc cần chủ trả lời
1. Chữ báo giá đổi lúc đặt (W273): giữ "đã hết suất" hay dùng "đã kết thúc hoặc hết suất"?
2. Mã 12.12 đang có (TUBU1212, XANH1212) hết lúc 23:59:59.000, mất 999 mili-giây cuối ngày. Sửa cần ghi vào dữ liệu thật: có duyệt không?
3. Điểm hết hạn: hiện lô hết hạn lúc 0–1 giờ sáng ngày D bị trừ lúc 1 giờ sáng ngày D, trong khi tin nhắc ghi "hết ngày D". Muốn thống nhất "dùng được hết ngày D" không?
4. Voucher tự cấp hết đúng giờ cấp cộng 30 ngày nhưng tin chỉ ghi ngày: giữ hay đổi sang cuối ngày?
5. Ngưỡng và ngày bật cảnh báo tự động 12.12 (W281).
6. Có dựng gói Mini App mới không (để có W273 và W267 trên Mini).
