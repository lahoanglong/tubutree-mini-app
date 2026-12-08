import { isChodeliSku, isFlowerProductSlug } from '@tubutree/shared-types';

/** Ba mảng bán hàng của Tubu Tree và nhóm "lẫn" (đơn có hàng của nhiều mảng, hay không có dòng nào). */
export const VERTICALS = ['household', 'food', 'flower', 'mixed'] as const;
export type Vertical = (typeof VERTICALS)[number];

/** Một đơn đã gom: chỉ trạng thái, tiền và danh sách SKU/slug của các dòng. Không có tên, SĐT, địa chỉ. */
export interface VerticalOrderRow {
  status: string;
  paymentStatus: string;
  total: number;
  skus: readonly (string | null | undefined)[];
  slugs: readonly (string | null | undefined)[];
}

export interface VerticalFunnelRow {
  vertical: Vertical;
  /** Đơn đặt trong khoảng ngày, mọi trạng thái. */
  placed: number;
  /** Đơn đã được xác nhận trở đi (đã thanh toán hoặc COD đã chốt): không tính chờ thanh toán, huỷ, trả. */
  confirmed: number;
  delivered: number;
  cancelledOrReturned: number;
  /** Tổng tiền đơn còn hiệu lực (xác nhận, đóng gói, đang giao, đã giao), cùng định nghĩa GMV của báo cáo doanh thu. */
  gmv: number;
  /** confirmed / placed (%, 1 chữ số); null khi chưa có đơn. */
  confirmRatePct: number | null;
  deliverRatePct: number | null;
}

const LIVE = new Set(['CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED']);
const DEAD = new Set(['CANCELLED', 'RETURNED']);

/**
 * Mảng của một đơn theo hàng trong đơn: toàn SKU Chợ Deli (`CDL-`) là food, toàn slug `lveb-` là flower, toàn hàng khác là household.
 * Đơn có hàng của nhiều mảng, hoặc không có dòng nào, là mixed (không đoán).
 */
export function verticalOfOrder(o: Pick<VerticalOrderRow, 'skus' | 'slugs'>): Vertical {
  const n = Math.max(o.skus.length, o.slugs.length);
  if (n === 0) return 'mixed';
  const kinds = new Set<Vertical>();
  for (let i = 0; i < n; i++) {
    const sku = o.skus[i];
    const slug = o.slugs[i];
    kinds.add(isChodeliSku(sku) ? 'food' : typeof slug === 'string' && isFlowerProductSlug(slug) ? 'flower' : 'household');
  }
  return kinds.size === 1 ? [...kinds][0]! : 'mixed';
}

const pct = (num: number, den: number): number | null => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);

export function foldVerticalFunnel(rows: readonly VerticalOrderRow[]): VerticalFunnelRow[] {
  const acc = new Map<Vertical, { placed: number; confirmed: number; delivered: number; dead: number; gmv: number }>(VERTICALS.map((v) => [v, { placed: 0, confirmed: 0, delivered: 0, dead: 0, gmv: 0 }]));
  for (const r of rows) {
    const a = acc.get(verticalOfOrder(r))!;
    a.placed += 1;
    if (LIVE.has(r.status)) {
      a.confirmed += 1;
      a.gmv += r.total;
    }
    if (r.status === 'DELIVERED') a.delivered += 1;
    if (DEAD.has(r.status)) a.dead += 1;
  }
  return VERTICALS.map((v) => {
    const a = acc.get(v)!;
    return { vertical: v, placed: a.placed, confirmed: a.confirmed, delivered: a.delivered, cancelledOrReturned: a.dead, gmv: a.gmv, confirmRatePct: pct(a.confirmed, a.placed), deliverRatePct: pct(a.delivered, a.placed) };
  });
}
