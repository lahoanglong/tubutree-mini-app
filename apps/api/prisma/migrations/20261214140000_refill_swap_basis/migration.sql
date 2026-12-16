SET LOCAL lock_timeout = '5s';

-- Chai làm căn cứ cho mỗi lần thưởng Refill (một dòng mỗi chai). Quét thu hồi đọc bảng này thay vì dựng lại căn cứ từ bảng ghép cặp hiện tại
-- (admin ẩn chai khỏi bảng ghép cặp không còn làm thu nhầm hay bỏ sót). Chỉ THÊM bảng mới, không đụng bảng nào có sẵn.
-- bottleOrderItemId / refillOrderId không có khoá ngoại: dòng đơn bị xoá cứng thì quét coi chai đó chưa trả (giữ thưởng).
CREATE TABLE "refill_swap_basis" (
    "id" TEXT NOT NULL,
    "pointsTransactionId" TEXT NOT NULL,
    "refillOrderId" TEXT NOT NULL,
    "refillProductId" TEXT NOT NULL,
    "bottleOrderId" TEXT NOT NULL,
    "bottleOrderItemId" TEXT NOT NULL,
    "bottleProductId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refill_swap_basis_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "refill_swap_basis_pointsTransactionId_bottleOrderItemId_key" ON "refill_swap_basis"("pointsTransactionId", "bottleOrderItemId");
CREATE INDEX "refill_swap_basis_refillOrderId_idx" ON "refill_swap_basis"("refillOrderId");

ALTER TABLE "refill_swap_basis" ADD CONSTRAINT "refill_swap_basis_pointsTransactionId_fkey" FOREIGN KEY ("pointsTransactionId") REFERENCES "points_transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
