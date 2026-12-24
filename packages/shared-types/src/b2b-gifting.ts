/**
 * Quà tặng doanh nghiệp: doanh nghiệp gửi yêu cầu báo giá (tên công ty, SĐT, số phần quà) và xem trước mức chiết khấu theo số lượng.
 * Bảng bậc là cấu hình `b2b.gifting_tiers` (chủ sửa ở Quản trị); API, Mini App và web cùng đọc qua các hàm dưới đây nên mức khách thấy
 * là mức nhân viên báo khi gọi lại.
 */

export interface B2bGiftingTier {
  minQty: number;
  discountPct: number;
}

export const B2B_GIFTING_KINDS = ['green', 'tet', 'flower'] as const;
export type B2bGiftingKind = (typeof B2B_GIFTING_KINDS)[number];

export const B2B_INQUIRY_STATUSES = ['NEW', 'CONTACTED', 'WON', 'LOST'] as const;
export type B2bInquiryStatus = (typeof B2B_INQUIRY_STATUSES)[number];

/** Sàn tuyệt đối của số phần quà một bậc: dưới mức này là đơn lẻ, đặt thẳng trong gian hàng. */
export const B2B_GIFTING_MIN_QTY = 10;
export const B2B_GIFTING_MAX_QTY = 100_000;
export const B2B_GIFTING_MIN_PCT = 1;
/** Trần chiết khấu một bậc, giữ xa mức lỗ vốn của hộp quà. */
export const B2B_GIFTING_MAX_PCT = 30;
export const B2B_GIFTING_TIERS_MAX_COUNT = 5;
export const B2B_COMPANY_MAX = 120;

/** Bảng mặc định khi cấu hình chưa có hoặc hỏng; migration ghi đúng bảng này vào `system_configs`. */
export const B2B_GIFTING_DEFAULT_TIERS: readonly B2bGiftingTier[] = [
  { minQty: 20, discountPct: 5 },
  { minQty: 50, discountPct: 8 },
  { minQty: 100, discountPct: 12 },
  { minQty: 300, discountPct: 15 },
];

const isInt = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi;
const isTierShape = (t: unknown): t is Record<string, unknown> => typeof t === 'object' && t !== null && !Array.isArray(t);

/**
 * Kiểm chặt bảng bậc trước khi ghi cấu hình: trả câu lỗi tiếng Việt, null là hợp lệ. Bảng phải có ít nhất một bậc (trang báo giá cần
 * bảng để hiện), số lượng và phần trăm tăng dần.
 */
export function b2bGiftingTiersProblem(raw: unknown): string | null {
  if (!Array.isArray(raw) || raw.length === 0) return 'phải là danh sách từ 1 bậc, mỗi bậc {"minQty": số phần quà, "discountPct": phần trăm giảm}';
  if (raw.length > B2B_GIFTING_TIERS_MAX_COUNT) return `tối đa ${B2B_GIFTING_TIERS_MAX_COUNT} bậc`;
  let prev: B2bGiftingTier | null = null;
  for (const [i, t] of raw.entries()) {
    const at = `bậc thứ ${i + 1}`;
    if (!isTierShape(t) || Object.keys(t).length !== 2 || !('minQty' in t) || !('discountPct' in t)) return `${at} chỉ gồm "minQty" và "discountPct"`;
    if (!isInt(t.minQty, B2B_GIFTING_MIN_QTY, B2B_GIFTING_MAX_QTY)) return `${at}: "minQty" phải là số nguyên từ ${B2B_GIFTING_MIN_QTY} đến ${B2B_GIFTING_MAX_QTY}`;
    if (!isInt(t.discountPct, B2B_GIFTING_MIN_PCT, B2B_GIFTING_MAX_PCT)) return `${at}: "discountPct" phải là số nguyên từ ${B2B_GIFTING_MIN_PCT} đến ${B2B_GIFTING_MAX_PCT}`;
    if (prev && t.minQty <= prev.minQty) return `${at}: "minQty" phải lớn hơn bậc trước`;
    if (prev && t.discountPct <= prev.discountPct) return `${at}: "discountPct" phải lớn hơn bậc trước`;
    prev = { minQty: t.minQty, discountPct: t.discountPct };
  }
  return null;
}

/** Đọc bảng từ cấu hình (có thể cũ hoặc sửa tay): hỏng thì dùng bảng mặc định, không ném lỗi, để trang và API luôn có bảng hợp lệ. */
export function parseB2bGiftingTiers(raw: unknown): B2bGiftingTier[] {
  if (b2bGiftingTiersProblem(raw) !== null) return B2B_GIFTING_DEFAULT_TIERS.map((t) => ({ ...t }));
  return (raw as B2bGiftingTier[]).map((t) => ({ minQty: t.minQty, discountPct: t.discountPct }));
}

/** Số phần quà ít nhất nhận báo giá: bậc đầu của bảng. */
export const b2bGiftingMinQty = (tiers: readonly B2bGiftingTier[]): number => tiers[0]?.minQty ?? B2B_GIFTING_DEFAULT_TIERS[0]!.minQty;

/** Bậc đang áp cho số lượng (bảng đã sắp tăng dần); null khi chưa đủ bậc đầu. */
export function b2bGiftingTierFor(tiers: readonly B2bGiftingTier[], qty: number): B2bGiftingTier | null {
  if (!Number.isFinite(qty)) return null;
  let hit: B2bGiftingTier | null = null;
  for (const t of tiers) if (qty >= t.minQty) hit = t;
  return hit;
}

/** Cận trên (gồm) của một bậc để hiện "50–99 phần"; null là bậc cuối ("Từ 300 phần"). */
export function b2bGiftingTierMax(tiers: readonly B2bGiftingTier[], index: number): number | null {
  const next = tiers[index + 1];
  return next ? next.minQty - 1 : null;
}

const B2B_PHONE = /^(?:0[35789]\d{8}|02\d{9})$/;

/** SĐT doanh nghiệp (di động hoặc số bàn) → `0xxxxxxxxx`/`02xxxxxxxxx`; sai dạng thì null. Nhận +84, 84, dấu cách, chấm, gạch. */
export function parseB2bPhone(raw: string): string | null {
  const local = raw.replace(/\D/g, '').replace(/^0084/, '0').replace(/^84/, '0');
  return B2B_PHONE.test(local) ? local : null;
}
