-- TB-48 (W343d): ghi `orders.updatedAt` của bản đơn đã gửi, để job đối soát tìm đơn đổi mà lần touch bị mất. Chỉ ADD COLUMN (nullable).
ALTER TABLE "mss_order_mirror_outbox" ADD COLUMN "syncedOrderUpdatedAt" TIMESTAMP(3);
