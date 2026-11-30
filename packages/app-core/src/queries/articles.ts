import type { HttpClient } from '../http';
import {
  fetchArticle,
  fetchArticlePage,
  fetchArticleTopic,
  fetchArticleTopics,
  fetchArticlesForProduct,
  type ArticlePageQuery,
} from '../api/articles';

export const articlePageQuery = (http: HttpClient, q: ArticlePageQuery) => ({
  queryKey: ['articles', 'page', q.topic ?? null, q.page, q.limit ?? null] as const,
  queryFn: () => fetchArticlePage(http, q),
});

export const articleQuery = (http: HttpClient, slug: string) => ({
  queryKey: ['articles', 'detail', slug] as const,
  queryFn: () => fetchArticle(http, slug),
});

export const articleTopicsQuery = (http: HttpClient) => ({
  queryKey: ['articles', 'topics'] as const,
  queryFn: () => fetchArticleTopics(http),
});

export const articleTopicQuery = (http: HttpClient, slug: string) => ({
  queryKey: ['articles', 'topic', slug] as const,
  queryFn: () => fetchArticleTopic(http, slug),
});

export const articlesForProductQuery = (http: HttpClient, productSlug: string) => ({
  queryKey: ['articles', 'for-product', productSlug] as const,
  queryFn: () => fetchArticlesForProduct(http, productSlug),
});
