import { apiFetch } from '@/lib/client-api';

export type ShortLinkStatus = 'active' | 'expired' | 'revoked';

export interface ShortLinkRow {
  id: string;
  code: string;
  /** `/t/<mã>`; link đầy đủ ghép với địa chỉ site. */
  path: string;
  targetUrl: string;
  status: ShortLinkStatus;
  expiresAt: string;
  clickCount: number;
  lastClickAt: string | null;
  createdAt: string;
}

/** Hạn tối đa máy chủ nhận (`SHORT_LINK_MAX_TTL_DAYS`); máy chủ vẫn là nơi quyết cuối. */
export const SHORT_LINK_MAX_TTL_DAYS = 90;
export const SHORT_LINK_DEFAULT_TTL_DAYS = 30;
/** Host đích máy chủ cho phép (`SHORT_LINK_ALLOWED_HOSTS`): chỉ để báo sớm ở ô nhập; máy chủ kiểm lại. */
export const SHORT_LINK_ALLOWED_HOSTS: readonly string[] = ['tubutree.com', 'www.tubutree.com', 'blog.tubutree.com'];

/** GET /admin/short-links: chỉ link tạo tay (ADMIN). */
export const listShortLinks = () => apiFetch<ShortLinkRow[]>('/admin/short-links', { cache: 'no-store' });

export const createShortLink = (body: { targetUrl: string; ttlDays: number }) =>
  apiFetch<{ id: string; code: string; expiresAt: string; path: string }>('/admin/short-links', { method: 'POST', body });

export const revokeShortLink = (id: string) => apiFetch<{ revoked: boolean }>(`/admin/short-links/${encodeURIComponent(id)}/revoke`, { method: 'POST' });

/** Báo sớm lỗi đích dễ gặp; null là nhìn qua thì hợp lệ (máy chủ vẫn kiểm đủ). */
export function targetProblem(raw: string): string | null {
  const v = raw.trim();
  if (!v) return 'Dán địa chỉ trang cần rút gọn.';
  if (/\s/.test(v)) return 'Địa chỉ không được có khoảng trắng.';
  if (!/^https:\/\//i.test(v)) return 'Địa chỉ phải bắt đầu bằng https://';
  let host: string;
  try {
    host = new URL(v).hostname.toLowerCase();
  } catch {
    return 'Địa chỉ chưa đúng dạng.';
  }
  if (!SHORT_LINK_ALLOWED_HOSTS.includes(host)) return 'Chỉ rút gọn được trang của tubutree.com, www.tubutree.com hoặc blog.tubutree.com.';
  return null;
}
