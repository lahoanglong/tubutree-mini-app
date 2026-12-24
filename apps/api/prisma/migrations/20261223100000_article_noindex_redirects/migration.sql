SET LOCAL lock_timeout = '5s';
-- Gộp bài, ẩn bài khỏi Google và chuyển hướng slug cũ của Cẩm nang: CHỈ thêm một cột cho phép NULL (mặc định hằng, không viết lại bảng) và một bảng mới rỗng.
-- Image cũ không đọc, không ghi hai thứ này. lock_timeout 5 giây để migration hỏng sớm (chạy lại được) thay vì xếp hàng rồi chặn đọc/ghi "articles".
-- Rollback: xoá bảng article_redirects rồi xoá cột articles.noindex.

-- AlterTable
ALTER TABLE "articles" ADD COLUMN "noindex" BOOLEAN DEFAULT false;

-- CreateTable
CREATE TABLE "article_redirects" (
    "id" TEXT NOT NULL,
    "fromSlug" VARCHAR(120) NOT NULL,
    "articleId" TEXT NOT NULL,
    "ownerId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "article_redirects_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "article_redirects_fromSlug_key" ON "article_redirects"("fromSlug");

-- CreateIndex
CREATE INDEX "article_redirects_articleId_idx" ON "article_redirects"("articleId");

-- CreateIndex
CREATE INDEX "article_redirects_ownerId_idx" ON "article_redirects"("ownerId");

-- AddForeignKey
ALTER TABLE "article_redirects" ADD CONSTRAINT "article_redirects_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
