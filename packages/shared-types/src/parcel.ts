/**
 * Kiện của một đơn tách theo nơi giao: Tubu (toàn quốc), Thực phẩm (giao D+1) hay Hoa (hoả tốc/chọn khung giờ). Thuần, không đọc DB hay đồng hồ.
 * Máy chủ ghi `shippingAddress.food` (ngày giao tính lúc đặt) và `shippingAddress.flower` (ngày + khung giờ) vào đúng kiện có hàng khu đó.
 */
export type ParcelKind = 'tubu' | 'food' | 'flower';

export interface ParcelDelivery {
  kind: ParcelKind;
  /** Ngày giao dự kiến YYYY-MM-DD (Thực phẩm: ngày giao D+1; Hoa: ngày khách chọn); null khi kiện thường hoặc đơn cũ thiếu. */
  deliveryDate: string | null;
  /** Khung giờ giao hoa `HH:MM-HH:MM`; null ở kiện khác. */
  slot: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SLOT = /^\d{2}:\d{2}-\d{2}:\d{2}$/;
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown, re: RegExp): string | null => (typeof v === 'string' && re.test(v) ? v : null);

/** Đọc loại kiện + lịch giao từ JSON `shippingAddress` của đơn. Hoa thắng Thực phẩm nếu cả hai khoá có (đơn tách không để lẫn). */
export function parcelOfShippingAddress(addr: unknown): ParcelDelivery {
  const root = obj(addr);
  const flower = obj(root?.flower);
  if (flower) {
    const del = obj(flower.delivery);
    return { kind: 'flower', deliveryDate: str(del?.date, DATE), slot: str(del?.slot, SLOT) };
  }
  const food = obj(root?.food);
  if (food) return { kind: 'food', deliveryDate: str(food.date, DATE), slot: null };
  return { kind: 'tubu', deliveryDate: null, slot: null };
}
