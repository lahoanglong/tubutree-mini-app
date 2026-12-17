-- Cầu MSS đọc đơn tra `orders.guestPhone` (OR với userId) mà cột chưa có chỉ mục nên quét cả bảng. Một câu lệnh duy nhất trong tệp: CREATE INDEX CONCURRENTLY không chạy được
-- trong khối giao dịch, nên không được thêm câu nào khác (kể cả SET LOCAL) vào đây. Không chặn ghi `orders` (chỉ chờ các giao dịch đang mở lúc bắt đầu).
-- Nếu dựng dở rồi lỗi, Postgres để lại chỉ mục INVALID cùng tên và IF NOT EXISTS sẽ bỏ qua nó: DROP INDEX CONCURRENTLY IF EXISTS "orders_guestPhone_idx"; rồi chạy lại
-- (prisma migrate resolve --rolled-back trước nếu Prisma đã ghi migration là lỗi). Rollback: DROP INDEX CONCURRENTLY IF EXISTS "orders_guestPhone_idx";
CREATE INDEX CONCURRENTLY IF NOT EXISTS "orders_guestPhone_idx" ON "orders"("guestPhone");
