import { trimInvisible } from '../../common/text-trim';
import type { SystemConfigService } from './system-config.service';

/** Cờ hiện ảnh huy hiệu Bộ Công Thương. Mặc định TẮT: tắt thì chân trang và trang Về Tubu Tree y như cũ. */
export const BCT_BADGE_IMAGE_ENABLED_KEY = 'legal.bct_badge_image_enabled';

export const COMPANY_KEYS = {
  legalName: 'company.legal_name',
  taxCode: 'company.tax_code',
  address: 'company.address',
  bctNoticeUrl: 'company.bct_notice_url',
  bctNoticeLabel: 'company.bct_notice_label',
  bctBadgeImageUrl: 'company.bct_badge_image_url',
  representative: 'company.representative',
  registrationNumber: 'company.business_registration_number',
  registrationDate: 'company.business_registration_date',
  registrationPlace: 'company.business_registration_place',
} as const;

/** Rỗng hoặc sai kiểu thì null để FE ẩn dòng, không hiện thông tin giả. */
function text(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = trimInvisible(v);
  return t === '' ? null : t;
}

/**
 * Link huy hiệu Bộ Công Thương: https tới online.gov.vn hoặc một tên miền *.gov.vn, không tên đăng nhập, không cổng lạ. Giá trị sửa
 * tay trong DB không được thành javascript:, http hay trang ngoài để khách không thấy huy hiệu khi chưa có xác nhận thật.
 * Cùng luật với isBctNoticeUrl của app-core (API không phụ thuộc app-core nên giữ một bản ở đây).
 */
function bctNoticeUrl(v: unknown): string | null {
  const t = text(v);
  if (!t || t.length > 500) return null;
  try {
    const u = new URL(t);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    return u.hostname === 'online.gov.vn' || u.hostname.endsWith('.gov.vn') ? t : null;
  } catch {
    return null;
  }
}

/**
 * Link XÁC NHẬN đã thông báo (trang chi tiết website trên cổng online.gov.vn), không phải link theo dõi hồ sơ hay tra cứu: chỉ link này mới đủ
 * điều kiện để hiện ảnh huy hiệu. Danh sách cho phép, nên dạng link lạ không hiện ảnh. Cùng luật với isBctConfirmationUrl của app-core.
 */
export function isBctConfirmationUrl(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash) return false;
    return (u.hostname === 'online.gov.vn' || u.hostname === 'www.online.gov.vn') && /^\/Home\/WebDetails\/\d{1,12}\/?$/i.test(u.pathname);
  } catch {
    return false;
  }
}

/** Nhãn huy hiệu do chủ điền (vd chữ trung tính): ngắn, một dòng. Trống hoặc quá dài thì null để dùng chữ hiện tại. */
const BCT_LABEL_MAX = 80;
function bctNoticeLabel(v: unknown): string | null {
  const t = text(v);
  return t && t.length <= BCT_LABEL_MAX && !/[\r\n]/.test(t) ? t : null;
}

/** Ảnh huy hiệu: https tới online.gov.vn hoặc *.gov.vn, hoặc đường dẫn tuyệt đối trong chính site (/…). Không http, không tên miền lạ. */
function bctBadgeImageUrl(v: unknown): string | null {
  const t = text(v);
  if (!t || t.length > 500) return null;
  if (t.startsWith('/')) return !t.startsWith('//') && !t.includes('..') && !/[\s\\?#]/.test(t) ? t : null;
  try {
    const u = new URL(t);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    return u.hostname === 'online.gov.vn' || u.hostname.endsWith('.gov.vn') ? t : null;
  } catch {
    return null;
  }
}

/** Trường văn bản ngắn của hồ sơ pháp lý (người đại diện, nơi cấp ĐKDN): quá dài thì bỏ hẳn, không cắt ngang tên. */
const LEGAL_TEXT_MAX = 200;
function legalText(v: unknown): string | null {
  const t = text(v);
  return t && t.length <= LEGAL_TEXT_MAX ? t : null;
}

/** Số Giấy chứng nhận ĐKDN: chữ số, chữ cái không dấu, gạch ngang, gạch chéo, chấm, khoảng trắng; tối đa 40 ký tự. */
function registrationNumber(v: unknown): string | null {
  const t = text(v);
  return t && t.length <= 40 && /^[0-9A-Za-z./\- ]+$/.test(t) ? t : null;
}

/**
 * Ngày cấp ĐKDN: nhận dd/mm/yyyy, d/m/yyyy hoặc yyyy-mm-dd, trả dd/mm/yyyy. Ngày không có trên lịch, trước 1990 hoặc ở tương lai là
 * null (chân trang ẩn thay vì in một ngày vô lý). Cùng luật với normalizeRegistrationDate của app-core (API không phụ thuộc app-core).
 */
export function registrationDate(v: unknown, now: Date = new Date()): string | null {
  const t = text(v);
  if (!t) return null;
  const vn = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const [d, m, y] = vn ? [Number(vn[1]), Number(vn[2]), Number(vn[3])] : iso ? [Number(iso[3]), Number(iso[2]), Number(iso[1])] : [NaN, NaN, NaN];
  if (!Number.isInteger(d) || y < 1990) return null;
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  if (at.getTime() > now.getTime() + 24 * 3_600_000) return null;
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

export interface CompanyIdentity {
  legalName: string | null;
  taxCode: string | null;
  address: string | null;
  bctNoticeUrl: string | null;
  /** Chữ huy hiệu do chủ điền; null = dùng chữ hiện tại "Đã thông báo Bộ Công Thương". */
  bctNoticeLabel: string | null;
  /** Có giá trị CHỈ khi cờ legal.bct_badge_image_enabled bật, link là link xác nhận và ảnh hợp lệ; ngược lại null (không ảnh). */
  bctBadgeImageUrl: string | null;
  /** Người đại diện theo pháp luật. */
  representative: string | null;
  /** Giấy chứng nhận đăng ký doanh nghiệp: số, ngày cấp (dd/mm/yyyy), nơi cấp. Trường chưa nhập hoặc không hợp lệ là null, không bao giờ suy ra từ trường khác (kể cả MST). */
  registrationNumber: string | null;
  registrationDate: string | null;
  registrationPlace: string | null;
}

export function toCompanyIdentity(raw: {
  legalName: unknown;
  taxCode: unknown;
  address: unknown;
  bctNoticeUrl: unknown;
  bctNoticeLabel?: unknown;
  bctBadgeImageUrl?: unknown;
  /** Cờ hiện ảnh: toCompanyIdentity chỉ giữ ảnh khi bằng đúng true. */
  bctBadgeImageEnabled?: unknown;
  representative?: unknown;
  registrationNumber?: unknown;
  registrationDate?: unknown;
  registrationPlace?: unknown;
}): CompanyIdentity {
  return {
    legalName: text(raw.legalName),
    taxCode: text(raw.taxCode),
    address: text(raw.address),
    bctNoticeUrl: bctNoticeUrl(raw.bctNoticeUrl),
    bctNoticeLabel: bctNoticeLabel(raw.bctNoticeLabel),
    bctBadgeImageUrl: raw.bctBadgeImageEnabled === true && bctNoticeUrl(raw.bctNoticeUrl) && isBctConfirmationUrl(bctNoticeUrl(raw.bctNoticeUrl)) ? bctBadgeImageUrl(raw.bctBadgeImageUrl) : null,
    representative: legalText(raw.representative),
    registrationNumber: registrationNumber(raw.registrationNumber),
    registrationDate: registrationDate(raw.registrationDate),
    registrationPlace: legalText(raw.registrationPlace),
  };
}

export async function readCompanyIdentity(config: SystemConfigService): Promise<CompanyIdentity> {
  const [legalName, taxCode, address, bctNoticeUrl, bctNoticeLabelRaw, bctBadgeImageUrlRaw, bctBadgeImageEnabled, representative, regNumber, regDate, regPlace] = await Promise.all([
    config.get<unknown>(COMPANY_KEYS.legalName, ''),
    config.get<unknown>(COMPANY_KEYS.taxCode, ''),
    config.get<unknown>(COMPANY_KEYS.address, ''),
    config.get<unknown>(COMPANY_KEYS.bctNoticeUrl, ''),
    config.get<unknown>(COMPANY_KEYS.bctNoticeLabel, ''),
    config.get<unknown>(COMPANY_KEYS.bctBadgeImageUrl, ''),
    config.get<unknown>(BCT_BADGE_IMAGE_ENABLED_KEY, false),
    config.get<unknown>(COMPANY_KEYS.representative, ''),
    config.get<unknown>(COMPANY_KEYS.registrationNumber, ''),
    config.get<unknown>(COMPANY_KEYS.registrationDate, ''),
    config.get<unknown>(COMPANY_KEYS.registrationPlace, ''),
  ]);
  return toCompanyIdentity({ legalName, taxCode, address, bctNoticeUrl, bctNoticeLabel: bctNoticeLabelRaw, bctBadgeImageUrl: bctBadgeImageUrlRaw, bctBadgeImageEnabled, representative, registrationNumber: regNumber, registrationDate: regDate, registrationPlace: regPlace });
}
