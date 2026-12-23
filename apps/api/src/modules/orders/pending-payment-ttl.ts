import type { SystemConfigService } from '../system-config/system-config.service';
import { PREPAID_METHODS } from './order-transition';
import { isAwaitingZaloCod } from './zalo-cod-hold';

export const PENDING_PAYMENT_TTL_KEY = 'orders.pending_payment_ttl_hours';
export const DEFAULT_PENDING_PAYMENT_TTL_HOURS = 24;
/** Đơn đại lý "Trả trước" (chuyển khoản theo hợp đồng) được chờ lâu hơn khách lẻ: đơn sỉ, kế toán đại lý duyệt chi. */
export const DEALER_PENDING_PAYMENT_TTL_KEY = 'orders.dealer_pending_payment_ttl_hours';
export const DEFAULT_DEALER_PENDING_PAYMENT_TTL_HOURS = 72;
// Sàn 1 giờ: lỡ tay đặt 0 thì đơn khách vừa đặt (đang mở app ngân hàng chuyển khoản) bị huỷ ngay lượt sau.
export const MIN_TTL_HOURS = 1;
export const MAX_TTL_HOURS = 24 * 30;

/** TTL đơn trả trước chờ thanh toán (giờ), kẹp trong [MIN, MAX] — dùng chung cho cron huỷ, hạn ghi trên QR và tin báo. */
export async function readPendingPaymentTtlHours(
  systemConfig: Pick<SystemConfigService, 'get'>,
  key: string = PENDING_PAYMENT_TTL_KEY,
  fallback: number = DEFAULT_PENDING_PAYMENT_TTL_HOURS,
): Promise<number> {
  const raw = await systemConfig.get<unknown>(key, fallback);
  const n = typeof raw === 'number' ? raw : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_TTL_HOURS, Math.max(MIN_TTL_HOURS, n));
}

/**
 * Hạn giữ hàng (phút) của đơn trả trước có suất Giờ vàng: suất rất ít mà khách đặt rồi bỏ không trả thì suất bị khoá cả ngày, khách
 * khác thấy "hết suất". 0 = tắt (đơn Giờ vàng chờ như đơn thường). Đặt lúc tạo đơn vào `orders.paymentHoldUntil`, nên đổi cấu hình
 * chỉ áp cho đơn đặt sau đó.
 */
export const FLASH_HOLD_MINUTES_KEY = 'orders.flash_hold_minutes';
export const DEFAULT_FLASH_HOLD_MINUTES = 15;
// Sàn 5 phút: đủ cho khách mở app ngân hàng chuyển khoản hoặc qua cổng ví; trần 4 giờ: dài hơn thì dùng hạn thường.
export const MIN_FLASH_HOLD_MINUTES = 5;
export const MAX_FLASH_HOLD_MINUTES = 240;

/** Đọc FLASH_HOLD_MINUTES_KEY: 0 là tắt, số khác kẹp trong [MIN, MAX], sai kiểu hay đọc lỗi thì mặc định. */
export async function readFlashHoldMinutes(systemConfig: Pick<SystemConfigService, 'get'> | undefined): Promise<number> {
  if (!systemConfig) return DEFAULT_FLASH_HOLD_MINUTES;
  let raw: unknown;
  try {
    raw = await systemConfig.get<unknown>(FLASH_HOLD_MINUTES_KEY, DEFAULT_FLASH_HOLD_MINUTES);
  } catch {
    return DEFAULT_FLASH_HOLD_MINUTES;
  }
  if (raw === 0) return 0;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_FLASH_HOLD_MINUTES;
  return Math.min(MAX_FLASH_HOLD_MINUTES, Math.max(MIN_FLASH_HOLD_MINUTES, Math.round(raw)));
}

/**
 * Lệnh cổng (ZaloPay/VNPay) sống tối đa 15 phút: lượt huỷ theo hạn giữ hàng chừa đơn có lệnh chưa xong mở trong chừng này phút,
 * để khách đang trả dở không bị huỷ ngay trước khi callback về.
 */
export const FLASH_HOLD_GATEWAY_GRACE_MS = 20 * 60_000;
/**
 * Chuyển khoản được ghép qua Pancake, lượt đối soát dự phòng chạy 10–15 phút: đơn chuyển khoản chỉ bị huỷ sau hạn giữ hàng cộng
 * chừng này. Khách vẫn thấy hạn giữ hàng gốc (sớm hơn), nên khoảng ân hạn chỉ làm khách an toàn hơn.
 */
export const FLASH_HOLD_BANK_TRANSFER_GRACE_MS = 30 * 60_000;
// Không ghi "Giờ vàng": đơn anh em tách cùng lượt đặt (không có món Giờ vàng) cũng mang hạn giữ hàng này.
export const FLASH_HOLD_OVER_MESSAGE = 'Đơn đã quá hạn giữ hàng, không mở thanh toán mới được nữa. Đơn sẽ tự huỷ trong ít phút, sau đó bạn đặt lại nhé.';

/** Đơn đã quá hạn giữ hàng Giờ vàng: không mở lệnh thanh toán mới (khách mở lệnh liên tục sẽ giữ suất mãi). */
export function isFlashHoldOver(order: { paymentHoldUntil?: Date | null }, now: Date = new Date()): boolean {
  return !!order.paymentHoldUntil && order.paymentHoldUntil.getTime() <= now.getTime();
}

/** TTL đơn đại lý "Trả trước" (SELLER-7). */
export function readDealerPendingPaymentTtlHours(systemConfig: Pick<SystemConfigService, 'get'>): Promise<number> {
  return readPendingPaymentTtlHours(systemConfig, DEALER_PENDING_PAYMENT_TTL_KEY, DEFAULT_DEALER_PENDING_PAYMENT_TTL_HOURS);
}

export interface PaymentDeadlineFacts {
  type: string;
  status: string;
  paymentStatus: string;
  paymentMethod: string;
  createdAt: Date | string;
  autoCancelBlockedAt?: Date | string | null;
  /** Hạn giữ hàng ngắn của đơn Giờ vàng; có thì hạn là mốc sớm hơn giữa hạn này và hạn thường. */
  paymentHoldUntil?: Date | string | null;
}

/**
 * Hạn thanh toán ghi cho khách (chi tiết đơn, trang QR) — đúng mốc và đúng điều kiện cron tự huỷ (PendingPaymentExpiryCron):
 * đơn lẻ/đại lý trả trước đang chờ tiền, TTL riêng cho đơn đại lý. Null khi cron không huỷ đơn này, kể cả khi hệ thống đã thôi
 * tự huỷ vì hàng đã bàn giao vận chuyển (autoCancelBlockedAt) — không hứa "quá hạn đơn sẽ tự huỷ" cho đơn sẽ không bị huỷ.
 */
export async function pendingPaymentDeadline(
  order: PaymentDeadlineFacts,
  systemConfig: Pick<SystemConfigService, 'get'>,
): Promise<string | null> {
  if (order.status !== 'PENDING_PAYMENT' || order.paymentStatus !== 'UNPAID') return null;
  if (order.type !== 'RETAIL' && order.type !== 'DEALER') return null;
  if (!(PREPAID_METHODS as readonly string[]).includes(order.paymentMethod) && !isAwaitingZaloCod(order)) return null;
  if (order.autoCancelBlockedAt) return null;
  const hours =
    order.type === 'DEALER' ? await readDealerPendingPaymentTtlHours(systemConfig) : await readPendingPaymentTtlHours(systemConfig);
  const ttlAt = new Date(order.createdAt).getTime() + hours * 3_600_000;
  const holdAt = order.paymentHoldUntil ? new Date(order.paymentHoldUntil).getTime() : Number.NaN;
  return new Date(Number.isFinite(holdAt) ? Math.min(ttlAt, holdAt) : ttlAt).toISOString();
}

/**
 * Hạn thanh toán cho cả một trang đơn (danh sách): đọc mỗi khoá TTL tối đa một lần dù có nhiều đơn chờ tiền, và không đọc
 * gì nếu trang không có đơn nào cần hạn. Khoá theo `id` đơn.
 */
export async function pendingPaymentDeadlines(
  orders: readonly (PaymentDeadlineFacts & { id: string })[],
  systemConfig: Pick<SystemConfigService, 'get'>,
): Promise<Map<string, string | null>> {
  const reads = new Map<string, Promise<unknown>>();
  const readOnce: Pick<SystemConfigService, 'get'> = {
    get: <T>(key: string, fallback?: T) => {
      let read = reads.get(key);
      if (!read) {
        read = systemConfig.get<T>(key, fallback);
        reads.set(key, read);
      }
      return read as Promise<T>;
    },
  };
  const entries = await Promise.all(orders.map(async (o) => [o.id, await pendingPaymentDeadline(o, readOnce)] as const));
  return new Map(entries);
}
