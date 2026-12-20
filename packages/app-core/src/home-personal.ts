import { PRODUCT_SLUG_MAX, VIEWED_PICKS_SLUGS_MAX } from '@tubutree/shared-types';
import type { HomeKindState } from './home-layout';
import { recentlyViewedQuerySlugs } from './recently-viewed-query';

/**
 * Trang chủ cá nhân hoá (cờ `home.personal_feed_enabled`), dùng chung Mini App và web. Tệp riêng (không nằm trong `home-suggest.ts`): `merch/shelves.ts`
 * của gói đầu Mini App đọc `home-suggest`, còn phần này chỉ khối Gợi ý (chunk dưới màn đầu) dùng.
 */

/** Slug gửi `GET /products/viewed-picks`: mới nhất trước, tối đa `VIEWED_PICKS_SLUGS_MAX`, chuỗi nối vừa trần độ dài của API (không thì 400). */
export function viewedPickSlugs(items: readonly { slug: string }[]): string[] {
  return recentlyViewedQuerySlugs(
    items.map((i) => i.slug),
    VIEWED_PICKS_SLUGS_MAX * (PRODUCT_SLUG_MAX + 1),
    VIEWED_PICKS_SLUGS_MAX,
  );
}

/**
 * Dải "Đã xem gần đây" đứng đầu khối Gợi ý (cuối Trang chủ, không thêm khối, không đẩy màn đầu): chỉ khi cờ bật và trang đang không phải bố cục khách cũ,
 * vì khách cũ đã thấy dải này trong khối Mua lại phía trên (hai dải cùng món trên một trang là thừa).
 */
export function recentInSuggest(kind: HomeKindState, flagOn: boolean): boolean {
  return flagOn && kind !== 'returning';
}

/** Gợi ý cá nhân đứng đầu lưới: món theo lịch sử xem trước (ý định gần nhất), rồi món theo đơn đã mua và nhãn theo dõi. Trùng thì `mergeSuggestions` bỏ. */
export function personalSuggestions<T>(viewedPicks: readonly T[] | undefined, forYou: readonly T[] | undefined): T[] {
  return [...(viewedPicks ?? []), ...(forYou ?? [])];
}
