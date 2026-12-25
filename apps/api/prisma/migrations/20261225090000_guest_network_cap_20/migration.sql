-- Trần đơn của khách không đăng nhập trên một địa chỉ mạng: 5 lên 20 đơn mỗi 24 giờ. Quán cà phê, công ty và 4G cho nhiều khách thật
-- dùng chung một địa chỉ. Trần theo số điện thoại và theo máy giữ nguyên.
-- Migration 20261118205436_web_guest_checkout đã tạo dòng 5 nên đổi mặc định trong mã không chạm DB đang chạy. Chỉ nâng khi còn đúng 5
-- và chưa admin nào lưu dòng này (updatedBy trống; admin đã đặt, kể cả đặt lại 5, thì giữ), kèm một dòng lịch sử. Chạy lại an toàn: lần sau không còn dòng khớp.
WITH changed AS (
  UPDATE "system_configs"
  SET "value" = '20'::jsonb, "updatedAt" = now()
  WHERE "key" = 'checkout.guest_daily_ip_cap'
    AND "value" = '5'::jsonb
    AND "updatedBy" IS NULL
  RETURNING "key"
)
INSERT INTO "system_config_history" ("id", "key", "oldValue", "newValue", "changedBy")
SELECT 'sch_guestcap20_' || md5("key"), "key", '5'::jsonb, '20'::jsonb, 'migration:guest_network_cap_20'
FROM changed
ON CONFLICT ("id") DO NOTHING;
