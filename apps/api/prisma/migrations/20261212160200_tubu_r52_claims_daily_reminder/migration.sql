-- R52: mẫu tin nội bộ OPS_EXTERNAL_CLAIMS_DAILY (nhắc admin + CSKH 9:00 việc tích điểm đơn sàn đang chờ duyệt). Chỉ THÊM khi chưa có:
-- DO NOTHING bỏ qua trùng id lẫn trùng code, không đè bản admin đã sửa. Không UPDATE/DELETE. Cờ ops.external_claims_daily_reminder_enabled
-- không cần dòng cấu hình: mã đọc mặc định BẬT (chủ yêu cầu).
INSERT INTO "notification_templates" ("id", "code", "channel", "bodyTemplate") VALUES
  ('nt-ops-external-claims-daily', 'OPS_EXTERNAL_CLAIMS_DAILY', 'INAPP', 'Tích điểm đơn sàn: {{count}} việc đang chờ duyệt ({{detail}}), chờ lâu nhất từ {{oldest}}. Mở tab Tích điểm đơn sàn để kiểm và tích điểm cho khách.')
ON CONFLICT DO NOTHING;
