-- R52: mỗi yêu cầu tích điểm bằng ảnh đơn tối đa MỘT dòng sổ điểm. Một câu lệnh duy nhất trong tệp: CREATE INDEX CONCURRENTLY không chạy được
-- trong khối giao dịch, nên không được thêm câu nào khác (kể cả SET LOCAL) vào đây. Không chặn ghi `points_transactions`.
-- Nếu dựng dở rồi lỗi, Postgres để lại chỉ mục INVALID cùng tên và IF NOT EXISTS sẽ bỏ qua nó: DROP INDEX CONCURRENTLY IF EXISTS
-- "points_transactions_external_photo_key"; rồi chạy lại (prisma migrate resolve --rolled-back trước nếu Prisma đã ghi migration là lỗi).
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "points_transactions_external_photo_key" ON "points_transactions"("refId") WHERE "refType" = 'EXTERNAL_PHOTO';
