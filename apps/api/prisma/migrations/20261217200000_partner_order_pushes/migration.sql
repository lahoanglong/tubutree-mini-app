SET LOCAL lock_timeout = '5s';
-- Bảng partner_order_pushes mới: trạng thái bền của việc đẩy/huỷ đơn Chợ Deli sang ERP (cờ PARTNER_B2C_ORDER_WEBHOOK_ENABLED tắt). Không khoá ngoại, không đụng orders.
-- Image cũ không đọc, không ghi. Rollback: DROP TABLE "partner_order_pushes";
CREATE TABLE "partner_order_pushes" (
    "orderCode" TEXT NOT NULL,
    "pushState" VARCHAR(12) NOT NULL DEFAULT 'UNKNOWN',
    "pushAttempts" INTEGER NOT NULL DEFAULT 0,
    "pushInFlightUntil" TIMESTAMP(3),
    "pushConfirmedAt" TIMESTAMP(3),
    "cancelRequestedAt" TIMESTAMP(3),
    "cancelConfirmedAt" TIMESTAMP(3),
    "cancelResult" VARCHAR(20),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "partner_order_pushes_pkey" PRIMARY KEY ("orderCode")
);
