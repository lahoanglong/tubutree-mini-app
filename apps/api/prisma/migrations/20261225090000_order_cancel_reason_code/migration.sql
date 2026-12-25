-- Mã lý do huỷ đơn trên dòng lịch sử huỷ. Cột NULL không mặc định: không viết lại bảng, dòng cũ giữ NULL (báo cáo ghi "Không rõ").
-- Chỉ mục phục vụ báo cáo tuần đếm đơn huỷ theo ngày huỷ. Image cũ không đọc, không ghi cột này.
SET LOCAL lock_timeout = '5s';

ALTER TABLE "order_status_history" ADD COLUMN "reasonCode" TEXT;

CREATE INDEX "order_status_history_toStatus_createdAt_idx" ON "order_status_history"("toStatus", "createdAt");
