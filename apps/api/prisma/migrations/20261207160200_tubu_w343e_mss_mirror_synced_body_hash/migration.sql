-- TB-48 (W343e): băm các trường được phản chiếu của bản đơn đã gửi thành công, để chỉ PUT sang MSS khi băm đổi. Chỉ ADD COLUMN (nullable).
ALTER TABLE "mss_order_mirror_outbox" ADD COLUMN "syncedBodyHash" TEXT;
