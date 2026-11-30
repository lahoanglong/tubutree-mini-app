import { describe, expect, it } from 'vitest';
import { fakeHttp } from './fake-http';
import {
  fetchArticle,
  fetchArticlePage,
  fetchArticleTopic,
  fetchArticleTopics,
  fetchArticlesForProduct,
  articleCoverUrl,
  hasMoreArticles,
  mergeArticlePages,
  type ArticlePage,
  type ArticleSummary,
} from './articles';

const row = (slug: string): ArticleSummary => ({ slug, title: slug, description: '', coverImage: null, coverAlt: null, publishedAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' });
const page = (slugs: string[], p: number, limit: number, total: number): ArticlePage => ({ data: slugs.map(row), meta: { page: p, limit, total } });

describe('articles — hợp đồng gọi API', () => {
  it('mọi lời gọi công khai nên không gửi phiên; trang bài kèm chủ đề khi có', async () => {
    const { http, calls } = fakeHttp();
    await fetchArticlePage(http, { page: 2, limit: 12 });
    await fetchArticlePage(http, { page: 1, limit: 6, topic: 'me-va-be' });
    await fetchArticle(http, 'rua-rau');
    await fetchArticleTopics(http);
    await fetchArticleTopic(http, 'me-va-be');
    await fetchArticlesForProduct(http, 'nuoc-tam-be');
    expect(calls).toEqual([
      { method: 'get', path: '/articles', opts: { query: { page: '2', limit: '12' }, anonymous: true } },
      { method: 'get', path: '/articles', opts: { query: { page: '1', limit: '6', topic: 'me-va-be' }, anonymous: true } },
      { method: 'get', path: '/articles/rua-rau', opts: { anonymous: true } },
      { method: 'get', path: '/articles/topics', opts: { anonymous: true } },
      { method: 'get', path: '/articles/topics/me-va-be', opts: { anonymous: true } },
      { method: 'get', path: '/articles/for-product/nuoc-tam-be', opts: { anonymous: true } },
    ]);
  });

  it('slug có ký tự đặc biệt được mã hoá, không bẻ đường dẫn', async () => {
    const { http, calls } = fakeHttp();
    await fetchArticle(http, 'a/b?x');
    await fetchArticleTopic(http, 'a/b?x');
    await fetchArticlesForProduct(http, 'a/b?x');
    expect(calls.map((c) => c.path)).toEqual(['/articles/a%2Fb%3Fx', '/articles/topics/a%2Fb%3Fx', '/articles/for-product/a%2Fb%3Fx']);
  });

  it('nối trang bỏ bài trùng và trang thiếu, báo còn trang sau đúng', () => {
    expect(mergeArticlePages([page(['a', 'b'], 1, 2, 3), undefined, page(['b', 'c'], 2, 2, 3)]).map((a) => a.slug)).toEqual(['a', 'b', 'c']);
    expect(hasMoreArticles([page(['a', 'b'], 1, 2, 3)])).toBe(true);
    expect(hasMoreArticles([page(['a', 'b'], 1, 2, 3), page(['c'], 2, 2, 3)])).toBe(false);
    expect(hasMoreArticles([])).toBe(false);
  });

  it('ảnh bìa chỉ nhận http/https', () => {
    expect(articleCoverUrl({ coverImage: 'https://img.test/a.jpg' })).toBe('https://img.test/a.jpg');
    expect(articleCoverUrl({ coverImage: 'javascript:alert(1)' })).toBeNull();
    expect(articleCoverUrl({ coverImage: '/a.jpg' })).toBeNull();
    expect(articleCoverUrl({ coverImage: null })).toBeNull();
  });
});
