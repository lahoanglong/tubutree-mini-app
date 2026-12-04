import { isBctNoticeUrl } from './legal-core';

/** Chữ huy hiệu hiện tại; dùng khi admin chưa điền nhãn riêng. */
export const BCT_DEFAULT_LABEL = 'Đã thông báo Bộ Công Thương';

const BCT_LABEL_MAX = 80;

/**
 * Link XÁC NHẬN đã thông báo: trang chi tiết website trên cổng online.gov.vn (/Home/WebDetails/<số>). Link theo dõi hồ sơ, tra cứu hay trang khác
 * của cổng không phải xác nhận, nên không đủ điều kiện hiện ảnh huy hiệu. Danh sách cho phép, không phải danh sách chặn.
 */
export function isBctConfirmationUrl(value: unknown): value is string {
  if (!isBctNoticeUrl(value)) return false;
  const u = new URL(value);
  if (u.search || u.hash) return false;
  if (u.hostname !== 'online.gov.vn' && u.hostname !== 'www.online.gov.vn') return false;
  return /^\/Home\/WebDetails\/\d{1,12}\/?$/i.test(u.pathname);
}

function isBadgeImageUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value === '' || value.length > 500 || value.trim() !== value) return false;
  if (value.startsWith('/')) return !value.startsWith('//') && !value.includes('..') && !/[\\?#]/.test(value);
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  return u.hostname === 'online.gov.vn' || u.hostname.endsWith('.gov.vn');
}

export interface BctBadgeCompany {
  bctNoticeUrl?: string | null;
  bctNoticeLabel?: string | null;
  bctBadgeImageUrl?: string | null;
}

/**
 * Nhãn và ảnh của huy hiệu. Nhãn trống hoặc không hợp lệ thì giữ chữ cũ. Ảnh chỉ có khi API đã bật cờ (API chỉ gửi `bctBadgeImageUrl` khi cờ
 * `legal.bct_badge_image_enabled` bật) VÀ link là link xác nhận VÀ địa chỉ ảnh hợp lệ; cờ tắt thì imageUrl luôn null và DOM như cũ.
 */
export function bctBadgeView(company: BctBadgeCompany | null | undefined): { label: string; imageUrl: string | null } {
  const raw = typeof company?.bctNoticeLabel === 'string' ? company.bctNoticeLabel.trim() : '';
  const label = raw !== '' && raw.length <= BCT_LABEL_MAX && !/[\r\n]/.test(raw) ? raw : BCT_DEFAULT_LABEL;
  const imageUrl = isBctConfirmationUrl(company?.bctNoticeUrl) && isBadgeImageUrl(company?.bctBadgeImageUrl) ? company.bctBadgeImageUrl : null;
  return { label, imageUrl };
}
