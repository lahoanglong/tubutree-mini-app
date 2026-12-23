-- Chống tự mời ở thưởng giới thiệu đơn thứ hai: cờ TẮT và trần tháng 0 (không giới hạn), khớp mặc định trong mã (modules/referral/order2-config.ts).
-- Chỉ thêm dòng khi chưa có, không đổi giá trị admin đã đặt, không đổi cấu trúc.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('referral.order2_guard_enabled', 'false'::jsonb, 'Chống tự mời ở thưởng đơn thứ hai: một trong hai đơn của bạn được mời trùng SĐT, Zalo, địa chỉ giao hoặc IP trong 24 giờ với người mời thì không cộng điểm và không xét lại. Tắt thì vẫn thưởng như cũ, chỉ đếm số cặp sẽ bị chặn. Không thu hồi điểm đã trả.', 'referral', NOW()),
  ('referral.order2_monthly_cap', '0'::jsonb, 'Số bạn tối đa mỗi người mời được thưởng đơn thứ hai trong một tháng (giờ Việt Nam), chỉ có tác dụng khi referral.order2_guard_enabled bật. 0 đến 1.000; 0 = không giới hạn.', 'referral', NOW())
ON CONFLICT ("key") DO NOTHING;
