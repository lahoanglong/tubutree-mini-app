import type { QueryClient } from '@tanstack/react-query';
import * as core from '@tubutree/app-core/home-layout';
import { ApiError } from '@/lib/client-api';
import { resetHomeFeed } from '@/lib/home-feed';

export { customerKind, resolveHomeKind } from '@tubutree/app-core/home-layout';
export type { HomeBlockId, HomeCustomerKind, HomeKindState } from '@tubutree/app-core/home-layout';

/**
 * Thứ tự của web lấy từ thứ tự chung ở app-core, chỉ khác một chỗ: Danh mục đứng trên dải ngữ cảnh, liền dưới cụm đầu trang (ô tìm, Giá sốc, vòng quay).
 * Khối này không tuỳ loại khách nên có mặt cả khi các khối dưới còn là khung chờ chung.
 */
function categoriesFirst(order: readonly core.HomeRenderBlock[]): core.HomeRenderBlock[] {
  return order.filter((id) => id !== 'categories').flatMap((id): core.HomeRenderBlock[] => (id === 'search' ? [id, 'categories'] : [id]));
}

export const homeBlockOrder = (...a: Parameters<typeof core.homeBlockOrder>) => categoriesFirst(core.homeBlockOrder(...a));
export const homeKeptOrder = (...a: Parameters<typeof core.homeKeptOrder>) => categoriesFirst(core.homeKeptOrder(...a));
export const homeRenderOrder = (...a: Parameters<typeof core.homeRenderOrder>) => categoriesFirst(core.homeRenderOrder(...a));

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
