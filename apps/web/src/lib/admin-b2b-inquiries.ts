import type { B2bGiftingKind, B2bInquiryStatus } from '@tubutree/shared-types';
import { apiFetch } from './client-api';
import type { Page } from './admin-client';

export interface B2bInquiryRow {
  id: string;
  companyName: string;
  phone: string;
  quantity: number;
  kind: B2bGiftingKind | null;
  discountPct: number;
  status: B2bInquiryStatus;
  source: 'miniapp' | 'web';
  handledAt: string | null;
  createdAt: string;
}

export const B2B_INQUIRY_PAGE_SIZE = 30;

export const B2B_STATUS_LABEL: Record<B2bInquiryStatus, string> = {
  NEW: 'Mới',
  CONTACTED: 'Đã gọi',
  WON: 'Đã chốt',
  LOST: 'Không chốt',
};

export const B2B_KIND_LABEL: Record<B2bGiftingKind, string> = {
  green: 'Quà sống xanh',
  tet: 'Hộp quà Tết',
  flower: 'Hoa sự kiện',
};

export const listB2bInquiries = (status: B2bInquiryStatus | null, page: number) =>
  apiFetch<Page<B2bInquiryRow>>(`/admin/b2b-inquiries?page=${page}&limit=${B2B_INQUIRY_PAGE_SIZE}${status ? `&status=${status}` : ''}`);

export const setB2bInquiryStatus = (id: string, status: B2bInquiryStatus) =>
  apiFetch<B2bInquiryRow>(`/admin/b2b-inquiries/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status } });
