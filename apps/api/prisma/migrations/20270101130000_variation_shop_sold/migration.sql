-- Số đã bán theo từng gian, lưu theo phân loại. Chỉ thêm bảng và hai cột mặc định 0; product_shop_sold giữ nguyên.
ALTER TABLE "variations" ADD COLUMN "soldExternal" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "variations" ADD COLUMN "soldApp" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "variation_shop_sold" (
  "variationId" TEXT NOT NULL,
  "source" VARCHAR(16) NOT NULL,
  "shopName" VARCHAR(120) NOT NULL,
  "count" INTEGER NOT NULL,
  "takenAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "variation_shop_sold_pkey" PRIMARY KEY ("variationId", "source", "shopName")
);

ALTER TABLE "variation_shop_sold" ADD CONSTRAINT "variation_shop_sold_variationId_fkey"
  FOREIGN KEY ("variationId") REFERENCES "variations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
