-- W345 (TB-88): ảnh đóng gói của đơn. Chỉ tạo bảng và kiểu mới, không đụng bảng đang chạy.
SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "PackingPhotoOrderKind" AS ENUM ('ORDER', 'EXTERNAL_ORDER');

-- CreateEnum
CREATE TYPE "PackingPhotoStatus" AS ENUM ('PENDING', 'UPLOADED');

-- CreateTable
CREATE TABLE "packing_photos" (
    "id" TEXT NOT NULL,
    "orderKind" "PackingPhotoOrderKind" NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderCode" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "status" "PackingPhotoStatus" NOT NULL DEFAULT 'PENDING',
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),
    "etag" TEXT,
    "hiddenAt" TIMESTAMP(3),
    "hiddenById" TEXT,
    "hiddenReason" TEXT,

    CONSTRAINT "packing_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "packing_photos_objectKey_key" ON "packing_photos"("objectKey");

-- CreateIndex
CREATE INDEX "packing_photos_orderKind_orderId_idx" ON "packing_photos"("orderKind", "orderId");
