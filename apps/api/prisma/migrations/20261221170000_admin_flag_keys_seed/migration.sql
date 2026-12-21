-- Bốn công tắc ở /admin chưa có dòng system_configs trên DB thật nên bật báo "Không có khoá cấu hình". Hai cờ vòng quay mặc định TẮT như trong mã;
-- cờ nhắc duyệt tích điểm đơn sàn mặc định BẬT như trong mã (không đổi hành vi); cờ kệ liên khu ở trang tìm mặc định TẮT như trong mã.
-- Chỉ thêm dòng khi chưa có, không đổi giá trị admin đã đặt.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('event_wheel.enabled', 'false'::jsonb, 'Vòng quay quà sự kiện theo mùa (/quay-qua và /su-kien/<đường-dẫn>, Mini App và web). Tắt thì trang vòng quay đóng; lượt quay, quà đã trúng và đơn đã đặt không bị xoá.', 'event_wheel', NOW()),
  ('event_quests.enabled', 'false'::jsonb, 'Lượt quay thêm từ nhiệm vụ và trò chơi dưới vòng quay. Chỉ chạy khi event_wheel.enabled cũng bật. Tắt thì khối "Thêm lượt quay" ẩn; lượt đã cấp vẫn quay được.', 'event_wheel', NOW()),
  ('ops.external_claims_daily_reminder_enabled', 'true'::jsonb, 'Nhắc duyệt tích điểm đơn sàn lúc 9:00 mỗi ngày cho admin và nhân viên CSKH (thông báo trong app, không gửi khách). Không có việc chờ thì không gửi.', 'ops', NOW()),
  ('catalog.discover_search_enabled', 'false'::jsonb, 'Tìm theo nhu cầu liên khu: ô tìm chung (Mini App và web) hiện kệ ngang Hoa tươi, Thực phẩm Chợ Deli, Hộp quà xanh trên lưới kết quả. Chỉ khu có cờ công khai bật mới có kệ. Tắt thì trang tìm như cũ.', 'catalog', NOW())
ON CONFLICT ("key") DO NOTHING;
