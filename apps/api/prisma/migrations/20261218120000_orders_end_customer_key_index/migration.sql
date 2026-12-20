-- Cầu MSS đọc đơn tra thêm `orders.endCustomerKey` (đơn CTV lên hộ thuộc về khách cuối, không thuộc tài khoản CTV) mà cột chưa có chỉ mục. Một câu lệnh duy nhất trong tệp:
-- CREATE INDEX CONCURRENTLY không chạy được trong khối giao dịch, nên không được thêm câu nào khác vào đây. Không chặn ghi `orders`.
-- Nếu dựng dở rồi lỗi, Postgres để lại chỉ mục INVALID cùng tên và IF NOT EXISTS sẽ bỏ qua nó: DROP INDEX CONCURRENTLY IF EXISTS "orders_endCustomerKey_idx"; rồi chạy lại
-- (prisma migrate resolve --rolled-back trước nếu Prisma đã ghi migration là lỗi). Rollback: DROP INDEX CONCURRENTLY IF EXISTS "orders_endCustomerKey_idx";
CREATE INDEX CONCURRENTLY IF NOT EXISTS "orders_endCustomerKey_idx" ON "orders"("endCustomerKey");
