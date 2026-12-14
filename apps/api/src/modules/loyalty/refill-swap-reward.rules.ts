/**
 * Thưởng Điểm Xanh khi khách châm lại bằng gói Refill (đổi vỏ: dùng lại chai đã có thay vì mua chai nhựa mới). Hàm thuần và khoá cấu hình;
 * file không nhập service nào để job, admin-config-rules và spec dùng chung.
 */
export const REFILL_SWAP_POINTS_ENABLED_KEY = 'loyalty.refill_swap_points_enabled';
export const REFILL_SWAP_POINTS_KEY = 'loyalty.refill_swap_points';

/** Số điểm mặc định mỗi đơn đủ điều kiện, khi cờ bật mà chưa đặt số. */
export const REFILL_SWAP_DEFAULT_POINTS = 1000;
/** Trần admin gõ nhầm: 20.000 điểm. */
export const REFILL_SWAP_MAX_POINTS = 20_000;
/** Ledger: `reason` và `refType` của dòng thưởng (refId = id đơn, có partial unique index). */
export const REFILL_SWAP_REASON = 'REFILL_SWAP';
export const REFILL_SWAP_REF_TYPE = 'REFILL_SWAP';
/** Dòng thu hồi thưởng khi chai (hoặc gói Refill) bị trả sau khi đã thưởng: refType riêng, refId = id đơn đã thưởng, reason `REFILL_SWAP_REVERSED:<mã đơn>`. */
export const REFILL_SWAP_REVERSED_REF_TYPE = 'REFILL_SWAP_REVERSED';
export const REFILL_SWAP_REVERSED_REASON = 'REFILL_SWAP_REVERSED';

/** Chờ chừng này ngày sau khi giao: đơn trả hàng thường phát sinh trong những ngày đầu, thưởng không phát cho đơn sắp trả. */
export const REFILL_SWAP_HOLD_DAYS = 3;
/** Chỉ xét đơn giao trong chừng này ngày gần nhất: bật cờ lần đầu không thưởng cả lịch sử đơn. */
export const REFILL_SWAP_WINDOW_DAYS = 14;
/** Mỗi khách tối đa chừng này lần thưởng trong 30 ngày (chống đặt hàng lẻ liên tục chỉ để lấy điểm). */
export const REFILL_SWAP_USER_CAP = 3;
export const REFILL_SWAP_USER_CAP_DAYS = 30;
export const REFILL_SWAP_BATCH = 200;
/**
 * Đệm cho lệch commit: lượt thưởng đọc dữ liệu cũ khi một giao dịch trả hàng/đổi trạng thái đã ghi dòng (mang giờ lúc ghi) nhưng chưa commit, nên dòng đó sớm hơn dòng thưởng.
 * Giao dịch tương tác của Prisma tự dừng sau 5 giây, nên 120 giây là dư cho lệch commit; đệm càng rộng càng dễ thu nhầm khi khách còn chai khác mà bảng ghép cặp
 * đã đổi. Yêu cầu trả hoặc dòng lịch sử RETURNED trong khoảng này TRƯỚC dòng thưởng được coi là đến SAU thưởng khi quét thu hồi (có thể là đọc dữ liệu cũ, có thể là sự kiện
 * lượt thưởng đã thấy trên chai khác; điều kiện hiện tại vẫn quyết định thu hay giữ).
 */
export const REFILL_SWAP_STALE_READ_MARGIN_SECONDS = 120;

const DAY_MS = 864e5;

/** `returnWindowDays`: thưởng chỉ phát sau khi hết hạn đổi/trả (returns.window_days), nếu không khách trả hàng vẫn giữ điểm. */
export function refillSwapWindow(now: Date, returnWindowDays = 0): { deliveredBefore: Date; deliveredAfter: Date; capSince: Date } {
  const t = now.getTime();
  const hold = Math.max(REFILL_SWAP_HOLD_DAYS, returnWindowDays);
  return {
    deliveredBefore: new Date(t - hold * DAY_MS),
    // Giữ nguyên bề rộng cửa sổ xét (WINDOW - HOLD ngày) kể cả khi hạn đổi/trả kéo dài chờ: không để mốc trên vượt mốc dưới.
    deliveredAfter: new Date(t - (hold + REFILL_SWAP_WINDOW_DAYS - REFILL_SWAP_HOLD_DAYS) * DAY_MS),
    capSince: new Date(t - REFILL_SWAP_USER_CAP_DAYS * DAY_MS),
  };
}

/** Số điểm thưởng hợp lệ từ cấu hình: số nguyên 0..trần (0 = không thưởng); thiếu thì mặc định; sai kiểu hay vượt trần thì 0 (không đoán). */
export function refillSwapPoints(raw: unknown): number {
  if (raw === undefined || raw === null) return REFILL_SWAP_DEFAULT_POINTS;
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= REFILL_SWAP_MAX_POINTS ? raw : 0;
}

export type RefillSwapDecision = 'REWARD' | 'NO_REFILL_LINE' | 'NO_BOTTLE_HISTORY' | 'RETURNED' | 'CAPPED';

/**
 * Đơn có được thưởng không (THUẦN). `refillProductIds`: gói Refill trong đơn (đã bỏ quà 0đ và dòng đã trả hết). `bottlesOwnedBefore`: id chai khách đã nhận
 * ở đơn giao trước đơn này. `pairs`: id chai → id gói Refill. Đủ điều kiện khi ít nhất một gói Refill trong đơn có chai ghép cặp mà khách đã nhận trước đó.
 */
export function decideRefillSwap(input: {
  refillProductIds: readonly string[];
  bottlesOwnedBefore: ReadonlySet<string>;
  pairs: ReadonlyMap<string, string>;
  hasActiveReturn: boolean;
  rewardsInCapWindow: number;
}): RefillSwapDecision {
  if (input.refillProductIds.length === 0) return 'NO_REFILL_LINE';
  if (input.hasActiveReturn) return 'RETURNED';
  const owned = [...input.bottlesOwnedBefore].filter((b) => input.pairs.has(b)).map((b) => input.pairs.get(b)!);
  const matched = input.refillProductIds.some((r) => owned.includes(r));
  if (!matched) return 'NO_BOTTLE_HISTORY';
  if (input.rewardsInCapWindow >= REFILL_SWAP_USER_CAP) return 'CAPPED';
  return 'REWARD';
}
