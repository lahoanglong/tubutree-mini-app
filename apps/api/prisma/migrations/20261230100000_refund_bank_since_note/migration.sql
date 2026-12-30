-- Tin báo hoàn tiền về ngân hàng của khoản trả hàng tính 7 ngày "kể từ khi nhận lại và kiểm tra hàng" như trang chính sách; mã điền chỗ trống này, khoản khác để rỗng. Không đổi schema.
-- Chỉ đổi khi nội dung còn đúng bản mặc định (không đè bản admin đã sửa). Idempotent. Lời mới trùng từng chữ với prisma/seed.ts.

-- migration-guard: allow UPDATE_BATCH một dòng mẫu thông báo theo code (khoá duy nhất), không phải UPDATE cả bảng
UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã ghi nhận hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}}. Tiền về trong 7 ngày làm việc{{since_note}}, không mất phí.'
WHERE "code" = 'REFUND_BANK_REQUESTED'
  AND "bodyTemplate" = 'Tubu Tree đã ghi nhận hoàn {{amount}} của đơn {{order_code}} về tài khoản {{bank}}. Tiền về trong 7 ngày làm việc, không mất phí.';
