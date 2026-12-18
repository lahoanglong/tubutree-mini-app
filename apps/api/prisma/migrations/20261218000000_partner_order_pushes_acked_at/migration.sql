-- Admin bấm "đã kiểm tay" cho đơn ERP chưa rõ kết quả: cột nullable mới trên bảng partner_order_pushes (bảng mới, cờ đẩy đơn tắt, image cũ không đọc/ghi). Chỉ thêm cột, không backfill.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "partner_order_pushes" ADD COLUMN IF NOT EXISTS "ackedAt" TIMESTAMP(3);
