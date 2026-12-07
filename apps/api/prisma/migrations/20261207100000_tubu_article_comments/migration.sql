SET LOCAL lock_timeout = '5s';
-- Bình luận bài Cẩm nang (cờ articles.comments_enabled, mặc định TẮT): CHỈ tạo kiểu enum + 3 bảng mới + chỉ mục + khoá ngoại. Không đụng bảng cũ, không đổi dữ liệu.
-- Thêm khoá ngoại giữ khoá SHARE ROW EXCLUSIVE trên "users" và "articles" trong tích tắc (bảng mới rỗng, không phải quét kiểm): lock_timeout 5 giây để migration hỏng sớm
-- (chạy lại được) thay vì xếp hàng sau một transaction dài rồi chặn mọi ghi vào "users". Image cũ không đọc, không ghi 3 bảng này.
-- Rollback (khi chưa có dữ liệu thật): xoá 3 bảng article_comment_reports, article_comment_likes, article_comments rồi xoá kiểu ArticleCommentStatus.

-- CreateEnum
CREATE TYPE "ArticleCommentStatus" AS ENUM ('PUBLISHED', 'PENDING', 'HIDDEN', 'REMOVED');

-- CreateTable
CREATE TABLE "article_comments" (
    "id" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "parentId" TEXT,
    "body" VARCHAR(1000) NOT NULL,
    "status" "ArticleCommentStatus" NOT NULL DEFAULT 'PUBLISHED',
    "isPinned" BOOLEAN NOT NULL DEFAULT false,
    "likeCount" INTEGER NOT NULL DEFAULT 0,
    "reportCount" INTEGER NOT NULL DEFAULT 0,
    "heldReason" VARCHAR(24),
    "moderatedById" TEXT,
    "moderatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "article_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "article_comment_likes" (
    "id" TEXT NOT NULL,
    "commentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "article_comment_likes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "article_comment_reports" (
    "id" TEXT NOT NULL,
    "commentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" VARCHAR(24) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "article_comment_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "article_comments_articleId_status_createdAt_idx" ON "article_comments"("articleId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "article_comments_articleId_status_isPinned_likeCount_idx" ON "article_comments"("articleId", "status", "isPinned", "likeCount");

-- CreateIndex
CREATE INDEX "article_comments_parentId_idx" ON "article_comments"("parentId");

-- CreateIndex
CREATE INDEX "article_comments_userId_createdAt_idx" ON "article_comments"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "article_comment_likes_userId_createdAt_idx" ON "article_comment_likes"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "article_comment_likes_commentId_userId_key" ON "article_comment_likes"("commentId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "article_comment_reports_commentId_userId_key" ON "article_comment_reports"("commentId", "userId");

-- CreateIndex
CREATE INDEX "article_comment_reports_userId_idx" ON "article_comment_reports"("userId");

-- AddForeignKey
ALTER TABLE "article_comments" ADD CONSTRAINT "article_comments_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_comments" ADD CONSTRAINT "article_comments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_comments" ADD CONSTRAINT "article_comments_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "article_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_comment_likes" ADD CONSTRAINT "article_comment_likes_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "article_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_comment_likes" ADD CONSTRAINT "article_comment_likes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_comment_reports" ADD CONSTRAINT "article_comment_reports_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "article_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_comment_reports" ADD CONSTRAINT "article_comment_reports_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

