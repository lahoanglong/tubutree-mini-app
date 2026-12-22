-- Cờ lối vào vòng quay và Túi quà ở Tài khoản và màn Đặt hàng thành công, mặc định TẮT như trong mã. Công tắc ở /admin chỉ nhận khoá đã có dòng.
-- Chỉ thêm dòng khi chưa có, không đổi giá trị admin đã đặt.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('event_wheel.entry_enabled', 'false'::jsonb, 'Lối vào vòng quay và Túi quà: một dòng ở Tài khoản và một dòng ở màn Đặt hàng thành công (Mini App và web), chỉ hiện khi có sự kiện đang mở hoặc khách còn quà. Tắt thì hai dòng ẩn; trang /quay-qua không đổi.', 'event_wheel', NOW())
ON CONFLICT ("key") DO NOTHING;
