'use client';

import { apiFetch } from '@/lib/client-api';

/** Một bài máy soạn đang chờ duyệt (`AutopilotItem` ở `apps/api/src/modules/article-autopilot/article-autopilot.service.ts`). */
export interface AutopilotItem {
  id: string;
  title: string;
  description: string;
  coverImage: string | null;
  updatedAt: string;
  products: string[];
  /** Còn mục nào ở đây thì chưa duyệt được. */
  blocks: string[];
  /** Điều người duyệt cần xem; `warnAck` là các mã gửi lại khi duyệt. */
  warnings: string[];
  warnAck: string[];
  /** Giờ lên web nếu duyệt bây giờ. */
  slot: string;
}

export interface AutopilotView {
  enabled: boolean;
  budgetUsd: number;
  spentUsd: number;
  perWeek: number;
  /** Vì sao máy đang nghỉ hoặc lượt gần nhất hỏng. */
  notice: string | null;
  items: AutopilotItem[];
}

const BASE = '/admin/article-autopilot';
export const AUTOPILOT_KEY = ['admin', 'article-autopilot'] as const;
/** Dài hơn hạn 45 giây của máy chủ để lời báo lỗi kịp về. */
const TITLES_TIMEOUT_MS = 55_000;

export const fetchAutopilot = () => apiFetch<AutopilotView>(BASE);
export const suggestTitles = (articleId: string) => apiFetch<{ titles: string[]; updatedAt: string }>(`${BASE}/${encodeURIComponent(articleId)}/titles`, { method: 'POST', timeoutMs: TITLES_TIMEOUT_MS });
export const saveTitle = (articleId: string, title: string, expectedUpdatedAt: string) =>
  apiFetch<{ id: string }>(`/admin/articles/${encodeURIComponent(articleId)}`, { method: 'PATCH', body: { title, expectedUpdatedAt } });
