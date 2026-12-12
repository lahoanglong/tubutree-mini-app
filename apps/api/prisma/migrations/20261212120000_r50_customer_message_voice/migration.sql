-- R50 (chữ khách đọc): viết lại mẫu tin đơn hàng, thanh toán, hoàn tiền, đổi/trả, mã giảm giá, Điểm Xanh theo giọng "Tubu Tree": câu ngắn, bớt emoji, không từ nội bộ.
-- Chỉ đổi khi nội dung vẫn đúng bản mặc định cũ, để không đè bản admin đã sửa. Idempotent (chạy lại: không còn dòng khớp). Lời mới trùng từng chữ với prisma/seed.ts.

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã nhận đơn {{order_code}}.{{payment_note}} Cảm ơn bạn đã mua sắm cùng Tubu Tree.'
WHERE "code" = 'ORDER_CONFIRMED'
  AND "bodyTemplate" = 'Đơn {{order_code}} đã được xác nhận.{{payment_note}} Cảm ơn bạn đã mua sắm tại Tubu Tree 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã giao đơn {{order_code}} cho đơn vị vận chuyển. Đơn đang trên đường tới bạn.'
WHERE "code" = 'ORDER_SHIPPING'
  AND "bodyTemplate" = 'Đơn {{order_code}} đang được giao đến bạn.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} đã giao thành công.{{points_note}} Cảm ơn bạn đã mua sắm cùng Tubu Tree.'
WHERE "code" = 'ORDER_DELIVERED'
  AND "bodyTemplate" = 'Đơn {{order_code}} đã giao thành công.{{points_note}} Cảm ơn bạn đã mua sắm tại Tubu Tree 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} đã được huỷ.{{refund_note}}'
WHERE "code" = 'ORDER_CANCELLED'
  AND "bodyTemplate" = 'Đơn {{order_code}} đã bị huỷ.{{refund_note}}';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã đóng gói đơn {{order_code}} và sắp giao cho bạn.'
WHERE "code" = 'ORDER_PACKED'
  AND "bodyTemplate" = 'Đơn {{order_code}} đã được đóng gói, chuẩn bị giao.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã nhận yêu cầu đổi/trả đơn {{order_code}} và sẽ phản hồi bạn trong 24 giờ.'
WHERE "code" = 'RETURN_REQUESTED'
  AND "bodyTemplate" = 'Đã nhận yêu cầu đổi/trả đơn {{order_code}}. Tubu sẽ phản hồi trong 24h.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}. Tiền đã hoàn vào Ví Tubu của bạn.'
WHERE "code" = 'RETURN_APPROVED'
  AND "bodyTemplate" = 'Yêu cầu đổi/trả đơn {{order_code}} đã được duyệt. Tiền đã hoàn vào Ví Tubu 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}.'
WHERE "code" = 'RETURN_APPROVED_NO_REFUND'
  AND "bodyTemplate" = 'Yêu cầu đổi/trả đơn {{order_code}} đã được duyệt.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}} và hoàn {{points}} Điểm Xanh vào tài khoản của bạn.'
WHERE "code" = 'RETURN_APPROVED_POINTS'
  AND "bodyTemplate" = 'Yêu cầu đổi/trả đơn {{order_code}} đã được duyệt. Đã hoàn {{points}} Điểm Xanh vào tài khoản của bạn 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}. Tiền đã hoàn vào Ví Tubu và {{points}} Điểm Xanh đã hoàn vào tài khoản của bạn.'
WHERE "code" = 'RETURN_APPROVED_WALLET_POINTS'
  AND "bodyTemplate" = 'Yêu cầu đổi/trả đơn {{order_code}} đã được duyệt. Tiền đã hoàn vào Ví Tubu và {{points}} Điểm Xanh đã hoàn vào tài khoản của bạn 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã duyệt yêu cầu đổi/trả đơn {{order_code}}.{{refund_note}}'
WHERE "code" = 'RETURN_APPROVED_DETAIL'
  AND "bodyTemplate" = 'Yêu cầu đổi/trả đơn {{order_code}} đã được duyệt.{{refund_note}}';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} đang chờ thanh toán {{amount}}. Bạn thanh toán trước {{deadline}}, quá hạn đơn sẽ tự huỷ.'
WHERE "code" = 'ORDER_AWAITING_PAYMENT'
  AND "bodyTemplate" = 'Đơn {{order_code}} đang chờ thanh toán {{amount}}. Bạn thanh toán trước {{deadline}} nhé, quá hạn đơn sẽ tự huỷ.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} đã tự huỷ vì quá hạn thanh toán. Nếu bạn đã chuyển khoản, Tubu Tree sẽ hoàn tiền và báo bạn. Bạn có thể đặt lại trong mục Đơn hàng.'
WHERE "code" = 'ORDER_PAYMENT_EXPIRED'
  AND "bodyTemplate" = 'Đơn {{order_code}} đã tự huỷ vì quá hạn thanh toán. Nếu bạn đã chuyển khoản, Tubu sẽ tạo yêu cầu hoàn tiền và báo bạn. Bạn có thể đặt lại trong mục Đơn hàng.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} sẽ tự huỷ lúc {{deadline}} nếu Tubu Tree chưa nhận {{amount}}. Bạn mở đơn để quét mã VietQR thanh toán, hoặc đổi sang trả tiền khi nhận (COD) nếu đơn có nút đổi nhé.'
WHERE "code" = 'ORDER_PAYMENT_REMINDER'
  AND "bodyTemplate" = 'Đơn {{order_code}} sẽ tự huỷ lúc {{deadline}} nếu Tubu chưa nhận {{amount}}. Bạn mở đơn để quét mã VietQR chuyển khoản, hoặc đổi sang trả tiền khi nhận (COD) nếu đơn có nút đổi nhé.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree chưa thể chấp nhận yêu cầu đổi/trả đơn {{order_code}}. Lý do: "{{reason}}". Cần hỗ trợ thêm, bạn nhắn Zalo Tubu Tree nhé.'
WHERE "code" = 'RETURN_REJECTED'
  AND "bodyTemplate" = 'Yêu cầu đổi/trả đơn {{order_code}} chưa được chấp nhận. Lý do: "{{reason}}". Liên hệ Tubu qua Zalo OA nếu bạn cần hỗ trợ thêm.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã nhận lại hàng trả của đơn {{order_code}}. Cảm ơn bạn.'
WHERE "code" = 'RETURN_RECEIVED'
  AND "bodyTemplate" = 'Tubu đã nhận lại hàng trả của đơn {{order_code}}. Cảm ơn bạn 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã ghi nhận hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}}. Tiền về trong 1-3 ngày làm việc, không mất phí.'
WHERE "code" = 'REFUND_BANK_REQUESTED'
  AND "bodyTemplate" = 'Tubu đã ghi nhận hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}}. Tiền sẽ được chuyển trong 1-3 ngày làm việc, miễn phí.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã chuyển hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}} (mã giao dịch {{bank_ref}}).'
WHERE "code" = 'REFUND_BANK_COMPLETED'
  AND "bodyTemplate" = 'Tubu đã chuyển khoản hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}} (mã giao dịch {{bank_ref}}) 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã nhận {{amount}} cho đơn {{order_code}}, nhưng đơn đã huỷ. Bạn vào chi tiết đơn để chọn nhận tiền hoàn về Ví Tubu (ngay) hoặc tài khoản ngân hàng (1-3 ngày làm việc, không mất phí).'
WHERE "code" = 'REFUND_LATE_PAYMENT'
  AND "bodyTemplate" = 'Tubu đã nhận {{amount}} cho đơn {{order_code}} nhưng đơn đã huỷ. Vào chi tiết đơn để chọn nhận tiền hoàn về Ví Tubu (ngay) hoặc tài khoản ngân hàng (1-3 ngày làm việc, miễn phí).';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã nhận thêm {{amount}} cho đơn {{order_code}}, nhiều hơn số tiền của đơn. Bạn vào chi tiết đơn để chọn nhận lại khoản này về Ví Tubu (ngay) hoặc tài khoản ngân hàng (1-3 ngày làm việc, không mất phí).'
WHERE "code" = 'REFUND_OVERPAYMENT'
  AND "bodyTemplate" = 'Tubu đã nhận thêm {{amount}} cho đơn {{order_code}}, nhiều hơn số tiền của đơn. Vào chi tiết đơn để chọn nhận lại khoản này về Ví Tubu (ngay) hoặc tài khoản ngân hàng (1-3 ngày làm việc, miễn phí).';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã hoàn {{amount}} của đơn {{order_code}} vào Ví Tubu của bạn.'
WHERE "code" = 'REFUND_WALLET_CREDITED'
  AND "bodyTemplate" = 'Đã hoàn {{amount}} của đơn {{order_code}} vào Ví Tubu 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã nhận {{paid}} cho đơn {{order_code}}, còn thiếu {{missing}} (tổng {{total}}). Bạn chuyển thêm phần còn thiếu với nội dung {{order_code}}. Nếu đơn bị huỷ, Tubu Tree sẽ hoàn lại số tiền đã nhận.'
WHERE "code" = 'ORDER_UNDERPAID'
  AND "bodyTemplate" = 'Tubu đã nhận {{paid}} cho đơn {{order_code}}, còn thiếu {{missing}} (tổng {{total}}). Bạn chuyển thêm phần còn thiếu với nội dung {{order_code}} nhé. Nếu đơn bị huỷ, Tubu sẽ hoàn lại số tiền đã nhận.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã hoàn {{amount}}đ từ mua sắm sàn ngoài vào Ví Tubu của bạn.'
WHERE "code" = 'CASHBACK_PAID'
  AND "bodyTemplate" = 'Hoàn tiền {{amount}}đ từ mua sắm sàn ngoài đã vào Ví Tubu 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Chào mừng bạn đến Tubu Tree. Tubu Tree tặng bạn mã giảm giá {{code}} giảm {{value}}đ{{min_order_note}}, dùng trước {{expires}}.'
WHERE "code" = 'WELCOME_VOUCHER'
  AND "bodyTemplate" = 'Chào mừng bạn đến Tubu Tree! Tặng mã giảm giá {{code}} giảm {{value}}đ{{min_order_note}}, dùng trước {{expires}} 🎁';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree chúc mừng sinh nhật bạn. Tặng bạn mã giảm giá {{code}} giảm {{value}}đ, dùng trước {{expires}}.'
WHERE "code" = 'BIRTHDAY_VOUCHER'
  AND "bodyTemplate" = 'Chúc mừng sinh nhật! 🎂 Tặng bạn voucher {{code}} giảm {{value}}đ, dùng trước {{expires}}.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree tặng bạn mã giảm giá {{code}} giảm {{value}}đ khi quay lại mua sắm, dùng trước {{expires}}.'
WHERE "code" = 'WINBACK_VOUCHER'
  AND "bodyTemplate" = 'Tubu nhớ bạn! Quay lại với voucher {{code}} giảm {{value}}đ, dùng trước {{expires}} 💚';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Cảm ơn bạn đã tin dùng Tubu Tree. Tặng bạn mã giảm giá {{code}} giảm {{value}}đ{{min_order_note}} cho lần mua tiếp theo, dùng trước {{expires}}.'
WHERE "code" = 'SECOND_ORDER_VOUCHER'
  AND "bodyTemplate" = 'Cảm ơn bạn đã tin dùng Tubu Tree! Tặng mã giảm giá {{code}} giảm {{value}}đ{{min_order_note}}, dùng cho lần mua tiếp theo trước {{expires}} 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree gửi tặng bạn mã giảm giá tri ân {{code}} giảm {{value}}đ, dùng trước {{expires}}.'
WHERE "code" = 'MILESTONE_VOUCHER'
  AND "bodyTemplate" = 'Cảm ơn bạn đã tin dùng Tubu! Tặng voucher tri ân {{code}} giảm {{value}}đ, dùng trước {{expires}} 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Mã giảm giá {{code}} của bạn sẽ hết hạn vào {{expires}}. Bạn nhớ dùng trước thời gian này.'
WHERE "code" = 'VOUCHER_EXPIRING'
  AND "bodyTemplate" = '⏰ Voucher {{code}} của bạn sắp hết hạn ({{expires}}). Dùng ngay kẻo lỡ nhé!';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã ghi nhận {{points}} Điểm Xanh cho đơn {{code}}. Điểm được cộng sau khi đơn giao thành công và hết thời gian giữ điểm.'
WHERE "code" = 'EXTERNAL_POINTS_PENDING'
  AND "bodyTemplate" = 'Tubu Tree đã ghi nhận {{points}} Điểm Xanh chờ cộng cho đơn {{code}}. Điểm được cộng sau khi đơn giao thành công và hết thời gian giữ điểm 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã cộng {{points}} Điểm Xanh từ đơn {{code}} mua ngoài ứng dụng. Cảm ơn bạn đã ủng hộ.'
WHERE "code" = 'EXTERNAL_POINTS_CREDITED'
  AND "bodyTemplate" = 'Bạn nhận {{points}} Điểm Xanh từ đơn {{code}} mua ngoài app. Cảm ơn bạn đã ủng hộ Tubu Tree 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã cộng {{points}} Điểm Xanh từ đơn đặt qua tư vấn viên. Cảm ơn bạn.'
WHERE "code" = 'CHAT_ORDER_POINTS_CREDITED'
  AND "bodyTemplate" = 'Bạn nhận {{points}} Điểm Xanh từ đơn đặt qua tư vấn viên Tubu Tree. Cảm ơn bạn đã mua sắm cùng Tubu Tree 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đang giữ {{points}} Điểm Xanh cho bạn từ {{count}} đơn đặt qua tư vấn viên. Điểm được cộng sau khi đơn giao thành công và hết thời gian giữ điểm.'
WHERE "code" = 'CHAT_ORDER_POINTS_LINKED'
  AND "bodyTemplate" = 'Tubu Tree đang giữ {{points}} Điểm Xanh cho bạn từ {{count}} đơn đặt qua tư vấn viên. Điểm được cộng sau khi đơn giao thành công và hết thời gian giữ điểm 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} đã đến tay bạn. Bạn thấy {{product}} thế nào? Đánh giá lần đầu cho mỗi sản phẩm sẽ được cộng Điểm Xanh.'
WHERE "code" = 'REVIEW_REQUEST'
  AND "bodyTemplate" = 'Đơn {{order_code}} đã đến tay bạn. Bạn thấy {{product}} thế nào? Viết đánh giá để giúp người mua sau, lần đầu đánh giá mỗi sản phẩm được cộng Điểm Xanh 🌿';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Chúc mừng bạn đã lên hạng {{tier}} tại Tubu Tree.'
WHERE "code" = 'TIER_UPGRADED'
  AND "bodyTemplate" = 'Chúc mừng bạn đã lên hạng {{tier}} tại Tubu Tree 🌿';
