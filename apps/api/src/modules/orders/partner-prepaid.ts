import type { Order, Prisma } from '@prisma/client';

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

/** Các đơn gian hàng được thấy: bỏ đơn mà `isPartnerAwaitingMoney` đúng. */
export const VISIBLE_TO_PARTNER_WHERE = {
  NOT: { fulfiller: 'MERCHANT', paymentMethod: 'BANK_TRANSFER', paymentHoldUntil: { not: null }, paidAt: null },
} satisfies Prisma.OrderWhereInput;
