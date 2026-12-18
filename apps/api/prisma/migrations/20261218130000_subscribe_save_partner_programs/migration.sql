-- Đặt định kỳ cho gian hàng đối tác (Giỏ Thực Phẩm Tươi Chợ Deli, Hoa Tươi Định Kỳ La Vie Est Belle).
-- Chỉ thêm 4 cột cho phép NULL: gói cũ giữ NULL (hàng Tubu, hành vi cũ), image cũ không đọc tới, quay lại image cũ an toàn.
-- Không thêm chỉ mục: mọi truy vấn gói vẫn lọc theo userId/nextRunAt (chỉ mục sẵn có), báo cáo MRR quét gói còn mở một lần mỗi phút.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN "program" VARCHAR(16),
ADD COLUMN "discountPct" DECIMAL(5,4),
ADD COLUMN "deliverySlot" VARCHAR(16),
ADD COLUMN "cardMessage" VARCHAR(800);

-- Giá trị hợp lệ chặn ở DB, không chỉ ở dịch vụ: chương trình lạ hay % ngoài (0, 0.15] không lọt vào bảng.
-- NOT VALID rồi VALIDATE riêng: bước thêm chỉ giữ khoá ngắn, bước kiểm dòng cũ (đều NULL) chỉ khoá SHARE UPDATE EXCLUSIVE, không chặn ghi.
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_program_check" CHECK ("program" IS NULL OR "program" IN ('food', 'flower')) NOT VALID;
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_discount_pct_check" CHECK ("discountPct" IS NULL OR ("discountPct" > 0 AND "discountPct" <= 0.15)) NOT VALID;
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_program_check";
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_discount_pct_check";
