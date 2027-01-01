/**
 * Nhóm tin theo công tắc ở trang Cài đặt của khách.
 * PROMO = tin tiếp thị (khách tắt "Khuyến mãi & mã giảm giá" thì không nhận, cả trong app lẫn ZNS);
 * GARDEN = nhắc nhở Vườn Xanh, quà nước của bạn bè và tin "bài của bạn có người thích/bình luận/trả lời" (cùng một loại: tin kéo khách quay lại, khách tắt được); còn lại là tin giao dịch/tài khoản, luôn gửi.
 * Trong GARDEN, tin tương tác bài viết (SOCIAL_CODES) đi theo công tắc riêng `notifySocial` từ wave tubu-notify-cap-restock; thiếu cột (dữ liệu
 * cũ, đối tượng dựng tay) thì theo `notifyGarden` như công tắc gộp trước đây.
 * Mã mới chưa liệt kê rơi vào TRANSACTIONAL, nên tin tiếp thị mới PHẢI được thêm vào đây.
 * Cố ý KHÔNG xếp PROMO: FLASH_STARTING (khách tự bấm "Nhắc tôi", cron đã đánh dấu notifiedAt trước khi
 * gửi nên chặn ở đây là mất nhắc vĩnh viễn) và MILESTONE_VOUCHER (voucher mốc chi tiêu do cron cấp, không phải thưởng giới thiệu,
 * mã vẫn được phát nên khách phải được báo).
 */
export type NotificationCategory = 'PROMO' | 'GARDEN' | 'TRANSACTIONAL';

export const PROMO_CODES = new Set([
  'CART_ABANDONED',
  'PRICE_DROP_ALERT',
  'BRAND_FOLLOW_DIGEST',
  'VIEWED_PRICE_NOTICE',
  'VOUCHER_EXPIRING',
  'WELCOME_VOUCHER',
  'BIRTHDAY_VOUCHER',
  'BIRTHDAY_VOUCHER_FREESHIP',
  'WINBACK_VOUCHER',
  'SECOND_ORDER_VOUCHER',
  'REORDER_REMINDER',
  'REORDER_REMINDER_REFILL',
  'STOREFRONT_TRENDING_PRODUCTS',
]);

const GARDEN_CODES = new Set([
  'GAME_CHECKIN_REMINDER',
  'GAME_TREE_THIRSTY',
  'GAME_WATER_GIFT',
  'COMMUNITY_POST_LIKED',
  'COMMUNITY_POST_COMMENTED',
  'COMMUNITY_NEW_ANSWER',
]);

/** Tin "bài của bạn có người thích, bình luận, trả lời": công tắc "Tương tác bài viết" (`notifySocial`), tách khỏi "Nhắc Vườn Xanh". */
const SOCIAL_CODES = new Set(['COMMUNITY_POST_LIKED', 'COMMUNITY_POST_COMMENTED', 'COMMUNITY_NEW_ANSWER']);

export function isSocialCode(templateCode: string): boolean {
  return SOCIAL_CODES.has(templateCode);
}

export function notificationCategory(templateCode: string): NotificationCategory {
  if (PROMO_CODES.has(templateCode)) return 'PROMO';
  if (GARDEN_CODES.has(templateCode)) return 'GARDEN';
  return 'TRANSACTIONAL';
}

/** Nhắc điểm sắp hết hạn vẫn là tin giao dịch với công tắc ở Cài đặt, nhưng vô nghĩa với tài khoản đang chờ xoá. */
const PENDING_DELETION_EXTRA_CODES = new Set(['POINTS_EXPIRING']);

/** Tin dừng khi khách có yêu cầu xoá tài khoản đang chờ xử lý: mọi tin không phải giao dịch, cộng POINTS_EXPIRING. Tin đơn, hoàn tiền, tài khoản vẫn đi. */
export function isSuppressedWhileDeletionPending(templateCode: string): boolean {
  return notificationCategory(templateCode) !== 'TRANSACTIONAL' || PENDING_DELETION_EXTRA_CODES.has(templateCode);
}

export interface NotificationPrefs {
  notifyPromo: boolean;
  notifyGarden: boolean;
  notifySocial: boolean;
}

/** Không có user (hoặc thiếu cột) thì coi như không đồng ý nhận tin tiếp thị. */
export function isAllowedByPrefs(templateCode: string, user: (Partial<NotificationPrefs> & { isBlocked?: boolean }) | null): boolean {
  const category = notificationCategory(templateCode);
  // Tài khoản bị khoá (cũng là cách xoá tài khoản ẩn danh) không nhận tin tiếp thị hay nhắc Vườn Xanh; tin giao dịch (đơn, hoàn tiền) vẫn đi.
  if (category !== 'TRANSACTIONAL' && user?.isBlocked === true) return false;
  if (category === 'PROMO') return user?.notifyPromo === true;
  if (category === 'GARDEN') return (SOCIAL_CODES.has(templateCode) ? (user?.notifySocial ?? user?.notifyGarden) : user?.notifyGarden) === true;
  return true;
}

/**
 * Config `notify.promo_require_confirmed_enabled` (mặc định TẮT, TB-07): bật thì tin tiếp thị kênh NGOÀI app (ZNS) và nhắc mua lại chỉ gửi cho khách
 * đã có mốc đồng ý `notifyPromoAt`. `notifyPromo` mặc định true từ trước nên một mình nó không chứng minh khách đã đồng ý; tin trong app và tin
 * đơn hàng không bị cổng này chặn.
 */
export const PROMO_REQUIRE_CONFIRMED_KEY = 'notify.promo_require_confirmed_enabled';

/**
 * Hàm chung cho mọi nơi gửi tin tiếp thị ngoài app. Cờ tắt: như cũ (chỉ cần notifyPromo === true). Cờ bật: còn cần mốc `notifyPromoAt` khác null;
 * thiếu cột (select quên lấy) tính là chưa có mốc nên chặn, không bao giờ cho qua nhầm.
 */
export function promoAllowed(
  user: { notifyPromo?: boolean; notifyPromoAt?: Date | string | null } | null | undefined,
  requireConfirmed: boolean,
): boolean {
  if (user?.notifyPromo !== true) return false;
  return !requireConfirmed || user.notifyPromoAt != null;
}

/** Đọc cờ cổng đồng ý từ SystemConfig: không có config hoặc đọc lỗi là TẮT (hành vi cũ), không bao giờ ném. */
export async function loadPromoRequireConfirmed(config?: { get<T>(key: string, fallback?: T): Promise<T> } | null): Promise<boolean> {
  if (!config) return false;
  try {
    return (await config.get<unknown>(PROMO_REQUIRE_CONFIRMED_KEY, false)) === true;
  } catch {
    return false;
  }
}
