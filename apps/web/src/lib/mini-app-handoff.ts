import type { MiniappHiddenDTO, WebToMiniVia } from '@tubutree/shared-types';
import { WEB_CART_PARAM, encodeWebCart } from '@tubutree/app-core/commerce/web-cart-link';
import { categorySlugOf } from './category-path';
import type { FirstTouch } from './entry-source';
import type { GuestCartLine } from './guest-cart/store';
import { MINIAPP_KEEP_PARAMS, isExcludedPath } from './mini-app-auto-open';
import { miniappPathFor } from './route-map';
import { ctvSlugFor, type StorefrontContext } from './storefront-context';
import { miniAppLink } from './zalo-mini-app';

/**
 * Link đưa khách từ web sang đúng màn Mini App, kèm nguồn đơn, mã giới thiệu và giỏ khách vãng lai. Trả null nghĩa là Ở LẠI WEB: trang không có
 * màn tương ứng, hoặc món (đang xem hay trong giỏ) đang bị ẩn ở Mini App. Hàm thuần, không đụng DOM.
 */

/** Bộ lọc Danh mục mà màn `/browse` của Mini App đọc được. */
const BROWSE_PARAMS = ['q', 'sort', 'category', 'segment', 'brand', 'minPrice', 'maxPrice', 'inStock', 'onSale', 'hasRefill', 'use', 'scent', 'rating', 'all'] as const;
const SOURCE_PARAMS: readonly string[] = ['src', 'card', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
/** Trang có màn cùng đường dẫn trong Mini App nhưng không nằm trong bản đồ route chung. */
const SAME_PATH_RE = /^\/(?:quay-qua|su-kien\/[^/]+)$/;

export interface HandoffInput {
  pathname: string;
  search: string;
  via: WebToMiniVia;
  /** Giỏ khách vãng lai đang có trên máy (khách đã đăng nhập: rỗng, giỏ nằm ở tài khoản). */
  cart: readonly GuestCartLine[];
  /** Gian hàng và mã giới thiệu nhớ trong phiên. */
  context: StorefrontContext;
  /** Cookie chạm đầu: nguồn mà đơn đặt trên web sẽ mang. */
  firstTouch?: FirstTouch;
  /** Hàng Mini App đang ẩn; null khi chưa đọc được. */
  hidden: MiniappHiddenDTO | null;
  /** Slug gian hàng khu Thực phẩm trong cấu hình công khai. */
  foodSlug?: string;
  /** Mã của danh mục ở trang `/danh-muc/<slug>`: Mini App lọc theo mã, không theo slug. Trống khi chưa đọc được cây danh mục. */
  categoryId?: string;
  now: number;
}

const cleanPath = (pathname: string) => (pathname.split(/[?#]/)[0] ?? '').replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1') || '/';
const slugUnder = (path: string, prefix: string): string | null => {
  if (!path.startsWith(prefix)) return null;
  const rest = path.slice(prefix.length);
  try {
    return rest && !rest.includes('/') ? decodeURIComponent(rest) : null;
  } catch {
    return rest;
  }
};
const listParam = (params: URLSearchParams, key: string) => (params.get(key) ?? '').split(',').map((v) => v.trim()).filter(Boolean);

/** Có phải biết danh sách hàng ẩn mới quyết được link không (trang khác thì khỏi gọi API). */
export function needsMiniHiddenList(pathname: string, search: string, cartLines: number): boolean {
  if (cartLines > 0) return true;
  const path = cleanPath(pathname);
  if (slugUnder(path, '/san-pham/') || slugUnder(path, '/brand/') || categorySlugOf(path)) return true;
  if (path !== '/san-pham') return false;
  const params = new URLSearchParams(search);
  return params.has('category') || params.has('brand');
}

function isHiddenInMini(path: string, params: URLSearchParams, cart: readonly GuestCartLine[], hidden: MiniappHiddenDTO): boolean {
  const slugs = new Set(hidden.slugs);
  if (cart.some((l) => slugs.has(l.slug))) return true;
  const product = slugUnder(path, '/san-pham/');
  if (product) return slugs.has(product);
  const brand = slugUnder(path, '/brand/');
  if (brand) return hidden.brandSlugs.includes(brand);
  if (path !== '/san-pham') return false;
  const brands = new Set(hidden.brands.map((b) => b.toLowerCase()));
  return listParam(params, 'category').some((c) => hidden.categoryIds.includes(c)) || listParam(params, 'brand').some((b) => brands.has(b.toLowerCase()));
}

function targetPath(path: string, foodSlug: string | undefined): string | null {
  if (isExcludedPath(path)) return null;
  if (SAME_PATH_RE.test(path)) return path;
  if (path === '/thuc-pham') return foodSlug ? `/s/${encodeURIComponent(foodSlug)}` : null;
  return miniappPathFor(path);
}

export function miniAppHandoffLink(input: HandoffInput): string | null {
  const page = cleanPath(input.pathname);
  const from = new URLSearchParams(input.search);
  const isCategoryPage = categorySlugOf(page) !== null;
  if (isCategoryPage) {
    if (!input.categoryId) return null;
    from.set('category', input.categoryId);
  }
  // Trang một danh mục là Danh mục lọc sẵn (cùng màn trên web).
  const path = isCategoryPage ? '/san-pham' : page;
  const target = targetPath(path, input.foodSlug);
  if (!target) return null;
  // Chế độ Mua xoay vòng của Danh mục: `/browse` của Mini App không có bộ lọc này.
  if (path === '/san-pham' && from.get('filter') === 'subscription') return null;
  if (needsMiniHiddenList(page, input.search, input.cart.length) && (!input.hidden || isHiddenInMini(path, from, input.cart, input.hidden))) return null;

  const out = new URLSearchParams();
  const copy = (keys: readonly string[]) => {
    for (const key of keys) {
      const value = from.get(key);
      if (value) out.set(key, value);
    }
  };
  copy(MINIAPP_KEEP_PARAMS);
  if (path === '/san-pham') copy(BROWSE_PARAMS);
  if (slugUnder(path, '/san-pham/')) copy(['v']);

  // Đơn trên web ghi theo chạm đầu, nên sang Mini App cũng phải mang đúng nguồn đó chứ không phải tham số của trang vừa mở.
  if (input.firstTouch) {
    for (const key of SOURCE_PARAMS) out.delete(key);
    out.set('src', input.firstTouch.source);
    if (input.firstTouch.campaign) out.set('utm_campaign', input.firstTouch.campaign);
    if (input.firstTouch.medium) out.set('utm_medium', input.firstTouch.medium);
  }
  const { context } = input;
  const ctvSlug = ctvSlugFor(context);
  if (!['ref', 's', 'l'].some((k) => from.get(k)) && (context.referralCode || ctvSlug) && context.referralEligible !== false) {
    if (context.referralCode) out.set('ref', context.referralCode);
    if (ctvSlug) out.set('s', ctvSlug);
    if (context.linkCode) out.set('l', context.linkCode);
  }
  out.set('via', input.via);
  const cart = encodeWebCart(input.cart, input.now);
  if (cart) out.set(WEB_CART_PARAM, cart);
  return `${miniAppLink().replace(/\/$/, '')}${target}?${out.toString()}`;
}
