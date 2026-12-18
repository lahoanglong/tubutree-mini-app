-- Hạn giữ hàng ngắn của đơn trả trước có suất Giờ vàng (orders.flash_hold_minutes, mặc định 15 phút): quá hạn mà chưa trả thì tự huỷ,
-- trả tồn + suất cho khách khác thay vì khoá tới 24 giờ. NULL = theo hạn thường (orders.pending_payment_ttl_hours).
-- Chỉ thêm cột nullable không mặc định: PostgreSQL ghi siêu dữ liệu, không viết lại bảng, không khoá lâu.
-- Không thêm chỉ mục: cron lọc status = 'PENDING_PAYMENT' qua orders_status_createdAt_idx, tập đó nhỏ.
ALTER TABLE "orders" ADD COLUMN "paymentHoldUntil" TIMESTAMP(3);
