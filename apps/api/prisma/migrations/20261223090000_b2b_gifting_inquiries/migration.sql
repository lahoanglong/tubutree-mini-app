SET LOCAL lock_timeout = '5s';

-- Quà tặng doanh nghiệp: yêu cầu báo giá (tên công ty, SĐT, số phần quà) kèm mức chiết khấu theo bảng bậc lúc gửi.
-- Chỉ THÊM bảng mới, cờ (TẮT), bảng bậc và mẫu báo admin; không đụng bảng nào có sẵn ngoài khoá ngoại tới "users".
CREATE TABLE "b2b_inquiries" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "kind" TEXT,
    "discountPct" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "source" TEXT NOT NULL,
    "userId" TEXT,
    "handledById" TEXT,
    "handledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "b2b_inquiries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "b2b_inquiries_clientKey_key" ON "b2b_inquiries"("clientKey");
CREATE INDEX "b2b_inquiries_status_createdAt_idx" ON "b2b_inquiries"("status", "createdAt");
CREATE INDEX "b2b_inquiries_phone_createdAt_idx" ON "b2b_inquiries"("phone", "createdAt");
CREATE INDEX "b2b_inquiries_createdAt_idx" ON "b2b_inquiries"("createdAt");
CREATE INDEX "b2b_inquiries_userId_idx" ON "b2b_inquiries"("userId");

ALTER TABLE "b2b_inquiries" ADD CONSTRAINT "b2b_inquiries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "b2b_inquiries" ADD CONSTRAINT "b2b_inquiries_status_chk" CHECK ("status" IN ('NEW', 'CONTACTED', 'WON', 'LOST'));
ALTER TABLE "b2b_inquiries" ADD CONSTRAINT "b2b_inquiries_kind_chk" CHECK ("kind" IS NULL OR "kind" IN ('green', 'tet', 'flower'));
ALTER TABLE "b2b_inquiries" ADD CONSTRAINT "b2b_inquiries_source_chk" CHECK ("source" IN ('miniapp', 'web'));
ALTER TABLE "b2b_inquiries" ADD CONSTRAINT "b2b_inquiries_quantity_chk" CHECK ("quantity" BETWEEN 10 AND 100000);
ALTER TABLE "b2b_inquiries" ADD CONSTRAINT "b2b_inquiries_discount_chk" CHECK ("discountPct" BETWEEN 0 AND 30);

INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('b2b.gifting_enabled', 'false'::jsonb, 'Trang Quà tặng doanh nghiệp (Mini App /corporate-gifts, web /qua-tang-doanh-nghiep): doanh nghiệp nhập tên công ty, SĐT, số phần quà, xem mức chiết khấu theo bảng bậc và gửi yêu cầu báo giá; ADMIN nhận thông báo và xử lý ở Quản trị › Quà doanh nghiệp. Tắt thì trang và lối vào ẩn, API từ chối yêu cầu mới.', 'b2b', NOW()),
  ('b2b.gifting_tiers', '[{"minQty":20,"discountPct":5},{"minQty":50,"discountPct":8},{"minQty":100,"discountPct":12},{"minQty":300,"discountPct":15}]'::jsonb, 'Bảng chiết khấu quà tặng doanh nghiệp theo số phần quà (1–5 bậc, minQty 10–100.000 tăng dần, discountPct 1–30 tăng dần). Bậc đầu là số phần ít nhất nhận báo giá.', 'b2b', NOW())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "notification_templates" ("id", "code", "channel", "bodyTemplate") VALUES
  ('nt-ops-b2b-inquiry', 'OPS_B2B_INQUIRY', 'INAPP', '🎁 Yêu cầu quà doanh nghiệp: {{company}}, {{quantity}} phần (giảm {{pct}}%), SĐT {{phone}}. Vào trang quản trị → Quà doanh nghiệp để gọi lại.')
ON CONFLICT DO NOTHING;
