import type { CatalogQuery, CatalogSort } from '../services/shop-api';
import type { FilterType } from '../services/discovery-events';
import { canonicalBrandName } from '@tubutree/app-core/brand-origins';
import { BROWSE_PAGE_LIMIT, browseMode } from '@tubutree/app-core/browse/mode';
import { MAX_QUERY_LENGTH as QUERY_LIMIT, clipQuery, orderedPriceBounds } from '@tubutree/app-core/browse/query';
import {
  INTENT_FILTER_PARAM_KEYS, changedIntentFilters, intentFilterChips, intentFilterCount, intentFilterQuery, parseIntentFilters, writeIntentFilters,
  type IntentFilterState,
} from '@tubutree/app-core/browse/intent-filters';
import {
  FACET_FILTER_PARAM_KEYS, changedFacetFilters, facetFilterChips, facetFilterCount, facetFilterQuery, parseFacetFilters, writeFacetFilters,
  type FacetFilterState,
} from '@tubutree/app-core/browse/facet-filters';
import { vi } from '../i18n/vi';
import { formatVndShort } from './format';

/** Một trang Danh mục 20 món (`app-core/browse/mode`). */
export const PAGE_LIMIT = BROWSE_PAGE_LIMIT;

/**
 * Trạng thái Browse sống trong URL (spec 5b.2, plan 4b Ruling 7) — quay lại từ trang sản phẩm thì
 * giữ nguyên. Tham số: q, sort, category, segment, brand (phẩy), minPrice, maxPrice, inStock=1, onSale=1, hasRefill=1, rating.
 * `onSale`/`hasRefill` ("Đang ưu đãi", "Có bản Refill") là `IntentFilterState` của app-core, chung với web.
 */
export interface SearchState extends IntentFilterState, FacetFilterState {
  q: string;
  sort?: CatalogSort;
  category?: string;
  segment?: string;
  brands: string[];
  minPrice?: number;
  maxPrice?: number;
  inStock: boolean;
  minRating?: number;
  /** Nút "Xem tất cả sản phẩm": danh sách không lọc. Vắng thì gốc không tham số là hub. */
  all?: boolean;
}

/** Phần trạng thái mà FilterSheet chỉnh (nháp tới khi bấm "Xem n sản phẩm"). */
export interface FilterDraft extends IntentFilterState, FacetFilterState {
  brands: string[];
  minPrice?: number;
  maxPrice?: number;
  inStock: boolean;
  minRating?: number;
}

export interface PriceRange {
  key: string;
  min?: number;
  max?: number;
}

export const EMPTY_SEARCH_STATE: SearchState = { q: '', brands: [], inStock: false };

/** "Xoá tìm kiếm & bộ lọc" — giữ cách sắp xếp khách đã chọn. */
export const CLEAR_SEARCH_PATCH: Partial<SearchState> = {
  q: '', category: undefined, segment: undefined, brands: [], minPrice: undefined, maxPrice: undefined, inStock: false, minRating: undefined,
  onSale: undefined, hasRefill: undefined, use: undefined, scent: undefined,
};

/** Nút "Đặt lại" của Bộ lọc: mọi bộ lọc về tắt. Các khoá có mặt với giá trị rỗng để ghi đè cả trạng thái đang có khi trộn. */
export const EMPTY_FILTER_DRAFT: FilterDraft = { brands: [], minPrice: undefined, maxPrice: undefined, inStock: false, minRating: undefined, onSale: undefined, hasRefill: undefined, use: undefined, scent: undefined };

export const CATALOG_SORTS: readonly CatalogSort[] = ['best_seller', 'newest', 'price_asc', 'price_desc'];

export const PRICE_RANGES: readonly PriceRange[] = [
  { key: 'lt100k', max: 100_000 },
  { key: '100k-200k', min: 100_000, max: 200_000 },
  { key: '200k-500k', min: 200_000, max: 500_000 },
  { key: 'gte500k', min: 500_000 },
];

export const MIN_RATING_OPTION = 4;

/** Độ dài tối đa của từ khoá tìm trong URL (API không giới hạn; chặn link dài bất thường). */
export const MAX_QUERY_LENGTH = QUERY_LIMIT;

/**
 * Các khoá URL mà `parseSearchState`/`serializeSearchState` sở hữu. Mọi khoá khác (utm, ref…) là
 * "tham số lạ": `useSearchState` giữ nguyên khi ghi lại URL (trừ `focus`, tham số dùng một lần).
 */
export const SEARCH_PARAM_KEYS: readonly string[] = ['q', 'category', 'segment', 'brand', 'minPrice', 'maxPrice', 'inStock', ...INTENT_FILTER_PARAM_KEYS, ...FACET_FILTER_PARAM_KEYS, 'rating', 'sort', 'all'];

function intParam(v: string | null): number | undefined {
  if (v == null || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

export function parseSearchState(params: URLSearchParams): SearchState {
  const sort = params.get('sort');
  const rating = intParam(params.get('rating'));
  return {
    q: clipQuery((params.get('q') ?? '').trim(), MAX_QUERY_LENGTH).trimEnd(),
    sort: sort && (CATALOG_SORTS as readonly string[]).includes(sort) ? (sort as CatalogSort) : undefined,
    category: params.get('category') || undefined,
    segment: params.get('segment') || undefined,
    // Link cũ `?brand=Sokfram` về tên chuẩn "Sokfarm": chip nhãn sáng đúng và API nhận cùng một chuỗi.
    brands: [...new Set((params.get('brand') ?? '').split(',').map((s) => canonicalBrandName(s.trim())).filter(Boolean))],
    ...orderedPriceBounds(intParam(params.get('minPrice')), intParam(params.get('maxPrice'))),
    inStock: params.get('inStock') === '1',
    ...parseIntentFilters(params),
    ...parseFacetFilters(params),
    minRating: rating != null && rating >= 1 && rating <= 5 ? rating : undefined,
    all: params.get('all') === '1' ? true : undefined,
  };
}

/** Thứ tự cố định + bỏ giá trị mặc định → một trạng thái chỉ có một URL (khoá cache + vị trí cuộn). */
export function serializeSearchState(s: SearchState): URLSearchParams {
  const p = new URLSearchParams();
  const q = s.q.trim();
  if (q) p.set('q', q);
  if (s.category) p.set('category', s.category);
  if (s.segment) p.set('segment', s.segment);
  if (s.brands.length > 0) p.set('brand', s.brands.join(','));
  if (s.minPrice != null) p.set('minPrice', String(s.minPrice));
  if (s.maxPrice != null) p.set('maxPrice', String(s.maxPrice));
  if (s.inStock) p.set('inStock', '1');
  writeIntentFilters(s, p);
  writeFacetFilters(s, p);
  if (s.minRating != null) p.set('rating', String(s.minRating));
  if (s.sort) p.set('sort', s.sort);
  // `all` chỉ có nghĩa khi không còn gì khác đưa trang vào chế độ danh sách: một trạng thái một URL.
  if (s.all && browseMode({ ...s, all: false }) === 'hub') p.set('all', '1');
  return p;
}

export function toCatalogQuery(s: SearchState, page: number, limit: number): CatalogQuery {
  return {
    page,
    limit,
    q: s.q || undefined,
    sort: s.sort,
    category: s.category,
    segment: s.segment,
    brand: s.brands.length > 0 ? s.brands.join(',') : undefined,
    minPrice: s.minPrice,
    maxPrice: s.maxPrice,
    inStock: s.inStock || undefined,
    minRating: s.minRating,
    ...intentFilterQuery(s),
    ...facetFilterQuery(s),
  };
}

/** Khoá `onSale`/`hasRefill` luôn có mặt (rỗng khi tắt): trộn nháp lên trạng thái (`{ ...state, ...draft }`) phải tắt được bộ lọc đang bật. */
export function draftFromState(s: SearchState): FilterDraft {
  return { brands: [...s.brands], minPrice: s.minPrice, maxPrice: s.maxPrice, inStock: s.inStock, minRating: s.minRating, onSale: s.onSale || undefined, hasRefill: s.hasRefill || undefined, use: s.use?.length ? [...s.use] : undefined, scent: s.scent?.length ? [...s.scent] : undefined };
}

/** Số LOẠI bộ lọc đang bật (badge nút "Bộ lọc"). */
export function activeFilterCount(s: Pick<SearchState, 'brands' | 'minPrice' | 'maxPrice' | 'inStock' | 'minRating' | 'onSale' | 'hasRefill' | 'use' | 'scent'>): number {
  return (
    (s.minPrice != null || s.maxPrice != null ? 1 : 0) +
    (s.inStock ? 1 : 0) +
    (s.brands.length > 0 ? 1 : 0) +
    (s.minRating != null ? 1 : 0) +
    intentFilterCount(s) +
    facetFilterCount(s)
  );
}

/** Trang Danh mục "gốc": chưa tìm, chưa chọn danh mục/phân khúc, chưa lọc (sắp xếp không tính). */
export function isBrowseRoot(s: SearchState): boolean {
  return !s.q && !s.category && !s.segment && activeFilterCount(s) === 0;
}

/** Hub (không lưới sản phẩm) hay danh sách; tham số lạ (utm, ref) không đổi chế độ. */
export function isBrowseHub(s: SearchState): boolean {
  return browseMode(s) === 'hub';
}

/**
 * Mọi thay đổi khi đã ở danh sách đi qua đây: gỡ chip cuối, về "Phổ biến" hay xoá bộ lọc không được đẩy khách về hub — họ đang
 * xem danh sách, nên ở lại danh sách "tất cả". `serializeSearchState` bỏ `all` khi còn bộ lọc/sort khác.
 */
export function withListMode(patch: Partial<SearchState>): Partial<SearchState> {
  return { ...patch, all: true };
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function changedFilterTypes(before: SearchState, after: FilterDraft): FilterType[] {
  const types: FilterType[] = [];
  if (before.minPrice !== after.minPrice || before.maxPrice !== after.maxPrice) types.push('price');
  if (before.inStock !== after.inStock) types.push('in_stock');
  if (!sameSet(before.brands, after.brands)) types.push('brand');
  if (before.minRating !== after.minRating) types.push('rating');
  for (const f of changedIntentFilters(before, after)) types.push(f.event);
  types.push(...changedFacetFilters(before, after));
  return types;
}

export function priceRangeLabel(min?: number, max?: number): string {
  if (min != null && max != null) return vi.browse.price.between(formatVndShort(min), formatVndShort(max));
  if (max != null) return vi.browse.price.under(formatVndShort(max));
  return vi.browse.price.from(formatVndShort(min ?? 0));
}

export interface ActiveFilterChip {
  key: string;
  label: string;
  patch: Partial<SearchState>;
}

/** Phạm vi đã là tiêu đề của danh sách (hiện đúng một lần), nên không lặp thành chip ngay dưới thanh sắp xếp. */
export type TitleScope = 'category' | 'segment' | 'brand';

/**
 * Chip "đang lọc" gỡ được từng cái. Danh mục chưa có tên (danh sách chưa tải) thì chưa hiện; caller truyền nhãn dự phòng khi cây đã
 * tải mà không có danh mục đó (link cũ, danh mục đã xoá) để bộ lọc vẫn nhìn thấy và gỡ được. `titleScope`: CHỈ phạm vi đang làm tiêu đề
 * mới bị bỏ chip; các phạm vi còn lại (vd `?category=` kèm `?brand=`) vẫn là chip.
 */
export function activeFilterChips(
  s: SearchState,
  names: { categoryName?: string; segmentName?: string },
  opts: { titleScope?: TitleScope | null } = {},
): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];
  if (opts.titleScope !== 'category' && s.category && names.categoryName) chips.push({ key: 'category', label: names.categoryName, patch: { category: undefined } });
  if (opts.titleScope !== 'segment' && s.segment) chips.push({ key: 'segment', label: names.segmentName ?? s.segment, patch: { segment: undefined } });
  const brandIsTitle = opts.titleScope === 'brand' && s.brands.length === 1;
  if (!brandIsTitle) for (const b of s.brands) chips.push({ key: `brand:${b}`, label: b, patch: { brands: s.brands.filter((x) => x !== b) } });
  if (s.minPrice != null || s.maxPrice != null) {
    chips.push({ key: 'price', label: priceRangeLabel(s.minPrice, s.maxPrice), patch: { minPrice: undefined, maxPrice: undefined } });
  }
  if (s.inStock) chips.push({ key: 'inStock', label: vi.browse.inStockChip, patch: { inStock: false } });
  chips.push(...intentFilterChips(s));
  chips.push(...facetFilterChips(s));
  if (s.minRating != null) chips.push({ key: 'rating', label: vi.browse.rating4Chip, patch: { minRating: undefined } });
  return chips;
}
