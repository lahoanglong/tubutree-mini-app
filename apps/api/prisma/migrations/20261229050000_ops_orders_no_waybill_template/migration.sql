-- Mẫu tin nội bộ OPS_ORDERS_NO_WAYBILL (nhắc ADMIN và KHO đơn đã xác nhận mà chưa có vận đơn). PROD không chạy seed nên mẫu phải vào bằng migration.
-- Chỉ THÊM khi chưa có: DO NOTHING bỏ qua trùng id lẫn trùng code, không đè bản admin đã sửa. Không đổi schema.
INSERT INTO "notification_templates" ("id", "code", "channel", "bodyTemplate") VALUES
  ('nt-ops-orders-no-waybill', 'OPS_ORDERS_NO_WAYBILL', 'INAPP', '⏰ {{count}} đơn đã xác nhận quá {{hours}} giờ làm việc mà chưa có vận đơn: {{orders}}. Vào trang quản trị → Đơn hàng để gửi hàng hoặc huỷ đơn.')
ON CONFLICT DO NOTHING;
