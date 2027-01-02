ALTER TABLE "orders" ADD COLUMN "isTest" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "order_test_grants" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "grantedBy" TEXT NOT NULL,
    "note" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_test_grants_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "order_test_grants_phone_revokedAt_idx" ON "order_test_grants"("phone", "revokedAt");
