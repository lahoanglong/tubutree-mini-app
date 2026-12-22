import type { ParcelKind } from '@tubutree/shared-types';
import { fillCopy } from '../shop-copy';

/**
 * Các kiện của một lần đặt tách theo nơi giao (Tubu Tree toàn quốc, Thực phẩm giao ngày mai, Hoa theo ngày/khung): mỗi kiện một dòng gọn có
 * mã đơn, trạng thái và lịch giao. Tiến trình chi tiết và nút hỗ trợ đã có ở trang chi tiết đơn nên không lặp ở đây.
 * Thuần: nơi gọi truyền `now`, không đọc đồng hồ, mạng.
 */

export interface ParcelCard {
  code: string;
  /** Kiện của chính đơn đang xem. */
  current: boolean;
  kind: ParcelKind;
  title: string;
  status: string;
  /** Lịch giao dự kiến; null khi kiện đã huỷ/hoàn hoặc chưa có ngày. */
  eta: string | null;
}

type ParcelInfo = { kind: ParcelKind; deliveryDate: string | null; slot: string | null };

export interface ParcelOrderInput {
  code: string;
  status: string;
  parcel?: ParcelInfo;
  /** Ai giao đơn đang xem; `fulfillerName` là cùng thông tin của đơn anh em. Thiếu (API cũ) thì coi là Tubu Tree. */
  fulfilment?: { name: string };
  siblings?: { code: string; status: string; parcel?: ParcelInfo; fulfillerName?: string }[];
}

const KIND_ORDER: Record<ParcelKind, number> = { tubu: 0, food: 1, flower: 2 };
const VN_OFFSET_MS = 7 * 3_600_000;
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const vnToday = (now: Date) => new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
const slotText = (slot: string) => slot.replace('-', '–');

/**
 * Lịch giao một kiện: Thực phẩm theo ngày máy chủ đã tính; Hoa theo ngày và khung khách chọn (hôm nay ghi "hôm nay", không hứa hoả tốc vì
 * khung có thể đã qua; luật hứa hoả tốc ở flowerExpressPolicy); hàng thường dùng `tubuEta` (chỉ kiện đang xem). Không có ngày thì không đoán.
 */
export function parcelEta(kind: ParcelKind, status: string, p: { deliveryDate: string | null; slot: string | null }, now: Date, tubuEta: string | null = null): string | null {
  if (status === 'DELIVERED' || status === 'CANCELLED' || status === 'RETURNED') return null;
  if (kind === 'tubu') return tubuEta;
  if (!p.deliveryDate) return null;
  if (kind === 'food') return fillCopy('parcel.eta.date', { date: ddmm(p.deliveryDate) });
  const date = p.deliveryDate === vnToday(now) ? fillCopy('parcel.today') : ddmm(p.deliveryDate);
  return p.slot ? fillCopy('parcel.eta.flowerSlot', { date, slot: slotText(p.slot) }) : fillCopy('parcel.eta.flowerDay', { date });
}

/**
 * Dòng của mọi kiện cùng lần đặt, kiện đang xem lẫn các đơn anh em; rỗng khi đơn không bị tách (không có đơn anh em), để nơi gọi giữ giao diện cũ.
 * Thứ tự cố định Tubu, Thực phẩm, Hoa rồi theo mã đơn. API cũ chưa trả `parcel` thì coi là kiện Tubu.
 */
export function buildParcelCards(o: ParcelOrderInput, opts: { now: Date; currentTubuEta?: string | null }): ParcelCard[] {
  const sibs = o.siblings ?? [];
  if (sibs.length === 0) return [];
  const none: ParcelInfo = { kind: 'tubu', deliveryDate: null, slot: null };
  return [{ ...o, fulfillerName: o.fulfilment?.name, current: true }, ...sibs.map((s) => ({ ...s, current: false }))]
    .map((r): ParcelCard => {
      const p = r.parcel ?? none;
      return {
        code: r.code,
        current: r.current,
        kind: p.kind,
        // Kiện thường mang tên bên giao: gian đối tác ngoài khu Thực phẩm/Hoa cũng rơi vào loại này.
        title: fillCopy(`parcel.kind.${p.kind}`, { name: r.fulfillerName ?? 'Tubu Tree' }),
        status: r.status,
        eta: parcelEta(p.kind, r.status, p, opts.now, r.current ? (opts.currentTubuEta ?? null) : null),
      };
    })
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.code.localeCompare(b.code));
}
