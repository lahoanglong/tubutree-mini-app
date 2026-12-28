-- Sổ lượt gọi AI của việc tự soạn bài Cẩm nang: 1 bảng mới, rỗng, không khoá ngoại. Không đụng bảng cũ.

-- CreateTable
CREATE TABLE "article_ai_runs" (
    "id" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "weekKey" VARCHAR(10) NOT NULL,
    "ideaId" TEXT,
    "articleId" TEXT,
    "status" VARCHAR(12) NOT NULL DEFAULT 'RUNNING',
    "costMicroUsd" INTEGER NOT NULL,
    "note" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "article_ai_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "article_ai_runs_createdAt_idx" ON "article_ai_runs"("createdAt");

-- CreateIndex
CREATE INDEX "article_ai_runs_weekKey_kind_idx" ON "article_ai_runs"("weekKey", "kind");

-- CreateIndex
CREATE INDEX "article_ai_runs_articleId_idx" ON "article_ai_runs"("articleId");
