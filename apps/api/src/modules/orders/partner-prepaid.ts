import type { Order, Prisma } from '@prisma/client';
import { PAYMENT_UNLINKED_HOLD_HOURS } from './pending-payment-hold';
import { FLASH_HOLD_BANK_TRANSFER_GRACE_MS } from './pending-payment-ttl';

/**
 * Đơn đối tác tự giao mà khách chuyển khoản trước cho Tubu (checkout/partner-transfer.ts). Nhận ra bằng chính các cột của đơn, không đọc cờ: tắt cờ
 * thì đơn đã đặt vẫn phải trả, giao và hoàn đúng. `paymentHoldUntil` phân biệt với đơn đối tác chuyển khoản của gói định kỳ (không có hạn này).
 */
type PartnerPrepaidFacts = Pick<Order, 'fulfiller' | 'paymentMethod' | 'paymentHoldUntil'>;

export function isPartnerPrepaid(o: PartnerPrepaidFacts): boolean {
  return o.fulfiller === 'MERCHANT' && o.paymentMethod === 'BANK_TRANSFER' && !!o.paymentHoldUntil;
}

/** Tubu chưa từng nhận tiền của đơn: gian hàng không được báo và không thấy đơn, kể cả khi đơn đã huỷ. `paidAt` còn nguyên sau khi hoàn tiền. */
export function isPartnerAwaitingMoney(o: PartnerPrepaidFacts & Pick<Order, 'paidAt'>): boolean {
  return isPartnerPrepaid(o) && !o.paidAt;
}

export const PARTNER_AUTO_CANCEL_SELECT = {
  fulfiller: true,
  paymentMethod: true,
  paymentHoldUntil: true,
  status: true,
  paymentStatus: true,
  createdAt: true,
  autoCancelBlockedAt: true,
  paymentUnlinkedAt: true,
  paymentUnlinkedFirstAt: true,
  pancakeAttention: true,
  pancakePaidReported: true,
} satisfies Prisma.OrderSelect;

/**
 * Lúc PendingPaymentExpiryCron tự huỷ đơn: hạn khách trả cộng khoảng ân hạn đối soát (`expireFlashHolds`), không muộn hơn hạn chờ tiền chung
 * (`cancelExpired`). Đơn đang có việc Pancake hay đã nhận một phần tiền thì lượt hạn ngắn bỏ qua, chỉ còn hạn chung. Khoản Pancake chưa gắn đúng đơn
 * chỉ hoãn cả hai lượt PAYMENT_UNLINKED_HOLD_HOURS (`paymentUnlinkedHoldOverWhere`). Null: hệ thống không tự huỷ, người trực phải xem đơn.
 */
export function partnerAutoCancelAt(o: Pick<Order, keyof typeof PARTNER_AUTO_CANCEL_SELECT>, ttlHours: number): Date | null {
  if (!isPartnerPrepaid(o) || o.status !== 'PENDING_PAYMENT' || o.paymentStatus !== 'UNPAID' || o.autoCancelBlockedAt) return null;
  const ttlAt = o.createdAt.getTime() + ttlHours * 3_600_000;
  const holdSkipped = !!o.pancakeAttention || (o.pancakePaidReported ?? 0) > 0;
  const cancelAt = holdSkipped ? ttlAt : Math.min(ttlAt, o.paymentHoldUntil!.getTime() + FLASH_HOLD_BANK_TRANSFER_GRACE_MS);
  if (!o.paymentUnlinkedAt) return new Date(cancelAt);
  return new Date(Math.max(cancelAt, (o.paymentUnlinkedFirstAt ?? o.paymentUnlinkedAt).getTime() + PAYMENT_UNLINKED_HOLD_HOURS * 3_600_000));
}

/** Các đơn gian hàng được thấy: bỏ đơn mà `isPartnerAwaitingMoney` đúng. */
export const VISIBLE_TO_PARTNER_WHERE = {
  NOT: { fulfiller: 'MERCHANT', paymentMethod: 'BANK_TRANSFER', paymentHoldUntil: { not: null }, paidAt: null },
} satisfies Prisma.OrderWhereInput;
