-- AlterTable
ALTER TABLE "reviews" ADD COLUMN     "helpfulCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "shopReplyAt" TIMESTAMP(3),
ADD COLUMN     "shopReplyById" TEXT,
ADD COLUMN     "shopReplyText" TEXT;

-- CreateTable
CREATE TABLE "review_helpful" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_helpful_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "review_helpful_userId_idx" ON "review_helpful"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "review_helpful_reviewId_userId_key" ON "review_helpful"("reviewId", "userId");

-- CreateIndex
CREATE INDEX "reviews_productId_isVisible_helpfulCount_createdAt_idx" ON "reviews"("productId", "isVisible", "helpfulCount" DESC, "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "review_helpful" ADD CONSTRAINT "review_helpful_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_helpful" ADD CONSTRAINT "review_helpful_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Ràng buộc viết tay (Prisma không khai được CHECK).
-- Câu trả lời và mốc ghi luôn đi cùng nhau; không rỗng; tối đa 1.000 ký tự (service cắt/kiểm trước, DB là chốt cuối).
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_shop_reply_chk"
  CHECK (("shopReplyText" IS NULL) = ("shopReplyAt" IS NULL)
         AND ("shopReplyText" IS NULL OR (char_length(btrim("shopReplyText")) >= 1 AND char_length("shopReplyText") <= 1000)));
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_helpful_count_chk" CHECK ("helpfulCount" >= 0);
