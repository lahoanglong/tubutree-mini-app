-- Outbox tin Zalo báo đơn mới và đơn khách tự huỷ cho người phụ trách: 1 bảng mới, rỗng, không khoá ngoại (không khoá bảng orders). Không đụng bảng cũ.

-- CreateTable
CREATE TABLE "staff_order_zalo_notices" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "lastHttpStatus" INTEGER,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_order_zalo_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_order_zalo_notices_orderId_kind_key" ON "staff_order_zalo_notices"("orderId", "kind");

-- CreateIndex
CREATE INDEX "staff_order_zalo_notices_status_nextAttemptAt_idx" ON "staff_order_zalo_notices"("status", "nextAttemptAt");

-- PROD không chạy seed: thiếu hai dòng này thì màn quản trị không có chỗ bật cờ và khai người nhận.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('mss.staff_order_zalo_enabled', 'false'::jsonb, 'Báo đơn mới và đơn khách tự huỷ qua Zalo cho người phụ trách (MSS nhắn, POST /staff-events). Cần khai mss.staff_order_zalo_recipient và MSS đã mở endpoint. Tin chỉ có mã đơn, tổng tiền, cách trả, đường dẫn quản trị. Tắt thì không gửi gì, tin trong app vẫn như cũ.', 'mss', NOW()),
  ('mss.staff_order_zalo_recipient', '""'::jsonb, 'Nơi nhận tin Zalo báo đơn mới: mã nhóm Zalo (15 tới 25 chữ số) hoặc số di động của một người (0xxxxxxxxx). Để trống thì không gửi.', 'mss', NOW())
ON CONFLICT ("key") DO NOTHING;
