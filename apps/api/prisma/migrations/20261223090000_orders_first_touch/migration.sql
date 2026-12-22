SET LOCAL lock_timeout = '5s';
-- Nguồn khách (chạm đầu) chụp lên đơn lúc đặt, để đơn của khách vãng lai cũng biết đến từ đâu.
-- Ba cột NULL không mặc định: chỉ sửa catalog, không viết lại bảng, không đụng đơn cũ. Vẫn cần khoá ACCESS EXCLUSIVE trên `orders` trong tích tắc:
-- lock_timeout 5 giây để migration hỏng sớm (chạy lại được) thay vì xếp hàng làm treo đặt hàng.
ALTER TABLE "orders" ADD COLUMN "firstTouchSource" TEXT,
ADD COLUMN "firstTouchCampaign" TEXT,
ADD COLUMN "firstTouchAt" TIMESTAMP(3);
