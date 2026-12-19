-- Đơn kỳ gom nhiều gói định kỳ cùng gian hàng, cùng địa chỉ, cùng ngày thành một đơn một phí giao (U1): mỗi dòng hàng ghi gói của nó.
-- Một cột cho phép NULL, không mặc định: chỉ đổi danh mục, không viết lại bảng; image cũ không đọc, không ghi cột này.
-- Không chỉ mục, không khoá ngoại: mọi truy vấn theo gói đi qua orders."userId" (có chỉ mục) rồi mới lọc dòng hàng; khoá ngoại tới
-- subscriptions sẽ giữ khoá trên bảng đó và quét order_items lúc VALIDATE.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN "subscriptionId" TEXT;
