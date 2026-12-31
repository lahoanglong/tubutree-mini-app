/**
 * Mẫu tin mời khách mua: không lưu, không gửi khi `checkout.ordering_paused` bật. Chặn ở lúc gửi nên nơi gọi đã đánh dấu "đã nhắc"
 * và không gửi bù khi mở lại. Tin về đơn đã đặt không nằm đây. Khác nhóm PROMO (đó là luật đồng ý nhận tin).
 */
export const BUY_INVITE_CODES: ReadonlySet<string> = new Set([
  'CART_ABANDONED',
  'VOUCHER_EXPIRING',
  'REORDER_REMINDER',
  'REORDER_REMINDER_REFILL',
  'PRICE_DROP_ALERT',
  'VIEWED_PRICE_NOTICE',
  'BRAND_FOLLOW_DIGEST',
  'FLASH_STARTING',
  'RESTOCK_AVAILABLE',
  'POINTS_EXPIRING',
  'TIER_DROP_NOTICE',
  'GAME_CHECKIN_REMINDER',
  'GAME_TREE_THIRSTY',
  'WELCOME_VOUCHER',
  'BIRTHDAY_VOUCHER',
  'BIRTHDAY_VOUCHER_FREESHIP',
  'WINBACK_VOUCHER',
  'MILESTONE_VOUCHER',
  'SECOND_ORDER_VOUCHER',
  'TIER_UPGRADE_GIFT',
  'STOREFRONT_TRENDING_PRODUCTS',
]);
