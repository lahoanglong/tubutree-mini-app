import { apiFetch } from './client-api';
import type { Page } from './admin-client';

export type StorefrontStatusFilter = 'PUBLISHED' | 'PENDING_APPROVAL' | 'DRAFT' | 'TAKEN_DOWN';
export type StorefrontTypeFilter = 'CTV' | 'MERCHANT' | 'BRAND';

export const STOREFRONT_STATUS_FILTERS: { k: StorefrontStatusFilter | ''; label: string }[] = [
  { k: '', label: 'Tất cả' },
  { k: 'PUBLISHED', label: 'Đang đăng' },
  { k: 'PENDING_APPROVAL', label: 'Chờ duyệt' },
  { k: 'DRAFT', label: 'Nháp' },
  { k: 'TAKEN_DOWN', label: 'Đã gỡ' },
];

export const STOREFRONT_TYPE_LABELS: Record<StorefrontTypeFilter, string> = {
  CTV: 'CTV',
  MERCHANT: 'Đối tác',
  BRAND: 'Nhãn hàng',
};

export interface AdminStorefrontOwner {
  id: string;
  fullName: string | null;
  phone: string | null;
  role: string;
  isBlocked: boolean;
}

export interface AdminStorefrontRow {
  id: string;
  slug: string;
  title: string;
  type: StorefrontTypeFilter;
  isPartner: boolean;
  /** Gian hàng mẫu do hệ thống tạo để giới thiệu; không phải của khách thật. */
  isSample?: boolean;
  isPublished: boolean;
  publishedAt: string | null;
  approved: boolean;
  approvedAt: string | null;
  /** Lần chủ đổi tên/lời giới thiệu/ảnh sau khi gian hàng được duyệt, chưa ai bấm "Đã xem". */
  contentChangedAt: string | null;
  takenDownAt: string | null;
  takenDownReason: string | null;
  createdAt: string;
  updatedAt: string;
  ownerUserId: string | null;
  owner: AdminStorefrontOwner | null;
  itemCount: number;
  /** Khách thấy gian hàng này ngay bây giờ. */
  publicVisible: boolean;
  /** Vì sao gian hàng đã đăng mà khách không thấy (chủ bị khoá, bị hạ vai trò, bị gỡ, chờ duyệt). */
  hiddenReason: string | null;
}

export interface AdminStorefrontDetail extends AdminStorefrontRow {
  headerNote: string | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  subdomain: string | null;
  collections: {
    id: string;
    title: string;
    items: { id: string; productId: string; productName: string; productSlug: string; note: string | null; isHidden: boolean; isPinned: boolean }[];
  }[];
}

export const STOREFRONT_PAGE_SIZE = 50;

/** Kèm số gian hàng "đổi sau duyệt" trên toàn bộ (không theo bộ lọc) để hiện trên chip. */
export type AdminStorefrontPage = Page<AdminStorefrontRow> & { changedAfterApproval?: number };

export const listAdminStorefronts = (
  page: number,
  filter: { status?: StorefrontStatusFilter | ''; type?: StorefrontTypeFilter | ''; q?: string; changedAfterApproval?: boolean },
) => {
  const sp = new URLSearchParams({ page: String(page), limit: String(STOREFRONT_PAGE_SIZE) });
  if (filter.status) sp.set('status', filter.status);
  if (filter.type) sp.set('type', filter.type);
  if (filter.q?.trim()) sp.set('q', filter.q.trim());
  if (filter.changedAfterApproval) sp.set('changedAfterApproval', 'true');
  return apiFetch<AdminStorefrontPage>(`/admin/storefronts?${sp.toString()}`);
};

export const getAdminStorefront = (id: string) => apiFetch<AdminStorefrontDetail>(`/admin/storefronts/${id}`);

export const takeDownStorefront = (id: string, reason: string) =>
  apiFetch<AdminStorefrontRow>(`/admin/storefronts/${id}/take-down`, { method: 'POST', body: { reason } });

export const reinstateStorefront = (id: string) => apiFetch<AdminStorefrontRow>(`/admin/storefronts/${id}/reinstate`, { method: 'POST' });

export const approveStorefront = (id: string, approved: boolean) =>
  apiFetch<AdminStorefrontRow>(`/admin/storefronts/${id}/approval`, { method: 'POST', body: { approved } });

/** `seenChangedAt`: mốc đổi admin đang xem; chủ đổi thêm sau mốc đó thì dấu mới được giữ lại. */
export const markStorefrontContentSeen = (id: string, seenChangedAt?: string | null) =>
  apiFetch<AdminStorefrontRow>(`/admin/storefronts/${id}/content-seen`, { method: 'POST', ...(seenChangedAt ? { body: { seenChangedAt } } : {}) });

export interface StorefrontOwnerImpact {
  storefrontId: string;
  title: string;
  currentOwner: { id: string; fullName: string | null; phone: string | null; role: string } | null;
  /** Các khoản còn dính tiền/đơn của gian hàng. */
  blockers: {
    openOrders: number;
    consignmentOrders: number;
    settlementLines: number;
    activeLinks: number;
    pendingPayouts: number;
    pendingReturns: number;
    unreceivedReturns: number;
    wastePoint: boolean;
  };
  /** Lý do chưa giao được (null = giao được). Cùng câu mà máy chủ trả khi từ chối. */
  blockedReason: string | null;
  /** Gian hàng khác của người được chọn: trống tự tạo thì được gỡ chủ khi giao (releasable), còn dữ liệu thì máy chủ từ chối. */
  userStore?: { title: string; releasable: boolean } | null;
  /** Tài khoản nhận tiền đối soát của gian hàng (số đã che); đổi chủ không đổi tài khoản này. */
  bank: { bankName: string | null; accountNoMasked: string | null; accountName: string | null } | null;
}

export const getStorefrontOwnerImpact = (id: string, userId?: string) =>
  apiFetch<StorefrontOwnerImpact>(`/admin/storefronts/${id}/owner-change${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`);

/** `expectedOwnerUserId`: chủ admin đang thấy (null = chưa có chủ). Lệch thì máy chủ trả 409. */
export const changeStorefrontOwner = (id: string, body: { userId: string; expectedOwnerUserId: string | null }) =>
  apiFetch<{ storefrontId: string; owner: { id: string; fullName: string | null; phone: string | null; role: string }; previousOwnerUserId: string | null; releasedStore?: { id: string; title: string } | null }>(
    `/admin/storefronts/${id}/owner`,
    { method: 'POST', body },
  );
