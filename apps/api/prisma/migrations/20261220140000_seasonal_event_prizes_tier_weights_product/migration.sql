-- Vòng quay v2 (chủ 20/12 ~13:45): trọng số riêng cho từng hạng khách và quà gắn sản phẩm đang bán.
-- Hai cột NULL mới, không mặc định, không chỉ mục: chỉ đổi danh mục. Giải cũ giữ NULL (mọi hạng dùng trọng số chung); image cũ không đọc, không ghi.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "seasonal_event_prizes" ADD COLUMN IF NOT EXISTS "tierWeights" JSONB;
ALTER TABLE "seasonal_event_prizes" ADD COLUMN IF NOT EXISTS "productId" TEXT;
