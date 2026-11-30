'use client';

import { apiFetch } from '@/lib/client-api';

/** Một dòng của `GET /admin/articles` (`ArticlesService.adminList` ở `apps/api/src/modules/articles/articles.service.ts`). */
export interface AdminArticleRow {
  id: string;
  slug: string;
  title: string;
  status: 'DRAFT' | 'PUBLISHED';
  publishedAt: string | null;
  contentUpdatedAt: string;
  updatedAt: string;
  coverImage: string | null;
}

/** Bản đầy đủ của một bài (`GET /admin/articles/:id`, cũng là thân trả về của POST/PATCH). */
export interface AdminArticle extends AdminArticleRow {
  description: string;
  coverAlt: string | null;
  bodyHtml: string;
  productIds: string[];
  products: { id: string; name: string; slug: string | null; onSale: boolean }[];
}

export interface ArticleInput {
  slug: string;
  title: string;
  description: string;
  coverImage: string | null;
  coverAlt: string | null;
  bodyHtml: string;
  productIds: string[];
  status: 'DRAFT' | 'PUBLISHED';
}

const BASE = '/admin/articles';

export const listAdminArticles = () => apiFetch<AdminArticleRow[]>(BASE);
export const getAdminArticle = (id: string) => apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}`);
export const createArticle = (body: ArticleInput) => apiFetch<AdminArticle>(BASE, { method: 'POST', body });
export const updateArticle = (id: string, body: ArticleInput) => apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}`, { method: 'PATCH', body });
