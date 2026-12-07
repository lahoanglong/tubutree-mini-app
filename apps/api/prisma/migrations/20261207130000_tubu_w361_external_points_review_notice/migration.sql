-- TB-55: tin EXTERNAL_POINTS_REVIEW (mã quét chờ nhân viên kiểm tra) và cờ notify.review_notice_enabled (TẮT). Chỉ THÊM dòng khi chưa có:
-- DO NOTHING bỏ qua trùng id lẫn trùng code, nên không đè bản admin đã sửa. Không UPDATE/DELETE.
INSERT INTO "notification_templates" ("id", "code", "channel", "bodyTemplate") VALUES
  ('nt-external-points-review', 'EXTERNAL_POINTS_REVIEW', 'INAPP', 'Tubu Tree đã nhận mã {{code}} của bạn. Đơn này cần nhân viên kiểm tra trước khi tích điểm, bạn không cần làm gì thêm. Khi có kết quả, Tubu Tree sẽ báo bạn trong ứng dụng 🌿')
ON CONFLICT DO NOTHING;

INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('notify.review_notice_enabled', 'false'::jsonb, 'Tin trong app khi mã quét của khách chuyển sang chờ nhân viên kiểm tra (REVIEW): bật thì khách nhận một tin xác nhận đã nhận mã, không hứa số ngày hay số điểm. Mỗi lượt gửi mã chỉ một tin. Tắt (mặc định) = không gửi tin này.', 'notify', NOW())
ON CONFLICT ("key") DO NOTHING;
