SET LOCAL lock_timeout = '5s';
-- Nguồn của ô mã giỏ (giá thành viên tự áp mã). Cột cho phép NULL, không mặc định: chỉ đổi danh mục bảng, không ghi lại dòng nào.
ALTER TABLE "carts" ADD COLUMN "couponSource" TEXT;
