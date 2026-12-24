-- Khách mua trên web mở Mini App vẫn thấy hai tin này, mà Mini App chỉ nhận COD: tin không mời chuyển khoản hay quét mã, tin nhắc dẫn khách về website để trả tiền.
-- Chỉ đổi khi nội dung còn đúng bản mặc định cũ (không đè bản admin đã sửa). Idempotent. Lời mới trùng từng chữ với prisma/seed.ts.

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} sẽ tự huỷ lúc {{deadline}} nếu Tubu Tree chưa nhận {{amount}}. Bạn mở đơn trên website để thanh toán, hoặc đổi sang trả tiền khi nhận (COD) nếu đơn có nút đổi nhé.'
WHERE "code" = 'ORDER_PAYMENT_REMINDER'
  AND "bodyTemplate" = 'Đơn {{order_code}} sẽ tự huỷ lúc {{deadline}} nếu Tubu Tree chưa nhận {{amount}}. Bạn mở đơn để quét mã VietQR thanh toán, hoặc đổi sang trả tiền khi nhận (COD) nếu đơn có nút đổi nhé.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn định kỳ {{order_code}} đã được tạo. Bạn thanh toán {{amount}}đ trong {{hours}} giờ để Tubu Tree giao hàng nhé. Quá hạn đơn kỳ này sẽ tự huỷ, lịch vẫn giữ cho kỳ sau.'
WHERE "code" = 'SUBSCRIPTION_ORDER_AWAITING_PAYMENT'
  AND "bodyTemplate" = 'Đơn định kỳ {{order_code}} đã được tạo. Bạn chuyển khoản {{amount}}đ trong {{hours}} giờ để Tubu Tree giao hàng nhé. Quá hạn đơn kỳ này sẽ tự huỷ, lịch vẫn giữ cho kỳ sau.';
