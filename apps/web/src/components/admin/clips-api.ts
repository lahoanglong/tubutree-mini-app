'use client';

import { apiFetch } from '@/lib/client-api';

export type ClipStatus = 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED' | 'ARCHIVED';

/** Một dòng của `GET /admin/clips` (`ClipsService.adminList` ở `apps/api/src/modules/clips/clips.service.ts`). */
export interface AdminClip {
  id: string;
  mp4Url: string;
  posterUrl: string;
  durationSec: number;
  title: string;
  caption: string;
  status: ClipStatus;
  scheduledAt: string | null;
  publishedAt: string | null;
  warnAck: string[];
  productIds: string[];
  /** Video đủ chữ để có trang riêng cho Google (cùng luật với API). */
  indexable: boolean;
  products: { id: string; name: string; slug: string | null; onSale: boolean }[];
  updatedAt: string;
}

export interface ClipPresign {
  key: string;
  upload: { url: string; headers: Record<string, string> };
  posterKey: string;
  posterUpload: { url: string; headers: Record<string, string> };
}

export interface CreateClipInput {
  key: string;
  posterKey: string;
  durationSec: number;
  width: number;
  height: number;
  bytes: number;
}

export interface BulkScheduleResult {
  scheduled: { id: string; scheduledAt: string }[];
  failed: { id: string; reason: string }[];
}

const BASE = '/admin/clips';
const idPath = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

export const listAdminClips = (status?: ClipStatus) => apiFetch<AdminClip[]>(status ? `${BASE}?status=${status}` : BASE);
export const presignClip = (bytes: number, posterBytes: number) => apiFetch<ClipPresign>(`${BASE}/presign`, { method: 'POST', body: { bytes, posterBytes, contentType: 'video/mp4' } });
export const createClip = (body: CreateClipInput) => apiFetch<AdminClip>(BASE, { method: 'POST', body });
export const updateClip = (id: string, body: { title: string; caption: string; productIds: string[] }) => apiFetch<AdminClip>(idPath(id), { method: 'PATCH', body });
export const submitClip = (id: string) => apiFetch<AdminClip>(`${idPath(id)}/submit`, { method: 'POST' });
export const publishClip = (id: string, body: { warnAck: string[]; scheduledAt?: string }) => apiFetch<AdminClip>(`${idPath(id)}/publish`, { method: 'POST', body });
export const unpublishClip = (id: string) => apiFetch<AdminClip>(`${idPath(id)}/unpublish`, { method: 'POST' });
export const bulkScheduleClips = (ids: string[], startDate: string, perDay: 1 | 2 | 3) =>
  apiFetch<BulkScheduleResult>(`${BASE}/bulk-schedule`, { method: 'POST', body: { ids, startDate, perDay } });
