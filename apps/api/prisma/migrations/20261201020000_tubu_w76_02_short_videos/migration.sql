SET LOCAL lock_timeout = '5s';
-- Cẩm nang đợt 2: kho video ngắn, sự kiện chạm nội dung, nguồn nội dung của đơn.
-- Chỉ thêm kiểu/bảng/cột mới; không đụng dữ liệu cũ. Hai cột mới của `orders` là NULL không mặc định (chỉ sửa catalog, không viết lại bảng) nhưng
-- vẫn cần khoá ACCESS EXCLUSIVE trên `orders` trong tích tắc: lock_timeout 5 giây để migration hỏng sớm (chạy lại được) thay vì xếp hàng làm treo checkout.
-- Chỉ mục trên hai cột đó dựng ở migration kế (20261201020100_tubu_w76_02_orders_content_source_index, CONCURRENTLY) nên không chặn ghi `orders`.

-- CreateEnum
CREATE TYPE "ShortVideoStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ContentEventKind" AS ENUM ('ARTICLE_VIEW', 'VIDEO_VIEW_3S', 'VIDEO_COMPLETE', 'PRODUCT_TAP', 'ADD_TO_CART');

-- CreateEnum
CREATE TYPE "ContentType" AS ENUM ('ARTICLE', 'VIDEO');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN "contentSourceType" "ContentType",
ADD COLUMN "contentSourceId" TEXT;

-- CreateTable
CREATE TABLE "short_videos" (
    "id" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mp4Url" TEXT NOT NULL,
    "posterUrl" TEXT NOT NULL,
    "durationSec" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL DEFAULT '',
    "caption" VARCHAR(300) NOT NULL DEFAULT '',
    "topicId" TEXT,
    "articleId" TEXT,
    "productIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "youtubeId" VARCHAR(20),
    "status" "ShortVideoStatus" NOT NULL DEFAULT 'DRAFT',
    "scheduledAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "warnAck" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "short_videos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_events" (
    "id" TEXT NOT NULL,
    "kind" "ContentEventKind" NOT NULL,
    "contentType" "ContentType" NOT NULL,
    "contentId" TEXT NOT NULL,
    "productId" TEXT,
    "userId" TEXT,
    "sessionId" VARCHAR(64) NOT NULL,
    "platform" VARCHAR(10) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "short_videos_storageKey_key" ON "short_videos"("storageKey");

-- CreateIndex
CREATE UNIQUE INDEX "short_videos_youtubeId_key" ON "short_videos"("youtubeId");

-- CreateIndex
CREATE INDEX "short_videos_status_scheduledAt_idx" ON "short_videos"("status", "scheduledAt");

-- CreateIndex
CREATE INDEX "content_events_contentType_contentId_createdAt_idx" ON "content_events"("contentType", "contentId", "createdAt");

-- CreateIndex
CREATE INDEX "content_events_createdAt_idx" ON "content_events"("createdAt");

-- AddForeignKey
ALTER TABLE "short_videos" ADD CONSTRAINT "short_videos_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "article_topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "short_videos" ADD CONSTRAINT "short_videos_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "articles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
