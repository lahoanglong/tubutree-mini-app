-- Checkout SDK của Zalo (Bước 4): ghi kết quả giao dịch thành công VÀ thất bại trên từng lần thử. Chỉ thêm cột nullable, không đụng dữ liệu cũ.
ALTER TABLE "payment_attempts" ADD COLUMN "gatewayOrderId" TEXT;
ALTER TABLE "payment_attempts" ADD COLUMN "gatewayTransId" TEXT;
ALTER TABLE "payment_attempts" ADD COLUMN "gatewayMethod" TEXT;
ALTER TABLE "payment_attempts" ADD COLUMN "failedAt" TIMESTAMP(3);
ALTER TABLE "payment_attempts" ADD COLUMN "failMessage" TEXT;
CREATE UNIQUE INDEX "payment_attempts_gatewayOrderId_key" ON "payment_attempts"("gatewayOrderId");
