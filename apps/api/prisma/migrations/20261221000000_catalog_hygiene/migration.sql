-- Quét vệ sinh dữ liệu catalog: 2 bảng mới (lượt quét, lỗi còn mở) và cờ quét đêm TẮT. Không đổi bảng cũ; chỉ thêm khoá ngoại tới products.

-- CreateEnum
CREATE TYPE "CatalogHygieneZone" AS ENUM ('TUBU', 'FOOD', 'FLOWER', 'PARTNER');

-- CreateEnum
CREATE TYPE "CatalogHygieneKind" AS ENUM ('ZERO_PRICE', 'NO_VARIATION', 'BROKEN_IMAGE', 'SHORT_DESCRIPTION');

-- CreateEnum
CREATE TYPE "CatalogHygieneScanStatus" AS ENUM ('RUNNING', 'OK', 'FAILED');

-- CreateTable
CREATE TABLE "catalog_hygiene_scans" (
    "id" TEXT NOT NULL,
    "status" "CatalogHygieneScanStatus" NOT NULL DEFAULT 'RUNNING',
    "trigger" TEXT NOT NULL,
    "actorId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "productsScanned" INTEGER NOT NULL DEFAULT 0,
    "imagesChecked" INTEGER NOT NULL DEFAULT 0,
    "imagesSkipped" INTEGER NOT NULL DEFAULT 0,
    "issuesFound" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "catalog_hygiene_scans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog_hygiene_issues" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "zone" "CatalogHygieneZone" NOT NULL,
    "kind" "CatalogHygieneKind" NOT NULL,
    "detail" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "catalog_hygiene_issues_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "catalog_hygiene_scans_startedAt_idx" ON "catalog_hygiene_scans"("startedAt");

-- CreateIndex
CREATE INDEX "catalog_hygiene_issues_zone_kind_firstSeenAt_idx" ON "catalog_hygiene_issues"("zone", "kind", "firstSeenAt");

-- CreateIndex
CREATE INDEX "catalog_hygiene_issues_kind_firstSeenAt_idx" ON "catalog_hygiene_issues"("kind", "firstSeenAt");

-- CreateIndex
CREATE INDEX "catalog_hygiene_issues_scanId_idx" ON "catalog_hygiene_issues"("scanId");

-- CreateIndex
CREATE UNIQUE INDEX "catalog_hygiene_issues_productId_kind_key" ON "catalog_hygiene_issues"("productId", "kind");

-- AddForeignKey
ALTER TABLE "catalog_hygiene_issues" ADD CONSTRAINT "catalog_hygiene_issues_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Cờ quét đêm: mặc định TẮT. Chỉ thêm dòng khi chưa có, không đổi giá trị admin đã đặt.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('catalog.hygiene_scan_enabled', 'false'::jsonb, 'Quét dữ liệu sản phẩm mỗi đêm (4:20): mọi sản phẩm đang bán của Tubu Tree, Thực phẩm, Hoa và đối tác, tìm ảnh vỡ (tải thử link ảnh), giá 0đ hoặc từ 1.000đ trở xuống, thiếu phân loại, mô tả ngắn dưới 80 ký tự. Kết quả ở tab Kiểm tra catalog; nút "Quét ngay" chạy được cả khi cờ tắt. Không sửa dữ liệu sản phẩm.', 'catalog', NOW())
ON CONFLICT ("key") DO NOTHING;

