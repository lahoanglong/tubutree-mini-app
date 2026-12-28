'use client';

import { apiFetch } from '@/lib/client-api';

export type HealthVerdict = 'KEEP' | 'REFRESH' | 'MERGE' | 'HIDE' | 'NOT_ENOUGH_DATA';

/** Một dòng của `GET /admin/article-health` (`ArticleHealthRow` ở `apps/api/src/modules/articles/article-health.service.ts`), phần màn này dùng. */
export interface ArticleHealthRow {
  id: string;
  slug: string;
  title: string;
  /** Số ngày từ lúc bài lên trang, và từ lần đăng hoặc sửa gần nhất. */
  ageDays: number;
  unchangedDays: number;
  /** Mốc tuổi đã đạt tính từ lần đăng hoặc sửa gần nhất; null khi chưa đủ 28 ngày. */
  milestone: 28 | 56 | 90 | null;
  /** Mọi số dưới đây đếm trong chừng này ngày gần nhất. */
  windowDays: number;
  views: number;
  productTaps: number;
  addToCarts: number;
  orders: number;
  revenue: number;
  /** null: chưa có dữ liệu Google phủ kỳ này. */
  google: { impressions: number; clicks: number } | null;
  verdict: HealthVerdict;
  reasons: { code: string; text: string }[];
}

export interface ArticleHealthBoard {
  google: boolean;
  /** Bật thì bài cần đổi tiêu đề có nút nhờ AI gợi ý. */
  titleHelp: boolean;
  items: ArticleHealthRow[];
}

export const fetchArticleHealth = () => apiFetch<ArticleHealthBoard>('/admin/article-health');
