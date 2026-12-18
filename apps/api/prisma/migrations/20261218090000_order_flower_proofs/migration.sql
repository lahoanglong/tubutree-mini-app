SET LOCAL lock_timeout = '5s';

-- Ảnh bó hoa thật gian hàng Hoa chụp trước khi giao, kèm lựa chọn duyệt/góp ý của khách. Chỉ THÊM bảng mới, không đụng bảng nào có sẵn.
CREATE TABLE "order_flower_proofs" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "note" TEXT,
    "uploadedById" TEXT NOT NULL,
    "decision" TEXT,
    "feedback" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_flower_proofs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "order_flower_proofs_url_key" ON "order_flower_proofs"("url");
CREATE INDEX "order_flower_proofs_orderId_createdAt_idx" ON "order_flower_proofs"("orderId", "createdAt");

ALTER TABLE "order_flower_proofs" ADD CONSTRAINT "order_flower_proofs_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_flower_proofs" ADD CONSTRAINT "order_flower_proofs_decision_chk" CHECK ("decision" IS NULL OR "decision" IN ('APPROVED', 'CHANGE_REQUEST'));
