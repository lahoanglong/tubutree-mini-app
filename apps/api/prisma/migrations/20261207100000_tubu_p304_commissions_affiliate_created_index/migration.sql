-- Danh sách hoa hồng của CTV (affiliate.service.ts listCommissions): WHERE affiliateUserId ORDER BY createdAt DESC, id DESC LIMIT n. Chỉ mục cũ
-- (affiliateUserId, status) buộc sắp xếp lại toàn bộ hoa hồng của CTV; chỉ mục này đọc đúng n dòng đầu theo thứ tự.
-- Một câu lệnh duy nhất trong tệp: -- Kiểm sau khi chạy (0 dòng): SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;
-- Số đo trên DB tạm dữ liệu giả (docs/tubu-1212-hot-routes, T2/T4; CHƯA đo trên PROD): 150.000 hoa hồng (200 CTV) dựng ~0,4 s, chỉ mục ~6 MB. Cỡ bảng PROD chưa biết: đếm trước bằng SELECT count(*) FROM commissions;
-- Rollback (ngoài giao dịch, không chặn ghi): DROP INDEX CONCURRENTLY IF EXISTS "commissions_affiliateUserId_createdAt_id_idx"; PHẢI gỡ dòng @@index([affiliateUserId, createdAt(sort: Desc), id(sort: Desc)]) của model Commission trong schema.prisma (hoặc thêm migration tạo lại chỉ mục), nếu không `prisma migrate diff` báo lệch giữa schema và DB.
-- Lưu ý: KHÔNG thêm SET LOCAL lock_timeout vào tệp này (CONCURRENTLY không chạy trong khối giao dịch). Muốn giới hạn chờ khoá thì đặt lock_timeout ở phiên psql chạy tay hoặc ở role chạy migrate.
CREATE INDEX CONCURRENTLY không chạy được trong khối giao dịch, nên không được thêm câu nào khác (kể cả SET LOCAL).
-- CONCURRENTLY không chặn ghi `commissions` (chỉ chặn DDL/VACUUM khác trên bảng này); dựng hai lượt quét bảng, thời gian tỉ lệ số dòng
-- (ước tính: dưới vài giây ở vài trăm nghìn dòng; đo thật khi chạy). Nếu dựng dở rồi lỗi, Postgres để lại chỉ mục INVALID cùng tên và IF NOT EXISTS sẽ
-- bỏ qua nó: DROP INDEX CONCURRENTLY IF EXISTS "commissions_affiliateUserId_createdAt_id_idx"; rồi chạy lại (prisma migrate resolve --rolled-back trước
-- nếu Prisma đã ghi migration là lỗi).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "commissions_affiliateUserId_createdAt_id_idx" ON "commissions"("affiliateUserId", "createdAt" DESC, "id" DESC);
