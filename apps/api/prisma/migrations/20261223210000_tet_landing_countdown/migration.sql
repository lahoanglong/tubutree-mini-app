-- Mốc đếm ngược của /tet (tet-landing.ts, TET_DEFAULT_COUNTDOWN_TO) chuyển từ hết ngày 12/12/2026 sang hết đêm giao thừa 05/02/2027 giờ Việt Nam.
-- Bản nạp tham chiếu chỉ TẠO dòng còn thiếu, nên DB đang chạy vẫn giữ mốc 12/12 đã qua và khối đếm ngược sẽ ẩn khi bật trang.
-- Chỉ đổi khi giá trị còn đúng mốc cũ (admin đã đặt mốc khác thì giữ) và ghi một dòng system_config_history cho lần đổi. Không đụng cờ bật/tắt
-- hay campaign.sale1212_home_ends_at (cùng giá trị nhưng là hạn của đợt 12.12). Chạy lại an toàn: lần sau không còn dòng khớp.
WITH changed AS (
  UPDATE "system_configs"
  SET "value" = '"2027-02-05T16:59:59.000Z"'::jsonb, "updatedAt" = now()
  WHERE "key" = 'campaign.tet_landing_countdown_to'
    AND "value" = '"2026-12-12T16:59:59.000Z"'::jsonb
  RETURNING "key"
)
INSERT INTO "system_config_history" ("id", "key", "oldValue", "newValue", "changedBy")
SELECT 'sch_tet27_' || md5("key"), "key", '"2026-12-12T16:59:59.000Z"'::jsonb, '"2027-02-05T16:59:59.000Z"'::jsonb, 'migration:tet_landing_countdown'
FROM changed
ON CONFLICT ("id") DO NOTHING;

-- Khoá hạn đặt để kịp nhận trước Tết: tab Cấu hình chỉ hiện khoá đã có dòng, mà lượt deploy thường không chạy bản nạp tham chiếu. Rỗng = không ghi hạn.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('campaign.tet_landing_order_by', '""'::jsonb, 'Ngày cuối đặt hàng còn kịp nhận trước Tết, hiện trên /tet, dạng "YYYY-MM-DD" (giờ Việt Nam), vd "2027-01-28", không sau 05/02/2027. Để trống = không ghi hạn. Qua ngày này dòng tự ẩn. Đây là lời hứa giao hàng: chỉ đặt khi đã chốt lịch nghỉ Tết với kho và đơn vị giao.', 'campaign', now())
ON CONFLICT ("key") DO NOTHING;

UPDATE "system_configs"
SET "description" = 'Mốc đếm ngược trên /tet, dạng ISO (UTC). Mặc định 23:59:59 ngày 05/02/2027 giờ Việt Nam (hết đêm giao thừa): trang ghi "Còn đến Tết". Đặt mốc khác thì trang ghi là hạn ưu đãi. Qua mốc thì khối đếm ngược ẩn.'
WHERE "key" = 'campaign.tet_landing_countdown_to'
  AND "description" = 'Mốc đếm ngược trên /tet, dạng ISO (UTC). Mặc định 23:59:59 ngày 12/12/2026 giờ Việt Nam. Qua mốc thì khối đếm ngược ẩn.';
