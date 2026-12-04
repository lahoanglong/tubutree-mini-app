/**
 * "Hữu ích" và trả lời của shop dưới đánh giá (W208): phần thuần dùng chung cho web và Mini App. Hai cờ ở máy chủ (`reviews.helpful_enabled`,
 * `reviews.shop_reply_enabled`) mặc định tắt: khi tắt, API không trả `helpfulCount`/`shopReply`, nên app chỉ vẽ khi có trường tương ứng (API cũ cũng vậy).
 */

/** Câu trả lời công khai của shop dưới một đánh giá. */
export interface ShopReplyDto {
  text: string;
  at: string;
  /** Tên người trả lời hiển thị ("Tubu Tree"); không bao giờ là tên nhân viên. */
  author: string;
}

/** Dòng đánh giá có thể mang hai trường mới. */
export interface FeedbackReview {
  id: string;
  helpfulCount?: number;
  shopReply?: ShopReplyDto;
}

/** Số lượt Hữu ích hiển thị: ẩn khi 0 (không hiện "Hữu ích · 0"). */
export const helpfulCountLabel = (n: number): string => (n > 0 ? String(n) : '');

/** Trạng thái một nút: máy chủ báo khách đã bấm hay chưa (`mine`), kèm thay đổi lạc quan chưa được xác nhận (`local`). */
export interface HelpfulState {
  on: boolean;
  count: number;
}

export function helpfulState(r: FeedbackReview, mine: ReadonlySet<string>, local: Readonly<Record<string, HelpfulState>>): HelpfulState {
  return local[r.id] ?? { on: mine.has(r.id), count: r.helpfulCount ?? 0 };
}

/** Bật/tắt lạc quan: bật +1, tắt -1 (không xuống dưới 0). */
export const toggledHelpful = (s: HelpfulState): HelpfulState => (s.on ? { on: false, count: Math.max(0, s.count - 1) } : { on: true, count: s.count + 1 });

/** Mã lỗi của lượt bấm → câu nói với khách ("quá tần suất" khác "chưa ghi nhận được"). */
export const helpfulErrorKey = (status: number | undefined): 'review.helpfulRate' | 'review.helpfulError' => (status === 429 ? 'review.helpfulRate' : 'review.helpfulError');

/** Các id của trang đang vẽ để hỏi "tôi đã bấm" một lần (tối đa 100, bỏ dòng không có số lượt = cờ tắt, bỏ đánh giá của chính khách). */
export function helpfulProbeIds(items: readonly FeedbackReview[], own: ReadonlySet<string>, max = 100): string[] {
  const ids = items.filter((r) => r.helpfulCount !== undefined && !own.has(r.id)).map((r) => r.id);
  return [...new Set(ids)].slice(0, max);
}

/** Số dòng tối đa của khối trả lời trước khi gập ("Xem thêm" trong cùng khối). */
export const REPLY_COLLAPSED_LINES = 5;

/** Trần độ dài câu trả lời của shop (khớp API `SHOP_REPLY_MAX`): ô nhập của quản trị chặn ở đây. */
export const SHOP_REPLY_MAX = 1000;
