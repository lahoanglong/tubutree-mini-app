export type ReviewFilterKey = number | 'all' | 'photo' | 'video' | 'marketplace';

/** Thứ tự danh sách đánh giá (`?sort=` của API, W162). `newest` là mặc định và là thứ tự cũ: không gửi tham số nào nên URL giống hệt trước khi có sắp xếp. */
export type ReviewSortKey = 'newest' | 'rating_desc' | 'rating_asc' | 'helpful';
export const REVIEW_SORT_KEYS: readonly ReviewSortKey[] = ['newest', 'rating_desc', 'rating_asc', 'helpful'];
export const DEFAULT_REVIEW_SORT: ReviewSortKey = 'newest';

/**
 * Tham số gửi `GET /products/:slug/reviews` cho chip đang chọn; '' khi xem tất cả hoặc số sao máy chủ không nhận (ngoài 1..5).
 * `cursor` là `nextCursor` của trang trước cùng chip: máy chủ trả trang kế tiếp (đánh giá cũ hơn), không gửi là trang đầu.
 * Có video gửi `hasVideo=true` (W34). API chặn trường lạ, nên bản API trước W34 trả 400 cho tham số này: app chỉ được lên sau API.
 * Bản Mini App cũ còn gửi `media=video`, API vẫn nhận.
 */
export function reviewFilterQuery(key: ReviewFilterKey, cursor?: string | null, sort: ReviewSortKey = DEFAULT_REVIEW_SORT): string {
  const params: string[] = [];
  if (key === 'photo') params.push('media=photo');
  else if (key === 'video') params.push('hasVideo=true');
  else if (key === 'marketplace') params.push('source=MARKETPLACE');
  else if (typeof key === 'number' && Number.isInteger(key) && key >= 1 && key <= 5) params.push(`rating=${key}`);
  // Chỉ gửi khi khác mặc định: API trước W162 chặn trường lạ (400), và mặc định không đổi byte nào. `cursor` phải cùng `sort` với trang trước.
  if (sort !== DEFAULT_REVIEW_SORT && REVIEW_SORT_KEYS.includes(sort)) params.push(`sort=${sort}`);
  if (cursor) params.push(`cursor=${encodeURIComponent(cursor)}`);
  return params.length > 0 ? `?${params.join('&')}` : '';
}
