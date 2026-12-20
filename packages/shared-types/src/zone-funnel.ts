/**
 * Phễu thanh toán theo khu (thẻ Tổng quan của Admin) và khoá `checkout_started.zones` mà Mini App, web gửi. Tách khỏi `analytics.ts` để
 * Mini App chỉ kéo phần này vào gói của màn thanh toán (tải lười), không vào gói đầu.
 */

/** Ba khu bán hàng: Gia dụng Tubu Tree (giao toàn quốc), Thực phẩm Chợ Deli và Hoa La Vie Est Belle (hai khu chỉ giao TP.HCM). Thứ tự cố định. */
export const SHOP_ZONES = ['household', 'food', 'flower'] as const;
export type ShopZone = (typeof SHOP_ZONES)[number];

/**
 * Giá trị `checkout_started.zones`: các khu có hàng trong lần thanh toán, theo thứ tự `SHOP_ZONES`, nối bằng `+` (`household+food`).
 * Cờ dòng do máy chủ gắn (`flowerLine`, `foodLine`); dòng không có cờ là Gia dụng. Không có dòng nào thì không gửi khoá.
 */
export function checkoutZonesProp(lines: readonly { flowerLine?: boolean; foodLine?: boolean }[]): string | undefined {
  const has = new Set<ShopZone>(lines.map((l) => (l.flowerLine ? 'flower' : l.foodLine ? 'food' : 'household')));
  const zones = SHOP_ZONES.filter((z) => has.has(z));
  return zones.length > 0 ? zones.join('+') : undefined;
}

/** `zones` đúng khuôn `checkoutZonesProp` trả: 1–3 khu khác nhau, đúng thứ tự, không khoảng trắng. Máy chủ dùng để bỏ giá trị lạ từ client. */
export function isCheckoutZonesProp(v: unknown): v is string {
  if (typeof v !== 'string' || v === '') return false;
  let prev = -1;
  for (const part of v.split('+')) {
    const i = (SHOP_ZONES as readonly string[]).indexOf(part);
    if (i <= prev) return false;
    prev = i;
  }
  return true;
}

/**
 * Bốn bước của phễu thanh toán theo khu (thẻ Tổng quan của Admin): xem trang sản phẩm, thêm vào giỏ, có địa chỉ giao hợp lệ (Thực phẩm, Hoa:
 * địa chỉ TP.HCM, vì báo giá chỉ thành công khi địa chỉ qua hàng rào chỉ giao TP.HCM), đặt xong đơn.
 */
export const ZONE_FUNNEL_STEPS = ['pdp_view', 'add_to_cart', 'address_ok', 'order_placed'] as const;
export type ZoneFunnelStep = (typeof ZONE_FUNNEL_STEPS)[number];

/**
 * Một khu: số phiên đã TỚI từng bước (có sự kiện của bước đó hoặc của bước sau nó cho cùng khu), nên số không tăng dần qua các bước và
 * phần rơi giữa hai bước luôn ≥ 0. Chỉ số đếm, không có định danh.
 */
export interface ZoneFunnelRowDTO {
  zone: ShopZone;
  steps: Record<ZoneFunnelStep, number>;
}

export interface ZoneCheckoutFunnelDTO {
  generatedAt: string;
  window: 'h72' | 'd7' | 'd30';
  /** Hàng rào Chỉ giao TP.HCM đang bật (`zones.hcm_only_enabled`): khi đó bước 3 của Thực phẩm, Hoa là có địa chỉ TP.HCM. */
  hcmOnly: boolean;
  /** Đủ ba khu theo thứ tự `SHOP_ZONES`. */
  rows: ZoneFunnelRowDTO[];
}
