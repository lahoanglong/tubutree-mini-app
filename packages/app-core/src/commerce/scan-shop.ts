import type { ProductCard } from '../api/catalog';
import { fillTemplate } from '../copy-template';
import { vnd } from './money';
import { welcomeOfferOf, type WelcomeOfferSource } from './share-offer';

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
  offer: 'Khách mới đăng nhập Zalo để nhận {list}.',
  ship: 'miễn phí giao đơn đầu',
  shipFrom: 'miễn phí giao đơn đầu từ {min}',
  voucher: 'mã {amount}',
  voucherFrom: 'mã {amount} cho đơn từ {min}',
} as const;

export interface ScanShopOfferSource {
  loginZaloFirst?: unknown;
  freeshipThreshold?: unknown;
  newCustomer?: (NonNullable<WelcomeOfferSource['newCustomer']> & { firstOrderFreeShip?: { enabled?: unknown; minSubtotal?: unknown } | null }) | null;
}

/**
 * Một dòng quyền lợi khách mới đang bật thật trong cấu hình công khai; không có quyền lợi nào thì null.
 * Chỉ hiện khi đăng nhập Zalo trên web đã mở (`loginZaloFirst`, cùng cổng với Trang chủ và thanh toán): đơn không đăng nhập và tài khoản Email/Google
 * chưa xác minh SĐT không được miễn phí giao đơn đầu, cũng không có mã chào mừng (`isRealUser` ở API).
 * Miễn phí giao đơn đầu chỉ là ưu đãi riêng khi mức của nó thấp hơn mức miễn phí giao chung (như `directBenefits` ở Trang chủ).
 */
export function scanShopOfferLine(cfg: ScanShopOfferSource | null | undefined): string | null {
  if (cfg?.loginZaloFirst !== true) return null;
  const parts: string[] = [];
  const ship = cfg.newCustomer?.firstOrderFreeShip;
  const min = ship?.minSubtotal;
  const common = cfg.freeshipThreshold;
  if (ship?.enabled === true && typeof min === 'number' && min >= 0 && (min === 0 || (typeof common === 'number' && min < common))) {
    parts.push(min > 0 ? fillTemplate(SCAN_SHOP_COPY.shipFrom, { min: vnd(min) }) : SCAN_SHOP_COPY.ship);
  }
  const voucher = welcomeOfferOf(cfg);
  if (voucher) {
    const amount = vnd(voucher.amount);
    parts.push(voucher.minOrder > 0 ? fillTemplate(SCAN_SHOP_COPY.voucherFrom, { amount, min: vnd(voucher.minOrder) }) : fillTemplate(SCAN_SHOP_COPY.voucher, { amount }));
  }
  return parts.length > 0 ? fillTemplate(SCAN_SHOP_COPY.offer, { list: parts.join(' và ') }) : null;
}
