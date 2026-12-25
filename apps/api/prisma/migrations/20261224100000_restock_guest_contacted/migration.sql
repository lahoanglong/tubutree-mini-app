-- Nhân viên đánh dấu "Đã báo khách" cho khách để lại số. Chỉ thêm hai cột NULL, không mặc định: không viết lại bảng, khoá rất ngắn.
SET LOCAL lock_timeout = '5s';

ALTER TABLE "restock_guest_alerts" ADD COLUMN "contactedAt" TIMESTAMP(3), ADD COLUMN "contactedById" TEXT;
