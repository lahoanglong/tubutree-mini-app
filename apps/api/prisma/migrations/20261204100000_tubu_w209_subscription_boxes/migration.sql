-- W209: hộp định kỳ nhiều món. Mở rộng không phá: bảng mới + cột nullable, không backfill (mọi gói cũ boxId = NULL, chạy như trước).
CREATE TABLE IF NOT EXISTS "subscription_boxes" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subscription_boxes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "subscription_boxes_userId_idx" ON "subscription_boxes"("userId");
DO $$ BEGIN
  ALTER TABLE "subscription_boxes" ADD CONSTRAINT "subscription_boxes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "boxId" TEXT;
CREATE INDEX IF NOT EXISTS "subscriptions_boxId_idx" ON "subscriptions"("boxId");
DO $$ BEGIN
  ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_boxId_fkey" FOREIGN KEY ("boxId") REFERENCES "subscription_boxes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
