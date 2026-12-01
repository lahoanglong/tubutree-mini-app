// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => {
  class FakeNotFound extends Error {}
  return { get: vi.fn(), FakeNotFound };
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/cam-nang' }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: vi.fn() } }));
vi.mock('@/lib/core-http-server', () => ({ ApiNotFoundError: mocks.FakeNotFound, createServerHttp: () => ({ get: mocks.get }) }));

import GuideListPage, { generateMetadata } from './page';
import { hasMoreArticles, mergeArticlePages } from '@/lib/articles';

const item = (n: number) => ({
  slug: `bai-${n}`,
  title: `Bài ${n}`,
  description: `Mô tả ${n}`,
  coverImage: n === 1 ? 'https://img.test/1.jpg' : null,
  coverAlt: null,
  publishedAt: '2026-11-30T15:00:00.000Z',
  updatedAt: '2026-11-30T15:00:00.000Z',
});

const render = async () => {
  const el = (await GuideListPage()) as ReactElement;
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
  return box;
};

beforeEach(() => {
  mocks.get.mockReset();
});
afterEach(() => vi.clearAllMocks());

describe('/cam-nang — danh sách bài (server)', () => {
  it('trang 1 có trong HTML: mỗi thẻ có link bài, ảnh, tiêu đề, mô tả, ngày; còn bài thì có nút "Xem thêm"', async () => {
    mocks.get.mockResolvedValue({ data: [item(1), item(2)], meta: { page: 1, limit: 12, total: 20 } });
    const box = await render();
    expect(mocks.get).toHaveBeenCalledWith('/articles', { query: { page: '1', limit: '12' } });
    expect(box.querySelector('h1')!.textContent).toBe('Cẩm nang');
    const cards = box.querySelectorAll('[data-testid="article-card"]');
    expect(cards).toHaveLength(2);
    expect(cards[0]!.getAttribute('href')).toBe('/cam-nang/bai-1');
    expect(cards[0]!.querySelector('img')!.getAttribute('src')).toBe('https://img.test/1.jpg');
    expect(cards[0]!.textContent).toContain('Mô tả 1');
    expect(cards[0]!.querySelector('time')!.textContent).toBe('Đăng 30/11/2026');
    expect(box.textContent).toContain('Xem thêm');
  });

  it('chưa có bài (hay API bản cũ trả 404): trạng thái rỗng, không có nút "Xem thêm"', async () => {
    mocks.get.mockImplementation(() => Promise.reject(new mocks.FakeNotFound('/articles')));
    const box = await render();
    expect(box.querySelector('[data-testid="article-card"]')).toBeNull();
    expect(box.textContent).toContain('Cẩm nang chưa có bài nào');
    expect(box.textContent).not.toContain('Xem thêm');
  });

  it('metadata: canonical /cam-nang, JSON-LD WebPage + BreadcrumbList', async () => {
    mocks.get.mockResolvedValue({ data: [item(1)], meta: { page: 1, limit: 12, total: 1 } });
    const meta = await generateMetadata();
    expect(meta.alternates).toEqual({ canonical: '/cam-nang' });
    expect(meta.robots).toBeUndefined();
    mocks.get.mockResolvedValue({ data: [], meta: { page: 1, limit: 12, total: 0 } });
    const box = await render();
    const ld = JSON.parse(box.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(ld['@graph'].map((n: { '@type': string }) => n['@type'])).toEqual(['WebPage', 'BreadcrumbList']);
  });
});

describe('/cam-nang — trang rỗng', () => {
  it('chưa có bài thì noindex (vẫn follow), giữ canonical', async () => {
    mocks.get.mockResolvedValue({ data: [], meta: { page: 1, limit: 12, total: 0 } });
    const meta = await generateMetadata();
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toEqual({ canonical: '/cam-nang' });
  });
});

describe('ghép trang "Xem thêm"', () => {
  it('bỏ bài trùng giữa hai trang, biết còn trang sau', () => {
    const p1 = { data: [item(1), item(2)], meta: { page: 1, limit: 2, total: 3 } };
    const p2 = { data: [item(2), item(3)], meta: { page: 2, limit: 2, total: 3 } };
    expect(mergeArticlePages([p1, p2]).map((a) => a.slug)).toEqual(['bai-1', 'bai-2', 'bai-3']);
    expect(hasMoreArticles([p1])).toBe(true);
    expect(hasMoreArticles([p1, p2])).toBe(false);
    expect(hasMoreArticles([p1, undefined])).toBe(false);
  });
});
