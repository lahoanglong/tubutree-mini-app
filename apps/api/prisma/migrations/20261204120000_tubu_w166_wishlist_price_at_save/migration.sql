-- W166: giá lúc lưu yêu thích. Một cột null, không mặc định, không backfill: dòng cũ để NULL (không điền ngược bằng giá hôm nay vì nhãn
-- "giảm từ khi bạn lưu" sẽ nói sai). Máy chủ tự tính lúc thêm dòng mới (giá niêm yết đang bán thấp nhất của phân loại còn bán, không tính Giờ vàng).
ALTER TABLE "wishlists" ADD COLUMN IF NOT EXISTS "priceAtSave" INTEGER;
ALTER TABLE "wishlists" ADD COLUMN IF NOT EXISTS "variationIdAtSave" TEXT;
