-- Link "Gửi giỏ này" (cờ cart.share_enabled, mặc định TẮT). Chỉ thêm: hai bảng mới rỗng, không khoá ngoại, và một dòng cấu hình. Ảnh cũ không
-- đọc, không ghi ba thứ này. Không có cột nào về người gửi: `dedupeKey` là HMAC theo máy, ngày và nội dung giỏ.
SET LOCAL lock_timeout = '5s';

CREATE TABLE "cart_shares" (
    "code" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cart_shares_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "cart_share_counters" (
    "key" TEXT NOT NULL,
    "dayKey" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "cart_share_counters_pkey" PRIMARY KEY ("key","dayKey")
);

CREATE UNIQUE INDEX "cart_shares_dedupeKey_key" ON "cart_shares"("dedupeKey");

CREATE INDEX "cart_shares_expiresAt_idx" ON "cart_shares"("expiresAt");

CREATE INDEX "cart_share_counters_dayKey_idx" ON "cart_share_counters"("dayKey");

INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('cart.share_enabled', 'false'::jsonb, 'Nút "Gửi giỏ này" ở giỏ hàng (web và Mini App) tạo link tubutree.com/gio/<mã> để gửi qua Zalo; người nhận xem món, giá hôm nay và đưa vào giỏ của mình. Link không mang tên, số, địa chỉ hay mã giảm giá của người gửi, tự xoá sau 14 ngày. Tắt thì ẩn nút và link đã gửi không mở được.', 'cart', NOW())
ON CONFLICT ("key") DO NOTHING;
