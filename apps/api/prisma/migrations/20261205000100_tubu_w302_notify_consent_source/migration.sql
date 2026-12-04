-- Ô "Đăng ký nhận tin" (tubu-w142) ghi notifyPromoSource = 'footer_signup' | 'post_order', nhưng ràng buộc của migration
-- 20261117090000_notify_cap_restock chỉ cho settings | onboarding | unsubscribe_link: UPDATE bị CHECK từ chối nên khách không đăng ký được.
-- Mở rộng danh sách (thêm footer_signup, post_order, và account_card cho thẻ mời ở trang Cá nhân sắp có). Chỉ đổi ràng buộc, không đổi dữ liệu.
-- Cả tệp chạy trong MỘT giao dịch: DROP giữ khoá ACCESS EXCLUSIVE trên users tới lúc commit, nên NOT VALID + VALIDATE không rút ngắn khoá ở đây; bảng nhỏ và phép kiểm rẻ.
-- Khi deploy API đã dừng (dep2) nên không có giao dịch nào chờ khoá; chạy lại sau lỗi giữa chừng vẫn đúng nhờ DROP ... IF EXISTS.
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_notify_consent_source_check";

ALTER TABLE "users" ADD CONSTRAINT "users_notify_consent_source_check" CHECK (
  ("notifyPromoSource" IS NULL OR "notifyPromoSource" IN ('settings', 'onboarding', 'unsubscribe_link', 'footer_signup', 'post_order', 'account_card'))
  AND ("notifyGardenSource" IS NULL OR "notifyGardenSource" IN ('settings', 'onboarding', 'unsubscribe_link', 'footer_signup', 'post_order', 'account_card'))
  AND ("notifySocialSource" IS NULL OR "notifySocialSource" IN ('settings', 'onboarding', 'unsubscribe_link', 'footer_signup', 'post_order', 'account_card'))
) NOT VALID;

ALTER TABLE "users" VALIDATE CONSTRAINT "users_notify_consent_source_check";
