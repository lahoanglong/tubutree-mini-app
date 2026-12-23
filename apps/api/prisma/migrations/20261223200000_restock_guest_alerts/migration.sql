-- Khách chưa đăng nhập để lại số điện thoại ở món hết hàng (cờ catalog.restock_guest_enabled, mặc định TẮT). Chỉ thêm: hai bảng mới rỗng và
-- một dòng cấu hình. Ảnh cũ không đọc, không ghi ba thứ này. Khoá ngoại tới "variations" giữ khoá rất ngắn vì bảng mới rỗng.
SET LOCAL lock_timeout = '5s';

CREATE TABLE "restock_guest_alerts" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "variationId" TEXT NOT NULL,
    "consentVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restockedAt" TIMESTAMP(3),

    CONSTRAINT "restock_guest_alerts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "restock_guest_counters" (
    "key" TEXT NOT NULL,
    "dayKey" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "restock_guest_counters_pkey" PRIMARY KEY ("key","dayKey")
);

CREATE UNIQUE INDEX "restock_guest_alerts_phone_variationId_key" ON "restock_guest_alerts"("phone", "variationId");

CREATE INDEX "restock_guest_alerts_variationId_id_idx" ON "restock_guest_alerts"("variationId", "id");

CREATE INDEX "restock_guest_alerts_createdAt_idx" ON "restock_guest_alerts"("createdAt");

CREATE INDEX "restock_guest_counters_dayKey_idx" ON "restock_guest_counters"("dayKey");

ALTER TABLE "restock_guest_alerts" ADD CONSTRAINT "restock_guest_alerts_variationId_fkey" FOREIGN KEY ("variationId") REFERENCES "variations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('catalog.restock_guest_enabled', 'false'::jsonb, 'Khách chưa đăng nhập trên web để lại số điện thoại ở món Tubu hết hàng (cần bật kèm catalog.restock_alert_enabled), kèm tối đa 3 món tương tự còn hàng. Chưa gửi tin nào tới số đã lưu. Số tự xoá sau 90 ngày kể cả khi tắt.', 'catalog', NOW())
ON CONFLICT ("key") DO NOTHING;
