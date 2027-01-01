import type { ReviewMediaGalleryItem, ReviewSource, ReviewSourceCounts } from '@tubutree/app-core/api/reviews';
import type { ShopReplyDto } from '@tubutree/app-core/review-feedback';
import { DEFAULT_REVIEW_SORT, reviewFilterQuery,type ReviewFilterKey, type ReviewSortKey } from '@tubutree/app-core/commerce/review-filter';
import { REVIEW_PENDING_SAVED } from '@tubutree/app-core/review-copy';
import { apiFetch } from './client-api';

export type { ReviewMediaGalleryItem, ReviewSource, ReviewSourceCounts };

/** Một dòng của danh sách đánh giá công khai (GET /products/:slug/reviews). Ảnh base64 đã thành đường dẫn API. */
export interface PublicReview {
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
  /** Phân loại khách đã mua trên sàn. */
  variantLabel?: string | null;
  /** Thời điểm khách viết trên sàn (ISO). */
  externalReviewedAt?: string | null;
  /** Số lượt "Hữu ích" (W208); thiếu khi cờ tắt hoặc API cũ → không vẽ nút. */
  helpfulCount?: number;
  /** Câu trả lời công khai của shop (W208); thiếu khi cờ tắt, chưa trả lời, hoặc API cũ. */
  shopReply?: ShopReplyDto;
}

/** Số đánh giá, điểm trung bình, phân bổ sao tính trên mọi đánh giá đang hiện; `items` mới nhất trước. */
export interface ProductReviews {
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
  items: PublicReview[];
  /** Cờ "Hữu ích" của máy chủ đang bật (W208): có thì ô Sắp xếp có mục "Hữu ích nhất". Thiếu khi tắt hoặc API cũ. */
  helpfulEnabled?: boolean;
  /** Còn trang sau thì gửi lại kèm cùng chip để lấy tiếp; null là hết. Thiếu khi API cũ (chưa phân trang). */
  nextCursor?: string | null;
  /** Tóm tắt bằng AI; vắng khi cờ tắt hay chưa đủ đánh giá. */
  aiSummary?: import('@tubutree/app-core/commerce/review-filter').ReviewAiSummary;
}

/** Đánh giá khách đã viết cho sản phẩm, gắn với lần mua (đơn) của nó, mới nhất trước. */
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
 * Mỗi lần mua một đánh giá: `canReview` là còn đơn để viết đánh giá MỚI, `ALL_REVIEWED` là mọi lần mua đã có đánh giá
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

/** Nguyên nội dung một đánh giá của chính mình (ảnh giữ nguyên dạng đã gửi) để điền sẵn form sửa. */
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

export interface ReviewInput {
  rating: number;
  comment?: string;
  images?: string[];
  videoUrl?: string;
  /**
   * Lần mua được đánh giá; đơn đã có đánh giá thì lần gửi này sửa nó. Bắt buộc: máy chủ hiểu lần gửi không kèm đơn (bản app
   * cũ) là sửa đánh giá mới nhất khi mọi lần mua đã có đánh giá.
   */
  orderId: string;
  /** Thẻ cảm nhận (chỉ gửi khi Góc Sống Xanh bật); không gửi thì sửa đánh giá giữ thẻ cũ. */
  ecoTags?: string[];
}

/** `updated`: lần gửi này sửa đánh giá đã có (không cộng điểm). `pointsEarned`: điểm của dòng đánh giá, 0 khi không được thưởng. */
export interface SavedReview {
  id: string;
  pointsEarned?: number;
  updated?: boolean;
  /** false khi admin đang ẩn đánh giá này: lưu/sửa không làm nó hiện lại. Thiếu (API cũ) coi là đang hiện. */
  isVisible?: boolean;
  /** true: đánh giá có ảnh đang chờ Tubu duyệt (Góc Sống Xanh), chưa hiện công khai và chưa cộng điểm. */
  awaitingApproval?: boolean;
}

const productPath = (slug: string) => `/products/${encodeURIComponent(slug)}/reviews`;

/** `filter`: chip đang chọn; máy chủ lọc trên mọi đánh giá đang hiện. Không truyền là danh sách đầy đủ.
 * `cursor`: `nextCursor` của trang trước cùng chip; không truyền là trang đầu.
 * `no-cache`: mỗi lần tải hỏi lại máy chủ (không đổi thì 304), đánh giá vừa viết hiện ngay thay vì chờ hết `max-age=30`. */
export const fetchProductReviews = (slug: string, filter: ReviewFilterKey = 'all', cursor?: string | null, sort: ReviewSortKey = DEFAULT_REVIEW_SORT) =>
  apiFetch<ProductReviews>(`${productPath(slug)}${reviewFilterQuery(filter, cursor, sort)}`, { cache: 'no-cache' });
export const fetchCanReview = (slug: string) => apiFetch<CanReview>(`${productPath(slug)}/can-review`);
export const fetchMyReview = (id: string) => apiFetch<MyReview>(`/reviews/${encodeURIComponent(id)}`);
/** Bật/bỏ "Hữu ích" (W208, cần đăng nhập). */
export const setReviewHelpful = (id: string, on: boolean) =>
  apiFetch<{ helpful: boolean; count: number }>(`/reviews/${encodeURIComponent(id)}/helpful`, { method: on ? 'POST' : 'DELETE' });
/** Trong `ids` (một trang đánh giá, tối đa 100), những đánh giá khách đã bấm "Hữu ích". Riêng từng khách nên không nằm trong danh sách công khai dùng chung. */
export const fetchHelpfulMine = (slug: string, ids: readonly string[]) =>
  apiFetch<{ ids: string[] }>(`${productPath(slug)}/helpful-mine?ids=${ids.map(encodeURIComponent).join(',')}`, { cache: 'no-store' });
/** Chữ ký tải ảnh/video đánh giá (W198); `{ enabled: false }` thì nơi gọi tải kiểu cũ; lỗi (429, 400, 5xx, mạng) thì báo khách thử lại, không tải kiểu cũ (W217). */
export const requestReviewUploadSignature = (slug: string, orderId: string | undefined, kind: 'image' | 'video') =>
  apiFetch<unknown>('/reviews/upload-signature', { method: 'POST', body: { slug, ...(orderId ? { orderId } : {}), kind } });
export const saveReview = (slug: string, body: ReviewInput) => apiFetch<SavedReview>(productPath(slug), { method: 'POST', body });

/** Tham số trên trang sản phẩm mở sẵn form đánh giá cho một lần mua (từ chi tiết đơn). */
export const REVIEW_ORDER_PARAM = 'danh-gia';

/** Trang sản phẩm, cuộn tới khối đánh giá và mở form cho đúng đơn. */
export function reviewHref(slug: string, orderId?: string | null): string {
  const qs = orderId ? `?${REVIEW_ORDER_PARAM}=${encodeURIComponent(orderId)}` : '';
  return `/san-pham/${encodeURIComponent(slug)}${qs}#danh-gia`;
}

export {
  EDIT_HINT,
  FIRST_REVIEW_ONLY,
  REVIEW_PENDING_SAVED,
  REWARD_ALREADY_GIVEN,
  VIDEO_UPLOADING,
  greenCornerHint,
  greenCornerRules,
  pendingNotice,
  rewardHint,
} from '@tubutree/app-core/review-copy';

/** Câu nói rõ đánh giá đang soạn thuộc lần mua nào; null khi chỉ mua một lần hoặc chưa biết đơn. */
export function purchaseNote(o: { isEdit: boolean; purchaseCount: number; orderCode?: string | null }): string | null {
  if (!o.orderCode) return null;
  if (o.isEdit) return `Bạn đang sửa đánh giá cho đơn ${o.orderCode}.`;
  if (o.purchaseCount > 1) {
    return `Bạn đã mua sản phẩm này ${o.purchaseCount} lần, mỗi lần mua được viết một đánh giá. Đánh giá này cho đơn ${o.orderCode}.`;
  }
  return null;
}

export const ELIGIBILITY_FAILED = 'Chưa kiểm tra được quyền đánh giá.';
export const EDIT_HIDDEN_NOTE = 'Đánh giá đang chờ Tubu xem xét nên chưa hiện công khai.';
export const SAVED_HIDDEN = 'Đã lưu. Đánh giá đang được Tubu xem xét nên chưa hiện công khai.';

/**
 * Đánh giá bị admin ẩn không nằm trong danh sách công khai: khách chỉ biết qua câu này. Không hứa "sửa là hiện lại" vì sửa
 * không gỡ được lệnh ẩn.
 */
export function hiddenNotice(orderCode: string | null): string {
  return `Đánh giá${orderCode ? ` cho đơn ${orderCode}` : ''} của bạn đang được Tubu xem xét nên chưa hiện công khai. Sửa nội dung không làm nó hiện lại.`;
}

/**
 * Lời báo sau khi gửi: theo máy chủ chứ không theo chế độ form; chỉ nhắc điểm khi lần gửi này thật sự được cộng. Đánh giá đang
 * bị ẩn thì không được báo như thể đã đổi được gì: nói thẳng là đã lưu nhưng vẫn chờ xem xét.
 */
export function savedMessage(res: SavedReview, wasHidden = false): string {
  if (res.awaitingApproval === true) return REVIEW_PENDING_SAVED;
  if (wasHidden || res.isVisible === false) return SAVED_HIDDEN;
  if (res.updated) return 'Đã cập nhật đánh giá của bạn';
  const earned = res.pointsEarned ?? 0;
  return earned > 0 ? `Cảm ơn đánh giá của bạn! Đã cộng ${earned} Điểm Xanh` : 'Đã gửi đánh giá của bạn';
}
