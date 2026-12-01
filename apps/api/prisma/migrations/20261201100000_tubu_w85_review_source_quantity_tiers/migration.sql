-- W85: đánh giá nhập từ gian hàng chính hãng của Tubu Tree trên sàn (không có khách, không có đơn trong hệ thống) và bậc "Mua nhiều giảm sâu"
-- của sản phẩm.
--
-- Khoá bảng: mọi câu dưới đây chạy trong một transaction. ADD COLUMN NULL/DEFAULT hằng và DROP NOT NULL chỉ đổi metadata (ACCESS EXCLUSIVE
-- chốc lát, không viết lại bảng). Các CREATE INDEX (không CONCURRENTLY) giữ SHARE lock trên "reviews" lúc dựng: chặn ghi đánh giá, đọc vẫn
-- chạy. Bảng đánh giá nhỏ (vài trăm dòng) nên tính bằng mili giây, như migration r8. "products" chỉ thêm một cột JSONB NULL.
--
-- Quay lại bằng image cũ: an toàn tới khi admin nhập đánh giá từ sàn đầu tiên. Sau đó image cũ đọc đánh giá có userId NULL ở danh sách
-- công khai và lỗi, nên phải ẩn chúng trước (UPDATE "reviews" SET "isVisible" = false WHERE "source" <> 'APP') rồi mới quay lại.

-- CreateEnum
CREATE TYPE "ReviewSource" AS ENUM ('APP', 'SHOPEE', 'LAZADA', 'TIKTOK', 'TIKI');

-- AlterTable
ALTER TABLE "products" ADD COLUMN "quantityTiers" JSONB;

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN "externalAuthorName" TEXT,
ADD COLUMN "externalReviewId" TEXT,
ADD COLUMN "externalReviewedAt" TIMESTAMP(3),
ADD COLUMN "source" "ReviewSource" NOT NULL DEFAULT 'APP',
ADD COLUMN "sourceShopName" TEXT,
ADD COLUMN "variantLabel" TEXT,
ALTER COLUMN "userId" DROP NOT NULL,
ALTER COLUMN "orderId" DROP NOT NULL;

-- Đánh giá trong app vẫn một đánh giá cho mỗi lần mua (khách, sản phẩm, đơn). Khoá unique thường để lọt mọi dòng có NULL, nên thay bằng
-- khoá MỘT PHẦN cùng tên (runbook mục 7 kiểm theo tên này). Bỏ và dựng lại trong cùng transaction: không có lúc nào bảng đứng không có ràng
-- buộc. Prisma không khai được chỉ mục một phần nên khoá này chỉ nằm ở đây; schema.prisma giữ @@index thường trên cùng ba cột. Đánh giá
-- nhập từ sàn (userId và orderId NULL) không chạm khoá này, khoá trùng của chúng là "externalReviewId".
DROP INDEX "reviews_userId_productId_orderId_key";
CREATE UNIQUE INDEX "reviews_userId_productId_orderId_key" ON "reviews"("userId", "productId", "orderId")
  WHERE "userId" IS NOT NULL AND "orderId" IS NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "reviews_externalReviewId_key" ON "reviews"("externalReviewId");

-- CreateIndex
CREATE INDEX "reviews_userId_productId_orderId_idx" ON "reviews"("userId", "productId", "orderId");

-- CreateIndex
CREATE INDEX "reviews_productId_isVisible_source_createdAt_idx" ON "reviews"("productId", "isVisible", "source", "createdAt" DESC);
