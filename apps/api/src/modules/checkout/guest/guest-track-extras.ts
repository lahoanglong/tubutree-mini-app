/**
 * Phần giao hàng của trang theo dõi đơn khách vãng lai (tubu-w100): đơn có được hiện ngày giao dự kiến không, và hãng + mã vận đơn khi đã bàn giao.
 * Cùng luật với chi tiết đơn của khách đăng nhập (`orderDeliveryEtaLabel`): không hứa ngày cho đơn gian hàng đối tác tự giao, đơn Tubu đang xử lý tay
 * (hàng đã ở hãng vận chuyển mà vẫn chờ tiền) hay đơn có món đặt trước. Mã vận đơn là mã tra cứu của hãng: trang tra cứu công khai của hãng có thể hiện phần che của tên và khu vực nhận, nên chỉ trả khi đã bàn giao và chỉ qua đường dẫn có khoá theo dõi.
 */
export interface GuestTrackExtrasOrder {
  status: string;
  fulfiller: string;
  autoCancelBlockedAt?: Date | null;
  shippingCode?: string | null;
  shippingPartner?: string | null;
}

export interface GuestTrackExtras {
  etaEligible: boolean;
  shippingPartner: string | null;
  shippingCode: string | null;
}

const SHIPPED = new Set(['SHIPPING', 'DELIVERED']);
const MAX_LEN = 64;

const clean = (v: string | null | undefined): string | null => {
  const t = typeof v === 'string' ? v.trim() : '';
  return t === '' ? null : t.slice(0, MAX_LEN);
};

export function guestTrackExtras(order: GuestTrackExtrasOrder, items: readonly { backorderedQty?: number | null }[]): GuestTrackExtras {
  const manual = order.status === 'PENDING_PAYMENT' && !!order.autoCancelBlockedAt;
  const backordered = items.some((it) => (it.backorderedQty ?? 0) > 0);
  const shipped = SHIPPED.has(order.status);
  return {
    etaEligible: order.fulfiller === 'TUBU' && !manual && !backordered,
    shippingPartner: shipped ? clean(order.shippingPartner) : null,
    shippingCode: shipped ? clean(order.shippingCode) : null,
  };
}
