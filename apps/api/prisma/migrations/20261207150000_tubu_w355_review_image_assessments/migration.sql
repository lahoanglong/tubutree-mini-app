SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "ReviewImageAiVerdict" AS ENUM ('SUITABLE', 'NEEDS_REVIEW', 'UNSUITABLE');

-- CreateEnum
CREATE TYPE "ReviewImageDecision" AS ENUM ('APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "review_image_assessments" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "imageKey" VARCHAR(500) NOT NULL,
    "aiVerdict" "ReviewImageAiVerdict",
    "aiReason" VARCHAR(300),
    "aiModel" VARCHAR(80),
    "assessedAt" TIMESTAMP(3),
    "decision" "ReviewImageDecision",
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_image_assessments_pkey" PRIMARY KEY ("id"),
    -- Ràng buộc viết tay (Prisma không khai được CHECK): quyết định của người luôn đi cùng người quyết và mốc quyết; dòng chưa quyết thì cả ba rỗng.
    CONSTRAINT "review_image_assessments_decision_chk" CHECK (
        ("decision" IS NULL) = ("decidedBy" IS NULL) AND ("decision" IS NULL) = ("decidedAt" IS NULL)
    ),
    -- Kết quả của AI đi cùng mốc chấm.
    CONSTRAINT "review_image_assessments_ai_chk" CHECK (("aiVerdict" IS NULL) = ("assessedAt" IS NULL))
);

-- CreateIndex
CREATE INDEX "review_image_assessments_decision_aiVerdict_idx" ON "review_image_assessments"("decision", "aiVerdict");

-- CreateIndex
CREATE UNIQUE INDEX "review_image_assessments_reviewId_imageKey_key" ON "review_image_assessments"("reviewId", "imageKey");

-- AddForeignKey
ALTER TABLE "review_image_assessments" ADD CONSTRAINT "review_image_assessments_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

