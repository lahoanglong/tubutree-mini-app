-- Địa điểm biên tập cho bài Cẩm nang: CHỈ tạo bảng mới "places" + chỉ mục và thêm dòng cờ TẮT. Không đụng bảng cũ, không đổi dữ liệu.
-- Bảng chỉ chứa chữ Tubu tự viết, tự kiểm; không có cột cho điểm sao hay lời đánh giá của Google.

-- CreateTable
CREATE TABLE "places" (
    "id" TEXT NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "area" VARCHAR(120) NOT NULL,
    "kind" VARCHAR(60) NOT NULL,
    "googlePlaceId" VARCHAR(255),
    "note" VARCHAR(600) NOT NULL,
    "photoUrl" VARCHAR(2000),
    "openingHours" VARCHAR(160),
    "checkedById" TEXT,
    "checkedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "places_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "places_slug_key" ON "places"("slug");

-- CreateIndex
CREATE INDEX "places_deletedAt_expiresAt_idx" ON "places"("deletedAt", "expiresAt");

-- CreateIndex
CREATE INDEX "places_deletedAt_updatedAt_idx" ON "places"("deletedAt", "updatedAt");

-- Cờ mặc định TẮT. Chỉ thêm dòng khi chưa có, không đổi giá trị admin đã đặt.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('articles.places_enabled', 'false'::jsonb, 'Địa điểm trong bài Cẩm nang: thẻ {{place:slug}} hiện tên, ghi chú, giờ mở cửa Tubu tự kiểm và nút mở Google Maps. Không có điểm sao hay đánh giá của Google. Tắt thì thẻ bị bỏ khỏi bài và bảng Địa điểm ở quản trị ẩn.', 'articles', NOW())
ON CONFLICT ("key") DO NOTHING;
