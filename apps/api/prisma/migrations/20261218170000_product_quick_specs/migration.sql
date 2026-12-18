SET LOCAL lock_timeout = '5s';

-- Thông số nhanh (Quick-Specs) của trang sản phẩm Thực phẩm/Hoa và nhãn "Hình minh hoạ" của ảnh đầu. Chỉ THÊM hai cột có thể rỗng/có mặc định:
-- PostgreSQL 11+ thêm cột có DEFAULT hằng không viết lại bảng, dữ liệu cũ không đổi.
ALTER TABLE "products" ADD COLUMN "quickSpecs" JSONB;
ALTER TABLE "products" ADD COLUMN "imageIllustrative" BOOLEAN NOT NULL DEFAULT false;
