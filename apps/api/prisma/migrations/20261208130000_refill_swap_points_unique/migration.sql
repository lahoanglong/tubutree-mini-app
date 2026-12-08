SET LOCAL lock_timeout = '5s';
-- Thưởng Điểm Xanh khi khách châm lại bằng gói Refill (cờ loyalty.refill_swap_points_enabled, mặc định TẮT): mỗi đơn tối đa MỘT dòng điểm.
-- Chỉ thêm index unique có điều kiện (refId = id đơn) trên points_transactions; không đổi bảng, không đổi dữ liệu, không thêm cột.
-- Chạy lại không lỗi. Rollback: DROP INDEX IF EXISTS "points_transactions_refill_swap_key";
CREATE UNIQUE INDEX IF NOT EXISTS "points_transactions_refill_swap_key"
ON "points_transactions" ("refId")
WHERE "refType" = 'REFILL_SWAP';
