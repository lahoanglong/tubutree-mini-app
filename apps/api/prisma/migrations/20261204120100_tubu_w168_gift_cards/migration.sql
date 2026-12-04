-- CreateEnum
CREATE TYPE "GiftCardStatus" AS ENUM ('PENDING_PAYMENT', 'ACTIVE', 'EXHAUSTED', 'EXPIRED', 'VOID');

-- CreateEnum
CREATE TYPE "GiftCardTxType" AS ENUM ('ISSUE', 'REDEEM', 'REFUND', 'EXPIRE', 'VOID', 'ADJUST');

-- CreateTable
CREATE TABLE "gift_cards" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "codeLast4" TEXT NOT NULL,
    "initialAmount" INTEGER NOT NULL,
    "balance" INTEGER NOT NULL,
    "status" "GiftCardStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "purchaserId" TEXT NOT NULL,
    "purchaseRef" TEXT,
    "recipientId" TEXT,
    "recipientName" TEXT,
    "message" TEXT,
    "issuedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "gift_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gift_card_transactions" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "type" "GiftCardTxType" NOT NULL,
    "refType" TEXT,
    "refId" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gift_card_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_gift_card_uses" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "refundedAmount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_gift_card_uses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gift_cards_codeHash_key" ON "gift_cards"("codeHash");

-- CreateIndex
CREATE UNIQUE INDEX "gift_cards_purchaseRef_key" ON "gift_cards"("purchaseRef");

-- CreateIndex
CREATE INDEX "gift_cards_purchaserId_createdAt_idx" ON "gift_cards"("purchaserId", "createdAt");

-- CreateIndex
CREATE INDEX "gift_cards_recipientId_idx" ON "gift_cards"("recipientId");

-- CreateIndex
CREATE INDEX "gift_cards_status_expiresAt_idx" ON "gift_cards"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "gift_card_transactions_cardId_createdAt_idx" ON "gift_card_transactions"("cardId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "gift_card_transactions_cardId_type_refId_key" ON "gift_card_transactions"("cardId", "type", "refId");

-- CreateIndex
CREATE INDEX "order_gift_card_uses_cardId_idx" ON "order_gift_card_uses"("cardId");

-- CreateIndex
CREATE UNIQUE INDEX "order_gift_card_uses_orderId_cardId_key" ON "order_gift_card_uses"("orderId", "cardId");

-- AddForeignKey
ALTER TABLE "gift_card_transactions" ADD CONSTRAINT "gift_card_transactions_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "gift_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_gift_card_uses" ADD CONSTRAINT "order_gift_card_uses_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "gift_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Ràng buộc viết tay (Prisma không biểu diễn CHECK; cùng cách các migration trước, ví dụ coupons_listed_claim_only_chk)
ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_initial_amount_chk" CHECK ("initialAmount" > 0 AND "initialAmount" <= 5000000);
ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_balance_chk" CHECK ("balance" >= 0 AND "balance" <= "initialAmount");
ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_active_has_dates_chk" CHECK ("status" <> 'ACTIVE' OR ("issuedAt" IS NOT NULL AND "expiresAt" IS NOT NULL));
ALTER TABLE "gift_card_transactions" ADD CONSTRAINT "gift_card_transactions_delta_chk" CHECK ("delta" <> 0 AND "balanceAfter" >= 0);
ALTER TABLE "order_gift_card_uses" ADD CONSTRAINT "order_gift_card_uses_amount_chk" CHECK ("amount" > 0 AND "refundedAmount" >= 0 AND "refundedAmount" <= "amount");
ALTER TABLE "gift_card_transactions" ADD CONSTRAINT "gift_card_transactions_refid_chk" CHECK ("type" = 'ADJUST' OR "refId" IS NOT NULL);
ALTER TABLE "gift_card_transactions" ADD CONSTRAINT "gift_card_transactions_sign_chk" CHECK (
  ("type" IN ('ISSUE', 'REFUND') AND "delta" > 0) OR ("type" IN ('REDEEM', 'EXPIRE', 'VOID') AND "delta" < 0) OR "type" = 'ADJUST'
);
ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_closed_zero_balance_chk" CHECK ("status" NOT IN ('EXHAUSTED', 'EXPIRED', 'VOID') OR "balance" = 0);
-- Mỗi phiếu chỉ phát hành / hết hạn / thu hồi một lần (khoá duy nhất ở trên không chặn được vì refId khác nhau)
CREATE UNIQUE INDEX "gift_card_transactions_once_per_card_idx" ON "gift_card_transactions"("cardId", "type") WHERE "type" IN ('ISSUE', 'EXPIRE', 'VOID');
