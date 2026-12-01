'use client';

import { apiFetch } from '@/lib/client-api';

/** Một dòng của `GET /admin/content-stats` (`ContentEventsService.stats` ở `apps/api/src/modules/clips/content-events.service.ts`). */
export interface ContentStatRow {
  contentType: 'ARTICLE' | 'VIDEO';
  contentId: string;
  title: string;
  /** Bài: lượt xem. Video: lượt xem đủ 3 giây. */
  views: number;
  completes: number;
  productTaps: number;
  addToCarts: number;
  orders: number;
  revenue: number;
}

export interface ContentStats {
  from: string;
  to: string;
  items: ContentStatRow[];
  totals: { views: number; completes: number; productTaps: number; addToCarts: number; orders: number; revenue: number };
}

export const fetchContentStats = (from: string, to: string) => apiFetch<ContentStats>(`/admin/content-stats?from=${from}&to=${to}`);

const DAY_MS = 24 * 3600_000;
const VN_OFFSET_MS = 7 * 3600_000;

export const STATS_RANGES = [
  { days: 7, label: '7 ngày' },
  { days: 30, label: '30 ngày' },
  { days: 90, label: '90 ngày' },
] as const;

/** `days` ngày gần nhất tính cả hôm nay, theo ngày giờ Việt Nam (cùng cách máy chủ đếm). */
export function statsRangeFor(days: number, now: Date = new Date()): { from: string; to: string } {
  const vnToday = new Date(now.getTime() + VN_OFFSET_MS);
  const to = vnToday.toISOString().slice(0, 10);
  const from = new Date(Date.UTC(vnToday.getUTCFullYear(), vnToday.getUTCMonth(), vnToday.getUTCDate()) - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  return { from, to };
}
