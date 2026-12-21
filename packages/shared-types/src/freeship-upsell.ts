import { PRODUCT_SLUGS_LIST_MAX } from './campaign';

/**
 * Dải "Thêm 1 món nhỏ để đủ Miễn phí giao hàng" ở đầu Giỏ (cờ `commerce.freeship_booster_enabled`). API (`GET /upsell/freeship`) và app-core
 * (`pickFreeshipAddons`) cùng đọc các số này để máy chủ không trả món mà hai app sẽ bỏ, và ngược lại.
 */

/** Món đóng được khoảng thiếu một mình được đắt hơn số còn thiếu tối đa chừng này (đồng). */
export const FREESHIP_UPSELL_WINDOW = 45_000;

/**
 * Trần giá một món gợi ý mua thêm (đồng, tubu-w7-02): dải chỉ đưa "món nhỏ", kể cả khi khoảng thiếu lớn (giỏ còn xa mốc) hay đang nhắm mốc quà dùng thử 0đ.
 * Máy chủ cắt ở đây để tám thẻ trả về không phí chỗ cho món mà app sẽ bỏ.
 */
export const FREESHIP_UPSELL_MAX_PRICE = 120_000;

/** Sàn trần giá món kèm ở trang chi tiết (đồng): món đang xem rẻ thì món kèm vẫn được tới mức này. */
export const SMART_ADDON_CAP_FLOOR = 60_000;
/** Món kèm không đắt hơn tỉ lệ này của món đang xem: món nhỏ đi kèm, không phải món chính thứ hai. */
export const SMART_ADDON_CAP_RATIO = 0.6;

/**
 * Trần giá một món kèm ở hàng "Mua kèm" của trang chi tiết: 60% giá món đang xem, không dưới `SMART_ADDON_CAP_FLOOR`, không quá trần món nhỏ của Giỏ.
 * API (`GET /products/:slug/bought-together?fill=1`) và app-core (`pickFbtPartners`) cùng dùng để máy chủ không bù bằng món mà app sẽ bỏ.
 */
export function smartAddonPriceCap(anchorPrice: number): number {
  const byAnchor = Number.isFinite(anchorPrice) ? Math.round(anchorPrice * SMART_ADDON_CAP_RATIO) : 0;
  return Math.min(FREESHIP_UPSELL_MAX_PRICE, Math.max(SMART_ADDON_CAP_FLOOR, byAnchor));
}

/**
 * Giá neo của món đang xem cho trần món kèm: giá bán cao nhất trong các phân loại (giá sale nếu có). Lấy theo cả sản phẩm, không theo phân loại khách
 * đang chọn hay phân loại đại diện của thẻ, để bộ món kèm không đổi khi khách đổi phân loại hay khi phân loại rẻ hết hàng. 0 khi không có phân loại.
 */
export function fbtAnchorPrice(
  variations: readonly { retailPrice: number; salePrice: number | null }[] | null | undefined,
): number {
  let max = 0;
  for (const v of variations ?? []) {
    const p = v.salePrice != null && v.salePrice > 0 ? v.salePrice : v.retailPrice;
    if (Number.isFinite(p) && p > max) max = p;
  }
  return max;
}

/** Số thẻ tối đa máy chủ trả; app còn lọc lại theo giá Giờ vàng và giỏ mới nhất rồi hiện tối đa 4. */
export const FREESHIP_UPSELL_LIMIT = 8;

/**
 * Khu có kiện riêng mà `GET /upsell/freeship?zone=` gợi ý được: Thực phẩm (Chợ Deli) và Hoa (La Vie Est Belle). Mỗi khu là một gian hàng tự giao với mốc miễn phí
 * giao riêng (`Storefront.freeShipFrom`), nên món gợi ý phải cùng gian hàng mới bù được khoảng thiếu của kiện đó. Không truyền `zone` là hàng Tubu Tree giao như cũ.
 */
export const FREESHIP_UPSELL_ZONES = ['food', 'flower'] as const;
export type FreeshipUpsellZone = (typeof FREESHIP_UPSELL_ZONES)[number];

/** Số slug đã có trong giỏ gửi kèm để máy chủ bỏ qua; giỏ đông hơn thì app tự lọc phần còn lại. Cùng trần với `?slugs=` của `/products`. */
export const FREESHIP_UPSELL_EXCLUDE_MAX = PRODUCT_SLUGS_LIST_MAX;
