import type { Sale1212 } from './api/campaign';

/**
 * Khối 12.12 của Trang chủ web + Mini App (tubu-w140): luật hiện/ẩn, đếm ngược và chữ dùng chung. Chữ là BẢN NHÁP chờ chủ duyệt (mặc định khối TẮT);
 * không ghi số tiền hay phần trăm: mức giảm lấy từ chính mã (`couponLabel`).
 */
export const SALE_1212_COPY = {
  title: '12.12 Siêu ưu đãi',
  /** Sau hết ngày 12/12 (giờ VN) khối còn hiện vì mã và combo kéo dài tới Tết: tiêu đề không được nói "12.12 Siêu ưu đãi" nữa. */
  titleExtended: 'Ưu đãi 12.12 kéo dài đến Tết',
  countdownLead: 'Kết thúc sau',
  couponLead: 'Mã giảm giá đang dùng được',
  couponMinOrder: (amount: string) => `Cho đơn từ ${amount}`,
  couponValidUntil: (date: string) => `Dùng đến hết ngày ${date}`,
  couponCopy: 'Sao chép mã',
  couponCopied: 'Đã sao chép',
  couponCopyFail: 'Không sao chép được. Bạn chọn mã rồi chép thủ công nhé.',
  units: { d: 'ngày', h: 'giờ', m: 'phút', s: 'giây' },
} as const;

/** Hết ngày 12/12/2026 giờ Việt Nam (23:59:59.999, tức 16:59:59.999 UTC). */
export const SALE_1212_DAY_END_MS = Date.parse('2026-12-12T16:59:59.999Z');

/** Tiêu đề khối theo mốc: tới hết 12/12 là "12.12 Siêu ưu đãi", sau đó là bản kéo dài tới Tết. `nowMs` hỏng thì giữ bản gốc. */
export function sale1212Title(nowMs: number): string {
  return Number.isFinite(nowMs) && nowMs > SALE_1212_DAY_END_MS ? SALE_1212_COPY.titleExtended : SALE_1212_COPY.title;
}

export interface Remaining {
  d: number;
  h: number;
  m: number;
  s: number;
}

/** Thời gian còn lại tới `endsAtMs`; null khi đã qua mốc hoặc mốc hỏng (không bao giờ ra số âm). */
export function remainingUntil(endsAtMs: number, nowMs: number): Remaining | null {
  if (!Number.isFinite(endsAtMs) || !Number.isFinite(nowMs)) return null;
  const total = Math.floor((endsAtMs - nowMs) / 1000);
  if (total <= 0) return null;
  return { d: Math.floor(total / 86_400), h: Math.floor((total % 86_400) / 3600), m: Math.floor((total % 3600) / 60), s: total % 60 };
}

export interface Sale1212View {
  endsAtMs: number;
  coupon: Sale1212['coupon'];
}

/**
 * Khối có hiện không: cờ của máy chủ bật, có hạn đọc được và CHƯA qua hạn (so giờ máy khách: HTML dựng sẵn có thể cũ hơn hạn). Không thì null và Trang chủ
 * không vẽ gì, không giữ chỗ.
 */
export function sale1212View(data: Sale1212 | null | undefined, nowMs: number): Sale1212View | null {
  if (!data || data.enabled !== true || !data.endsAt) return null;
  const endsAtMs = Date.parse(data.endsAt);
  if (!remainingUntil(endsAtMs, nowMs)) return null;
  return { endsAtMs, coupon: data.coupon };
}
