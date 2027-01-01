-- CreateTable
CREATE TABLE "review_ai_summaries" (
    "productId" TEXT NOT NULL,
    "points" JSONB NOT NULL,
    "readIds" TEXT[],
    "textCount" INTEGER NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_ai_summaries_pkey" PRIMARY KEY ("productId")
);

-- CreateTable
CREATE TABLE "review_ai_summary_runs" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "costMicroUsd" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_ai_summary_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "review_ai_summary_runs_createdAt_idx" ON "review_ai_summary_runs"("createdAt");

-- PROD không chạy seed nên thiếu hai dòng này thì màn quản trị không có chỗ bật.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('reviews.ai_summary_enabled', 'false'::jsonb, 'Tóm tắt đánh giá bằng AI ở đầu mục Đánh giá: 2 đến 4 ý khách khen, chê, cho món có từ 10 đánh giá có chữ. Soạn sẵn mỗi giờ, tính lại khi có thêm 5 đánh giá hoặc có đánh giá bị ẩn; tốn tiền gọi AI theo trần reviews.ai_summary_daily_budget_usd. Tắt thì không gọi AI và không hiện khối.', 'reviews', NOW()),
  ('reviews.ai_summary_daily_budget_usd', '1'::jsonb, 'Trần tiền AI mỗi ngày (USD, giờ Việt Nam) cho tóm tắt đánh giá. 0 là không gọi.', 'reviews', NOW())
ON CONFLICT ("key") DO NOTHING;
