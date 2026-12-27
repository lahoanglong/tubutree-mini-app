-- Mẫu tin nội bộ OPS_ORDER_OVERDUE (báo ADMIN đơn gian đối tác quá hạn xác nhận hoặc gửi). PROD không chạy seed nên mẫu phải vào bằng migration.
-- Chỉ THÊM khi chưa có: DO NOTHING bỏ qua trùng id lẫn trùng code, không đè bản admin đã sửa. Không đổi schema.
-- Lúc migration này chạy xong còn là mốc của lượt quét bù tin đơn mới (staff-order-notice-resync.cron.ts): đơn đặt trước mốc không được gửi bù.
INSERT INTO "notification_templates" ("id", "code", "channel", "bodyTemplate") VALUES
  ('nt-ops-order-overdue', 'OPS_ORDER_OVERDUE', 'INAPP', '⏰ Đơn {{order_code}} của gian {{store}} quá hạn {{step}}. Vào trang quản trị → Đơn hàng để xử lý.')
ON CONFLICT DO NOTHING;
