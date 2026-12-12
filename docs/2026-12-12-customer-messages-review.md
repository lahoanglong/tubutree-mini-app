# R50 – Rà soát tin nhắn gửi khách cuối (12/12/2026)

Chủ yêu cầu: tin gửi khách lịch sự, trang trọng nhưng ngắn; bỏ chữ khó hiểu như "MSS"; có hình để dễ hình dung.
**Trạng thái: bản chữ CHỜ CHỦ DUYỆT. Chưa gửi tin thật cho ai.** Hình xem trước ở `/tmp/waves/tubu/msg-previews/` (mỗi tin 2 ảnh: `-truoc` hiện tại, `-sau` đề xuất, khung Zalo 360px).

## 1. Quy tắc viết chung (áp cho mọi tin)
1. Xưng "Tubu Tree" (không "Tubu", "shop", "chúng tôi"); gọi khách là "bạn", tin Zalo của MSS gọi theo tên.
2. Câu ngắn, một ý, tối đa một đường dẫn. Không chữ nội bộ: MSS, Pancake, COD, VietQR chỉ giữ khi khách thấy trên màn hình (VietQR), không viết "COD" mà viết "trả tiền khi nhận hàng".
3. Tin giao dịch (đơn, tiền, hoàn tiền) không emoji, không giục ("kẻo lỡ", "nhanh tay"). Tin tặng quà được giữ tối đa một biểu tượng.
4. "mã giảm giá" (không "voucher", "mã ưu đãi"): đã chốt từ Q-26, test giữ.
5. Không "Vui lòng", không "chúng tôi" (DESIGN.md, test giữ).

## 2. Kiểm tra chữ "MSS"
Đã quét toàn bộ chữ khách đọc trong Tubu (API, web, Mini App) và mẫu tin Zalo phía MSS cho Tubu (đơn hàng, chăm sóc, lời mời kết bạn, mã đăng nhập): **không có chữ "MSS" nào hiện cho khách.** "MSS" chỉ nằm trong tiêu đề/việc nội bộ cho nhân viên (ví dụ mô tả việc "MSS tự gửi tin đơn hàng" ở MSS `friend/accept.ts:348`, cảnh báo vận hành). Nếu chủ từng thấy chữ này, nhiều khả năng là ở màn quản trị hoặc thông báo cho nhân viên, không phải tin khách.

## 3. Bảng tin Zalo do MSS soạn cho Tubu (phần của phiên MSS, phiên này CHỈ ĐỀ XUẤT)
Nguồn: `src/lib/tubu-order-events/template-text.ts` (bản A của mỗi mã), `friend/templates.ts`. Mã trong ngoặc nhọn là biến điền sẵn.

| # | Tin | Hiện tại (bản A) | Đề xuất | Ghi chú |
|---|---|---|---|---|
| 01 | Đặt hàng (trả khi nhận) | Tubu Tree đã nhận đơn TB20261212001 của Lan. ⏎ 2 sản phẩm · Tổng 350.000đ ⏎ Thanh toán khi nhận hàng ⏎ tubutree.com/don/TB20261212001 ⏎ Cần đổi gì, Lan nhắn ngay tại đây nhé. | Chào Lan, Tubu Tree đã nhận đơn TB20261212001. ⏎ 2 sản phẩm · Tổng 350.000đ · Thanh toán khi nhận hàng. ⏎ Xem đơn: tubutree.com/don/TB20261212001 | Gọn hơn 1 dòng; "Xem đơn" đặt cuối để chỉ có một link. (hình `01-dat-hang-cod-truoc/-sau.png`) |
| 02 | Chờ thanh toán | Tubu Tree đã nhận đơn TB20261212001 của Lan. ⏎ 2 sản phẩm · Tổng 350.000đ ⏎ Đơn đang chờ thanh toán trong ứng dụng ⏎ tubutree.com/don/TB20261212001 ⏎ Thanh toán xong, Tubu chuẩn bị hàng ngay. | Chào Lan, Tubu Tree đã nhận đơn TB20261212001, đang chờ bạn thanh toán 350.000đ. ⏎ Thanh toán tại: tubutree.com/don/TB20261212001 ⏎ Nhận tiền xong, Tubu Tree sẽ chuẩn bị hàng ngay. | Nói rõ số tiền cần trả và link thanh toán ngay dòng 2; bỏ câu "trong ứng dụng" (khách trên web không có "ứng dụng"). (hình `02-cho-thanh-toan-truoc/-sau.png`) |
| 03 | Đã thanh toán | Tubu Tree đã nhận 350.000đ cho đơn TB20261212001. ⏎ 2 sản phẩm · Đã thanh toán ⏎ tubutree.com/don/TB20261212001 ⏎ Tubu đang chuẩn bị hàng và sẽ báo khi giao đi. | Cảm ơn Lan, Tubu Tree đã nhận 350.000đ cho đơn TB20261212001. ⏎ Tubu Tree đang chuẩn bị hàng và sẽ báo khi giao đi. ⏎ Xem đơn: tubutree.com/don/TB20261212001 | Thêm lời cảm ơn, bỏ dòng "Đã thanh toán" thừa (đã nói ở câu đầu). (hình `03-da-thanh-toan-truoc/-sau.png`) |
| 04 | Giao hàng | Đơn TB20261212001 đã giao cho Giao Hàng Nhanh (mã vận đơn GHN123456). ⏎ Theo dõi: tubutree.com/theo-doi/GHN123456 | Tubu Tree đã gửi đơn TB20261212001 cho Giao Hàng Nhanh (mã vận đơn GHN123456). ⏎ Đơn đang trên đường tới Lan. ⏎ Theo dõi: tubutree.com/theo-doi/GHN123456 | Hiện tại không có tên Tubu Tree và không gọi khách; thêm cả hai. (hình `04-giao-hang-truoc/-sau.png`) |
| 05 | Đã giao | Đơn TB20261212001 đã giao thành công. ⏎ Cảm ơn Lan đã chọn sống xanh cùng Tubu Tree. ⏎ Hàng có gì chưa ổn, Lan nhắn tại đây để Tubu xử lý. | Đơn TB20261212001 đã giao thành công. Cảm ơn Lan đã mua sắm cùng Tubu Tree. ⏎ Hàng có gì chưa ổn, Lan cứ nhắn tại đây, Tubu Tree sẽ hỗ trợ ngay. | Bỏ "chọn sống xanh" (dài, quảng cáo trong tin giao dịch). (hình `05-da-giao-truoc/-sau.png`) |
| 13 | Mã đăng nhập (OTP) | Mã đăng nhập Tubu Tree của bạn là 482913. Mã dùng một lần, có hiệu lực trong 5 phút. Đừng chia sẻ mã này cho bất kỳ ai. | Mã đăng nhập Tubu Tree của bạn là 482913. Mã dùng một lần, hết hạn sau 5 phút. Bạn không chia sẻ mã này cho ai nhé. | Khác biệt nhỏ (chưa áp, chờ chủ duyệt). Mã code Tubu `phone-otp.channels.ts` giữ nguyên, có test. (hình `13-ma-dang-nhap-otp-truoc/-sau.png`) |
| 14 | Lời mời kết bạn (khách chưa là bạn) | Tubu Tree chào Lan. Bạn vừa đặt đơn TB20261212001 trên Tubu Tree. Bạn đồng ý kết bạn để Tubu gửi hành trình đơn hàng qua Zalo nhé. | Tubu Tree chào Lan. Lan vừa đặt đơn TB20261212001, Lan đồng ý kết bạn Zalo để Tubu Tree báo tình trạng đơn nhé. | Bỏ "hành trình đơn hàng" (khó hiểu) thành "tình trạng đơn". (hình `14-moi-ket-ban-truoc/-sau.png`) |

Tin Zalo cho khách về **tích điểm / mã giảm giá**: MSS chưa có endpoint `points-events` (cầu Zalo nằm sau cờ `mss.external_points_zalo_enabled`, nhánh R35), nên hiện chưa có tin Zalo nào cho hai loại này, khách chỉ nhận trong ứng dụng (mục 4). Khi MSS làm, dùng đúng chữ đề xuất của hai nhóm 4.2 (Điểm Xanh, mã giảm giá).

Việc cho phiên MSS (không làm ở phiên này): (a) áp 5 dòng đề xuất ở bảng trên vào bản A (hoặc bản mặc định mới) và cập nhật test `template-text.test.ts`; (b) kiểm lại giới hạn 400 ký tự và quy tắc không có từ khuyến mãi trong tin đơn; (c) chuyển chữ mô tả nội bộ "MSS tự gửi" sang "hệ thống tự gửi" nếu nhân viên cũng thấy khó hiểu.

## 4. Mẫu thông báo trong Tubu (seed `apps/api/prisma/seed.ts`, kênh trong ứng dụng / ZNS)
Đã sửa **35 mẫu** (chữ mới nằm trong seed và migration `20261212120000_r50_customer_message_voice`, chỉ UPDATE khi mẫu còn đúng chữ mặc định cũ, không đè bản admin đã sửa). Mẫu chưa sửa ở 4.3.
Biến trong mẫu giữ nguyên, nên không đổi code gửi. Hạn chế: mẫu trong ứng dụng chưa có biến tên khách (`{{name}}`), nên gọi "bạn"; thêm biến tên là việc code riêng (đề xuất cho wave sau).

### 4.1 Đơn hàng, thanh toán, hoàn tiền, đổi/trả

| Mã | Kênh | Hiện tại | Đã sửa thành |
|---|---|---|---|
| ORDER_CONFIRMED | ZNS | Đơn {{order_code}} đã được xác nhận.{{payment_note}} Cảm ơn bạn đã mua sắm tại Tubu Tree 🌿 | Tubu Tree đã nhận đơn {{order_code}}.{{payment_note}} Cảm ơn bạn đã mua sắm. (R55) |
| ORDER_SHIPPING | ZNS | Đơn {{order_code}} đang được giao đến bạn. | Đơn {{order_code}} đã được gửi đi và đang trên đường tới bạn. (R55) |
| ORDER_DELIVERED | INAPP | Đơn {{order_code}} đã giao thành công.{{points_note}} Cảm ơn bạn đã mua sắm tại Tubu Tree 🌿 | Đơn {{order_code}} đã giao thành công.{{points_note}} Cảm ơn bạn đã mua sắm cùng Tubu Tree. |
| ORDER_CANCELLED | INAPP | Đơn {{order_code}} đã bị huỷ.{{refund_note}} | Đơn {{order_code}} đã huỷ.{{refund_note}} (R55) |
| ORDER_PACKED | INAPP | Đơn {{order_code}} đã được đóng gói, chuẩn bị giao. | Đơn {{order_code}} đã đóng gói, sắp gửi đi. (R55) |
| RETURN_REQUESTED | INAPP | Đã nhận yêu cầu đổi/trả đơn {{order_code}}. Tubu sẽ phản hồi trong 24h. | Tubu Tree đã nhận yêu cầu đổi/trả đơn {{order_code}} và sẽ phản hồi bạn trong 24 giờ. |
| RETURN_APPROVED | INAPP | Yêu cầu đổi/trả đơn {{order_code}} đã được duyệt. Tiền đã hoàn vào Ví Tubu 🌿 | Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}. Tiền đã hoàn vào Ví Tubu của bạn. |
| RETURN_APPROVED_NO_REFUND | INAPP | Yêu cầu đổi/trả đơn {{order_code}} đã được duyệt. | Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}. |
| RETURN_APPROVED_POINTS | INAPP | Yêu cầu đổi/trả đơn {{order_code}} đã được duyệt. Đã hoàn {{points}} Điểm Xanh vào tài khoản của bạn 🌿 | Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}} và hoàn {{points}} Điểm Xanh vào tài khoản của bạn. |
| RETURN_APPROVED_WALLET_POINTS | INAPP | Yêu cầu đổi/trả đơn {{order_code}} đã được duyệt. Tiền đã hoàn vào Ví Tubu và {{points}} Điểm Xanh đã hoàn vào tài khoản của bạn 🌿 | Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}. Tiền đã hoàn vào Ví Tubu và {{points}} Điểm Xanh đã hoàn vào tài khoản của bạn. |
| RETURN_APPROVED_DETAIL | INAPP | Yêu cầu đổi/trả đơn {{order_code}} đã được duyệt.{{refund_note}} | Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}.{{refund_note}} |
| ORDER_AWAITING_PAYMENT | INAPP | Đơn {{order_code}} đang chờ thanh toán {{amount}}. Bạn thanh toán trước {{deadline}} nhé, quá hạn đơn sẽ tự huỷ. | Đơn {{order_code}} đang chờ thanh toán {{amount}}. Bạn thanh toán trước {{deadline}}, quá hạn đơn sẽ tự huỷ. |
| ORDER_PAYMENT_EXPIRED | INAPP | Đơn {{order_code}} đã tự huỷ vì quá hạn thanh toán. Nếu bạn đã chuyển khoản, Tubu sẽ tạo yêu cầu hoàn tiền và báo bạn. Bạn có thể đặt lại trong mục Đơn hàng. | Đơn {{order_code}} đã tự huỷ vì quá hạn thanh toán. Nếu bạn đã chuyển khoản, Tubu Tree sẽ báo bạn cách nhận lại tiền. Bạn có thể đặt lại trong mục Đơn hàng. (R55) |
| ORDER_PAYMENT_REMINDER | INAPP | Đơn {{order_code}} sẽ tự huỷ lúc {{deadline}} nếu Tubu chưa nhận {{amount}}. Bạn mở đơn để quét mã VietQR chuyển khoản, hoặc đổi sang trả tiền khi nhận (COD) nếu đơn có nút đổi nhé. | Đơn {{order_code}} sẽ tự huỷ lúc {{deadline}} nếu Tubu Tree chưa nhận {{amount}}. Bạn mở đơn để quét mã VietQR thanh toán. |
| RETURN_REJECTED | INAPP | Yêu cầu đổi/trả đơn {{order_code}} chưa được chấp nhận. Lý do: "{{reason}}". Liên hệ Tubu qua Zalo OA nếu bạn cần hỗ trợ thêm. | Tubu Tree chưa thể chấp nhận yêu cầu đổi/trả đơn {{order_code}}. Lý do: "{{reason}}". Cần hỗ trợ thêm, bạn nhắn Zalo Tubu Tree nhé. |
| RETURN_RECEIVED | INAPP | Tubu đã nhận lại hàng trả của đơn {{order_code}}. Cảm ơn bạn 🌿 | Tubu Tree đã nhận lại hàng trả của đơn {{order_code}}. Cảm ơn bạn. |
| REFUND_BANK_REQUESTED | INAPP | Tubu đã ghi nhận hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}}. Tiền sẽ được chuyển trong 1-3 ngày làm việc, miễn phí. | Tubu Tree đã ghi nhận hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}}. Tiền về trong 1-3 ngày làm việc, không mất phí. |
| REFUND_BANK_COMPLETED | INAPP | Tubu đã chuyển khoản hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}} (mã giao dịch {{bank_ref}}) 🌿 | Tubu Tree đã chuyển hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}} (mã giao dịch {{bank_ref}}). |
| REFUND_LATE_PAYMENT | INAPP | Tubu đã nhận {{amount}} cho đơn {{order_code}} nhưng đơn đã huỷ. Vào chi tiết đơn để chọn nhận tiền hoàn về Ví Tubu (ngay) hoặc tài khoản ngân hàng (1-3 ngày làm việc, miễn phí). | Tubu Tree đã nhận {{amount}} cho đơn {{order_code}}, nhưng đơn đã huỷ. Bạn vào chi tiết đơn để chọn nhận tiền hoàn về Ví Tubu (ngay) hoặc tài khoản ngân hàng (1-3 ngày làm việc, không mất phí). |
| REFUND_OVERPAYMENT | INAPP | Tubu đã nhận thêm {{amount}} cho đơn {{order_code}}, nhiều hơn số tiền của đơn. Vào chi tiết đơn để chọn nhận lại khoản này về Ví Tubu (ngay) hoặc tài khoản ngân hàng (1-3 ngày làm việc, miễn phí). | Tubu Tree đã nhận thêm {{amount}} cho đơn {{order_code}}, nhiều hơn số tiền của đơn. Bạn vào chi tiết đơn để chọn nhận lại khoản này về Ví Tubu (ngay) hoặc tài khoản ngân hàng (1-3 ngày làm việc, không mất phí). |
| REFUND_WALLET_CREDITED | INAPP | Đã hoàn {{amount}} của đơn {{order_code}} vào Ví Tubu 🌿 | Tubu Tree đã hoàn {{amount}} của đơn {{order_code}} vào Ví Tubu của bạn. |
| ORDER_UNDERPAID | INAPP | Tubu đã nhận {{paid}} cho đơn {{order_code}}, còn thiếu {{missing}} (tổng {{total}}). Bạn chuyển thêm phần còn thiếu với nội dung {{order_code}} nhé. Nếu đơn bị huỷ, Tubu sẽ hoàn lại số tiền đã nhận. | Tubu Tree đã nhận {{paid}} cho đơn {{order_code}}, còn thiếu {{missing}} (tổng {{total}}). Bạn chuyển thêm phần còn thiếu với nội dung {{order_code}}. Nếu đơn bị huỷ, Tubu Tree sẽ hoàn lại số tiền đã nhận. |
| CASHBACK_PAID | INAPP | Hoàn tiền {{amount}}đ từ mua sắm sàn ngoài đã vào Ví Tubu 🌿 | Tubu Tree đã hoàn {{amount}}đ từ mua sắm sàn ngoài vào Ví Tubu của bạn. |

### 4.2 Mã giảm giá, Điểm Xanh, hạng

| Mã | Kênh | Hiện tại | Đã sửa thành |
|---|---|---|---|
| WELCOME_VOUCHER | INAPP | Chào mừng bạn đến Tubu Tree! Tặng mã giảm giá {{code}} giảm {{value}}đ{{min_order_note}}, dùng trước {{expires}} 🎁 | Chào mừng bạn đến Tubu Tree. Tubu Tree tặng bạn mã giảm giá {{code}} giảm {{value}}đ{{min_order_note}}, dùng trước {{expires}}. |
| BIRTHDAY_VOUCHER | INAPP | Chúc mừng sinh nhật! 🎂 Tặng bạn voucher {{code}} giảm {{value}}đ, dùng trước {{expires}}. | Tubu Tree chúc mừng sinh nhật bạn. Tặng bạn mã giảm giá {{code}} giảm {{value}}đ, dùng trước {{expires}}. |
| WINBACK_VOUCHER | INAPP | Tubu nhớ bạn! Quay lại với voucher {{code}} giảm {{value}}đ, dùng trước {{expires}} 💚 | Tubu Tree tặng bạn mã giảm giá {{code}} giảm {{value}}đ khi quay lại mua sắm, dùng trước {{expires}}. |
| SECOND_ORDER_VOUCHER | INAPP | Cảm ơn bạn đã tin dùng Tubu Tree! Tặng mã giảm giá {{code}} giảm {{value}}đ{{min_order_note}}, dùng cho lần mua tiếp theo trước {{expires}} 🌿 | Cảm ơn bạn đã tin dùng Tubu Tree. Tặng bạn mã giảm giá {{code}} giảm {{value}}đ{{min_order_note}} cho lần mua tiếp theo, dùng trước {{expires}}. |
| MILESTONE_VOUCHER | INAPP | Cảm ơn bạn đã tin dùng Tubu! Tặng voucher tri ân {{code}} giảm {{value}}đ, dùng trước {{expires}} 🌿 | Tubu Tree gửi tặng bạn mã giảm giá tri ân {{code}} giảm {{value}}đ, dùng trước {{expires}}. |
| VOUCHER_EXPIRING | INAPP | ⏰ Voucher {{code}} của bạn sắp hết hạn ({{expires}}). Dùng ngay kẻo lỡ nhé! | Mã giảm giá {{code}} của bạn dùng được đến hết {{expires}}. (R55) |
| EXTERNAL_POINTS_PENDING | INAPP | Tubu Tree đã ghi nhận {{points}} Điểm Xanh chờ cộng cho đơn {{code}}. Điểm được cộng sau khi đơn giao thành công và hết thời gian giữ điểm 🌿 | Tubu Tree đã ghi nhận {{points}} Điểm Xanh cho đơn {{code}}. Điểm được cộng sau khi đơn giao thành công và hết thời gian giữ điểm. |
| EXTERNAL_POINTS_CREDITED | INAPP | Bạn nhận {{points}} Điểm Xanh từ đơn {{code}} mua ngoài app. Cảm ơn bạn đã ủng hộ Tubu Tree 🌿 | Tubu Tree đã cộng {{points}} Điểm Xanh từ đơn {{code}} mua ngoài ứng dụng. Cảm ơn bạn đã ủng hộ. |
| CHAT_ORDER_POINTS_CREDITED | INAPP | Bạn nhận {{points}} Điểm Xanh từ đơn đặt qua tư vấn viên Tubu Tree. Cảm ơn bạn đã mua sắm cùng Tubu Tree 🌿 | Tubu Tree đã cộng {{points}} Điểm Xanh từ đơn đặt qua tư vấn viên. Cảm ơn bạn. |
| CHAT_ORDER_POINTS_LINKED | INAPP | Tubu Tree đang giữ {{points}} Điểm Xanh cho bạn từ {{count}} đơn đặt qua tư vấn viên. Điểm được cộng sau khi đơn giao thành công và hết thời gian giữ điểm 🌿 | Tubu Tree đang giữ {{points}} Điểm Xanh cho bạn từ {{count}} đơn đặt qua tư vấn viên. Điểm được cộng sau khi đơn giao thành công và hết thời gian giữ điểm. |
| REVIEW_REQUEST | INAPP | Đơn {{order_code}} đã đến tay bạn. Bạn thấy {{product}} thế nào? Viết đánh giá để giúp người mua sau, lần đầu đánh giá mỗi sản phẩm được cộng Điểm Xanh 🌿 | Đơn {{order_code}} đã đến tay bạn. Bạn thấy {{product}} thế nào? Đánh giá lần đầu cho mỗi sản phẩm sẽ được cộng Điểm Xanh. |
| TIER_UPGRADED | INAPP | Chúc mừng bạn đã lên hạng {{tier}} tại Tubu Tree 🌿 | Chúc mừng bạn đã lên hạng {{tier}} tại Tubu Tree. |

### 4.3 Mẫu khách cuối còn lại: GIỮ nguyên chữ, chỉ ghi đề xuất khi có điểm cần chỉnh

Nhóm này là tin nhắc/tiếp thị/cộng đồng/đổi rác. Chữ đã gọn, xưng "Tubu Tree" hoặc "bạn"; điểm chung còn lại là emoji và vài từ giục. Đề xuất bỏ giục (chưa áp, chờ chủ duyệt vì đây là tin tiếp thị, có test và quy tắc riêng):

| Mã | Kênh | Hiện tại | Đề xuất (chưa áp) |
|---|---|---|---|
| INVOICE_ISSUED | INAPP | Hoá đơn VAT cho đơn {{order_code}} đã được phát hành. | giữ |
| ORDER_RETURNED | INAPP | Đơn {{order_code}} đã được hoàn trả.{{refund_note}} | giữ |
| REORDER_REMINDER | INAPP | {{product}} của bạn dự kiến sắp hết. Đặt lại ngay để không gián đoạn nhé! 🛒 | {{product}} của bạn dự kiến sắp hết. Bạn đặt lại khi tiện nhé. |
| BRAND_FOLLOW_DIGEST | INAPP | {{summary}}. Xem ngay nhé 💚 | giữ |
| VIEWED_PRICE_NOTICE | INAPP | {{product}} đang giảm {{percent}}%. Xem lại nhé 💚 | giữ |
| PRICE_DROP_ALERT | INAPP | {{product}} bạn yêu thích đang giảm giá{{price_note}}! Xem ngay 💚 | giữ |
| SUBSCRIPTION_ORDER | INAPP | Đơn định kỳ {{order_code}} đã được tạo tự động. Cảm ơn bạn đã đồng hành 🌿 | giữ |
| SUBSCRIPTION_PAUSED | INAPP | Lịch đặt định kỳ đã tạm dừng: {{reason}}. Bạn kiểm tra lại rồi bật lại lịch nhé 🌿 | giữ |
| SUBSCRIPTION_ORDER_AWAITING_PAYMENT | INAPP | Đơn định kỳ {{order_code}} đã được tạo. Bạn chuyển khoản {{amount}}đ trong {{hours}} giờ để Tubu giao hàng nhé. Quá hạn đơn kỳ này sẽ tự huỷ, lịch vẫn giữ cho kỳ sau 🌿 | Đơn định kỳ {{order_code}} đã được tạo. Bạn chuyển khoản {{amount}}đ trong {{hours}} giờ để Tubu Tree giao hàng nhé. Quá hạn đơn kỳ này sẽ tự huỷ, lịch vẫn giữ cho kỳ sau. (R55) |
| SUBSCRIPTION_ORDER_FAILED | INAPP | Đơn định kỳ kỳ này chưa đặt được: {{reason}}. {{retry}} 🌿 | giữ |
| SUBSCRIPTION_BOX_SKIPPED | INAPP | {{items}} hết hàng nên chưa có trong hộp định kỳ kỳ này. {{note}} 🌿 | giữ |
| SUBSCRIPTION_UPCOMING | INAPP | Ngày mai ({{date}}) Tubu sẽ tự đặt đơn định kỳ {{product}}. Muốn đổi số lượng, dời ngày hay bỏ qua kỳ này, bạn sửa gói trước 3 giờ sáng mai nhé 🌿 | Ngày mai ({{date}}) Tubu Tree sẽ tự đặt đơn định kỳ {{product}}. Muốn đổi số lượng, dời ngày hay bỏ qua kỳ này, bạn sửa gói trước 3 giờ sáng mai nhé 🌿 (R55) |
| REVIEW_SHOP_REPLY | INAPP | Tubu Tree đã phản hồi đánh giá của bạn về {{product}} 💚 | giữ |
| REFERRAL_REWARD_PAID | INAPP | Bạn nhận {{points}} Điểm Xanh vì {{friend}} đã mua đơn thứ hai. Cảm ơn bạn đã giới thiệu Tubu Tree 🌿 | giữ |
| REFERRAL_MILESTONE_PAID | INAPP | Bạn đã giới thiệu thành công {{count}} người bạn và nhận thêm {{points}} Điểm Xanh thưởng mốc 🌿 | giữ |
| REFERRAL_REWARD_REVOKED | INAPP | Thưởng giới thiệu từ {{friend}} được thu lại vì {{cause}}: {{detail}}. | giữ |
| EXTERNAL_POINTS_REVIEW | INAPP | Tubu Tree đã nhận mã {{code}} của bạn. Đơn này cần nhân viên kiểm tra trước khi tích điểm, bạn không cần làm gì thêm. Khi có kết quả, Tubu Tree sẽ báo bạn trong ứng dụng 🌿 | giữ |
| EXTERNAL_POINTS_VOIDED | INAPP | Điểm từ đơn {{code}} không được tích: {{detail}}. | giữ |
| EXTERNAL_POINTS_CLAIM_NOT_FOUND | INAPP | Tubu Tree chưa tích được điểm cho mã {{code}}: {{detail}}. Bạn có thể kiểm tra lại mã hoặc liên hệ hỗ trợ. | giữ |
| GOODWILL_POINTS_CREDITED | INAPP | Tubu Tree tặng bạn {{points}} Điểm Xanh{{order_note}}. Điểm đã vào tài khoản, dùng được khi mua hàng. Cảm ơn bạn đã thông cảm 🌿 | giữ |
| GOODWILL_WALLET_CREDITED | INAPP | Tubu Tree tặng bạn {{amount}} vào Ví Tubu{{order_note}}. Khi số dư Ví đủ, bạn trả cả đơn bằng Ví. Cảm ơn bạn đã thông cảm 🌿 | giữ |
| GAME_CHECKIN_REMINDER | INAPP | 🔥 Chuỗi {{streak}} ngày của bạn sắp lỡ! Điểm danh Vườn Xanh hôm nay để giữ lửa nhé 🌿 | Chuỗi {{streak}} ngày của bạn sắp gián đoạn. Bạn điểm danh Vườn Xanh hôm nay để giữ chuỗi nhé. |
| GAME_TREE_THIRSTY | INAPP | 🥀 Cây của bạn đang khát! Tưới nước hôm nay để cây không héo và mất tiến trình nhé 💧 | Cây của bạn cần được tưới nước hôm nay để không héo. |
| GAME_WATER_GIFT | INAPP | 🎁 Một người bạn vừa tặng bạn {{amount}}💧 cho Vườn Xanh! Vào tưới cây ngay nhé 🌿 | giữ |
| GROUP_BUY_SUCCESS | INAPP | 🎉 Nhóm mua chung đã đủ người! Bạn nhận mã giảm {{discount}} để mua với giá nhóm. Đặt hàng ngay nhé 🛒 | Nhóm mua chung đã đủ người. Bạn nhận mã giảm {{discount}} để mua với giá nhóm. |
| GROUP_BUY_FAILED | INAPP | Nhóm mua chung "{{product}}" chưa đủ người trước hạn nên đã đóng. Bạn vẫn mua được với giá thường hoặc mở nhóm mới để rủ thêm bạn bè nhé 🌿 | giữ |
| COMMUNITY_EVENT_WINNER | INAPP | Chúc mừng! Bạn là người thắng sự kiện "{{title}}" của cộng đồng Tubu.{{reward}} | giữ |
| SUPPORT_CHAT_REPLY | INAPP | Tubu Tree đã trả lời bạn: {{preview}} | giữ |
| COMMUNITY_NEW_ANSWER | INAPP | {{author}} vừa trả lời câu hỏi "{{title}}" của bạn. | giữ |
| COMMUNITY_EXPERT_REPLIED | INAPP | Chuyên gia Tubu vừa trả lời câu hỏi "{{title}}" của bạn. | Chuyên gia Tubu Tree vừa trả lời câu hỏi "{{title}}" của bạn. (R55) |
| XU_CONVERTED | INAPP | {{xu}} xu cũ của bạn đã thành {{points}} Điểm Xanh không hết hạn, dùng trả tới 100% giá trị hàng. | giữ |
| COMMUNITY_BEST_ANSWER | INAPP | Câu trả lời của bạn được chọn là hay nhất!{{reward_note}} | giữ |
| COMMUNITY_POST_APPROVED | INAPP | Bài viết của bạn đã được duyệt và hiển thị trong cộng đồng. | giữ |
| COMMUNITY_POST_REJECTED | INAPP | Bài viết "{{title}}" của bạn chưa được đăng vì {{reason}}. Bạn có thể chỉnh lại nội dung rồi đăng bài mới nhé. | giữ |
| COMMUNITY_POST_LIKED | INAPP | Bài viết "{{title}}" của bạn vừa được thả tim. | giữ |
| COMMUNITY_POST_COMMENTED | INAPP | {{author}} vừa bình luận bài viết "{{title}}" của bạn. | giữ |
| COMMUNITY_POST_HIDDEN | INAPP | Bài viết "{{title}}" của bạn đã được ẩn khỏi cộng đồng vì {{reason}}. Cần hỗ trợ, bạn nhắn Zalo OA Tubu Tree nhé. | Bài viết "{{title}}" của bạn đã được ẩn khỏi cộng đồng vì {{reason}}. Cần hỗ trợ, bạn nhắn Tubu Tree nhé. (R55) |
| CART_ABANDONED | INAPP | 🛒 Bạn còn {{item_count}} món trong giỏ (có {{product}})! Hoàn tất đơn ngay trước khi hết hàng nhé. | Bạn còn {{item_count}} món trong giỏ (có {{product}}). Bạn hoàn tất đơn khi tiện nhé. |
| FLASH_STARTING | INAPP | ⚡ Giờ vàng {{product}} đã bắt đầu! Vào săn ưu đãi ngay trước khi hết suất nhé. | Giờ vàng {{product}} đã bắt đầu. Bạn xem ưu đãi khi tiện nhé. |
| RESTOCK_AVAILABLE | INAPP | Hàng về rồi: {{product}} đã có hàng trở lại. Đặt sớm kẻo hết nhé 🌿 | {{product}} đã có hàng trở lại. Bạn xem khi tiện nhé. |
| REORDER_REMINDER_REFILL | INAPP | Đã {{days}} ngày từ khi bạn nhận {{bottle}}. Châm lại bằng {{product}} để tiết kiệm hơn và bớt một chai nhựa dùng một lần 🌿 | giữ |
| TIER_DROP_NOTICE | INAPP | ⚠️ Hạng {{tier}} của bạn được giữ đến {{date}}. {{need}} trước ngày đó để giữ hạng nhé 🌿 | Hạng {{tier}} của bạn được giữ đến {{date}}. {{need}} trước ngày đó để giữ hạng nhé. (R55) |
| POINTS_EXPIRING | INAPP | Bạn có {{points}} Điểm Xanh hết hạn trong {{days}} ngày tới, sớm nhất vào {{date}}. | giữ |
| ORDER_MERCHANT_DELAYED | INAPP | Đơn {{order_code}} do {{store}} giao đang chậm {{step}}. Tubu đã nhắc gian hàng. Nếu không muốn chờ, bạn huỷ được đơn trong mục Đơn hàng khi hàng chưa gửi đi, tiền đã trả được hoàn đủ. | Đơn {{order_code}} do {{store}} giao đang chậm {{step}}. Tubu Tree đã nhắc gian hàng. Nếu không muốn chờ, bạn huỷ được đơn trong mục Đơn hàng khi hàng chưa gửi đi, tiền đã trả được hoàn đủ. (R55) |
| WASTE_PARCEL_RECEIVED | INAPP | Kho Tubu đã nhận kiện của yêu cầu {{code}}. Tubu sẽ đếm và báo bạn kết quả cộng Điểm Xanh. | Kho Tubu Tree đã nhận kiện của yêu cầu {{code}}. Tubu Tree sẽ đếm và báo bạn kết quả cộng Điểm Xanh. (R55) |
| WASTE_POINTS_CREDITED | INAPP | Yêu cầu {{code}} đã đếm xong. {{result}}. | giữ |
| WASTE_REQUEST_REJECTED | INAPP | Yêu cầu {{code}} chưa được nhận: {{reason}}. Bạn xem chi tiết trong mục Đổi rác. | giữ |
| WASTE_REQUEST_EXPIRED | INAPP | Yêu cầu {{code}} đã đóng: {{detail}}. | giữ |
| WASTE_PICKUP_STARTED | INAPP | Đơn mua của bạn đã giao. Nếu bưu tá đã nhận túi rác của yêu cầu {{code}}, túi sẽ về kho Tubu. Tubu chờ túi tới khoảng ngày {{until}}. | Đơn mua của bạn đã giao. Nếu bưu tá đã nhận túi rác của yêu cầu {{code}}, túi sẽ về kho Tubu Tree. Tubu Tree chờ túi tới khoảng ngày {{until}}. (R55) |
| WASTE_PICKUP_CANCELLED | INAPP | Đơn mua bị huỷ nên yêu cầu thu kèm rác {{code}} cũng đã đóng. Bạn tạo yêu cầu mới trong mục Đổi rác khi cần. | giữ |
| WASTE_POINTS_REVERSED | INAPP | Tubu đã thu hồi {{points}} Điểm Xanh của yêu cầu {{code}}. Lý do: {{reason}}. | Tubu Tree đã thu hồi {{points}} Điểm Xanh của yêu cầu {{code}}. Lý do: {{reason}}. (R55) |
| WASTE_SHIP_LOCKED | INAPP | Đường gửi kho và thu kèm đơn đang tạm dừng với tài khoản của bạn. Bạn vẫn mang rác tới điểm nhận được. Yêu cầu thu kèm chưa gắn đơn (nếu có) sẽ được huỷ. Cần hỗ trợ, liên hệ Tubu Tree. | giữ |
| WASTE_GIFT_CANCELLED | INAPP | Lượt đổi quà {{gift}} đã bị huỷ.{{points_note}} | giữ |
| WASTE_PERK_REVIEWED | INAPP | Ưu đãi riêng của điểm nhận {{point}}: {{result}}. | giữ |
| WASTE_GIFT_EXPIRED | INAPP | Quà {{gift_name}} đã quá hạn nhận nên Tubu Tree đã huỷ và hoàn {{points}} điểm vào tài khoản của bạn. | giữ |
| WASTE_REQUEST_EXPIRING | INAPP | Yêu cầu {{code}} sắp hết hạn giữ chỗ, hạn chót là hết ngày {{until}}. Bạn nhớ {{next_step}} đến hết ngày đó nhé. | giữ |

### 4.4 Tin không gửi khách cuối (báo nhân viên, CTV, người bán, đại lý): 54 mã
Không nằm trong phạm vi "khách cuối", giữ nguyên: OPS_GOMDON_ALERT, OPS_HEALTH_ALERT, OPS_PANCAKE_ALERT, OPS_REFUND_ALERT, OPS_PAYMENT_ALERT, DEALER_BONUS_PAID, DEALER_REWARD_CLAIM_NEW, DEALER_REWARD_CLAIM_APPROVED, DEALER_REWARD_CLAIM_REJECTED, DEALER_REWARD_CLAIM_PAID, DEALER_BONUS_ADJUSTED, DEALER_BONUS_TOPUP, DEALER_CREDIT_PAYMENT_REPORTED, DEALER_CREDIT_PAYMENT_CONFIRMED, DEALER_CREDIT_PAYMENT_CONFIRMED_DISCOUNT, OPS_ZALO_BRIDGE_DOWN, OPS_ZALO_BRIDGE_ALERT, OPS_CRON_FAILED, STOREFRONT_TRENDING_PRODUCTS, COMMISSION_NEW, COMMISSION_APPROVED, COMMISSION_WALLET_CREDITED, COMMISSION_WALLET_TAX_ONLY, COMMISSION_PAYOUT_PAID, COMMISSION_PAYOUT_APPROVED, COMMISSION_PAYOUT_REJECTED, COMMISSION_REVERSED, COMMISSION_MILESTONE_REVOKED, COMMISSION_TAX_ID_NEEDED, MERCHANT_ORDER_NEW, MERCHANT_RETURN_APPROVED, MERCHANT_ORDER_CANCELLED, MERCHANT_ORDER_OVERDUE, MERCHANT_ORDER_CANCELLED_BY_SELLER, MERCHANT_PAYOUT_CREATED, MERCHANT_PAYOUT_PAID, MERCHANT_PAYOUT_CREATED_TO_TUBU, MERCHANT_PAYOUT_CANCELLED, MERCHANT_PAYOUT_CANCELLED_TO_TUBU, STOREFRONT_TAKEN_DOWN, STOREFRONT_REINSTATED, STOREFRONT_APPROVED, MERCHANT_RETURN_REQUESTED, MERCHANT_PRODUCT_UNLINKED, MERCHANT_PRODUCT_APPROVED, MERCHANT_PRODUCT_REJECTED, OPS_MERCHANT_PRODUCT_PENDING, OPS_MERCHANT_PRODUCT_EDIT_PENDING, MERCHANT_PRODUCT_EDIT_APPROVED, MERCHANT_PRODUCT_EDIT_REJECTED, OPS_DEALER_APPLICATION_PENDING, DEALER_APPLICATION_APPROVED, DEALER_APPLICATION_REJECTED, ACCOUNT_DELETION_REQUESTED.

## 5. Mã đăng nhập (OTP) và lời mời kết bạn
Có hai chữ gửi qua cầu MSS (`apps/api/src/modules/auth/web-login/phone-otp.channels.ts:23-33`): tin cho người đã là bạn ("Mã đăng nhập Tubu Tree của bạn là …, dùng một lần, có hiệu lực trong 10 phút, đừng chia sẻ"; hạn lấy từ `EMAIL_OTP_TTL_MS`) và lời mời cho người chưa là bạn (≤150 ký tự, bắt buộc chứa dãy 4+ chữ số). Hạn mã thật là 10 phút (hằng số `EMAIL_OTP_TTL_MS`, chữ lấy từ hằng số nên không lệch); lời mời kết bạn đã bỏ chữ "shop": "Đồng ý kết bạn để Tubu Tree gửi lại mã." (R55, vẫn ≤150 ký tự).

## 6. Đăng nhập: thứ tự mới và độ sẵn sàng OTP SĐT
### 6.1 Đã đổi trong web (`apps/web/src/app/dang-nhap/page.tsx`)
Thứ tự cố định: **Zalo (nút chính) → SĐT nhận mã (chỉ hiện khi máy chủ báo sẵn sàng) → "Dùng email" (liên kết phụ) → "Dùng Google" (liên kết phụ, dưới email)**. Không còn phụ thuộc cờ `auth.login_zalo_first`. Khi Zalo chưa duyệt/chưa cấu hình thì Email vẫn là lối chính như cũ (không ngõ cụt).
Lý do Google xuống cuối dạng liên kết: tránh hai nút nổi ngang hàng làm khách phân vân; Google ít dùng nhất, liên kết phụ gọn nhất trên màn 375px và không cần thêm "Cách khác".
Lời hứa "nhận ưu đãi thành viên" vẫn chờ cờ `loginZaloFirst` (tắt có chủ ý khi Zalo web chưa duyệt) để Trang chủ và thanh toán cùng một tín hiệu.

### 6.2 OTP SĐT: kênh nào dùng được ngay?
Hiện `phoneLoginConfigured` = false nên web **không hiện** ô SĐT (đúng ý: không hứa khi chưa gửi được).
| Kênh | Điều kiện | Tình trạng |
|---|---|---|
| `mss` (cầu `POST /api/ext/tubu/v1/login-otp/send`) | `PHONE_OTP_ENABLED=true`, `PHONE_OTP_CHANNEL=mss`, đủ 4 biến `MSS_BASE_URL`, `MSS_KEY_ID`, `MSS_OUTBOUND_SECRET`, `MSS_INBOUND_SECRET`, và Turnstile bật (kênh này bắt buộc chống spam: `TURNSTILE_ENABLED=true` + 2 khoá) | Phía Tubu đã xong. Phía MSS: route chỉ thấy ở nhánh `feat/mss-w175…/w176-otp-mask`, **chưa thấy trên nhánh master của kho MSS**: cần merge + deploy MSS trước. Tin chỉ tới khách đã kết bạn Zalo với Tubu Tree; người chưa kết bạn nhận lời mời kèm mã. |
| `zns` (Zalo OA) — chủ chốt KHÔNG dùng | `PHONE_OTP_ENABLED=true`, `PHONE_OTP_CHANNEL=zns`, `PHONE_OTP_ZNS_TEMPLATE_ID` = mã mẫu OTP đã được Zalo duyệt (tham số `otp`), OA có quyền ZNS và số dư | Chưa dùng được: cần chủ nộp mẫu OTP cho Zalo duyệt. Danh sách mã lỗi Zalo trong code chưa đối chiếu bảng chính thức. Khách không cần kết bạn. |
| `fake` | chỉ ngoài production | Chỉ để thử, không dùng trên PROD. |

### 6.3 Checklist cho chủ (KHÔNG tự bật gì trên PROD)
Chủ đã chốt 12/12: gửi mã qua **kênh MSS**, không dùng ZNS (kênh `zns` bỏ qua, không cần nộp mẫu OTP cho Zalo). Khách chưa kết bạn Zalo nhận lời mời kèm mã (≤150 ký tự).
1. Merge + deploy route `POST /api/ext/tubu/v1/login-otp/send` bên MSS.
2. Ở API Tubu đặt đủ 4 biến `MSS_BASE_URL`, `MSS_KEY_ID`, `MSS_OUTBOUND_SECRET`, `MSS_INBOUND_SECRET` (nếu chưa có) và Turnstile (`TURNSTILE_ENABLED=true`, site key, secret): kênh này bắt buộc chống spam.
3. Đặt `PHONE_OTP_ENABLED=true`, `PHONE_OTP_CHANNEL=mss`, khởi động lại API; mở `/auth/config` kiểm `phoneLoginConfigured:true`.
4. Thử bằng SĐT của chủ trước, xem tin tới và nhập mã vào được, rồi mới thông báo.
5. Trần gửi theo số và theo IP đã có trong `phone-otp.service.ts`.

## 6.4 Giá thành viên: bật thử cho tài khoản chủ
Trước đây chỉ có cờ `pricing.member_price_enabled` (bật là mọi khách). Đã thêm khoá `pricing.member_price_allowlist` (mảng userId, mặc định rỗng):
- Cờ bật + danh sách rỗng: như cũ, mọi khách.
- Cờ bật + danh sách có userId: **chỉ những người đó** thấy giá thành viên và được tự gắn mã; người khác nhận 404 như cờ tắt.
- Danh sách sai kiểu: đóng, không ai thấy. Cờ tắt thì danh sách không bật thêm ai.
Cách thử: chủ lấy userId của mình, ghi vào khoá allowlist ở tab Cấu hình rồi mới bật cờ (cả hai việc do chủ làm trên PROD, phiên này không bật). Xong thử thì xoá danh sách để mở cho mọi khách. Code: `member-pricing.service.ts` (`enabledFor`), 4 test mới.

## 7. Gửi thử có hình (khi chủ duyệt chữ)
Ảnh trong `/tmp/waves/tubu/msg-previews/` (14 tin × 2). Sau khi chủ chốt bản chữ: (1) áp bản đã duyệt vào MSS, (2) gửi thử qua công cụ gửi thử của MSS tới SĐT của chủ, kèm ảnh chụp, (3) mới bật cho khách.

## 8. Nhắc chuyển khoản qua Zalo: đúng 1 lần, 2 giờ trước hạn huỷ (chủ đồng ý 12/12)
Hạn huỷ đơn chờ tiền là 24 giờ (`orders.pending_payment_ttl_hours`, `orders/pending-payment-ttl.ts`), nên mốc nhắc là **22 giờ sau khi đặt**.
Đã có sẵn, không viết thêm đường gửi mới (tránh khách nhận hai tin):
- **Zalo, do MSS gửi:** trang MSS `/orders/pending-payment` có "Nhắc lần 2" với công tắc riêng, **mặc định TẮT**, đặt được sau 2-24 giờ và phải trước giờ quá hạn. Để được đúng ý chủ: bật **Nhắc lần 2 = 22 giờ**, quá hạn = 24 giờ, **tắt Nhắc lần 1** (chỉ một tin). Công tắc này là "cờ mặc định tắt" của việc này; phiên này không bật.
- **Trong ứng dụng, do Tubu gửi:** `PendingPaymentExpiryCron.remindBeforeExpiry` đã nhắc đúng một lần ở 2 giờ trước hạn (mẫu `ORDER_PAYMENT_REMINDER`, đã viết lại ở mục 4.1) và tự bỏ qua đơn mà MSS đang lo nhắc, nên không gửi trùng.
Điểm vướng ở MSS, cần phiên MSS làm: bộ kiểm chữ của MSS (`pending-payment/settings-rules.ts`) cấm nhắc tới "huỷ đơn" và dùng giọng "Dạ shop … anh/chị". Muốn có câu "sẽ tự huỷ sau khoảng 2 giờ" thì phải nới luật này riêng cho Nhắc lần 2 và đổi giọng sang Tubu Tree. MSS chỉ điền được `{ma_don}` và `{so_tien}`; tên khách và link đơn cần thêm ô điền mới (nếu không, bỏ dòng tên và dòng link khỏi bản đề xuất).

| Tin | Hiện tại (Nhắc lần 2) | Đề xuất | Hình |
|---|---|---|---|
| Nhắc chuyển khoản 1 lần | Dạ shop nhắc lại giúp anh/chị: đơn TB20261212001 (350.000đ) vẫn đang chờ chuyển khoản ạ. | Chào Lan, Tubu Tree nhắc nhẹ: đơn TB20261212001 (350.000đ) vẫn đang chờ chuyển khoản. ⏎ Đơn sẽ tự huỷ nếu Tubu Tree chưa nhận được tiền. ⏎ Xem mã chuyển khoản: tubutree.com/don/TB20261212001 | `11-nhac-truoc-han-truoc/-sau.png` |

Chữ chờ chủ duyệt; chưa gửi tin thật.

## 9. Bật OTP SĐT trên PROD
Xem `/tmp/waves/tubu/otp-golive.md` (biến env, lệnh áp dụng, cách kiểm, cách tắt). MSS đã có route trong code `origin/master`; chưa xác nhận bản PROD MSS đã có, và công tắc MSS `tubu_login_otp_enabled` mặc định tắt.

## 10. Sửa chữ theo review Opus (R55, 12/12; Coordinator duyệt thay chủ)
Migration `20261212180000_r55_customer_message_copy_fixes` (chỉ UPDATE khi mẫu còn đúng bản cũ) và seed đã đổi:
1. `ORDER_SHIPPING`: "Đơn {{order_code}} đã được gửi đi và đang trên đường tới bạn."; `ORDER_PACKED`: "Đơn {{order_code}} đã đóng gói, sắp gửi đi." Không ghi "Tubu Tree đã giao/đóng gói" vì gian hàng đối tác cũng gửi mẫu này (khách dễ hiểu là đã nhận hàng). Tin Zalo #04 đổi tương tự: "Tubu Tree đã gửi đơn … qua Giao Hàng Nhanh".
2. Mã đăng nhập: hạn 10 phút lấy từ `EMAIL_OTP_TTL_MS` (test khoá chữ theo hằng số); doc mục 3 và 5 thống nhất.
3. `ORDER_PAYMENT_EXPIRED`: "Tubu Tree sẽ báo bạn cách nhận lại tiền" (khách tự chọn Ví hoặc ngân hàng).
4. Chữ ghép trong code: `refundNote` (đơn trả), `receivedRefundNote` (hoàn tiền về): "Tubu Tree", "không mất phí", bỏ dấu gạch ngang "—".
5. Lời mời kết bạn kèm mã: bỏ "shop".
6. Nhắc chuyển khoản (#11): bỏ "khoảng 2 giờ nữa" cố định.
7. Mỗi tin một cách gọi (#02 chỉ "Chào {ten}"; #14 chỉ "Lan").
8. #02: "Nhận tiền xong, Tubu Tree sẽ chuẩn bị hàng ngay."
9. `ORDER_CONFIRMED` bỏ "cùng Tubu Tree"; `ORDER_CANCELLED` "đã huỷ"; `VOUCHER_EXPIRING` "dùng được đến hết {{expires}}"; `EXTERNAL_POINTS_PENDING` giữ chữ "chờ cộng" (không sửa).
10. Nhóm 4.3: "Tubu" thành "Tubu Tree" (`ORDER_MERCHANT_DELAYED`, `SUBSCRIPTION_UPCOMING`, `SUBSCRIPTION_ORDER_AWAITING_PAYMENT`, `COMMUNITY_EXPERT_REPLIED`, `WASTE_PARCEL_RECEIVED`, `WASTE_PICKUP_STARTED`, `WASTE_POINTS_REVERSED`); bỏ "Zalo OA" ở `COMMUNITY_POST_HIDDEN`; bỏ emoji ở `SUBSCRIPTION_ORDER_AWAITING_PAYMENT` và `TIER_DROP_NOTICE`.

**Lưu ý ZNS:** `ORDER_CONFIRMED` và `ORDER_SHIPPING` đi qua ZNS bằng mẫu Zalo đã duyệt (`notifications.service.ts`, chữ nằm ở Zalo), nên sửa chữ trong DB **không đổi tin ZNS**; chỉ đổi bản trong ứng dụng. Muốn đổi tin ZNS phải nộp lại mẫu cho Zalo duyệt.

Ảnh xem trước dựng lại: tin trong ứng dụng (#06-#10, #12, #15) vẽ dạng thẻ thông báo, không còn khung Zalo; ảnh #10 dùng mã đơn giả dạng mã đơn sàn; ảnh tích điểm giao xong đổi số thành #15 (trùng số 11 cũ); #13 giữ nguyên chữ thật (10 phút).
