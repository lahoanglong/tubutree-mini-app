import { createHash } from 'node:crypto';
import { VN_OFFSET_MS } from '../../common/vn-time';

/** Cờ tắt mặc định: bật thì hàng đợi an toàn (cart-recovery.service.ts) thay đường nhắc mỗi giờ của RemarketingService. */
export const CART_RECOVERY_SAFE_ENABLED_KEY = 'remarketing.cart_recovery_safe_enabled';
/** Giỏ không đổi ít nhất ngần này giờ mới xếp hàng nhắc. Trần giờ dùng chung remarketing.cart_abandon_max_hours. */
export const CART_RECOVERY_MIN_HOURS_KEY = 'remarketing.cart_recovery_min_hours';
/** Khung giờ gửi (giờ VN): từ start tới trước end, start < end, không qua nửa đêm. */
export const CART_RECOVERY_SEND_START_HOUR_KEY = 'remarketing.cart_recovery_send_start_hour';
export const CART_RECOVERY_SEND_END_HOUR_KEY = 'remarketing.cart_recovery_send_end_hour';
export const CART_RECOVERY_DEFAULT_MIN_HOURS = 4;
export const CART_RECOVERY_DEFAULT_SEND_START_HOUR = 9;
export const CART_RECOVERY_DEFAULT_SEND_END_HOUR = 20;
/** Một giỏ nhận nhiều nhất một tin nhắc trong ngần này ngày, kể cả khi khách đặt đơn rồi bỏ giỏ mới (cùng nhịp với nhắc Zalo của MSS). */
export const CART_RECOVERY_COOLDOWN_DAYS = 7;
/** Giỏ dồn từ đêm được rải trong ngần này phút đầu khung giờ để không bắn cùng lúc lúc mở khung. */
export const CART_RECOVERY_JITTER_MINUTES = 45;

const HOUR_MS = 3_600_000;

export interface SendWindow {
  startHour: number;
  endHour: number;
}

export function isValidSendWindow(w: SendWindow): boolean {
  return Number.isInteger(w.startHour) && Number.isInteger(w.endHour) && w.startHour >= 0 && w.endHour <= 23 && w.startHour < w.endHour;
}

function vnHour(t: Date): number {
  return new Date(t.getTime() + VN_OFFSET_MS).getUTCHours();
}

export function inSendWindow(t: Date, w: SendWindow): boolean {
  const h = vnHour(t);
  return h >= w.startHour && h < w.endHour;
}

/** Số phút lệch cố định theo giỏ: cùng giỏ luôn cùng phút, các giỏ rải đều trong CART_RECOVERY_JITTER_MINUTES. */
export function jitterMinutes(key: string): number {
  return createHash('sha256').update(key).digest().readUInt32BE(0) % CART_RECOVERY_JITTER_MINUTES;
}

/**
 * Mốc gửi sớm nhất từ `t` nằm trong khung giờ: đang trong khung thì giữ nguyên; ngoài khung thì dời tới giờ mở khung kế tiếp (giờ VN)
 * cộng phút lệch theo `jitterKey`. Khung tối thiểu một giờ (start < end, số nguyên) nên phút lệch không đẩy mốc ra khỏi khung.
 */
export function snapToSendWindow(t: Date, w: SendWindow, jitterKey: string): Date {
  if (inSendWindow(t, w)) return t;
  const vn = new Date(t.getTime() + VN_OFFSET_MS);
  const startToday = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate(), w.startHour) - VN_OFFSET_MS;
  const start = vnHour(t) < w.startHour ? startToday : startToday + 24 * HOUR_MS;
  return new Date(start + jitterMinutes(jitterKey) * 60_000);
}

export type CartRecoveryCloseReason = 'ORDERED' | 'EMPTY' | 'INELIGIBLE' | 'EXPIRED' | 'REMINDED';

export type CartRecoveryDecision =
  | { kind: 'send'; abandonedAt: Date }
  | { kind: 'cancel'; reason: CartRecoveryCloseReason }
  | { kind: 'reschedule'; abandonedAt: Date; dueAt: Date };

export interface CartRecoveryDecisionInput {
  reminder: { cartId: string; abandonedAt: Date };
  /** null: giỏ đã mất (khoá ngoại xoá theo nên hiếm gặp). */
  cart: { updatedAt: Date; abandonRemindedAt: Date | null; sellableItemCount: number } | null;
  /** Khách còn là tài khoản đã đăng nhập, không bị khoá. */
  eligibleUser: boolean;
  /** Đơn mới nhất của khách (null nếu không có đơn nào sau mốc bỏ quên sớm nhất của lô). */
  lastOrderAt: Date | null;
  now: Date;
  minHours: number;
  maxHours: number;
  window: SendWindow;
}

/** Kiểm lại ngay trước khi gửi: tin chỉ đi khi giỏ vẫn còn món bán được, khách chưa đặt đơn, không sửa giỏ gần đây và giỏ chưa quá cũ. */
export function decideCartRecovery(i: CartRecoveryDecisionInput): CartRecoveryDecision {
  if (!i.cart) return { kind: 'cancel', reason: 'EMPTY' };
  if (!i.eligibleUser) return { kind: 'cancel', reason: 'INELIGIBLE' };
  // Đường nhắc mỗi giờ đã nhắc giỏ này sau khi dòng được xếp (cờ an toàn bị tắt rồi bật lại giữa chừng): không gửi tin thứ hai.
  if (i.cart.abandonRemindedAt && i.cart.abandonRemindedAt >= i.reminder.abandonedAt) return { kind: 'cancel', reason: 'REMINDED' };
  if (i.lastOrderAt && i.lastOrderAt > i.reminder.abandonedAt) return { kind: 'cancel', reason: 'ORDERED' };
  if (i.cart.sellableItemCount <= 0) return { kind: 'cancel', reason: 'EMPTY' };
  const idleMs = i.now.getTime() - i.cart.updatedAt.getTime();
  if (idleMs > i.maxHours * HOUR_MS) return { kind: 'cancel', reason: 'EXPIRED' };
  if (idleMs < i.minHours * HOUR_MS) {
    const due = new Date(i.cart.updatedAt.getTime() + i.minHours * HOUR_MS);
    return { kind: 'reschedule', abandonedAt: i.cart.updatedAt, dueAt: snapToSendWindow(due, i.window, i.reminder.cartId) };
  }
  return { kind: 'send', abandonedAt: i.cart.updatedAt };
}
