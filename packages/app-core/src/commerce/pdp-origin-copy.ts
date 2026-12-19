import { fillTemplate } from '../copy-template';

/**
 * Chữ của dòng Đến từ / Cách dùng / Bảo quản (`pdpOriginView`) và lối bản đồ ở ô Đến từ. Tách khỏi `pdp-origin.ts` để thành phần client (ô thông số
 * nhanh, `/ds-gallery`) lấy chữ mà không kéo `brand-origins` vào JS trình duyệt: thêm một chỗ dùng `brand-origins` ở client làm webpack tách nó khỏi
 * chunk layout, rồi khối cấu hình chung bị chép vào từng route (+3–4 KB gzip ở `/`, `/thanh-toan`, `/vuon-xanh`).
 * Chỉ trang sản phẩm nạp module này, nên chữ không vào gói khởi động.
 */
export const PDP_ORIGIN_COPY = {
  origin: 'Đến từ',
  originValue: '{brand} · {province}',
  originFactory: 'Nhà máy {brand} · {province}',
  usage: 'Cách dùng',
  storage: 'Bảo quản',
  map: 'Xem trên bản đồ',
  mapSpoken: 'Xem {brand} ở {province} trên bản đồ',
} as const;

export type PdpOriginCopyKey = keyof typeof PDP_ORIGIN_COPY;

/** Số ký tự tối đa khi điền giá trị dài nhất của bảng nhãn ("Khánh Hòa (Nha Trang)", "Le Plateau"). */
export const PDP_ORIGIN_COPY_MAX: Record<PdpOriginCopyKey, number> = {
  origin: 12,
  originValue: 40,
  originFactory: 48,
  usage: 12,
  storage: 12,
  map: 20,
  mapSpoken: 56,
};

export function pdpOriginCopy(key: PdpOriginCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(PDP_ORIGIN_COPY[key], vars, key);
}
