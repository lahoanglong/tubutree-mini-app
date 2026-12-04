# Ghi chú phát hành #8 cho chủ (dự kiến sáng 05/12, 08:00–10:00)

Bản này không đổi cơ sở dữ liệu. Mọi tính năng mới đều TẮT sẵn. Khi lên, khách gần như không thấy khác gì, trừ hai chỗ ghi rõ bên dưới. Hướng dẫn kỹ thuật từng bước ở `RUNBOOK.md` cùng thư mục.

## Có thể thấy ngay khi lên bản
- **Đặt hàng lúc rất đông (W245).** Trước đây, khi nhiều người cùng mua một món hot, một số khách gặp lỗi chung chung. Giờ khách thấy câu "Hệ thống đang bận, bạn thử lại sau ít giây nhé". Đơn chưa được tạo nên bấm lại là an toàn, không bị trừ tiền hai lần. Hệ thống cũng chờ lâu hơn một chút trước khi bỏ cuộc, nên ít khách gặp lỗi hơn. Máy chủ vẫn báo lỗi này cho đội kỹ thuật như cũ.
- **Hỏi đáp ở trang món (W230).** Trang món chỉ hiện câu trả lời của chuyên gia (quản trị viên, hoặc nhân viên nhóm Chăm sóc khách hoặc Marketing). Câu trả lời của khách bị ẩn. **Chỉ áp dụng nếu mục Hỏi đáp đang bật trên shop.** Nếu đang bật, câu chỉ do nhân viên nhóm Kho hoặc Kế toán trả lời, và câu chỉ có khách trả lời, sẽ biến mất khỏi trang. Chủ cần cho biết có chấp nhận không trước giờ lên bản.

## Tính năng mới, đang TẮT
- **Trang "Theo dõi 12.12" cho quản trị viên (W232, W238).** Một màn chỉ xem, tự làm mới mỗi phút. Quản trị viên thấy: đơn theo từng giờ trong ngày, tỉ lệ thanh toán qua cổng bị hỏng, món bán nhiều, hàng sắp hết, số lỗi máy chủ và số lỗi khách gặp trong 5 phút qua. Nhân viên thường không vào được. Bật ở Cấu hình, Bật/tắt tính năng, "Trang Theo dõi 12.12 cho admin". **Nên bật trước 12.12.** Lưu ý: số lỗi máy chủ chỉ đếm từ lúc máy chủ khởi động và mất khi khởi động lại.
- **Trả lời đánh giá hàng loạt (W225).** Ở tab Đánh giá, lọc "Chưa trả lời", tích tối đa 20 đánh giá rồi đăng một câu trả lời chung. Đánh giá đã có câu trả lời thì bỏ qua, không bị ghi đè. Mỗi khách nhận một thông báo trong app. Bật ở Cấu hình, Bật/tắt tính năng ("Trả lời đánh giá hàng loạt"); cần bật thêm "Trả lời đánh giá" của shop.
- **Câu trả lời của khách ở Hỏi đáp, và nhóm được tính là chuyên gia (W230).** Hai cài đặt này chưa có nút bật tắt trên trang quản trị. Muốn đổi phải nhờ kỹ thuật ghi thẳng vào cấu hình. Đề xuất làm thêm nút ở lần sau.

## Việc nhỏ, không ảnh hưởng khách
- Sửa cách đếm "thanh toán lỗi" của trang Theo dõi: đếm cả đơn qua cổng bị huỷ khi chưa thu được tiền (quá hạn thanh toán).
- Nhập đánh giá sàn: mỗi mã đơn chỉ xác nhận "Đã mua" cho một đánh giá (trong cùng một lần nhập; nhập hai lần cùng mã vẫn có thể trùng nhãn).
- Bỏ 43 dòng chữ không dùng trong Mini App (gói nhẹ hơn khoảng 2 KB). Gói mới còn cách trần dung lượng khoảng 9,7 KB.
- Tăng vùng bấm lên 44px ở vài chỗ; sửa cách viết giờ ở màn quản trị ("9 giờ 30" thay vì "9h30").
- Thêm tài liệu và bài kiểm thử.

## Rủi ro
- **Thấp, không có thay đổi cơ sở dữ liệu.** Lúc lên bản, hệ thống ngừng khoảng 25 giây.
- Riêng mục Hỏi đáp (W230): xem phần trên.
- Nếu không gộp W243 (giảm thời gian giữ khoá kho khi đặt hàng, đang chờ duyệt) thì đặt hàng món hot vẫn chậm như cũ, chỉ ít lỗi hơn nhờ W245.

## Hoàn tác
- Tính năng mới: tắt ở Cấu hình, Bật/tắt tính năng, có hiệu lực ngay, không mất dữ liệu.
- Cả bản: quay về hai gói cũ (web và API) mà kỹ thuật đã giữ sẵn, mất khoảng vài phút. Không cần khôi phục dữ liệu vì bản này không đổi cơ sở dữ liệu.
- Quay bản #8 không làm mất bản #7 (hộp định kỳ, giá lúc lưu yêu thích, đánh giá Hữu ích...).

## Việc cần chủ trả lời
1. Mục Hỏi đáp đang bật hay tắt trên shop, và có chấp nhận thay đổi hiển thị ở trên không.
2. Có đưa W243 vào bản này không (cần duyệt thêm).
3. Có cần dựng gói Mini App mới không (không bắt buộc; bản cũ vẫn chạy).
