export type ReviewFilterKey = number | 'all' | 'photo' | 'video' | 'marketplace';

/** Thứ tự danh sách đánh giá (`?sort=` của API, W162). `top` (có ảnh trước, rồi nhiều lượt Hữu ích) là mặc định ở hai app; `newest` là mặc định của máy chủ. */
export type ReviewSortKey = 'top' | 'newest' | 'rating_desc' | 'rating_asc' | 'helpful';
export const REVIEW_SORT_KEYS: readonly ReviewSortKey[] = ['top', 'newest', 'rating_desc', 'rating_asc', 'helpful'];
export const DEFAULT_REVIEW_SORT: ReviewSortKey = 'top';

/**
 * Tham số gửi `GET /products/:slug/reviews` cho chip đang chọn; '' khi xem tất cả hoặc số sao máy chủ không nhận (ngoài 1..5).
 * `cursor` là `nextCursor` của trang trước cùng chip: máy chủ trả trang kế tiếp (đánh giá cũ hơn), không gửi là trang đầu.
 * Có video gửi `hasVideo=true` (W34). API chặn trường lạ, nên bản API trước W34 trả 400 cho tham số này: app chỉ được lên sau API.
 * Bản Mini App cũ còn gửi `media=video`, API vẫn nhận.
 */
export function reviewFilterQuery(key: ReviewFilterKey, cursor?: string | null, sort: ReviewSortKey = 'newest'): string {
  const params: string[] = [];
  if (key === 'photo') params.push('media=photo');
  else if (key === 'video') params.push('hasVideo=true');
  else if (key === 'marketplace') params.push('source=MARKETPLACE');
  else if (typeof key === 'number' && Number.isInteger(key) && key >= 1 && key <= 5) params.push(`rating=${key}`);
  // `newest` là mặc định của máy chủ nên không gửi. API trước `sort=top` trả 400: app chỉ được lên sau API. `cursor` phải cùng `sort` với trang trước.
  if (sort !== 'newest' &&REVIEW_SORT_KEYS.includes(sort)) params.push(`sort=${sort}`);
  if (cursor) params.push(`cursor=${encodeURIComponent(cursor)}`);
  return params.length > 0 ? `?${params.join('&')}` : '';
}
