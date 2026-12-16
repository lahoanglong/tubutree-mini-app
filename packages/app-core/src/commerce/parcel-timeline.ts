import { FLOWER_SAME_DAY_LABEL, type ParcelKind } from '@tubutree/shared-types';
import { fillCopy } from '../shop-copy';
import { buildOrderTimelineSteps, type OrderTimelineStep } from './order-timeline';

/**
 * Các kiện của một lần đặt tách theo nơi giao (Tubu Tree toàn quốc, Thực phẩm giao ngày mai, Hoa hoả tốc/chọn khung giờ): mỗi kiện một thẻ
 * có tiến trình 4 bước riêng, lịch giao dự kiến và mã đơn riêng. Thuần: nơi gọi truyền `now`, không đọc đồng hồ, mạng.
 */

export interface ParcelCard {
  code: string;
  /** Kiện của chính đơn đang xem. */
  current: boolean;
  kind: ParcelKind;
  title: string;
  scope: string;
  /** Ai giao ("Tubu Tree", tên gian hàng đối tác); trống khi API cũ chưa trả. */
  fulfiller: string | null;
  status: string;
  total: number;
  steps: OrderTimelineStep[];
  /** Lịch giao dự kiến; null khi kiện đã huỷ/hoàn hoặc chưa có ngày. */
  eta: string | null;
}

export interface ParcelOrderInput {
  code: string;
  status: string;
  total: number;
  fulfilment?: { name: string };
  parcel?: { kind: ParcelKind; deliveryDate: string | null; slot: string | null };
  siblings?: { code: string; status: string; total: number; fulfillerName?: string; parcel?: { kind: ParcelKind; deliveryDate: string | null; slot: string | null } }[];
}

const KIND_ORDER: Record<ParcelKind, number> = { tubu: 0, food: 1, flower: 2 };
const VN_OFFSET_MS = 7 * 3_600_000;
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const vnToday = (now: Date) => new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
const slotText = (slot: string) => slot.replace('-', '–');

/** Lịch giao một kiện: Thực phẩm theo ngày máy chủ đã tính, Hoa hoả tốc khi ngày giao là hôm nay (hoặc không ghi ngày), hàng thường dùng `tubuEta` (chỉ kiện đang xem). */
export function parcelEta(kind: ParcelKind, status: string, p: { deliveryDate: string | null; slot: string | null }, now: Date, tubuEta: string | null = null): string | null {
  if (status === 'DELIVERED') return fillCopy('parcel.eta.done');
  if (status === 'CANCELLED' || status === 'RETURNED') return null;
  if (kind === 'food') return p.deliveryDate ? fillCopy('parcel.eta.date', { date: ddmm(p.deliveryDate) }) : null;
  if (kind === 'flower') {
    if (!p.deliveryDate || p.deliveryDate === vnToday(now)) return p.slot ? `${FLOWER_SAME_DAY_LABEL} (${slotText(p.slot)})` : fillCopy('parcel.eta.flowerToday');
    return p.slot ? fillCopy('parcel.eta.flowerSlot', { date: ddmm(p.deliveryDate), slot: slotText(p.slot) }) : fillCopy('parcel.eta.date', { date: ddmm(p.deliveryDate) });
  }
  return tubuEta;
}

/**
 * Thẻ của mọi kiện cùng lần đặt, kiện đang xem lẫn các đơn anh em; rỗng khi đơn không bị tách (không có đơn anh em), để nơi gọi giữ giao diện cũ.
 * Thứ tự cố định Tubu, Thực phẩm, Hoa rồi theo mã đơn. API cũ chưa trả `parcel` thì coi là kiện Tubu.
 */
export function buildParcelCards(o: ParcelOrderInput, opts: { now: Date; currentTubuEta?: string | null }): ParcelCard[] {
  const sibs = o.siblings ?? [];
  if (sibs.length === 0) return [];
  const none = { kind: 'tubu' as const, deliveryDate: null, slot: null };
  const raw = [
    { code: o.code, current: true, status: o.status, total: o.total, fulfiller: o.fulfilment?.name ?? null, parcel: o.parcel ?? none },
    ...sibs.map((s) => ({ code: s.code, current: false, status: s.status, total: s.total, fulfiller: s.fulfillerName ?? null, parcel: s.parcel ?? none })),
  ];
  return raw
    .map((r): ParcelCard => ({
      code: r.code,
      current: r.current,
      kind: r.parcel.kind,
      title: fillCopy(`parcel.kind.${r.parcel.kind}`),
      scope: fillCopy(`parcel.scope.${r.parcel.kind}`),
      fulfiller: r.fulfiller,
      status: r.status,
      total: r.total,
      steps: buildOrderTimelineSteps(r.status),
      eta: parcelEta(r.parcel.kind, r.status, r.parcel, opts.now, r.current ? (opts.currentTubuEta ?? null) : null),
    }))
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.code.localeCompare(b.code));
}
