-- Hàng đợi chủ đề bài Cẩm nang: 1 bảng mới và 2 enum mới. Không đổi bảng cũ; chỉ thêm khoá ngoại từ bảng mới tới articles.

-- CreateEnum
CREATE TYPE "ArticleIdeaStatus" AS ENUM ('IDEA', 'APPROVED', 'WRITING', 'DROPPED');

-- CreateEnum
CREATE TYPE "ArticleIdeaSource" AS ENUM ('ZERO_RESULT', 'POPULAR_SEARCH', 'LEGACY_BLOG', 'DRAFT_DOC', 'EDITORIAL', 'MANUAL');

-- CreateTable
CREATE TABLE "article_ideas" (
    "id" TEXT NOT NULL,
    "keyword" VARCHAR(100) NOT NULL,
    "dedupeKey" VARCHAR(120) NOT NULL,
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "cluster" VARCHAR(24) NOT NULL,
    "sources" "ArticleIdeaSource"[] DEFAULT ARRAY[]::"ArticleIdeaSource"[],
    "productIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "ArticleIdeaStatus" NOT NULL DEFAULT 'IDEA',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "searchCount" INTEGER NOT NULL DEFAULT 0,
    "searchedAt" TIMESTAMP(3),
    "articleId" TEXT,
    "createdById" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "article_ideas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "article_ideas_dedupeKey_key" ON "article_ideas"("dedupeKey");

-- CreateIndex
CREATE INDEX "article_ideas_status_pinned_searchCount_idx" ON "article_ideas"("status", "pinned", "searchCount");

-- CreateIndex
CREATE INDEX "article_ideas_articleId_idx" ON "article_ideas"("articleId");

-- AddForeignKey
ALTER TABLE "article_ideas" ADD CONSTRAINT "article_ideas_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "articles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
