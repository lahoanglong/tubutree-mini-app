-- Chủ chốt 21/12: giờ nghỉ Zalo 21:30–07:30 giờ VN và tối đa 2 tin Zalo chủ động mỗi khách mỗi ngày, tự động. Chỉ đổi dòng cấu hình.
-- Chỉ đổi giá trị còn đúng mặc định cũ (admin đã đặt khác thì giữ). Mỗi lần đổi ghi một dòng system_config_history (id cố định theo khoá
-- nên chạy lại không ghi thêm). Chạy lại an toàn: lần sau không còn dòng khớp, INSERT gặp dòng có sẵn thì bỏ qua.
-- Rollback ảnh: ảnh cũ không đọc hai khoá phút. Lùi ảnh thì đặt lại notifications.zns_quiet_end_hour = 8 (không thì ảnh cũ gửi từ 07:00).

-- Giờ kết thúc 8 → 7 chỉ khi cặp giờ còn đúng mặc định cũ 21/8 (admin tắt giờ nghỉ bằng 8/8 hay tự đặt khung khác thì giữ nguyên).
WITH changed AS (
  UPDATE "system_configs"
  SET "value" = '7'::jsonb,
      "description" = 'Giờ VN (0-23) kết thúc giờ nghỉ Zalo, đi cùng notifications.zns_quiet_end_minute (7 và 30: không gửi tin Zalo từ 21:30 tới 07:30)',
      "updatedAt" = now()
  WHERE "key" = 'notifications.zns_quiet_end_hour'
    AND "value" = '8'::jsonb
    AND EXISTS (SELECT 1 FROM "system_configs" s WHERE s."key" = 'notifications.zns_quiet_start_hour' AND s."value" = '21'::jsonb)
  RETURNING "key"
)
INSERT INTO "system_config_history" ("id", "key", "oldValue", "newValue", "changedBy")
SELECT 'sch_fatigue_' || md5("key"), "key", '8'::jsonb, '7'::jsonb, 'migration:notify_fatigue_guard'
FROM changed
ON CONFLICT ("id") DO NOTHING;

-- Hai khoá phút: 30 khi khung giờ là 21 → 7 hoặc chưa có dòng giờ (mã dùng mặc định 21:30–07:30); khung admin tự đặt (kể cả tắt bằng
-- hai giờ bằng nhau) nhận phút 0 để khung đó không lệch đi 30 phút.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt")
SELECT k."key",
       CASE WHEN COALESCE((SELECT "value" FROM "system_configs" WHERE "key" = 'notifications.zns_quiet_start_hour'), '21'::jsonb) = '21'::jsonb
             AND COALESCE((SELECT "value" FROM "system_configs" WHERE "key" = 'notifications.zns_quiet_end_hour'), '7'::jsonb) = '7'::jsonb
            THEN '30'::jsonb ELSE '0'::jsonb END,
       k."description", 'notifications', NOW()
FROM (VALUES
  ('notifications.zns_quiet_start_minute', 'Phút (0-59) bắt đầu giờ nghỉ Zalo, đi cùng notifications.zns_quiet_start_hour (21 và 30 = từ 21:30). Tin ZNS trong giờ nghỉ được hoãn tới hết giờ nghỉ, không bỏ; tin Zalo OA báo tặng thiện chí thì bỏ (tin trong app vẫn có)'),
  ('notifications.zns_quiet_end_minute', 'Phút (0-59) kết thúc giờ nghỉ Zalo, đi cùng notifications.zns_quiet_end_hour (7 và 30 = tới 07:30). Giờ và phút bắt đầu bằng giờ và phút kết thúc = tắt giờ nghỉ')
) AS k("key", "description")
ON CONFLICT ("key") DO NOTHING;

-- Trần tin chủ động 1 → 2 tin/ngày (admin đã đặt số khác thì giữ).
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

-- Bật trần tin chủ động (chủ chốt "tự động chặn"). Tắt lại ở trang Bật/tắt tính năng nếu cần.
WITH changed AS (
  UPDATE "system_configs"
  SET "value" = 'true'::jsonb, "updatedAt" = now()
  WHERE "key" = 'notify.proactive_cap_enabled'
    AND "value" = 'false'::jsonb
  RETURNING "key"
)
INSERT INTO "system_config_history" ("id", "key", "oldValue", "newValue", "changedBy")
SELECT 'sch_fatigue_' || md5("key"), "key", 'false'::jsonb, 'true'::jsonb, 'migration:notify_fatigue_guard'
FROM changed
ON CONFLICT ("id") DO NOTHING;
