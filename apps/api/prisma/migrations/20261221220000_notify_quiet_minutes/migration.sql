-- Giờ nghỉ Zalo theo phút: chỉ THÊM hai dòng khoá phút, không sửa hay xoá dòng có sẵn, không đụng cờ hay trần tin chủ động.
-- Phút = 30 khi khung giờ đang là 21 → 7 hoặc chưa có dòng giờ (mã dùng mặc định 21:30–07:30). Khung có sẵn khác (PROD 21 → 8, hay
-- admin tắt bằng hai giờ bằng nhau) nhận 0 để giờ nghỉ không lệch sau deploy. Đổi sang 21:30–07:30 ở tab Cấu hình, nhóm notifications.
-- Chạy lại an toàn: dòng đã có thì bỏ qua.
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
