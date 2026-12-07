import type { Sale1212 } from './api/campaign';

/**
 * Khối 12.12 của Trang chủ web + Mini App (tubu-w140): luật hiện/ẩn, đếm ngược và chữ dùng chung. Chữ là BẢN NHÁP chờ chủ duyệt (mặc định khối TẮT);
 * không ghi số tiền hay phần trăm: mức giảm lấy từ chính mã (`couponLabel`).
 */
export const SALE_1212_COPY = {
  title: '12.12 Siêu ưu đãi',
  /** Sau hết ngày 12/12 (giờ VN) khối còn hiện vì mã và combo kéo dài tới Tết: tiêu đề không được nói "12.12 Siêu ưu đãi" nữa. */
  titleExtended: 'Ưu đãi 12.12 kéo dài đến Tết',
  /** Hạn bị kéo qua 12/12 nhưng chưa tới Tết: ghi đúng ngày hết hạn (dd/mm, giờ Việt Nam). */
  titleUntil: (date: string) => `Ưu đãi 12.12 kéo dài đến hết ngày ${date}`,
  countdownLead: 'Kết thúc sau',
  couponLead: 'Mã giảm giá đang dùng được',
  couponMinOrder: (amount: string) => `Cho đơn từ ${amount}`,
  couponValidUntil: (date: string) => `Dùng đến hết ngày ${date}`,
  couponCopy: 'Sao chép mã',
  couponCopied: 'Đã sao chép',
  couponCopyFail: 'Không sao chép được. Bạn chọn mã rồi chép thủ công nhé.',
  units: { d: 'ngày', h: 'giờ', m: 'phút', s: 'giây' },
} as const;

/** Hết ngày 12/12/2026 giờ Việt Nam (23:59:59.999, tức 16:59:59.999 UTC = 2026-12-12T16:59:59.999Z). */
export const SALE_1212_DAY_END_MS = 1797094799999;

/** 00:00 mùng 1 Tết Đinh Mùi (06/02/2027) giờ Việt Nam = 2027-02-05T17:00:00Z. Hạn từ mốc này trở đi mới được ghi "đến Tết". */
export const SALE_1212_TET_START_MS = Date.parse('2027-02-05T17:00:00.000Z');

const VN_OFFSET_MS = 7 * 3_600_000;

/** dd/mm theo giờ Việt Nam của một mốc thời gian. */
function vnDayMonth(ms: number): string {
  const d = new Date(ms + VN_OFFSET_MS);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Tiêu đề khối theo mốc và theo hạn thật `endsAtMs`: tới hết 12/12 giữ "12.12 Siêu ưu đãi"; sau 12/12 ghi "kéo dài đến hết ngày dd/mm" theo hạn;
 * chỉ ghi "đến Tết" khi hạn từ mùng 1 Tết trở đi. `nowMs` hỏng, hoặc qua 12/12 mà không có hạn đọc được, thì giữ bản gốc (không hứa gì thêm).
 */
export function sale1212Title(nowMs: number, endsAtMs?: number): string {
  if (!(nowMs > SALE_1212_DAY_END_MS)) return SALE_1212_COPY.title;
  if (endsAtMs === undefined || !Number.isFinite(endsAtMs)) return SALE_1212_COPY.title;
  if (endsAtMs >= SALE_1212_TET_START_MS) return SALE_1212_COPY.titleExtended;
  return SALE_1212_COPY.titleUntil(vnDayMonth(endsAtMs));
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
  const coupon = data.coupon && Date.parse(data.coupon.endAt) <= nowMs ? null : data.coupon;
  return { endsAtMs, coupon };
}
