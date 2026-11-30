'use client';

import { apiFetch } from '@/lib/client-api';

export type ArticleStatus = 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED';

/** Một dòng của `GET /admin/articles` (`ArticlesService.adminList` ở `apps/api/src/modules/articles/articles.service.ts`). */
export interface AdminArticleRow {
  id: string;
  slug: string;
  title: string;
  status: ArticleStatus;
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

/** Ý định của người soạn. `status` không gửi lên máy chủ: đổi trạng thái đi qua `publishArticle` / `unpublishArticle`. */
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

type ArticleFields = Omit<ArticleInput, 'status'>;
const fieldsOf = ({ status: _status, ...fields }: ArticleInput): ArticleFields => fields;

const BASE = '/admin/articles';

export const listAdminArticles = () => apiFetch<AdminArticleRow[]>(BASE);
export const getAdminArticle = (id: string) => apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}`);
export const createArticle = (body: ArticleInput) => apiFetch<AdminArticle>(BASE, { method: 'POST', body: fieldsOf(body) });
export const updateArticle = (id: string, body: ArticleInput) => apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}`, { method: 'PATCH', body: fieldsOf(body) });
export const publishArticle = (id: string, warnAck: string[] = []) => apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}/publish`, { method: 'POST', body: { warnAck } });
export const unpublishArticle = (id: string) => apiFetch<AdminArticle>(`${BASE}/${encodeURIComponent(id)}/unpublish`, { method: 'POST' });
