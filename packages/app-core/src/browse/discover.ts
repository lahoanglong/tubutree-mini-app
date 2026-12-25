import { DISCOVER_ZONES, type DiscoverIntentKey, type DiscoverRail, type DiscoverResult, type DiscoverZone } from '@tubutree/shared-types';
import type { ProductCard } from '../api/catalog';
import type { HttpClient } from '../http';
import { fillCopy } from '../shop-copy';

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
  for (const r of b.rails as { zone?: unknown; storefrontSlug?: unknown; items?: unknown }[]) {
    if (rails.length >= MAX_RAILS) break;
    if (!r || !isZone(r.zone) || seen.has(r.zone) || !Array.isArray(r.items) || r.items.length === 0) continue;
    seen.add(r.zone);
    const slug = r.zone !== 'gift' && typeof r.storefrontSlug === 'string' && r.storefrontSlug !== '' ? r.storefrontSlug : null;
    rails.push({ zone: r.zone, storefrontSlug: slug, items: r.items as ProductCard[] });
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
 */
export function discoverSeeAll(rail: Pick<DiscoverRail<unknown>, 'zone' | 'storefrontSlug'>, platform: DiscoverPlatform, zonePages: DiscoverZonePages = NO_ZONE_PAGES): string | null {
  if (platform === 'web') {
    if (rail.zone === 'gift') return '/bo-qua-tang';
    if (rail.zone === 'flower') return zonePages.flower ? '/hoa-tuoi' : null;
    return zonePages.food ? '/thuc-pham' : null;
  }
  if (rail.zone === 'gift') return '/gift-combos';
  return rail.storefrontSlug ? `/s/${encodeURIComponent(rail.storefrontSlug)}` : null;
}

/** `GET /search/discover` đã chuẩn hoá. Web gọi ở máy chủ để kệ có sẵn trong HTML đầu (lưới cũng dựng sẵn, nên kệ về sau sẽ đẩy lưới xuống). */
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
