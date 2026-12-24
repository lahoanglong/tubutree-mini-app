import type { QueryClient } from '@tanstack/react-query';
import * as core from '@tubutree/app-core/home-layout';
import { ApiError } from '@/lib/client-api';
import { resetHomeFeed } from '@/lib/home-feed';

export { customerKind, resolveHomeKind } from '@tubutree/app-core/home-layout';
export type { HomeBlockId, HomeCustomerKind, HomeKindState } from '@tubutree/app-core/home-layout';

/**
 * Thứ tự của web lấy từ thứ tự chung ở app-core, chỉ khác một chỗ: các dải bán chạy đứng ngay dưới dải ngữ cảnh, Danh mục lùi xuống sau chúng
 * (và sau Mua lại khi khối đó đứng liền kệ).
 */
function productsFirst<T extends string>(order: readonly T[]): T[] {
  const categories = order.find((id) => id === 'categories');
  const rest = order.filter((id) => id !== 'categories');
  const shelf = rest.findIndex((id) => id === 'bestSellers');
  if (!categories || shelf < 0) return [...order];
  const at = rest[shelf + 1] === 'purchased' ? shelf + 2 : shelf + 1;
  return [...rest.slice(0, at), categories, ...rest.slice(at)];
}

export const homeBlockOrder = (...a: Parameters<typeof core.homeBlockOrder>) => productsFirst(core.homeBlockOrder(...a));
export const homeKeptOrder = (...a: Parameters<typeof core.homeKeptOrder>) => productsFirst(core.homeKeptOrder(...a));
export const homeRenderOrder = (...a: Parameters<typeof core.homeRenderOrder>) => productsFirst(core.homeRenderOrder(...a));

/** Mọi tiền tố query mà Trang chủ hiển thị: kéo để làm mới phải làm mới ĐỦ (A2-33). */
export const HOME_QUERY_PREFIXES = [
  'products', 'for-you', 'flash-sales', 'purchased-items', 'orders', 'subscriptions', 'categories', 'brands', 'cart', 'notifications',
  'new-customer-offer', 'campaigns', 'loyalty', 'loyalty-checkin', 'coupons', 'community', 'recycle-open-request-count', 'bundles',
] as const;

export function refreshHomeQueries(qc: QueryClient): Promise<unknown> {
  resetHomeFeed();
  return Promise.all(HOME_QUERY_PREFIXES.map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

/** API cũ chưa có endpoint (404): khối tuỳ chọn ẩn đi thay vì báo lỗi mà bấm "Thử lại" cũng không khỏi. */
export function isEndpointMissing(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

export function dedupeAgainst<T extends { id: string }>(items: T[], seen: ReadonlySet<string>): T[] {
  return items.filter((p) => !seen.has(p.id));
}
