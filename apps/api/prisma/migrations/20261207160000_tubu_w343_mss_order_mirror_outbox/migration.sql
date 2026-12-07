SET LOCAL lock_timeout = '5s';
-- Khoá ngoại tới "orders" giữ SHARE ROW EXCLUSIVE trên bảng đơn; lock_timeout để migration hỏng sớm (chạy lại được) thay vì xếp hàng làm treo checkout.
-- TB-48 (W343): outbox phản chiếu đơn Tubu sang MSS. Chỉ CREATE + một hàng cờ (mặc định TẮT).
-- CreateTable
CREATE TABLE "mss_order_mirror_outbox" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderCode" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMP(3),
    "sentSequence" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMP(3),
    "lastHttpStatus" INTEGER,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mss_order_mirror_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mss_order_mirror_outbox_orderId_key" ON "mss_order_mirror_outbox"("orderId");

-- CreateIndex
CREATE INDEX "mss_order_mirror_outbox_status_nextAttemptAt_idx" ON "mss_order_mirror_outbox"("status", "nextAttemptAt");

-- AddForeignKey
ALTER TABLE "mss_order_mirror_outbox" ADD CONSTRAINT "mss_order_mirror_outbox_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mss_order_mirror_outbox" ADD CONSTRAINT "mss_order_mirror_outbox_status_check" CHECK ("status" IN ('PENDING','SENDING','SENT','DEAD','SKIPPED'));

INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('mss.order_mirror_enabled', 'false'::jsonb, 'Phản chiếu đơn Tubu sang MSS để nhân viên xem cạnh đơn khác (PUT /orders/{mã}/mirror, hợp đồng orders-console v1): mỗi lần đơn được đặt/đổi trạng thái/nhận tiền, Tubu ghi một dòng vào mss_order_mirror_outbox SAU khi giao dịch commit rồi gửi bản sao chỉ-xem (mã đơn, trạng thái, số tiền, món, SĐT và tên người mua, địa chỉ giao) sang MSS. Không gửi ghi chú của khách. Cần MSS đã bật ORDERS_MIRROR_ENABLED. Tắt thì không có dòng mới và không gửi gì; dòng đã có được giữ nguyên.', 'mss', NOW())
ON CONFLICT ("key") DO NOTHING;
