-- Mẫu tin nội bộ OPS_ORDER_CANCELLED_BY_CUSTOMER (báo ADMIN và nhân viên KHO khi khách tự huỷ đơn). PROD không chạy seed nên mẫu phải vào bằng migration.
-- Chỉ THÊM khi chưa có: DO NOTHING bỏ qua trùng id lẫn trùng code, không đè bản admin đã sửa. Không đổi schema.
INSERT INTO "notification_templates" ("id", "code", "channel", "bodyTemplate") VALUES
  ('nt-ops-order-cancelled-by-customer', 'OPS_ORDER_CANCELLED_BY_CUSTOMER', 'INAPP', '🚫 Khách huỷ đơn {{order_code}}: {{total}}đ, {{payment}}.{{reason_note}} Nếu đang soạn hàng thì dừng lại. Vào trang quản trị → Đơn hàng để xem.')
ON CONFLICT DO NOTHING;
