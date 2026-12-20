-- Chủ chốt C5 (20/12): thưởng đánh giá có ảnh thật ở Góc Sống Xanh là 50 Điểm Xanh, thay 100.
-- Migration 20261118142510_review_green_corner đã tạo dòng 100 (ON CONFLICT DO NOTHING) và seed-reference chỉ tạo dòng thiếu,
-- nên đổi mặc định trong mã không chạm DB đang chạy. Chỉ hạ khi giá trị còn đúng 100 (admin đã đặt số khác thì giữ) và ghi một
-- dòng system_config_history cho lần đổi (id cố định nên chạy lại không ghi thêm). Chạy lại an toàn: lần sau không còn dòng khớp.
WITH changed AS (
  UPDATE "system_configs"
  SET "value" = '50'::jsonb, "updatedAt" = now()
  WHERE "key" = 'reviews.photo_reward_points'
    AND "value" = '100'::jsonb
  RETURNING "key"
)
INSERT INTO "system_config_history" ("id", "key", "oldValue", "newValue", "changedBy")
SELECT 'sch_photo50_' || md5("key"), "key", '100'::jsonb, '50'::jsonb, 'migration:photo_reward_points_50'
FROM changed
ON CONFLICT ("id") DO NOTHING;
