SET LOCAL lock_timeout = '5s';
-- R52: yêu cầu tích điểm bằng ảnh đơn cho đơn sàn chưa nối Pancake. Chỉ thêm 1 enum + 1 bảng mới + index; không đổi bảng cũ, không đổi dữ liệu.
-- Rollback: DROP INDEX IF EXISTS "points_transactions_external_photo_key"; DROP TABLE IF EXISTS "external_photo_claims"; DROP TYPE IF EXISTS "ExternalPhotoClaimState";
DO $$ BEGIN
  CREATE TYPE "ExternalPhotoClaimState" AS ENUM ('REVIEW', 'HELD', 'CREDITED', 'VOIDED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "external_photo_claims" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "userId" TEXT,
    "phone" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "photos" TEXT[],
    "state" "ExternalPhotoClaimState" NOT NULL DEFAULT 'REVIEW',
    "orderValue" INTEGER,
    "points" INTEGER,
    "pointsTxId" TEXT,
    "voidCode" TEXT,
    "voidReason" TEXT,
    "staffNote" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "creditedAt" TIMESTAMP(3),
    "dayKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "external_photo_claims_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "external_photo_claims_state_createdAt_idx" ON "external_photo_claims"("state", "createdAt");
CREATE INDEX IF NOT EXISTS "external_photo_claims_phone_idx" ON "external_photo_claims"("phone");
CREATE INDEX IF NOT EXISTS "external_photo_claims_subject_dayKey_idx" ON "external_photo_claims"("subject", "dayKey");
CREATE INDEX IF NOT EXISTS "external_photo_claims_userId_idx" ON "external_photo_claims"("userId");
-- Mỗi mã chỉ một yêu cầu còn hiệu lực (chờ duyệt, đang giữ điểm hoặc đã cộng); bị từ chối thì khách gửi lại được.
CREATE UNIQUE INDEX IF NOT EXISTS "external_photo_claims_code_open_key" ON "external_photo_claims"("code") WHERE "state" <> 'VOIDED';
-- Một dòng sổ điểm cho mỗi yêu cầu ảnh.
CREATE UNIQUE INDEX IF NOT EXISTS "points_transactions_external_photo_key" ON "points_transactions"("refId") WHERE "refType" = 'EXTERNAL_PHOTO';
