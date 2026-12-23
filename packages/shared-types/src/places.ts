import { ARTICLE_SLUG_RE, type ArticleNode } from './article-html';

/**
 * Địa điểm biên tập (bảng `places`) và thẻ `{{place:<slug>}}` trong bài Cẩm nang.
 *
 * Mỗi trường có đúng một nguồn:
 * - `editorial`: người của Tubu viết hoặc tự kiểm, được lưu DB và dựng ở máy chủ.
 * - `live`: chỉ được hiển thị trực tiếp trên máy khách từ nhà cung cấp bản đồ. Không lưu DB, không vào HTML máy chủ, JSON-LD hay prompt AI.
 */
export type PlaceFieldSource = 'editorial' | 'live';

export const PLACE_FIELD_SOURCE = {
  name: 'editorial',
  area: 'editorial',
  kind: 'editorial',
  /** Chỉ là mã để nút mở đúng địa điểm trên Google Maps, không phải nội dung của Google. */
  googlePlaceId: 'editorial',
  note: 'editorial',
  photoUrl: 'editorial',
  openingHours: 'editorial',
  rating: 'live',
  ratingCount: 'live',
  reviews: 'live',
  openNow: 'live',
  attribution: 'live',
} as const satisfies Record<string, PlaceFieldSource>;

export type PlaceEditorialField = { [K in keyof typeof PLACE_FIELD_SOURCE]: (typeof PLACE_FIELD_SOURCE)[K] extends 'editorial' ? K : never }[keyof typeof PLACE_FIELD_SOURCE];

export const PLACE_EDITORIAL_FIELDS: readonly PlaceEditorialField[] = ['name', 'area', 'kind', 'googlePlaceId', 'note', 'photoUrl', 'openingHours'];

/** Địa điểm khách thấy: chỉ chữ biên tập và ngày kiểm. */
export interface PublicPlace {
  slug: string;
  name: string;
  area: string;
  kind: string;
  note: string;
  photoUrl: string | null;
  openingHours: string | null;
  checkedAt: string;
  /** Đã quá hạn kiểm: màn hình phải ghi ngày kiểm gần nhất. */
  stale: boolean;
  mapsUrl: string;
}

export type PlaceCheckStatus = 'fresh' | 'due' | 'unchecked';

const PLACE_TOKEN = /^\s*\{\{place:([^{}]*)\}\}\s*$/;

/**
 * Đoạn chỉ chứa `{{place:<slug>}}` là chỗ đặt địa điểm. Trả slug, `''` khi slug sai khuôn, `null` khi nút này không phải thẻ địa điểm.
 */
export function placeTokenSlug(node: ArticleNode): string | null {
  if (node.type !== 'el' || node.tag !== 'p' || node.children.length !== 1) return null;
  const only = node.children[0];
  if (!only || only.type !== 'text') return null;
  const m = PLACE_TOKEN.exec(only.text);
  if (!m) return null;
  const slug = m[1]!.trim();
  return ARTICLE_SLUG_RE.test(slug) ? slug : '';
}

/** Trần địa điểm mỗi bài, để một bài dán hỏng không đọc cả bảng. Thẻ vượt trần bị bỏ khỏi bài. */
export const PLACES_PER_ARTICLE_MAX = 30;

/** Slug địa điểm trong bài: không trùng, theo thứ tự xuất hiện, bỏ slug sai khuôn. */
export const placeTokenSlugs = (nodes: readonly ArticleNode[]): string[] => [...new Set(nodes.map(placeTokenSlug).filter((s): s is string => !!s))];
