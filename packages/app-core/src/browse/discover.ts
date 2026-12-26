import { DISCOVER_ZONES, type DiscoverIntentKey, type DiscoverRail, type DiscoverResult, type DiscoverZone } from '@tubutree/shared-types';
import type { ProductCard } from '../api/catalog';
import type { HttpClient } from '../http';
import { fillCopy } from '../shop-copy';
import { clipQuery } from './query';

/**
 * Kệ liên khu trên lưới kết quả tìm, chung cho Mini App và web: gọi `GET /search/discover`, đọc phản hồi an toàn (API cũ hay cờ tắt ra rỗng),
 * tiêu đề kệ và đích "Xem tất cả" theo nền tảng. App chỉ vẽ bằng SectionHeader + ProductRail có sẵn.
 */

export type DiscoverRails = DiscoverResult<ProductCard>;
export type DiscoverPlatform = 'miniapp' | 'web';

const MAX_RAILS = DISCOVER_ZONES.length;
const MIN_CHARS = 2;
export const EMPTY_DISCOVER: DiscoverRails = { intent: null, rails: [] };
const EMPTY = EMPTY_DISCOVER;

const TITLE: Record<DiscoverZone, () => string> = {
  flower: () => fillCopy('discover.flower'),
  food: () => fillCopy('zone.freshTitle'),
  gift: () => fillCopy('discover.gift'),
};

/** Tiêu đề của từng kệ; Thực phẩm dùng lại tên khu đã có. */
export const discoverTitle = (zone: DiscoverZone): string => TITLE[zone]();

const isZone = (v: unknown): v is DiscoverZone => typeof v === 'string' && (DISCOVER_ZONES as readonly string[]).includes(v);

/** Giữ kệ đúng khuôn: khu đã biết, chưa gặp, có ít nhất một thẻ; kệ Hộp quà xanh không có gian hàng. Phản hồi hỏng ra rỗng. */
export function normalizeDiscover(body: unknown): DiscoverRails {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return EMPTY;
  const b = body as { intent?: unknown; rails?: unknown };
  if (!Array.isArray(b.rails)) return EMPTY;
  const seen = new Set<DiscoverZone>();
  const rails: DiscoverRail<ProductCard>[] = [];
  for (const r of b.rails as { zone?: unknown; storefrontSlug?: unknown; queryHit?: unknown; items?: unknown }[]) {
    if (rails.length >= MAX_RAILS) break;
    if (!r || !isZone(r.zone) || seen.has(r.zone) || !Array.isArray(r.items) || r.items.length === 0) continue;
    seen.add(r.zone);
    const slug = r.zone !== 'gift' && typeof r.storefrontSlug === 'string' && r.storefrontSlug !== '' ? r.storefrontSlug : null;
    rails.push({ zone: r.zone, storefrontSlug: slug, queryHit: r.queryHit === true, items: r.items as ProductCard[] });
  }
  if (rails.length === 0) return EMPTY;
  return { intent: typeof b.intent === 'string' ? (b.intent as DiscoverIntentKey) : null, rails };
}

/** Trang khu của web đang mở không: `/thuc-pham` cần `foodZone` (foodZonePageOf), `/hoa-tuoi` cần `flowerZoneEnabled`; không thì hai trang trả 404. */
export type DiscoverZonePages = { food: boolean; flower: boolean };
const NO_ZONE_PAGES: DiscoverZonePages = { food: false, flower: false };

/**
 * Đích "Xem tất cả": Mini mở gian hàng khu (`/s/<slug>`, không có slug thì không có nút) hay trang combo quà; web về trang khu khi trang đó đang mở
 * (kệ có hàng khu chỉ cần cờ công khai của khu, còn trang khu web cần thêm cấu hình), không thì kệ không có nút.
 * Từ khoá đi kèm (`?q=`) chỉ khi trong khu có món khớp chính chữ khách gõ (`queryHit`): kệ ra từ bảng nhu cầu ("bữa tối nhanh") mà mang chữ đó sang thì
 * trang khu rỗng.
 */
export function discoverSeeAll(rail: Pick<DiscoverRail<unknown>, 'zone' | 'storefrontSlug' | 'queryHit'>, platform: DiscoverPlatform, zonePages: DiscoverZonePages = NO_ZONE_PAGES, q = ''): string | null {
  const base = zoneBase(rail, platform, zonePages);
  const term = zoneSearchTerm(q);
  return base && term && rail.zone !== 'gift' && rail.queryHit === true ? zoneSearchHref(base, term) : base;
}

function zoneBase(rail: Pick<DiscoverRail<unknown>, 'zone' | 'storefrontSlug'>, platform: DiscoverPlatform, zonePages: DiscoverZonePages): string | null {
  if (platform === 'web') {
    if (rail.zone === 'gift') return '/bo-qua-tang';
    if (rail.zone === 'flower') return zonePages.flower ? '/hoa-tuoi' : null;
    return zonePages.food ? '/thuc-pham' : null;
  }
  if (rail.zone === 'gift') return '/gift-combos';
  return rail.storefrontSlug ? `/s/${encodeURIComponent(rail.storefrontSlug)}` : null;
}

/** Trang khu đang tìm `term`. */
export const zoneSearchHref = (base: string, term: string): string => `${base}?q=${encodeURIComponent(term)}`;

/** Từ khoá ở `?q=` của trang khu; null khi không có hay quá ngắn (trang khu hiện như thường). */
export function zoneSearchTerm(v: string | string[] | null | undefined): string | null {
  const term = clipQuery(((Array.isArray(v) ? v[0] : v) ?? '').trim()).trim();
  return term.length >= MIN_CHARS ? term : null;
}

/** Lưới đã có hàng chờ kệ tối đa chừng này rồi mới hiện: đủ cho phần lớn lượt gọi, chưa tới mức khách thấy trang chậm. */
export const DISCOVER_HOLD_MS = 400;

export type DiscoverPlacement = { key: string; place: 'top' | 'bottom' };

/** Khoá nhớ chỗ đứng của kệ trong bộ đệm react-query, sống cùng tuổi với dữ liệu của lưới: mở món rồi lùi về thì kệ ở chỗ cũ, vị trí cuộn không lệch. */
export const discoverPlaceKey = (key: string) => ['search-discover-place', key] as const;

/**
 * Chỗ đứng của kệ so với lưới, chốt MỘT lần cho mỗi lượt tìm (`key`): kệ về trước khi lưới hiện thì đứng trên, về sau thì đứng dưới, vì chen lên trên
 * sẽ đẩy lưới khách đang xem xuống. null = chưa chốt, lưới giữ khung chờ.
 */
export function discoverPlacement(prev: DiscoverPlacement | null, s: { key: string; gridReady: boolean; railsPending: boolean; hasRails: boolean; timedOut: boolean }): DiscoverPlacement | null {
  if (prev && prev.key === s.key) return prev;
  if (!s.gridReady || (s.railsPending && !s.timedOut)) return null;
  return { key: s.key, place: s.hasRails ? 'top' : 'bottom' };
}

/** `GET /search/discover` đã chuẩn hoá. */
export const fetchDiscover = (http: HttpClient, q: string): Promise<DiscoverRails> =>
  http.get<unknown>('/search/discover', { query: { q: q.trim() }, anonymous: true }).then(normalizeDiscover);

/** Query của react-query: chỉ chạy khi có từ khoá thật; không kèm đăng nhập (kết quả như nhau với mọi khách, API đệm theo kênh). */
export const discoverQuery = (http: HttpClient, q: string) => {
  const term = q.trim();
  return {
    queryKey: ['search-discover', term] as const,
    queryFn: () => fetchDiscover(http, term),
    enabled: term.length >= MIN_CHARS,
    staleTime: 30_000,
    retry: false,
  };
};
