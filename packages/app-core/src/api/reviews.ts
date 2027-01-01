import type { GreenCornerResponse } from '@tubutree/shared-types';
import type { HttpClient } from '../http';
import { DEFAULT_REVIEW_SORT, reviewFilterQuery, type ReviewAiSummary, type ReviewFilterKey, type ReviewSortKey } from '../commerce/review-filter';

export type ReviewSource = 'APP' | 'SHOPEE' | 'LAZADA' | 'TIKTOK' | 'TIKI';

export interface ReviewMediaGalleryItem {
  reviewId: string;
  url: string;
  rating: number;
  authorName: string;
  source: ReviewSource;
  /** Ảnh của người đã mua (đánh giá trong app, hoặc đánh giá sàn có mã đơn khớp). Thiếu khi API cũ: coi như chưa xác nhận. */
  verifiedPurchase?: boolean;
}

export interface ReviewSourceCounts {
  all: number;
  withPhoto: number;
  marketplace: number;
  app: number;
}

export interface ReviewItem {
  id: string;
  rating: number;
  comment: string | null;
  images: string[];
  videoUrl: string | null;
  createdAt: string;
  author: string;
  verifiedPurchase?: boolean;
  /** Khoá thẻ cảm nhận Góc Sống Xanh (`review.eco.<khoá>`); thiếu khi API cũ. */
  ecoTags?: string[];
  /** Nguồn đánh giá (APP hoặc sàn TMĐT); thiếu khi API cũ → coi như APP. */
  source?: ReviewSource;
  /** Tên gian hàng chính hãng trên sàn (khi nhập từ sàn). */
  sourceShopName?: string | null;
  /** Tên người mua hiển thị phía sàn. */
  externalAuthorName?: string | null;
  /** Phân loại khách đã mua trên sàn (vd "Hương sả chanh, 500ml"). */
  variantLabel?: string | null;
  /** Thời điểm khách viết trên sàn (ISO). */
  externalReviewedAt?: string | null;
}
export interface ReviewSummary {
  average: number;
  count: number;
  videoCount?: number;
  /** Số đánh giá có ảnh đang hiện (số trên chip "Có ảnh"); thiếu khi API cũ. */
  photoCount?: number;
  distribution?: Record<string, number>;
  /** Số lượng theo nguồn (all, withPhoto, marketplace, app); thiếu khi API cũ. */
  sourceCounts?: ReviewSourceCounts;
  /** Dải ảnh khách đã mua (tối đa 12 ảnh gần nhất); thiếu khi API cũ. */
  mediaGallery?: ReviewMediaGalleryItem[];
  items: ReviewItem[];
  /** Còn trang sau thì gửi lại kèm cùng chip để lấy tiếp; null là hết. Thiếu khi API cũ (chưa phân trang). */
  nextCursor?: string | null;
  /** Vắng khi cờ tóm tắt tắt, chưa đủ đánh giá hay API cũ. */
  aiSummary?: ReviewAiSummary;
}
export const fetchReviews = (http: HttpClient, slug: string, filter: ReviewFilterKey = 'all', cursor?: string | null, sort: ReviewSortKey = DEFAULT_REVIEW_SORT) =>
  http.get<ReviewSummary>(`/products/${slug}/reviews${reviewFilterQuery(filter, cursor, sort)}`);

/** Một đánh giá khách đã viết cho sản phẩm, gắn với lần mua (đơn) của nó — để gắn nút sửa đúng dòng. */
export interface MyReviewRef {
  id: string;
  orderId: string;
  orderCode: string | null;
  rating: number;
  createdAt: string;
  isVisible: boolean;
  /** Đánh giá có ảnh đang chờ Tubu duyệt (Góc Sống Xanh): chưa hiện nhưng không phải bị ẩn. Thiếu khi API cũ. */
  awaitingApproval?: boolean;
}
/** Lần mua (đơn đã nhận) còn viết được đánh giá; đơn nhận sớm nhất trước. */
export interface ReviewableOrder {
  orderId: string;
  code: string;
  deliveredAt: string | null;
  /** Sản phẩm đã có phần được trả ở đơn này: đánh giá cho đơn này không được thưởng (`reviewOrderReturned`). API cũ không trả. */
  returned?: boolean;
}
/**
 * Hỏi TRƯỚC khi mở ô soạn đánh giá — tránh để khách chưa mua upload ảnh/video rồi mới bị từ chối. Mỗi lần mua một đánh
 * giá: `canReview` là còn đơn để viết đánh giá MỚI (`reviewableOrders`), `ALL_REVIEWED` là mọi lần mua đã có đánh giá
 * (vẫn sửa được qua `myReviews`). `rewardAvailable`: đánh giá mới lúc này có được cộng Điểm Xanh không (chỉ đánh giá đầu
 * tiên của sản phẩm); chỉ để nói đúng về điểm, máy chủ vẫn quyết định thưởng lúc tạo.
 */
export interface CanReview {
  canReview: boolean;
  reason: 'NOT_PURCHASED' | 'ALL_REVIEWED' | null;
  rewardAvailable?: boolean;
  purchaseCount?: number;
  reviewableOrders?: ReviewableOrder[];
  myReviews?: MyReviewRef[];
}
export const canReviewProduct = (http: HttpClient, slug: string) =>
  http.get<CanReview>(`/products/${slug}/reviews/can-review`);

/** Nguyên nội dung một đánh giá của chính mình (ảnh base64 không đổi thành đường dẫn) để điền sẵn form sửa. */
export interface MyReview {
  id: string;
  orderId: string;
  rating: number;
  comment: string | null;
  images: string[];
  videoUrl: string | null;
  isVisible: boolean;
  ecoTags?: string[];
  awaitingApproval?: boolean;
}
export const fetchMyReview = (http: HttpClient, id: string) => http.get<MyReview>(`/reviews/${id}`);

/**
 * POST /products/:slug/reviews trả nguyên dòng Review (không có author như mục của danh sách công khai) kèm
 * `updated`. Hai trường dưới là optional để chịu được API cũ chưa trả.
 * - `updated`: true khi đơn đó đã có đánh giá và lần gọi này SỬA nó (không cộng Điểm Xanh), false khi tạo mới.
 * - `pointsEarned`: cột của dòng Review. 5/10/15 khi được thưởng; 0 khi khách đã nhận thưởng cho đánh giá đầu tiên của
 *   sản phẩm này. Khi `updated` là true nó là phần thưởng của lần tạo gốc, không phải của lần gọi này.
 */
export type CreatedReview = Pick<ReviewItem, 'id' | 'rating' | 'comment' | 'images' | 'videoUrl' | 'createdAt'> & {
  pointsEarned?: number;
  updated?: boolean;
  /** false khi admin đang ẩn đánh giá này: lưu/sửa không làm nó hiện lại. Thiếu (API cũ) coi là đang hiện. */
  isVisible?: boolean;
  /** true: đánh giá có ảnh đang chờ Tubu duyệt (Góc Sống Xanh), chưa hiện công khai và chưa cộng điểm. */
  awaitingApproval?: boolean;
};
/**
 * `orderId`: lần mua được đánh giá; đơn đã có đánh giá thì lần gửi này sửa nó. Bắt buộc: máy chủ hiểu lần gửi không kèm đơn
 * (bản app cũ) là sửa đánh giá mới nhất khi mọi lần mua đã có đánh giá.
 */
export const createReview = (
  http: HttpClient,
  slug: string,
  data: { rating: number; comment?: string; images?: string[]; videoUrl?: string; orderId: string; ecoTags?: string[] },
) => http.post<CreatedReview>(`/products/${slug}/reviews`, data);

/** Dải "Khách hàng sống xanh" ở Trang chủ: đánh giá ảnh đã duyệt, mỗi sản phẩm một. `enabled` false khi cờ tắt. */
export const fetchGreenCorner = (http: HttpClient) => http.get<GreenCornerResponse>('/green-corner');
