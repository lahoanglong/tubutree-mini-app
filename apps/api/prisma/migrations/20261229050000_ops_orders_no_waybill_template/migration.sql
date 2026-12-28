-- Mẫu tin nội bộ OPS_ORDERS_NO_WAYBILL (nhắc ADMIN và KHO đơn đã xác nhận mà chưa có vận đơn). PROD không chạy seed nên mẫu phải vào bằng migration.
-- Chỉ THÊM khi chưa có: DO NOTHING bỏ qua trùng id lẫn trùng code, không đè bản admin đã sửa. Không đổi schema.
INSERT INTO "notification_templates" ("id", "code", "channel", "bodyTemplate") VALUES
  ('nt-ops-orders-no-waybill', 'OPS_ORDERS_NO_WAYBILL', 'INAPP', '⏰ {{count}} đơn đã xác nhận quá {{hours}} giờ làm việc mà chưa có vận đơn: {{orders}}. Vào trang quản trị → Đơn hàng để gửi hàng hoặc huỷ đơn.')
ON CONFLICT DO NOTHING;

-- Màn Cấu hình chỉ liệt kê khoá có trong DB: thiếu dòng này thì mã vẫn chạy với 12 giờ nhưng không có ô để đổi.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('orders.waybill_reminder_hours', '12'::jsonb, 'Đơn đã xác nhận quá số giờ làm việc này (8:00 tới 17:00 các ngày kho mở) mà chưa có vận đơn thì nhắc quản trị và nhân viên kho, mỗi ngày một tin gộp cho tới khi có vận đơn hoặc huỷ. Không nhắn khách. Số nguyên 1 đến 200', 'orders', NOW())
ON CONFLICT ("key") DO NOTHING;
