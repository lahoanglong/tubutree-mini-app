'use client';

import { apiFetch } from '@/lib/client-api';
import type { ArticleStatus } from './articles-api';

export type IdeaStatus = 'IDEA' | 'APPROVED' | 'WRITING' | 'PUBLISHED' | 'DROPPED';
export type IdeaSource = 'ZERO_RESULT' | 'POPULAR_SEARCH' | 'LEGACY_BLOG' | 'DRAFT_DOC' | 'EDITORIAL' | 'MANUAL';

export interface IdeaArticle {
  id: string;
  slug: string;
  title: string;
  status: ArticleStatus;
}

/** Một dòng của `GET /admin/article-ideas` (`ArticleIdeaView` ở `apps/api/src/modules/article-ideas/article-ideas.service.ts`). */
export interface ArticleIdea {
  id: string;
  keyword: string;
  aliases: string[];
  cluster: string;
  sources: IdeaSource[];
  status: IdeaStatus;
  pinned: boolean;
  searchCount: number;
  searchedAt: string | null;
  products: { id: string; name: string; inStock: boolean }[];
  article: IdeaArticle | null;
  covering: IdeaArticle | null;
  legacyOverlap: string[];
  score: number;
}

export interface ArticleIdeaPage {
  data: ArticleIdea[];
  meta: { page: number; limit: number; total: number };
  counts: Record<IdeaStatus, number>;
  clusters: { key: string; label: string }[];
}

export const IDEAS_KEY = ['admin', 'article-ideas'] as const;
export const IDEA_PAGE_SIZE = 20;

const BASE = '/admin/article-ideas';
const one = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

export const listIdeas = (q: { status: IdeaStatus; cluster: string; page: number }) => {
  const params = new URLSearchParams({ status: q.status, page: String(q.page), limit: String(IDEA_PAGE_SIZE) });
  if (q.cluster) params.set('cluster', q.cluster);
  return apiFetch<ArticleIdeaPage>(`${BASE}?${params.toString()}`);
};
export const syncIdeas = () => apiFetch<{ created: number; updated: number; skipped: number }>(`${BASE}/sync`, { method: 'POST' });
export const createIdea = (keyword: string) => apiFetch<{ id: string }>(BASE, { method: 'POST', body: { keyword } });
export const updateIdea = (id: string, body: { cluster?: string; pinned?: boolean; productIds?: string[] }) => apiFetch<{ id: string }>(one(id), { method: 'PATCH', body });
export const setIdeaStatus = (id: string, status: 'IDEA' | 'APPROVED' | 'DROPPED') => apiFetch<{ id: string }>(`${one(id)}/status`, { method: 'POST', body: { status } });
export const linkIdea = (id: string, articleId: string) => apiFetch<{ id: string }>(`${one(id)}/link`, { method: 'POST', body: { articleId } });
export const unlinkIdea = (id: string, articleId: string) => apiFetch<{ id: string }>(`${one(id)}/unlink`, { method: 'POST', body: { articleId } });
export const deleteIdea = (id: string) => apiFetch<{ id: string }>(one(id), { method: 'DELETE' });
export const startIdeaDraft = (id: string) => apiFetch<{ articleId: string; created: boolean }>(`${one(id)}/draft`, { method: 'POST' });
