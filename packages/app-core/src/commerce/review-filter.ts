/**
 * Bộ lọc và phân trang danh sách đánh giá ở PDP: số sao, có ảnh, có video. Máy chủ lọc trên mọi đánh giá đang hiện
 * (`reviewFilterQuery`), mỗi trang 100 dòng kèm `nextCursor`; lọc ở client chỉ thấy 100 dòng mới nhất nên sản phẩm nhiều đánh giá
 * từng báo "không có đánh giá khớp" dù có. Hai app chỉ vẽ.
 */
import { DEFAULT_REVIEW_SORT, type ReviewFilterKey, type ReviewSortKey } from './review-query';
import { fillCopy } from '../shop-copy';

// Loại chip và chuỗi query ở review-query.ts: services/shop-api.ts của Mini (gói đầu) chỉ cần hai thứ đó để gọi API đánh giá.
export { DEFAULT_REVIEW_SORT, REVIEW_SORT_KEYS, reviewFilterQuery, type ReviewFilterKey, type ReviewSortKey } from './review-query';

/** Lựa chọn ở ô "Sắp xếp" dưới hàng chip lọc, theo thứ tự hiện; hai app chỉ vẽ. */
export const REVIEW_SORT_OPTIONS: readonly { key: ReviewSortKey; label: string }[] = [
  { key: 'top', label: fillCopy('review.sort.top') },
  { key: 'newest', label: fillCopy('review.sort.newest') },
  { key: 'rating_desc', label: fillCopy('review.sort.ratingDesc') },
  { key: 'rating_asc', label: fillCopy('review.sort.ratingAsc') },
];

/** Mục "Hữu ích nhất" (W208): chỉ thêm vào ô khi máy chủ báo `helpfulEnabled` (cờ bật); API cũ hay cờ tắt thì không có mục này và không bao giờ gửi `sort=helpful`. */
export const REVIEW_SORT_HELPFUL_OPTION: { key: ReviewSortKey; label: string } = { key: 'helpful', label: fillCopy('review.sort.helpful') };

/** Các mục ô "Sắp xếp" theo trạng thái cờ Hữu ích của máy chủ. */
export const reviewSortOptions = (helpfulEnabled: boolean | undefined): readonly { key: ReviewSortKey; label: string }[] =>
  helpfulEnabled ? [...REVIEW_SORT_OPTIONS.slice(0, 2), REVIEW_SORT_HELPFUL_OPTION, ...REVIEW_SORT_OPTIONS.slice(2)] : REVIEW_SORT_OPTIONS;

/** Giá trị lạ (từ bản lưu cũ, từ URL) về mặc định. */
export const asReviewSort = (v: unknown): ReviewSortKey => (v === 'newest' || v === 'rating_desc' || v === 'rating_asc' || v === 'helpful' ? v : DEFAULT_REVIEW_SORT);

/** Danh sách mặc định (Tất cả, có ảnh trước): dùng chung dữ liệu với dải Đánh giá nhanh và phần thống kê; mọi chip lọc hay thứ tự khác hỏi máy chủ riêng. */
export const isDefaultReviewView = (key: ReviewFilterKey, sort: ReviewSortKey = DEFAULT_REVIEW_SORT): boolean => key === 'all' && sort === DEFAULT_REVIEW_SORT;

export interface ReviewFilterChip {
  key: ReviewFilterKey;
  label: string;
  count?: number;
}

/**
 * Chip "Có video" chỉ có khi sản phẩm thật sự có video; các chip còn lại luôn hiện để hàng chip không đổi theo dữ liệu.
 * Đang chọn "Có video" mà số video về 0 (đánh giá video cuối cùng bị ẩn) thì chip ở lại, ghi (0): chip biến mất khi đang chọn để lại danh sách trống
 * "không có đánh giá khớp" mà không chip nào đang sáng.
 * Chip sao có số 0 bị ẩn (bấm vào chỉ ra danh sách rỗng), trừ chip đang chọn: ẩn chip đang sáng để lại danh sách trống mà không chip nào sáng.
 * Chưa biết số (đang tải, hoặc không có dữ liệu) thì chip sao vẫn hiện đủ năm mức.
 * Số trên chip Tất cả, 5..1 sao, Có video là số của máy chủ trên mọi đánh giá đang hiện (`count`, `distribution`, `videoCount`, không theo chip đang chọn);
 * API cũ thiếu trường nào thì đếm trên các đánh giá đã tải. Có ảnh chỉ ghi số khi máy chủ trả `photoCount`: đếm trên 100 dòng mới nhất thì sai với sản phẩm
 * nhiều đánh giá, nên API cũ thì chip không có số.
 */
export function reviewFilterChips(summary: ReviewCountSource | undefined, selected?: ReviewFilterKey): ReviewFilterChip[] {
  const items = summary?.items ?? [];
  const tally = (server: number | undefined, keep: (r: ReviewCountItem) => boolean) => (summary ? (server ?? items.filter(keep).length) : undefined);
  const dist = summary?.distribution;
  const chips: ReviewFilterChip[] = [
    { key: 'all', label: 'Tất cả', count: tally(summary?.count, () => true) },
    ...[5, 4, 3, 2, 1]
      .map((star) => ({
        key: star,
        label: `${star} sao`,
        count: tally(dist ? (dist[String(star)] ?? 0) : undefined, (r) => r.rating === star),
      }))
      .filter((chip) => chip.count !== 0 || chip.key === selected),
    { key: 'photo', label: 'Có ảnh', ...(summary?.photoCount !== undefined ? { count: summary.photoCount } : {}) },
  ];
  const videos = tally(summary?.videoCount, (r) => Boolean(r.videoUrl)) ?? 0;
  if (videos > 0 || selected === 'video') chips.push({ key: 'video', label: 'Có video', count: videos });
  const marketplace = tally(summary?.sourceCounts?.marketplace, (r) => Boolean(r.source && r.source !== 'APP')) ?? 0;
  if (marketplace > 0 || selected === 'marketplace') {
    chips.push({ key: 'marketplace', label: fillCopy('review.filterMarketplace'), count: marketplace });
  }
  // Chip trùng số với "Tất cả" lọc ra đúng danh sách đang xem nên thừa; còn mình "Tất cả" thì không cần hàng chip. Chip đang chọn luôn ở lại.
  const total = chips[0]!.count;
  const useful = chips.filter((c) => c.key === 'all' || c.key === selected || total === undefined || c.count !== total);
  return useful.length > 1 ? useful : [];
}

type ReviewCountItem = { rating: number; videoUrl: string | null; source?: string };

/** Phần của `GET /products/:slug/reviews` dùng để ghi số trên chip; API cũ có thể thiếu bất kỳ trường nào. */
export interface ReviewCountSource {
  count?: number;
  distribution?: Record<string, number>;
  videoCount?: number;
  photoCount?: number;
  sourceCounts?: { all: number; withPhoto: number; marketplace: number; app: number };
  items?: readonly ReviewCountItem[];
}

type ReviewLike = { id: string; rating: number; images: readonly string[]; videoUrl: string | null; source?: string };

/** Chạy lại trên kết quả máy chủ đã lọc (không đổi gì); giữ đúng chip khi API cũ bỏ qua tham số lọc và trả cả danh sách. */
export function filterReviews<T extends ReviewLike>(items: readonly T[], key: ReviewFilterKey): T[] {
  return items.filter((r) => {
    if (key === 'all') return true;
    if (key === 'photo') return r.images.length > 0;
    if (key === 'video') return Boolean(r.videoUrl);
    if (key === 'marketplace') return Boolean(r.source && r.source !== 'APP');
    return r.rating === key;
  });
}

const SOURCE_PLATFORM: Readonly<Record<string, string>> = { SHOPEE: 'Shopee', LAZADA: 'Lazada', TIKTOK: 'TikTok Shop', TIKI: 'Tiki' };

export interface ReviewSourceBadge {
  /** Chữ trên thẻ nhỏ: tên sàn. */
  label: string;
  /** Câu đầy đủ kèm tên gian hàng: hiện khi bấm hay rê chuột, và là nhãn cho máy đọc. */
  detail: string;
}

/** Nguồn sàn TMĐT của đánh giá nhập từ sàn (null với đánh giá viết trong app). Phải luôn hiện: khách cần biết đánh giá không viết trên Tubu Tree. */
export function reviewSourceBadge(r: { source?: string; sourceShopName?: string | null }): ReviewSourceBadge | null {
  if (!r.source || r.source === 'APP') return null;
  const shop = r.sourceShopName?.trim();
  const platform = SOURCE_PLATFORM[r.source];
  const named = platform ?? 'sàn TMĐT';
  return {
    label: platform ?? 'Sàn TMĐT',
    detail: shop ? fillCopy('review.sourceShop', { platform: named, shop }) : fillCopy('review.sourceGeneric', { platform: named }),
  };
}

/** Khối tóm tắt ở đầu mục Đánh giá; máy chủ chỉ trả khi đủ điều kiện (cờ bật, đủ đánh giá, mỗi ý còn ít nhất 2 đánh giá đang hiện). */
export interface ReviewAiSummary {
  basedOn: number;
  praise: string[];
  complaint: string[];
}

/**
 * Khoá cache trang đầu theo chip. "Tất cả" dùng chung khoá với dải Đánh giá nhanh và phần thống kê; chip khác thêm khoá lọc phía
 * sau nên làm mới `['reviews', slug]` sau khi viết, sửa đánh giá cũng làm mới mọi chip. Hàm tải của hai app gửi `cache: 'no-cache'`:
 * API đặt `max-age=30`, không có cờ đó trình duyệt trả lại bản cũ trong 30 giây và đánh giá vừa viết chưa hiện.
 */
export function reviewListKey(slug: string, key: ReviewFilterKey, sort: ReviewSortKey = DEFAULT_REVIEW_SORT): readonly unknown[] {
  const base = key === 'all' ? ['reviews', slug] : ['reviews', slug, key];
  return sort === DEFAULT_REVIEW_SORT ? base : [...base, 'sort', sort];
}

/** Gốc khoá của mọi trang sau trang đầu; đổi chip thì bỏ hết để quay về trang đầu. */
export function reviewMorePrefix(slug: string): readonly unknown[] {
  return ['reviews', slug, 'more'];
}

/**
 * Khoá các trang sau trang đầu của một chip (một truy vấn nhiều trang). Gắn `after` là `nextCursor` của trang đầu: trang đầu tải lại
 * mà đổi dòng cuối (có đánh giá mới) thì các trang sau tải lại từ đúng chỗ nối, không sót dòng nằm giữa hai trang.
 * Vẫn dưới `['reviews', slug]` nên làm mới sau khi viết đánh giá cũng làm mới chúng.
 */
export function reviewMoreKey(slug: string, key: ReviewFilterKey, after: string, sort: ReviewSortKey = DEFAULT_REVIEW_SORT): readonly unknown[] {
  return sort === DEFAULT_REVIEW_SORT ? [...reviewMorePrefix(slug), key, after] : [...reviewMorePrefix(slug), key, after, sort];
}

/** Khoá các trang sau của CÙNG chip và CÙNG thứ tự (để `placeholderData` chỉ giữ trang cũ khi đổi `after`, không giữ khi đổi chip hay thứ tự). */
export function isSameReviewMoreView(queryKey: readonly unknown[] | undefined, key: ReviewFilterKey, sort: ReviewSortKey = DEFAULT_REVIEW_SORT): boolean {
  return queryKey?.[3] === key && (queryKey?.[5] ?? DEFAULT_REVIEW_SORT) === sort;
}

/** Một trang của `GET /products/:slug/reviews`: `nextCursor` null hoặc thiếu (API cũ) là hết. */
export interface ReviewPage<T> {
  items: readonly T[];
  nextCursor?: string | null;
}

export interface ReviewListSource<T> {
  data?: ReviewPage<T>;
  isPending: boolean;
  isError: boolean;
}

/** Các trang đã tải thêm sau trang đầu (truy vấn nhiều trang của app); thiếu khi khách chưa bấm "Xem thêm đánh giá". */
export interface ReviewMoreSource<T> {
  pages?: readonly ReviewPage<T>[];
  isFetching: boolean;
  isError: boolean;
}

export type ReviewListView<T> = {
  status: 'loading' | 'error' | 'ready';
  items: T[];
  /** Máy chủ còn trang sau trang cuối đã tải. */
  hasMore: boolean;
  /** Trạng thái tải trang kế: nút "Xem thêm đánh giá" quay khi 'loading', thành báo lỗi kèm thử lại khi 'error'. */
  more: 'idle' | 'loading' | 'error';
};

/**
 * Dòng hiện dưới hàng chip: trang đầu của chip rồi các trang đã tải thêm, theo thứ tự, bỏ dòng trùng id (đánh giá mới chen vào giữa
 * hai lần tải). Chip lọc lấy kết quả máy chủ của chính nó; khi chưa có thì báo đang tải chứ không lọc tạm danh sách "Tất cả"
 * (100 dòng mới nhất), vì như vậy là quay lại đúng lỗi báo "không có đánh giá khớp" sai.
 */
export function reviewListView<T extends ReviewLike>(
  key: ReviewFilterKey,
  all: ReviewListSource<T>,
  filtered: ReviewListSource<T>,
  more?: ReviewMoreSource<T>,
  sort: ReviewSortKey = DEFAULT_REVIEW_SORT,
): ReviewListView<T> {
  const src = isDefaultReviewView(key, sort) ? all : filtered;
  if (!src.data) return { status: src.isError ? 'error' : 'loading', items: [], hasMore: false, more: 'idle' };
  const pages = [src.data, ...(more?.pages ?? [])];
  const seen = new Set<string>();
  const items: T[] = [];
  for (const page of pages) {
    for (const r of page.items) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      items.push(r);
    }
  }
  return {
    status: 'ready',
    items: filterReviews(items, key),
    hasMore: Boolean(pages[pages.length - 1]!.nextCursor),
    more: more?.isFetching ? 'loading' : more?.isError ? 'error' : 'idle',
  };
}

/** Số dòng mỗi lần bấm "Xem thêm đánh giá" hiện thêm (một trang máy chủ là 100 dòng, hiện dần cho gọn). */
export const REVIEW_STEP = 5;

/**
 * Bấm "Xem thêm đánh giá": hiện thêm REVIEW_STEP dòng. Dòng đã tải không còn dư sau lần hiện này mà máy chủ còn trang thì tải trang
 * kế (`fetch`), nối vào cuối; các dòng đang hiện giữ nguyên.
 */
export function reviewMoreStep(visible: number, loaded: number, hasMore: boolean): { visible: number; fetch: boolean } {
  const next = Math.min(visible, loaded) + REVIEW_STEP;
  return { visible: next, fetch: hasMore && next >= loaded };
}

/** Còn dòng để hiện: đã tải mà chưa hiện, hoặc máy chủ còn trang. */
export function reviewHasMore(visible: number, view: Pick<ReviewListView<unknown>, 'items' | 'hasMore'>): boolean {
  return view.items.length > visible || view.hasMore;
}
