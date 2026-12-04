-- Release #7: đảo 4 migration (W209, W166, W168, W208) về đúng schema của release #5 (fb969b838).
-- CHỈ chạy khi mã đã quay về bản cũ VÀ xác định bỏ dữ liệu của các tính năng mới (hộp định kỳ, giá lúc lưu, phiếu quà, Hữu ích/trả lời).
-- Dữ liệu trong các bảng/cột dưới đây bị XOÁ: sao lưu trước (xem RUNBOOK.md mục Hoàn tác). Chạy trong một giao dịch.
-- Mã cũ chạy ĐƯỢC với schema mới (cột/bảng chỉ cộng thêm, mặc định/null), nên thường KHÔNG cần chạy file này: chỉ quay mã.
BEGIN;

-- W208 (Hữu ích + trả lời của shop)
DROP TABLE IF EXISTS "review_helpful";
DROP INDEX IF EXISTS "reviews_productId_isVisible_helpfulCount_createdAt_idx";
ALTER TABLE "reviews"
  DROP CONSTRAINT IF EXISTS "reviews_shop_reply_chk",
  DROP CONSTRAINT IF EXISTS "reviews_helpful_count_chk",
  DROP COLUMN IF EXISTS "helpfulCount",
  DROP COLUMN IF EXISTS "shopReplyAt",
  DROP COLUMN IF EXISTS "shopReplyById",
  DROP COLUMN IF EXISTS "shopReplyText";

-- W168 (bảng phiếu quà, chưa có mã nghiệp vụ)
DROP TABLE IF EXISTS "order_gift_card_uses";
DROP TABLE IF EXISTS "gift_card_transactions";
DROP TABLE IF EXISTS "gift_cards";
DROP TYPE IF EXISTS "GiftCardTxType";
DROP TYPE IF EXISTS "GiftCardStatus";

-- W166 (giá lúc lưu yêu thích)
ALTER TABLE "wishlists" DROP COLUMN IF EXISTS "priceAtSave", DROP COLUMN IF EXISTS "variationIdAtSave";

-- W209 (hộp định kỳ). CHẶN khi còn món ACTIVE thuộc hộp: bỏ cột boxId biến chúng thành gói lẻ độc lập, mã cũ sẽ đặt MỖI MÓN một đơn riêng
-- (mỗi đơn một phí ship, một lần trừ Ví/kiểm COD, một tin nhắc) mà khách không được báo. Tạm dừng các món đó trước rồi chạy lại file này:
--   UPDATE "subscriptions" SET status = 'PAUSED', "pausedReason" = 'customer' WHERE "boxId" IS NOT NULL AND status = 'ACTIVE';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "subscriptions" WHERE "boxId" IS NOT NULL AND status = 'ACTIVE') THEN
    RAISE EXCEPTION 'Còn món ACTIVE thuộc hộp định kỳ: tạm dừng chúng trước (xem câu UPDATE ở đầu mục W209 trong rollback.sql)';
  END IF;
END $$;
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_boxId_fkey";
DROP INDEX IF EXISTS "subscriptions_boxId_idx";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "boxId";
DROP TABLE IF EXISTS "subscription_boxes";

-- Sổ migration: để `prisma migrate deploy` lần sau áp lại đúng 4 migration này nếu release được triển khai lại.
DELETE FROM "_prisma_migrations" WHERE "migration_name" IN (
  '20261204100000_tubu_w209_subscription_boxes',
  '20261204120000_tubu_w166_wishlist_price_at_save',
  '20261204120100_tubu_w168_gift_cards',
  '20261204120200_tubu_w208_review_reply_helpful'
);

COMMIT;
