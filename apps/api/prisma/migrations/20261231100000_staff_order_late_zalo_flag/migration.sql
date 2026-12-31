-- Chỉ một khoá cấu hình (cờ tắt); PROD không chạy seed nên thiếu dòng này thì màn quản trị không có chỗ bật.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('mss.staff_order_late_zalo_enabled', 'false'::jsonb, 'Báo vào cùng nơi nhận mss.staff_order_zalo_recipient đơn quá 24 giờ chưa rời kho và đơn lệch tổng tiền Pancake, nhắc lại mỗi 24 giờ, chỉ 8 giờ tới 20 giờ. Cần MSS đã nhận loại tin staff.order_late. Tắt thì không gửi gì.', 'mss', NOW())
ON CONFLICT ("key") DO NOTHING;
