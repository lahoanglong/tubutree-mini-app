import type { OrderStatus, PaymentMethod, PaymentStatus } from '@tubutree/shared-types';

// Tách khỏi refund-rules.ts: thẻ Việc cần làm của Trang chủ chỉ cần hai luật này, import refund-rules.ts kéo cả bộ luật hoàn tiền/đổi trả vào entry Mini.

/** Đơn trả trước đang chờ tiền và còn hạn — hiện "Thanh toán trước HH:mm dd/MM/yyyy". */
export function showsPaymentDeadline(o: { status: OrderStatus; paymentStatus: PaymentStatus; paymentDeadline?: string | null }): boolean {
  return o.status === 'PENDING_PAYMENT' && o.paymentStatus === 'UNPAID' && !!o.paymentDeadline;
}

/**
 * Đơn chuyển khoản còn chờ tiền, Tubu chưa nhận xử lý tay và chưa quá hạn — dùng chung cho nút "Thanh toán ngay" ở chi tiết
 * đơn và thẻ đơn. Quá hạn thì cron sắp huỷ đơn nên không mời trả nữa; không có hạn (hoặc hạn không đọc được) thì giữ như cũ.
 */
export function canPayOrderNow(
  o: { status: OrderStatus; paymentMethod: PaymentMethod; manualHandling?: boolean; paymentDeadline?: string | null },
  now: number = Date.now(),
): boolean {
  if (o.status !== 'PENDING_PAYMENT' || o.paymentMethod !== 'BANK_TRANSFER' || o.manualHandling) return false;
  const deadline = o.paymentDeadline ? Date.parse(o.paymentDeadline) : Number.NaN;
  return Number.isNaN(deadline) || deadline > now;
}
