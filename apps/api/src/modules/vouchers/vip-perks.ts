/**
 * Quà hạng thành viên: quà lên hạng (một lần mỗi hạng) và mã freeship kèm quà sinh nhật, sau cờ `loyalty.vip_perks_enabled`.
 * Luật thuần (không đọc DB) để test không cần dựng service.
 */

import { isRealUser, type RealUserFacts } from '../../common/real-user';

export const VIP_PERKS_ENABLED_KEY = 'loyalty.vip_perks_enabled';

export type AutoGiftFacts = RealUserFacts & { role: string; isBlocked: boolean; mergedIntoId: string | null };

/**
 * Tài khoản nhận quà tự động (lên hạng, sinh nhật): bản JS của điều kiện lượt quét sinh nhật (REAL_USER_SQL + ACTIVE_ACCOUNT_SQL +
 * không STAFF/ADMIN). Màn Điểm Xanh dùng cùng hàm nên không hứa quà với tài khoản lượt quét bỏ qua.
 */
export function autoGiftEligible(u: AutoGiftFacts | null | undefined): boolean {
  return !!u && u.role !== 'STAFF' && u.role !== 'ADMIN' && !u.isBlocked && !u.mergedIntoId && isRealUser(u);
}
export const TIER_UPGRADE_GIFTS_KEY = 'loyalty.tier_upgrade_gifts';

/** Mẫu tin quà lên hạng: thay tin TIER_UPGRADED khi có quà, để khách nhận một tin. Biến: tier, gift, code, expires. */
export const TIER_UPGRADE_GIFT_TEMPLATE = 'TIER_UPGRADE_GIFT';
/** Mẫu tin sinh nhật có kèm mã freeship (một tin cho hai mã). Biến: code, value, companion_code, expires. */
export const BIRTHDAY_FREESHIP_TEMPLATE = 'BIRTHDAY_VOUCHER_FREESHIP';

/** Lý do (tiền tố mã voucher) của quà lên hạng: không gắn kỳ, nên rớt hạng rồi lên lại cùng hạng không nhận thêm lần nữa. */
export function tierUpgradeReason(tierId: string): string {
  return `TIERUP-${tierId}`;
}

/** Lý do mã freeship kèm quà sinh nhật, cùng kỳ (năm, tháng sinh nhật) với mã sinh nhật `BIRTHDAY-<năm>-<tháng>`. */
export function birthdayShipReason(year: number, month: number): string {
  return `BDAYSHIP-${year}-${month}`;
}

/** Trạng thái quà sinh nhật trả cho màn Điểm Xanh (`/loyalty/overview` trường `birthdayGift`); cùng dạng `BirthdayGift` ở app-core. */
export type BirthdayGiftStatus =
  | { status: 'NEED_DOB' }
  | { status: 'READY'; code: string; expiresAt: string; shipCode: string | null }
  | { status: 'UPCOMING'; year: number; month: number; day: number; amount: number; freeship: boolean };

export interface TierGift {
  type: 'AMOUNT' | 'FREESHIP';
  /** Số đồng giảm với AMOUNT; 0 với FREESHIP. */
  value: number;
  minOrder: number | null;
  validDays: number;
}

/** Mặc định trong mã (cờ tắt thì không cấp gì). Hạng không có dòng nào thì lên hạng đó không có quà, chỉ có tin chúc mừng như cũ. */
export const TIER_UPGRADE_GIFTS_DEFAULT: Readonly<Record<string, TierGift>> = {
  LOC_BIEC: { type: 'FREESHIP', value: 0, minOrder: null, validDays: 30 },
  DAI_THU: { type: 'AMOUNT', value: 50_000, minOrder: 300_000, validDays: 30 },
  CO_THU: { type: 'AMOUNT', value: 100_000, minOrder: 500_000, validDays: 30 },
};

const MAX_GIFT_AMOUNT = 1_000_000;
const MAX_MIN_ORDER = 50_000_000;

/** Lý do một dòng quà không hợp lệ; null khi hợp lệ. Dùng chung cho kiểm lúc admin lưu và lúc đọc (đọc gặp dòng hỏng thì bỏ dòng đó). */
function giftProblem(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'phải là object { type, value, minOrder, validDays }';
  const g = raw as Record<string, unknown>;
  if (g.type !== 'AMOUNT' && g.type !== 'FREESHIP') return 'type phải là "AMOUNT" hoặc "FREESHIP"';
  if (g.type === 'AMOUNT' && (!Number.isInteger(g.value) || (g.value as number) < 1_000 || (g.value as number) > MAX_GIFT_AMOUNT)) {
    return `value của mã giảm tiền phải là số đồng nguyên 1.000–${MAX_GIFT_AMOUNT.toLocaleString('vi-VN')}`;
  }
  if (g.minOrder != null && (!Number.isInteger(g.minOrder) || (g.minOrder as number) < 0 || (g.minOrder as number) > MAX_MIN_ORDER)) {
    return 'minOrder phải để trống hoặc là số đồng nguyên 0–50.000.000';
  }
  if (!Number.isInteger(g.validDays) || (g.validDays as number) < 1 || (g.validDays as number) > 90) return 'validDays phải là số ngày nguyên 1–90';
  return null;
}

/** Kiểm giá trị `loyalty.tier_upgrade_gifts` lúc admin lưu: null khi hợp lệ. */
export function tierUpgradeGiftsProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'phải là object { HẠNG: { type, value, minOrder, validDays } }';
  for (const [tier, raw] of Object.entries(value as Record<string, unknown>)) {
    const p = giftProblem(raw);
    if (p) return `quà của hạng ${tier}: ${p}`;
  }
  return null;
}

/** Đọc quà của một hạng từ giá trị cấu hình; dòng hỏng hay thiếu thì null (không cấp, không ném). */
export function tierGiftOf(value: unknown, tierId: string): TierGift | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = (value as Record<string, unknown>)[tierId];
  if (giftProblem(raw)) return null;
  const g = raw as Record<string, unknown>;
  return {
    type: g.type as TierGift['type'],
    value: g.type === 'FREESHIP' ? 0 : (g.value as number),
    minOrder: g.minOrder == null || g.minOrder === 0 ? null : (g.minOrder as number),
    validDays: g.validDays as number,
  };
}

/** Cụm chữ mô tả quà trong tin ("mã miễn phí giao hàng", "mã giảm 50.000đ cho đơn từ 300.000đ"). */
export function tierGiftPhrase(gift: TierGift): string {
  if (gift.type === 'FREESHIP') return 'mã miễn phí giao hàng';
  const min = gift.minOrder ? ` cho đơn từ ${gift.minOrder.toLocaleString('vi-VN')}đ` : '';
  return `mã giảm ${gift.value.toLocaleString('vi-VN')}đ${min}`;
}

/** Số ngày quét bù sau ngày sinh nhật: lượt 1 giờ sáng lỡ (máy khởi động lại, lỗi DB) thì lượt sau vẫn cấp. */
export const BIRTHDAY_CATCHUP_DAYS = 3;

export interface BirthdayDay {
  /** Năm và tháng của ngày sinh nhật trong lịch (tạo lý do `BIRTHDAY-<năm>-<tháng>`). */
  year: number;
  month: number;
  /** Ngày-tháng trong cột dob cần khớp. */
  dobMonth: number;
  dobDay: number;
}

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/**
 * Các ngày sinh (tháng, ngày) cần cấp quà ở lượt quét ngày `today` (giờ VN): hôm nay và `BIRTHDAY_CATCHUP_DAYS` ngày trước.
 * Khách sinh 29/2 nhận vào 28/2 ở năm không nhuận (trước đây năm không nhuận không có ngày khớp nên không bao giờ được cấp).
 * Năm, tháng của lý do lấy theo ngày sinh nhật trong lịch, nên quét bù qua giao thừa vẫn trùng mã đã cấp.
 */
export function birthdayDaysToGrant(today: { year: number; month: number; day: number }): BirthdayDay[] {
  const out: BirthdayDay[] = [];
  for (let back = 0; back <= BIRTHDAY_CATCHUP_DAYS; back++) {
    const d = new Date(Date.UTC(today.year, today.month - 1, today.day - back));
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    out.push({ year, month, dobMonth: month, dobDay: day });
    if (month === 2 && day === 28 && !isLeapYear(year)) out.push({ year, month, dobMonth: 2, dobDay: 29 });
  }
  return out;
}

/** Ngày sinh nhật năm `year` của người có dob (tháng, ngày); 29/2 năm không nhuận về 28/2. */
export function birthdayInYear(year: number, dobMonth: number, dobDay: number): { month: number; day: number } {
  if (dobMonth === 2 && dobDay === 29 && !isLeapYear(year)) return { month: 2, day: 28 };
  return { month: dobMonth, day: dobDay };
}
