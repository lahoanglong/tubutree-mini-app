import type { OrderStatus, PaymentMethod, PaymentStatus } from '@tubutree/shared-types';

// Tách khỏi refund-rules.ts: thẻ Việc cần làm của Trang chủ chỉ cần hai luật này, import refund-rules.ts kéo cả bộ luật hoàn tiền/đổi trả vào entry Mini.

/** Đơn trả trước đang chờ tiền và còn hạn — hiện "Thanh toán trước HH:mm dd/MM/yyyy". */
export function showsPaymentDeadline(o: { status: OrderStatus; paymentStatus: PaymentStatus; paymentDeadline?: string | null }): boolean {
  return o.status === 'PENDING_PAYMENT' && o.paymentStatus === 'UNPAID' && !!o.paymentDeadline;
}

/**
 * Đơn COD còn chờ khách xác nhận ở Checkout SDK của Zalo, Tubu chưa nhận xử lý tay và chưa quá hạn: dùng cho nút mở lại SDK ở thẻ đơn và Trang chủ.
 * Quá hạn thì cron sắp huỷ đơn nên không mời nữa; không có hạn (hoặc hạn không đọc được) thì giữ như cũ. Đơn chuyển khoản đặt trên web trả trên web.
 */
export function canPayOrderNow(
  o: { status: OrderStatus; paymentMethod: PaymentMethod; manualHandling?: boolean; paymentDeadline?: string | null },
  now: number = Date.now(),
): boolean {
  if (o.status !== 'PENDING_PAYMENT' || (o.paymentMethod !== 'COD' && o.paymentMethod !== 'ZALOPAY') || o.manualHandling) return false;
  const deadline = o.paymentDeadline ? Date.parse(o.paymentDeadline) : Number.NaN;
  return Number.isNaN(deadline) || deadline > now;
}
