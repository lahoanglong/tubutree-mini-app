-- Đánh giá của khách đặt không đăng nhập: tên người nhận đã rút gọn ("An N."), chỉ có tới khi đơn về một tài khoản. Cột trống nên không viết lại bảng.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "reviews" ADD COLUMN "guestAuthorName" TEXT;

-- Công tắc ở /admin chỉ nhận khoá đã có dòng. Chỉ thêm khi chưa có, không đổi giá trị admin đã đặt.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('reviews.guest_order_enabled', 'false'::jsonb, 'Khách đặt hàng không đăng nhập đánh giá món ở trang theo dõi đơn (/don/<mã>) khi đơn đã giao. Mỗi món một đánh giá, không cộng Điểm Xanh, có ảnh thì chờ duyệt ở tab Đánh giá. Tắt thì trang theo dõi như cũ; đánh giá đã gửi vẫn giữ.', 'reviews', NOW())
ON CONFLICT ("key") DO NOTHING;
