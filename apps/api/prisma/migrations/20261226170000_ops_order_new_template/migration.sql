-- Mẫu tin nội bộ OPS_ORDER_NEW (báo ADMIN và nhân viên KHO có đơn mới cần chuẩn bị hàng). PROD không chạy seed nên mẫu phải vào bằng migration.
-- Chỉ THÊM khi chưa có: DO NOTHING bỏ qua trùng id lẫn trùng code, không đè bản admin đã sửa. Không đổi schema.
INSERT INTO "notification_templates" ("id", "code", "channel", "bodyTemplate") VALUES
  ('nt-ops-order-new', 'OPS_ORDER_NEW', 'INAPP', '🛒 Đơn mới {{order_code}}: {{total}}đ, {{payment}}.{{stock_note}} Vào trang quản trị → Đơn hàng để chuẩn bị hàng.')
ON CONFLICT DO NOTHING;
