import type { ProductCard } from '../api/catalog';

/**
 * Kệ mua tiếp ở /quet-ma cho khách sàn chưa đăng nhập (cờ `loyalty.scan_shop_shelf_enabled`), chỉ web.
 * Trần để ở đây chứ không khai ở `merch/shelves.ts`: bảng đó nằm trong gói Mini App.
 */
export const SCAN_SHOP_MAX = 6;

/** Món Tubu giao, còn hàng, giữ nguyên thứ tự bán chạy của API. Lọc lại ở máy khách vì danh sách có thể đến từ bộ nhớ đệm, món vừa hết hàng vẫn còn trong đó. */
export function scanShopPicks(items: readonly ProductCard[] | undefined): ProductCard[] {
  const seen = new Set<string>();
  const out: ProductCard[] = [];
  for (const p of items ?? []) {
    if (out.length === SCAN_SHOP_MAX) break;
    if (p.inStock !== true || p.fulfiller?.kind !== 'TUBU' || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

/** Chữ của kệ. Không để ở `web-only-copy.ts`: tệp đó nằm trong JS tải đầu của trang sản phẩm và thanh toán, còn kệ chỉ tải sau khi quét. */
export const SCAN_SHOP_COPY = {
  title: 'Bán chạy tại Tubu Tree',
  offer: 'Đăng nhập Zalo để nhận ưu đãi thành viên',
} as const;

/**
 * Dòng mời đăng nhập của kệ, không nêu số tiền hay mã với khách chưa đăng nhập (UX-03).
 * Chỉ hiện khi đăng nhập Zalo trên web đã mở (`loginZaloFirst`, cùng cổng với Trang chủ và thanh toán).
 */
export function scanShopOfferLine(cfg: { loginZaloFirst?: unknown } | null | undefined): string | null {
  return cfg?.loginZaloFirst === true ? SCAN_SHOP_COPY.offer : null;
}
