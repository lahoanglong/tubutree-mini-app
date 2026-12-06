import { COUPON_TITLE_MAX, cleanCouponTitle } from '../admin/coupon-input-rules';

/**
 * Kế hoạch đổi "Tên hiển thị" (cột `coupons.title`) của vài mã theo mã (THUẦN, không đọc/ghi DB), dùng bởi `scripts/set-coupon-titles-1212.ts`.
 * Cột này là chữ DUY NHẤT khách thấy do admin đặt cho mã (thẻ phiếu ở Ưu đãi, Mã của tôi, ví): mức giảm, điều kiện và hạn trên phiếu tự sinh từ chính mã.
 */
export type CouponTitleWant = Record<string, string | null>;

export interface CouponTitleRow {
  code: string;
  title: string | null;
}

export type CouponTitlePlan =
  | { code: string; status: 'change'; from: string | null; to: string | null }
  | { code: string; status: 'same'; title: string | null }
  | { code: string; status: 'missing' };

/** Các mẫu tên đã chuẩn bị cho TUBU1212 / XANH1212 khi mã kéo dài tới Tết (chữ chờ chủ chọn; cả hai KHÔNG nhắc số tiền hay ngày vì phiếu tự ghi). */
export const COUPON_TITLE_PRESETS: Record<string, CouponTitleWant> = {
  // Bỏ tên: phiếu chỉ còn dòng tự sinh ("Giảm 50k", "Đơn từ 499k", "Hạn 05/02/27").
  clear: { TUBU1212: null, XANH1212: null },
  tet: { TUBU1212: 'Ưu đãi kéo dài đến Tết', XANH1212: 'Ưu đãi kéo dài đến Tết' },
};

/** Báo lỗi khi tên mới dài quá giới hạn của API; trả bản đã cắt khoảng trắng (rỗng thành null) như `cleanCouponTitle` ở admin. */
export function normalizeWantedTitle(code: string, raw: string | null): string | null {
  const t = cleanCouponTitle(raw);
  if (t !== null && t.length > COUPON_TITLE_MAX) throw new Error(`Tên mã ${code} dài ${t.length} ký tự, tối đa ${COUPON_TITLE_MAX}.`);
  return t;
}

export function planCouponTitles(rows: readonly CouponTitleRow[], want: CouponTitleWant): CouponTitlePlan[] {
  const byCode = new Map(rows.map((r) => [r.code, r]));
  return Object.entries(want).map(([code, raw]) => {
    const row = byCode.get(code);
    if (!row) return { code, status: 'missing' };
    const to = normalizeWantedTitle(code, raw);
    const from = cleanCouponTitle(row.title);
    return from === to ? { code, status: 'same', title: from } : { code, status: 'change', from, to };
  });
}

/**
 * Tên hứa "Tết" nằm cạnh dòng hạn tự sinh của phiếu: mã hết hạn trước ngày đó thì khách đọc lời hứa sai. Trả danh sách lỗi (rỗng = được ghi).
 * `tetEnd` dạng YYYY-MM-DD, mã phải còn hạn tới ngày đó (giờ VN).
 */
export function tetTitleProblems(rows: readonly (CouponTitleRow & { endAt: Date })[], want: CouponTitleWant, tetEnd: string | undefined): string[] {
  const codes = Object.keys(want).filter((c) => /tết/i.test((want[c] ?? '').normalize('NFC')));
  if (codes.length === 0) return [];
  const end = /^\d{4}-\d{2}-\d{2}$/.test(tetEnd ?? '') ? new Date(`${tetEnd}T00:00:00+07:00`) : null;
  if (!end || Number.isNaN(end.getTime())) return ['Tên có chữ "Tết": phải thêm --tet-end=YYYY-MM-DD (ngày cuối mã còn dùng được).'];
  return rows
    .filter((r) => codes.includes(r.code) && r.endAt < end)
    .map((r) => `${r.code} hết hạn ${r.endAt.toISOString()}, trước ${tetEnd}: gia hạn mã trước rồi mới đổi tên.`);
}
