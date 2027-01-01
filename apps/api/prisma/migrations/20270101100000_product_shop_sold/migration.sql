-- Số đã bán theo từng gian trên sàn. Chỉ thêm bảng.
CREATE TABLE "product_shop_sold" (
  "productId" TEXT NOT NULL,
  "source" VARCHAR(16) NOT NULL,
  "shopName" VARCHAR(120) NOT NULL,
  "count" INTEGER NOT NULL,
  "takenAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "product_shop_sold_pkey" PRIMARY KEY ("productId", "source", "shopName")
);

ALTER TABLE "product_shop_sold" ADD CONSTRAINT "product_shop_sold_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
