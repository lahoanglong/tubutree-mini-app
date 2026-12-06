-- Callback ZaloPay tra đơn theo mã giao dịch (zalopay.service.ts: orders WHERE paymentTxnId = appTransId) khi không có dòng payment attempt: hiện quét cả bảng orders.
-- Chỉ mục một phần (chỉ đơn có mã giao dịch) nhỏ hơn nhiều so với cả bảng; `paymentTxnId = $1` suy ra NOT NULL nên kế hoạch tổng quát (tham số Prisma) vẫn chọn được.
-- Một câu lệnh duy nhất trong tệp: -- Kiểm sau khi chạy (0 dòng): SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;
-- Số đo trên DB tạm dữ liệu giả (docs/tubu-1212-hot-routes, T2/T4; CHƯA đo trên PROD): 300.000 đơn dựng ~0,4 s, chỉ mục ~8 KB (đa số đơn không có paymentTxnId). Cỡ bảng PROD chưa biết: đếm trước bằng SELECT count(*) FROM orders;
-- Rollback (ngoài giao dịch, không chặn ghi): DROP INDEX CONCURRENTLY IF EXISTS "orders_paymentTxnId_idx"; Chỉ mục một phần của orders không có trong schema.prisma nên không cần gỡ gì ở đó.
-- Lưu ý: KHÔNG thêm SET LOCAL lock_timeout vào tệp này (CONCURRENTLY không chạy trong khối giao dịch). Muốn giới hạn chờ khoá thì đặt lock_timeout ở phiên psql chạy tay hoặc ở role chạy migrate.
CREATE INDEX CONCURRENTLY không chạy được trong khối giao dịch, nên không được thêm câu nào khác (kể cả SET LOCAL).
-- CONCURRENTLY không chặn ghi `orders` (chỉ chặn DDL/VACUUM khác trên bảng này); thời gian dựng tỉ lệ số đơn (ước tính: vài giây tới vài chục giây ở vài trăm
-- nghìn đơn; đo thật khi chạy). Nếu dựng dở rồi lỗi, Postgres để lại chỉ mục INVALID cùng tên và IF NOT EXISTS sẽ bỏ qua nó:
-- DROP INDEX CONCURRENTLY IF EXISTS "orders_paymentTxnId_idx"; rồi chạy lại (prisma migrate resolve --rolled-back trước nếu Prisma đã ghi migration là lỗi).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "orders_paymentTxnId_idx" ON "orders"("paymentTxnId") WHERE "paymentTxnId" IS NOT NULL;
