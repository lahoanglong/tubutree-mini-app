-- Hồ sơ Bộ Công Thương (câu 692): tin báo hoàn tiền về ngân hàng nói 7 ngày làm việc như chính sách; tin giao chậm gọi nơi đóng gói là nhà cung cấp. Không đổi schema.
-- Chỉ đổi khi nội dung còn đúng bản mặc định cũ (không đè bản admin đã sửa). Idempotent. Lời mới trùng từng chữ với prisma/seed.ts.

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã ghi nhận hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}}. Tiền về trong 7 ngày làm việc, không mất phí.'
WHERE "code" = 'REFUND_BANK_REQUESTED'
  AND "bodyTemplate" = 'Tubu Tree đã ghi nhận hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}}. Tiền về trong 1-3 ngày làm việc, không mất phí.';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã nhận {{amount}} cho đơn {{order_code}}, nhưng đơn đã huỷ. Bạn vào chi tiết đơn để chọn nhận tiền hoàn về Ví Tubu (ngay) hoặc tài khoản ngân hàng (7 ngày làm việc, không mất phí).'
WHERE "code" = 'REFUND_LATE_PAYMENT'
  AND "bodyTemplate" = 'Tubu Tree đã nhận {{amount}} cho đơn {{order_code}}, nhưng đơn đã huỷ. Bạn vào chi tiết đơn để chọn nhận tiền hoàn về Ví Tubu (ngay) hoặc tài khoản ngân hàng (1-3 ngày làm việc, không mất phí).';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã nhận thêm {{amount}} cho đơn {{order_code}}, nhiều hơn số tiền của đơn. Bạn vào chi tiết đơn để chọn nhận lại khoản này về Ví Tubu (ngay) hoặc tài khoản ngân hàng (7 ngày làm việc, không mất phí).'
WHERE "code" = 'REFUND_OVERPAYMENT'
  AND "bodyTemplate" = 'Tubu Tree đã nhận thêm {{amount}} cho đơn {{order_code}}, nhiều hơn số tiền của đơn. Bạn vào chi tiết đơn để chọn nhận lại khoản này về Ví Tubu (ngay) hoặc tài khoản ngân hàng (1-3 ngày làm việc, không mất phí).';

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} do {{store}} giao đang chậm {{step}}. Tubu Tree đã nhắc nhà cung cấp. Nếu không muốn chờ, bạn huỷ được đơn trong mục Đơn hàng khi hàng chưa gửi đi, tiền đã trả được hoàn đủ.'
WHERE "code" = 'ORDER_MERCHANT_DELAYED'
  AND "bodyTemplate" = 'Đơn {{order_code}} do {{store}} giao đang chậm {{step}}. Tubu Tree đã nhắc gian hàng. Nếu không muốn chờ, bạn huỷ được đơn trong mục Đơn hàng khi hàng chưa gửi đi, tiền đã trả được hoàn đủ.';
