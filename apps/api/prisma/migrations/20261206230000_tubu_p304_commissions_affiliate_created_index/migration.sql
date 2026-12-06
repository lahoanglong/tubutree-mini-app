-- Danh sách hoa hồng của CTV (affiliate.service.ts listCommissions): WHERE affiliateUserId ORDER BY createdAt DESC, id DESC LIMIT n. Chỉ mục cũ
-- (affiliateUserId, status) buộc sắp xếp lại toàn bộ hoa hồng của CTV; chỉ mục này đọc đúng n dòng đầu theo thứ tự.
-- Một câu lệnh duy nhất trong tệp: CREATE INDEX CONCURRENTLY không chạy được trong khối giao dịch, nên không được thêm câu nào khác (kể cả SET LOCAL).
-- CONCURRENTLY không chặn ghi `commissions` (chỉ chặn DDL/VACUUM khác trên bảng này); dựng hai lượt quét bảng, thời gian tỉ lệ số dòng
-- (ước tính: dưới vài giây ở vài trăm nghìn dòng; đo thật khi chạy). Nếu dựng dở rồi lỗi, Postgres để lại chỉ mục INVALID cùng tên và IF NOT EXISTS sẽ
-- bỏ qua nó: DROP INDEX CONCURRENTLY IF EXISTS "commissions_affiliateUserId_createdAt_id_idx"; rồi chạy lại (prisma migrate resolve --rolled-back trước
-- nếu Prisma đã ghi migration là lỗi).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "commissions_affiliateUserId_createdAt_id_idx" ON "commissions"("affiliateUserId", "createdAt" DESC, "id" DESC);
