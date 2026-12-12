import type { Prisma } from '@prisma/client';
import { normalizeTrackingCode } from './external-order.mapper';
import type { ExternalPhotoChannel, ExternalPhotoVoidCode } from '@tubutree/shared-types';
import { claimPoints } from './external-points-rate';

/** Trần yêu cầu ảnh mỗi ngày theo người gửi (tài khoản, hoặc SĐT với khách chưa đăng nhập). */
export const PHOTO_DAILY_MAX = 3;
/** Trần yêu cầu ảnh đang chờ duyệt cùng lúc theo SĐT. */
export const PHOTO_OPEN_MAX = 10;
/**
 * Trần chung số yêu cầu đang chờ duyệt: lối gửi của khách chưa đăng nhập là công khai, SĐT gõ tự do nên trần theo SĐT không chặn được người
 * đổi số liên tục. Đầy thì tạm không nhận ảnh mới tới khi nhân viên duyệt bớt.
 */
export const PHOTO_REVIEW_GLOBAL_MAX = 300;
/** Tiền tố dòng sổ điểm: dùng chung nhãn "Tích điểm đơn mua trên sàn" ở web và Mini App. */
export const PHOTO_LEDGER_REASON_PREFIX = 'MARKETPLACE_ORDER:photo-';
export const PHOTO_LEDGER_REF_TYPE = 'EXTERNAL_PHOTO';

/** Câu gửi khách theo lý do từ chối (điền vào `{{detail}}` của tin "không được tích"). Không gửi chữ nhân viên gõ tự do. */
export const PHOTO_VOID_DETAIL: Record<ExternalPhotoVoidCode, string> = {
  UNCLEAR_PHOTO: 'ảnh chưa thấy rõ mã đơn và trạng thái đơn, bạn chụp lại rồi gửi lại giúp Tubu Tree nhé',
  NOT_DELIVERED: 'đơn chưa giao thành công, hoặc đã huỷ hay hoàn trả',
  NOT_TUBU: 'đơn không có sản phẩm của Tubu Tree',
  DUPLICATE: 'đơn này đã được tích điểm trước đó',
  TOO_OLD: 'đơn đã quá thời hạn tích điểm',
};

export interface PhotoPointsLimits {
  earnPct: number;
  /** Trên mức này cần xác nhận lần hai. */
  softCapPoints: number;
  /** Máy chủ từ chối số điểm lớn hơn. */
  hardCapPoints: number;
}

/**
 * Mức điểm an toàn: mềm = điểm của đơn ở ngưỡng "đơn giá trị cao phải duyệt" (`reviewAboveVnd`), cứng = trần điểm tháng của đơn sàn.
 * Cứng không nhỏ hơn mềm.
 */
export function photoPointsLimits(cfg: { earnPct: number; reviewAboveVnd: number; monthlyPointsCap: number }): PhotoPointsLimits {
  const soft = Math.max(1, claimPoints(cfg.reviewAboveVnd, cfg.earnPct) ?? 1);
  return { earnPct: cfg.earnPct, softCapPoints: soft, hardCapPoints: Math.max(soft, cfg.monthlyPointsCap) };
}

/** Điểm gợi ý theo giá trị đơn nhân viên nhập (cùng tỉ lệ đơn sàn). null khi chưa nhập giá trị. */
export function suggestedPhotoPoints(orderValue: number | null | undefined, earnPct: number): number | null {
  if (orderValue == null) return null;
  return claimPoints(orderValue, earnPct);
}

export type PhotoPointsCheck = { ok: true } | { ok: false; kind: 'INVALID' | 'OVER_HARD_CAP' | 'CONFIRM_REQUIRED'; message: string };

const vn = (n: number) => n.toLocaleString('vi-VN');

/**
 * Kiểm số điểm nhân viên nhập. Cần xác nhận lần hai khi vượt mức mềm, hoặc vượt điểm gợi ý theo giá trị đơn (nhập 50.000 điểm cho đơn 100.000đ
 * gần như chắc là gõ nhầm).
 */
export function checkPhotoPoints(points: unknown, orderValue: number | null | undefined, limits: PhotoPointsLimits, confirmHigh: boolean): PhotoPointsCheck {
  if (typeof points !== 'number' || !Number.isSafeInteger(points) || points < 1) return { ok: false, kind: 'INVALID', message: 'Số điểm phải là số nguyên lớn hơn 0.' };
  if (points > limits.hardCapPoints) {
    return { ok: false, kind: 'OVER_HARD_CAP', message: `Số điểm vượt trần ${vn(limits.hardCapPoints)} điểm cho một đơn. Hãy kiểm tra lại.` };
  }
  if (confirmHigh) return { ok: true };
  if (points > limits.softCapPoints) {
    return { ok: false, kind: 'CONFIRM_REQUIRED', message: `Số điểm lớn hơn mức thường gặp (${vn(limits.softCapPoints)} điểm). Bấm duyệt lần nữa để xác nhận.` };
  }
  const suggested = suggestedPhotoPoints(orderValue, limits.earnPct);
  if (suggested !== null && points > suggested) {
    return { ok: false, kind: 'CONFIRM_REQUIRED', message: `Số điểm lớn hơn mức gợi ý theo giá trị đơn (${vn(suggested)} điểm). Bấm duyệt lần nữa để xác nhận.` };
  }
  return { ok: true };
}

/**
 * Link tra vận đơn trên trang của hãng khi biết mẫu URL theo tiền tố mã. Chỉ SPX (Shopee Express); hãng khác chưa có mẫu tra công khai theo mã
 * nên trả null, nhân viên sao chép mã rồi tra trong trang quản lý sàn.
 */
export function photoLookupUrl(code: string): string | null {
  if (/^SPXVN[A-Z0-9]{6,}$/.test(code)) return `https://spx.vn/track?${encodeURIComponent(code)}`;
  return null;
}

export function isPhotoChannel(v: unknown): v is ExternalPhotoChannel {
  return v === 'shopee' || v === 'tiktok' || v === 'lazada' || v === 'other';
}

/**
 * Mọi mã khách có thể gõ cho cùng một đơn sàn: các mã vận đơn và mã đơn trên sàn (`findExternalOrderByCode` tìm theo cả hai). Chuẩn hoá,
 * bỏ trùng, xếp tăng để lấy khoá theo cùng một thứ tự ở mọi nơi (không khoá chéo).
 */
export function photoCodesOf(code: string, order?: { trackingCodes: string[]; marketplaceOrderSn: string | null } | null): string[] {
  const all = [code, ...(order?.trackingCodes ?? []), ...(order?.marketplaceOrderSn ? [order.marketplaceOrderSn] : [])];
  return [...new Set(all.map((c) => normalizeTrackingCode(c)).filter((c): c is string => !!c))].sort();
}

/** Khoá advisory theo mã ảnh đơn (`ext-photo:<mã>`), lấy theo thứ tự tăng. Duyệt ảnh và claim tự động của cùng đơn chạy nối tiếp. */
export async function lockPhotoCodes(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, codes: string[]): Promise<void> {
  for (const c of [...new Set(codes)].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ext-photo:${c}`}))`;
}

/**
 * Đơn đã có yêu cầu ảnh đã duyệt (đang giữ hoặc đã cộng) theo bất kỳ mã nào của đơn: luồng quét tự động coi như đã tích, kẻo sàn nối
 * Pancake về sau thì cùng đơn cộng hai lần (khách gửi ảnh theo mã vận đơn rồi quét mã đơn sàn). Yêu cầu ảnh còn chờ duyệt thì không chặn:
 * claim tự động đi trước, nhân viên thấy "đã về Pancake" và từ chối ảnh.
 */
export async function photoClaimTakesCode(tx: Pick<Prisma.TransactionClient, 'externalPhotoClaim'>, codes: string[], exceptId?: string): Promise<boolean> {
  const hit = await tx.externalPhotoClaim.findFirst({
    where: { code: { in: codes }, state: { in: ['HELD', 'CREDITED'] }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  return !!hit;
}
