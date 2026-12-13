SET LOCAL lock_timeout = '5s';

-- Ảnh đóng gói theo mã đơn/mã vận đơn (màn Quét đóng gói của kho). Chỉ THÊM bảng mới, không đụng bảng nào có sẵn; route ghi nằm sau cờ `packing.photos_enabled` (mặc định tắt).
-- Không khoá ngoại sang `orders`: đơn sàn (Pancake) không có dòng trong `orders`, nên `code` là mã đã chuẩn hoá của đơn tra được lúc kho quét.
CREATE TABLE "packing_photos" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "packing_photos_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "packing_photos_code_createdAt_idx" ON "packing_photos"("code", "createdAt");
CREATE UNIQUE INDEX "packing_photos_url_key" ON "packing_photos"("url");

ALTER TABLE "packing_photos" ADD CONSTRAINT "packing_photos_kind_chk" CHECK ("kind" IN ('ORDER', 'EXTERNAL_ORDER'));
