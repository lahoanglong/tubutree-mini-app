-- Chỉ mục cho thống kê "Hiệu quả" của Cẩm nang (đơn theo nguồn bài/video). Một câu lệnh duy nhất trong tệp: CREATE INDEX CONCURRENTLY không chạy được
-- trong khối giao dịch, nên không được thêm câu nào khác (kể cả SET LOCAL) vào đây. Không chặn ghi `orders`; thời gian dựng tỉ lệ số đơn.
-- Nếu dựng dở rồi lỗi, Postgres để lại chỉ mục INVALID cùng tên và IF NOT EXISTS sẽ bỏ qua nó: DROP INDEX CONCURRENTLY IF EXISTS
-- "orders_contentSourceType_contentSourceId_idx"; rồi chạy lại (prisma migrate resolve --rolled-back trước nếu Prisma đã ghi migration là lỗi).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "orders_contentSourceType_contentSourceId_idx" ON "orders"("contentSourceType", "contentSourceId");
