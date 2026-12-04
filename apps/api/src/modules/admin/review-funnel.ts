/** Cờ bật phễu đánh giá cho admin (chỉ đọc, mặc định tắt). */
export const REVIEW_FUNNEL_ENABLED_KEY = 'admin.review_funnel_enabled';
/** Số tuần tối đa xem được; mặc định 8. */
export const REVIEW_FUNNEL_MAX_WEEKS = 26;
export const REVIEW_FUNNEL_DEFAULT_WEEKS = 8;
/** Món có ít dòng hàng đã giao hơn mức này chưa đủ mẫu để nói "ít đánh giá". */
export const REVIEW_FUNNEL_MIN_LINES = 5;
const PRODUCT_LIMIT = 20;

export interface FunnelWeekRow {
  /** Thứ Hai đầu tuần (giờ VN), YYYY-MM-DD. */
  week: string;
  delivered: number;
  /** Đơn của tài khoản đã đăng nhập (có kênh nhận tin mời đánh giá). */
  eligible: number;
  /** Đơn đã được gửi tin mời REVIEW_REQUEST (`reviewInvitedAt`). */
  invited: number;
  /** Đơn có ít nhất một đánh giá trong app. */
  reviewed: number;
  /** Trong số đó đơn có ảnh hoặc video. */
  withMedia: number;
}

export interface FunnelProductRow {
  productId: string;
  name: string;
  /** Số đơn (giao xong) có món này. */
  lines: number;
  /** Trong số đó đơn khách đã đánh giá đúng món này. */
  reviewed: number;
}

const pct = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
const withRates = <T extends Omit<FunnelWeekRow, 'week'>>(r: T) => ({
  ...r,
  invitedPct: pct(r.invited, r.eligible),
  reviewedPct: pct(r.reviewed, r.delivered),
  mediaPct: pct(r.withMedia, r.reviewed),
});

/**
 * Phễu đánh giá cho admin (chỉ đọc): đơn giao xong → có kênh nhận tin → đã mời → đã đánh giá → có ảnh/video, theo tuần giao; và các món bán nhiều
 * mà ít đánh giá để ưu tiên nhắc. Thẻ nhắc trong app (W146) tính tại chỗ khi khách mở nên không có số lần hiện: phễu chỉ đếm tin mời đã gửi.
 */
export function foldReviewFunnel(input: { weeks: readonly FunnelWeekRow[]; products: readonly FunnelProductRow[] }) {
  const weeks = input.weeks.map((w) => withRates(w));
  const sum = (k: keyof Omit<FunnelWeekRow, 'week'>) => input.weeks.reduce((a, w) => a + Number(w[k]), 0);
  const total = withRates({ delivered: sum('delivered'), eligible: sum('eligible'), invited: sum('invited'), reviewed: sum('reviewed'), withMedia: sum('withMedia') });
  const products = input.products
    .filter((p) => p.lines >= REVIEW_FUNNEL_MIN_LINES)
    .map((p) => ({ productId: p.productId, name: p.name, lines: p.lines, reviewed: p.reviewed, missing: p.lines - p.reviewed, reviewedPct: pct(p.reviewed, p.lines) }))
    .sort((a, b) => b.missing - a.missing || a.name.localeCompare(b.name, 'vi'))
    .slice(0, PRODUCT_LIMIT);
  return { weeks, total, products };
}
