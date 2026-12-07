-- W328 follow-up: danh sách tài khoản Tubu mà MSS được hành động thay. Rỗng = từ chối mọi lệnh.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('mss.admin_command_actors', '[]'::jsonb, 'Danh sách id tài khoản Tubu mà MSS được hành động thay khi gửi lệnh quản trị (actor.tubu_user_id). Rỗng = từ chối mọi lệnh. Chỉ thêm tài khoản nhân viên/quản trị đã được chủ duyệt cho việc này.', 'mss', NOW())
ON CONFLICT ("key") DO NOTHING;
