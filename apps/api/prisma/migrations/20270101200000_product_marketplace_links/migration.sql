-- Link món trên sàn và số lần bấm sang sàn. Chỉ thêm bảng.
CREATE TABLE "product_marketplace_links" (
  "productId" TEXT NOT NULL,
  "platform" VARCHAR(16) NOT NULL,
  "url" VARCHAR(1000) NOT NULL,
  "shopName" VARCHAR(120) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "product_marketplace_links_pkey" PRIMARY KEY ("productId", "platform")
);

CREATE TABLE "product_marketplace_clicks" (
  "productId" TEXT NOT NULL,
  "platform" VARCHAR(16) NOT NULL,
  "day" DATE NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "product_marketplace_clicks_pkey" PRIMARY KEY ("productId", "platform", "day")
);

ALTER TABLE "product_marketplace_links" ADD CONSTRAINT "product_marketplace_links_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_marketplace_clicks" ADD CONSTRAINT "product_marketplace_clicks_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Có dòng sẵn thì mới sửa được ở tab Cấu hình. Chỉ thêm khi chưa có.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('checkout.tiktokshop_url_tubu', '""'::jsonb, 'Link gian TikTok Shop của Tubu Tree, dùng cho ngăn "Chọn nơi mua" khi món chưa có link riêng. Để trống thì ẩn dòng TikTok Shop.', 'checkout', NOW()),
  ('checkout.tiktokshop_url_fuwa3e', '""'::jsonb, 'Link gian TikTok Shop của Fuwa3e, dùng cho món Fuwa3e chưa có link riêng. Để trống thì ẩn dòng TikTok Shop.', 'checkout', NOW())
ON CONFLICT ("key") DO NOTHING;
