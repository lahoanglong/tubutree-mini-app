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
 * Dải "Đã xem gần đây" đứng đầu khối Gợi ý (cuối Trang chủ, không thêm khối, không đẩy màn đầu): chỉ khi cờ bật và bố cục là khách mới. Khách cũ đã thấy
 * dải này trong khối Mua lại phía trên; lúc chưa biết loại khách cũng chưa vẽ, vì nếu sau đó chốt là khách cũ thì dải biến mất và khối Mua lại chen lên.
 */
export function recentInSuggest(kind: HomeKindState, flagOn: boolean): boolean {
  return flagOn && kind === 'new';
}

// Slug đã chốt cho phiên (một lần tải Mini App / trang web). Biến của module: sống qua lần dựng lại khối khi Back từ trang sản phẩm.
let lockedPickSlugs: readonly string[] | null = null;

/**
 * Slug hỏi gợi ý theo món xem. Chưa chốt thì theo lịch sử mới nhất; lưới Gợi ý đã hiện (`lockPickSlugs`) thì giữ danh sách lúc đó tới lần mở sau, để Back từ
 * trang sản phẩm không xáo lưới khách vừa thấy (món mới xem vẫn hiện ngay ở dải Đã xem gần đây).
 */
export function sessionPickSlugs(live: readonly string[]): readonly string[] {
  return lockedPickSlugs ?? live;
}

/** Gọi khi lưới Gợi ý đã hiện món; chỉ lần đầu trong phiên có tác dụng. */
export function lockPickSlugs(slugs: readonly string[]): void {
  if (lockedPickSlugs === null) lockedPickSlugs = slugs;
}

/** Chỉ cho test: bỏ chốt giữa các ca. */
export function resetPickSlugsLock(): void {
  lockedPickSlugs = null;
}

/** Slug lưới Gợi ý không vẽ: món của kệ trên, và khi dải Đã xem đứng ngay trên lưới thì cả món đã xem (một món không hiện hai lần sát nhau). */
export function suggestHidden(exclude: ReadonlySet<string>, viewed: readonly { slug: string }[], withRecent: boolean): ReadonlySet<string> {
  if (!withRecent || viewed.length === 0) return exclude;
  return new Set([...exclude, ...viewed.map((v) => v.slug)]);
}

/** Gợi ý cá nhân đứng đầu lưới: món theo lịch sử xem trước (ý định gần nhất), rồi món theo đơn đã mua và nhãn theo dõi. Trùng thì `mergeSuggestions` bỏ. */
export function personalSuggestions<T>(viewedPicks: readonly T[] | undefined, forYou: readonly T[] | undefined): T[] {
  return [...(viewedPicks ?? []), ...(forYou ?? [])];
}
