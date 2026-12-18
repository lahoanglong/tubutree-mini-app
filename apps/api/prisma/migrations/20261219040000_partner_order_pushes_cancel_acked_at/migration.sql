-- "Đã kiểm tay" tách theo việc: cột nullable mới cho lệnh huỷ, ackedAt chỉ còn nói về lệnh tạo. Bảng nhỏ (cờ đẩy đơn tắt), image cũ không đọc/ghi cột này. Chỉ thêm cột, không backfill.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "partner_order_pushes" ADD COLUMN IF NOT EXISTS "cancelAckedAt" TIMESTAMP(3);
