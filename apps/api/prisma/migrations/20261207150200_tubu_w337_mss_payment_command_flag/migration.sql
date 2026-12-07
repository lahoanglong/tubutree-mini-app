-- W337: cờ riêng cho lệnh tiền order.confirm_payment (cần cả mss.admin_commands_enabled). Mặc định TẮT.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('mss.admin_commands_payment_enabled', 'false'::jsonb, 'Cho phép MSS gửi lệnh order.confirm_payment: ghi nhận ĐÃ NHẬN TIỀN đơn chuyển khoản lẻ (số tiền phải bằng tổng đơn, cần tài khoản KE_TOAN hoặc ADMIN trong mss.admin_command_actors). Cần BẬT CẢ mss.admin_commands_enabled. Tắt thì lệnh này bị từ chối 403, đổi trạng thái và ghi chú nội bộ vẫn theo cờ chung.', 'mss', NOW())
ON CONFLICT ("key") DO NOTHING;
