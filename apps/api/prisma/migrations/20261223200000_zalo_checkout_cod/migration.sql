SET LOCAL lock_timeout = '5s';
-- Đơn COD trong Mini App xác nhận qua Checkout SDK của Zalo. Chỉ thêm: hai cột NULL trên payment_attempts và hai bảng mới, không đụng dòng cũ.
ALTER TABLE "payment_attempts" ADD COLUMN "codConfirmedAt" TIMESTAMP(3),
ADD COLUMN "codReportCode" INTEGER;

-- payment_attempts là bảng nhỏ (mỗi lần bấm trả qua cổng một dòng) nên dựng chỉ mục ngay trong giao dịch.
CREATE INDEX "payment_attempts_codReportCode_codConfirmedAt_idx" ON "payment_attempts"("codReportCode", "codConfirmedAt");

CREATE TABLE "zalo_checkout_notifies" (
    "id" TEXT NOT NULL,
    "gatewayOrderId" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "outcome" TEXT,
    "lastError" TEXT,

    CONSTRAINT "zalo_checkout_notifies_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "zalo_checkout_notifies_gatewayOrderId_key" ON "zalo_checkout_notifies"("gatewayOrderId");
CREATE INDEX "zalo_checkout_notifies_resolvedAt_nextAttemptAt_idx" ON "zalo_checkout_notifies"("resolvedAt", "nextAttemptAt");

CREATE TABLE "zalo_order_status_reports" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "gatewayOrderId" TEXT NOT NULL,
    "resultCode" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "zalo_order_status_reports_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "zalo_order_status_reports_gatewayOrderId_resultCode_key" ON "zalo_order_status_reports"("gatewayOrderId", "resultCode");
CREATE INDEX "zalo_order_status_reports_status_nextAttemptAt_idx" ON "zalo_order_status_reports"("status", "nextAttemptAt");
CREATE INDEX "zalo_order_status_reports_attemptId_idx" ON "zalo_order_status_reports"("attemptId");
ALTER TABLE "zalo_order_status_reports" ADD CONSTRAINT "zalo_order_status_reports_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "payment_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
