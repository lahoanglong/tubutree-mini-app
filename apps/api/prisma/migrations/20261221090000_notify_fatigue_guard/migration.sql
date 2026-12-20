-- Chủ chốt 21/12: giờ nghỉ Zalo 21:30–07:30 giờ VN và trần tin chủ động 2 tin/khách/ngày. Chỉ đổi dòng cấu hình, không đổi bảng.
-- Chỉ đổi khi giá trị còn đúng mặc định cũ (admin đã đặt số khác thì giữ). Mỗi lần đổi ghi một dòng system_config_history (id cố định
-- nên chạy lại không ghi thêm). Chạy lại an toàn: lần sau không còn dòng khớp, INSERT gặp dòng có sẵn thì bỏ qua.
-- Ảnh cũ chạy trên DB mới: không đọc hai khoá phút, giờ kết thúc 7 làm giờ nghỉ của ảnh cũ là 21:00–07:00 (vẫn trong luật đêm).

WITH changed AS (
  UPDATE "system_configs"
  SET "value" = '7'::jsonb,
      "description" = 'Giờ VN (0-23) kết thúc giờ nghỉ Zalo, đi cùng notifications.zns_quiet_end_minute (7 và 30: không gửi tin Zalo từ 21:30 tới 07:30)',
      "updatedAt" = now()
  WHERE "key" = 'notifications.zns_quiet_end_hour'
    AND "value" = '8'::jsonb
  RETURNING "key"
)
INSERT INTO "system_config_history" ("id", "key", "oldValue", "newValue", "changedBy")
SELECT 'sch_fatigue_' || md5("key"), "key", '8'::jsonb, '7'::jsonb, 'migration:notify_fatigue_guard'
FROM changed
ON CONFLICT ("id") DO NOTHING;

WITH changed AS (
  UPDATE "system_configs"
  SET "value" = '2'::jsonb, "updatedAt" = now()
  WHERE "key" = 'notify.proactive_per_day'
    AND "value" = '1'::jsonb
  RETURNING "key"
)
INSERT INTO "system_config_history" ("id", "key", "oldValue", "newValue", "changedBy")
SELECT 'sch_fatigue_' || md5("key"), "key", '1'::jsonb, '2'::jsonb, 'migration:notify_fatigue_guard'
FROM changed
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('notifications.zns_quiet_start_minute', '30'::jsonb, 'Phút (0-59) bắt đầu giờ nghỉ Zalo, đi cùng notifications.zns_quiet_start_hour (21 và 30 = từ 21:30). Tin ZNS trong giờ nghỉ được hoãn tới hết giờ nghỉ, không bỏ; tin Zalo OA báo tặng thiện chí thì bỏ (tin trong app vẫn có)', 'notifications', NOW()),
  ('notifications.zns_quiet_end_minute', '30'::jsonb, 'Phút (0-59) kết thúc giờ nghỉ Zalo, đi cùng notifications.zns_quiet_end_hour (7 và 30 = tới 07:30). Giờ và phút bắt đầu bằng giờ và phút kết thúc = tắt giờ nghỉ', 'notifications', NOW())
ON CONFLICT ("key") DO NOTHING;
