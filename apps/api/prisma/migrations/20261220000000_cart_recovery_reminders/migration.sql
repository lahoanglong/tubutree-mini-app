-- Nhắc giỏ bỏ quên chế độ an toàn: bảng hàng đợi mới (cờ remarketing.cart_recovery_safe_enabled tắt mặc định, image cũ không đọc/ghi) và chỉ mục
-- carts.updatedAt cho truy vấn tìm giỏ theo khung giờ (bảng carts một dòng mỗi khách, nhỏ). Không backfill.
SET LOCAL lock_timeout = '5s';

CREATE TYPE "CartRecoveryStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'CANCELLED', 'FAILED');

CREATE TABLE "cart_recovery_reminders" (
    "id" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "abandonedAt" TIMESTAMP(3) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "status" "CartRecoveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "claimedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cart_recovery_reminders_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cart_recovery_reminders_cartId_abandonedAt_key" ON "cart_recovery_reminders"("cartId", "abandonedAt");
CREATE INDEX "cart_recovery_reminders_status_dueAt_idx" ON "cart_recovery_reminders"("status", "dueAt");
CREATE INDEX "cart_recovery_reminders_cartId_createdAt_idx" ON "cart_recovery_reminders"("cartId", "createdAt");
CREATE INDEX "carts_updatedAt_idx" ON "carts"("updatedAt");

ALTER TABLE "cart_recovery_reminders" ADD CONSTRAINT "cart_recovery_reminders_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
