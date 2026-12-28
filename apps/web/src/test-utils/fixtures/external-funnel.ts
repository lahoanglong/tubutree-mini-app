import type { AdminExternalPhotoClaimListResponse, ExternalClaimFunnel, ExternalPointsReadiness } from '@tubutree/shared-types';

/** Trả lời mẫu của GET /admin/external-claims/funnel cho spec của tab Tích điểm đơn sàn (số giả, đủ mọi trường). */
export const EXTERNAL_FUNNEL: ExternalClaimFunnel = {
  period: '30d',
  from: '2026-10-28T00:00:00.000Z',
  to: '2026-11-27T00:00:00.000Z',
  submissions: { total: 1250, scan: 900, typed: 300 },
  matchedOrders: 820,
  phoneMismatch: { rejected: 12, review: 7 },
  noPhoneReview: { review: 31, waiting: 9 },
  weakConfirm: { review: 14, waiting: 5 },
  goodsPending: { review: 6, waiting: 2 },
  people: { total: 700, credited: 480, waiting: 120, none: 100 },
  rejections: [
    { result: 'REJECTED_PHONE_CONFIRM_WRONG', count: 40 },
    { result: 'REJECTED_TOO_OLD', count: 11 },
  ],
  unmatched: 95,
  pending: { claims: 140, points: 210_000 },
  credited: { claims: 600, points: 905_000, users: 480 },
  converted: { users: 96, orders: 130, gmv: 41_500_000, rate: 0.2 },
};

export const EXTERNAL_FUNNEL_PATH = '/admin/external-claims/funnel';

/** Trả lời mẫu của GET /admin/external-claims/readiness (thẻ "Sẵn sàng triển khai tích điểm sàn" ở đầu tab). */
export const EXTERNAL_READINESS: ExternalPointsReadiness = {
  claimEnabled: true,
  earnPct: 5,
  pendingDays: 14,
  marketplaceOrders: 820,
  lastSyncedAt: '2026-11-27T00:00:00.000Z',
  reviewCount: 0,
  staffMapCount: 2,
  mssZaloEnabled: false,
  mssConfigured: false,
  checks: [
    { key: 'pancake_sync', ok: true, blocking: true },
    { key: 'sync_fresh', ok: true, blocking: true },
    { key: 'earn_pct', ok: true, blocking: true },
    { key: 'staff_map', ok: true, blocking: true },
    { key: 'review_backlog', ok: true, blocking: false },
  ],
  ready: true,
};

export const EXTERNAL_READINESS_PATH = '/admin/external-claims/readiness';

/** GET /admin/external-photo-claims không có yêu cầu ảnh nào: khối "Ảnh đơn chờ duyệt" (R52) ẩn, không chen lời lỗi vào spec của tab. */
export const EXTERNAL_PHOTO_CLAIMS_PATH = '/admin/external-photo-claims';
export const EXTERNAL_PHOTO_CLAIMS_EMPTY: AdminExternalPhotoClaimListResponse = {
  data: [],
  meta: { page: 1, limit: 20, total: 0 },
  reviewCount: 0,
  earnPct: 5,
  softCapPoints: 100_000,
  hardCapPoints: 200_000,
};
