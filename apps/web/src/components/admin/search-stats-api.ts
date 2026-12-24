'use client';

import { apiDownload, apiFetch } from '@/lib/client-api';

/** `GET /admin/search-stats` (`SearchStatsOverview` ở `apps/api/src/modules/search-stats/search-stats.service.ts`). */
export interface SearchPeriod {
  from: string;
  to: string;
}
export interface SearchNumbers {
  impressions: number;
  clicks: number;
  /** Từ 0 đến 1. */
  ctr: number;
}
export interface SearchStatLine extends SearchNumbers {
  label: string;
  position: number;
  previous: (SearchNumbers & { position: number }) | null;
}
export interface SearchStatTable {
  importedAt: string;
  /** Google cắt bản xuất ở 1.000 dòng: trang vắng mặt là chưa biết. */
  truncated: boolean;
  totals: SearchNumbers;
  previous: (SearchPeriod & { totals: SearchNumbers }) | null;
  items: SearchStatLine[];
}
export interface SearchStatsOverview {
  periods: SearchPeriod[];
  period: SearchPeriod | null;
  lowCtrPct: number;
  pages: SearchStatTable | null;
  queries: SearchStatTable | null;
}
export type SearchStatKind = 'PAGE' | 'QUERY';
export interface SearchImportResult {
  imported: { kind: SearchStatKind; rows: number; truncated: boolean }[];
}

const qs = ({ from, to }: SearchPeriod) => `from=${from}&to=${to}`;

export const fetchSearchStats = (period: SearchPeriod | null) => apiFetch<SearchStatsOverview>(`/admin/search-stats${period ? `?${qs(period)}` : ''}`);
export const importSearchStats = ({ from, to }: SearchPeriod, files: { name: string; text: string }[]) =>
  apiFetch<SearchImportResult>('/admin/search-stats/import', { method: 'POST', body: { from, to, files } });
export const deleteSearchStats = (period: SearchPeriod) => apiFetch<{ removed: number }>(`/admin/search-stats?${qs(period)}`, { method: 'DELETE' });
export const downloadSearchStats = (period: SearchPeriod, kind: SearchStatKind) =>
  apiDownload(`/admin/search-stats/export.csv?${qs(period)}&kind=${kind}`, `google-${kind === 'PAGE' ? 'trang' : 'truy-van'}-${period.from}-${period.to}.csv`);

export const SEARCH_FILE_MAX_BYTES = 2_000_000;

/** Lỗi của tệp trước khi gửi, lời dành cho người tải lên. */
export class SearchFileError extends Error {}

/** Đọc tệp thành chữ UTF-8. Excel hay lưu lại bằng bảng mã khác làm hỏng chữ có dấu, nên byte sai thì từ chối thay vì lưu chữ hỏng. */
export async function readSearchFile(file: File): Promise<{ name: string; text: string }> {
  if (file.size > SEARCH_FILE_MAX_BYTES) throw new SearchFileError(`${file.name}: tệp lớn hơn 2 MB.`);
  try {
    return { name: file.name.slice(0, 200), text: new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) };
  } catch {
    throw new SearchFileError(`${file.name}: không đọc được. Hãy dùng tệp CSV gốc tải từ Search Console, đã giải nén.`);
  }
}

const DAY_MS = 24 * 3600_000;
const VN_OFFSET_MS = 7 * 3600_000;
/** Số của Google tới chậm khoảng 3 ngày. */
const LAG_DAYS = 3;

/** Ba kỳ mà bảng Sức khoẻ bài viết dùng. */
export const SEARCH_RANGES = [28, 56, 90] as const;

export function searchRangeFor(days: number, now: Date = new Date()): SearchPeriod {
  const end = now.getTime() + VN_OFFSET_MS - LAG_DAYS * DAY_MS;
  const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: key(end - (days - 1) * DAY_MS), to: key(end) };
}
