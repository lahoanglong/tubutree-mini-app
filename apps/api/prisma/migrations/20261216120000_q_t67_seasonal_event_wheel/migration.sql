-- Vòng Quay Mùa Lễ (Q-T67). Chỉ thêm enum, bảng và chỉ mục của bảng mới: image cũ không đọc tới, quay lại image cũ an toàn.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "SeasonalPrizeType" AS ENUM ('PHYSICAL_GIFT', 'VOUCHER', 'POINTS', 'EXTRA_SPIN');

-- CreateEnum
CREATE TYPE "SeasonalGiftClaimStatus" AS ENUM ('AVAILABLE', 'IN_CART', 'REDEEMED', 'EXPIRED', 'CANCELLED');

-- CreateTable
CREATE TABLE "seasonal_events" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "themeKey" TEXT NOT NULL DEFAULT 'custom',
    "bannerImage" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "freeshipThresholdVnd" INTEGER NOT NULL DEFAULT 199000,
    "giftClaimExpireDays" INTEGER NOT NULL DEFAULT 7,
    "maxPhysicalGiftsPerUser" INTEGER NOT NULL DEFAULT 1,
    "configJson" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seasonal_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seasonal_event_prizes" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" "SeasonalPrizeType" NOT NULL,
    "variationId" TEXT,
    "couponId" TEXT,
    "pointsAmount" INTEGER,
    "weight" INTEGER NOT NULL DEFAULT 0,
    "totalQuota" INTEGER,
    "claimedCount" INTEGER NOT NULL DEFAULT 0,
    "isMilestoneReward" BOOLEAN NOT NULL DEFAULT false,
    "milestoneAt" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "seasonal_event_prizes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seasonal_event_missions" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT,
    "targetCount" INTEGER NOT NULL DEFAULT 1,
    "ticketsReward" INTEGER NOT NULL DEFAULT 1,
    "maxCompletions" INTEGER NOT NULL DEFAULT 1,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "seasonal_event_missions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seasonal_event_ticket_ledger" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seasonal_event_ticket_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seasonal_event_spins" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "prizeId" TEXT NOT NULL,
    "prizeLabel" TEXT NOT NULL,
    "prizeType" "SeasonalPrizeType" NOT NULL,
    "milestoneAt" INTEGER,
    "requestKey" TEXT NOT NULL,
    "couponCode" TEXT,
    "pointsAmount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seasonal_event_spins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seasonal_event_gift_claims" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "spinId" TEXT NOT NULL,
    "prizeId" TEXT NOT NULL,
    "variationId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "status" "SeasonalGiftClaimStatus" NOT NULL DEFAULT 'AVAILABLE',
    "phoneHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seasonal_event_gift_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "seasonal_events_slug_key" ON "seasonal_events"("slug");

-- CreateIndex
CREATE INDEX "seasonal_events_isActive_startsAt_endsAt_idx" ON "seasonal_events"("isActive", "startsAt", "endsAt");

-- CreateIndex
CREATE INDEX "seasonal_event_prizes_eventId_sortOrder_idx" ON "seasonal_event_prizes"("eventId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "seasonal_event_missions_eventId_code_key" ON "seasonal_event_missions"("eventId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "seasonal_event_ticket_ledger_idempotencyKey_key" ON "seasonal_event_ticket_ledger"("idempotencyKey");

-- CreateIndex
CREATE INDEX "seasonal_event_ticket_ledger_eventId_userId_idx" ON "seasonal_event_ticket_ledger"("eventId", "userId");

-- CreateIndex
CREATE INDEX "seasonal_event_ticket_ledger_userId_idx" ON "seasonal_event_ticket_ledger"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "seasonal_event_spins_requestKey_key" ON "seasonal_event_spins"("requestKey");

-- CreateIndex
CREATE INDEX "seasonal_event_spins_userId_idx" ON "seasonal_event_spins"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "seasonal_event_spins_eventId_userId_milestoneAt_key" ON "seasonal_event_spins"("eventId", "userId", "milestoneAt");

-- CreateIndex
CREATE UNIQUE INDEX "seasonal_event_gift_claims_spinId_key" ON "seasonal_event_gift_claims"("spinId");

-- CreateIndex
CREATE INDEX "seasonal_event_gift_claims_userId_status_idx" ON "seasonal_event_gift_claims"("userId", "status");

-- CreateIndex
CREATE INDEX "seasonal_event_gift_claims_eventId_phoneHash_idx" ON "seasonal_event_gift_claims"("eventId", "phoneHash");

-- CreateIndex
CREATE INDEX "seasonal_event_gift_claims_orderId_idx" ON "seasonal_event_gift_claims"("orderId");

-- AddForeignKey
ALTER TABLE "seasonal_event_prizes" ADD CONSTRAINT "seasonal_event_prizes_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "seasonal_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seasonal_event_missions" ADD CONSTRAINT "seasonal_event_missions_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "seasonal_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

