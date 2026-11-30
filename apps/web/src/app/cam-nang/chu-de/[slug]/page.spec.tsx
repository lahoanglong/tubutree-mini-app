// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => {
  class FakeNotFound extends Error {}
  return { get: vi.fn(), FakeNotFound };
});

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/cam-nang/chu-de/me-va-be',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: vi.fn() } }));
vi.mock('@/lib/core-http-server', () => ({ ApiNotFoundError: mocks.FakeNotFound, createServerHttp: () => ({ get: mocks.get }) }));

import GuideTopicPage, { generateMetadata, revalidate } from './page';

const TOPIC = { slug: 'me-va-be', name: 'Mẹ & bé', intro: 'Mẹo giữ nhà sạch và đồ dùng của bé gọn gàng mỗi ngày.', coverImage: 'https://img.test/me-va-be.jpg', articleCount: 2 };
const item = (n: number) => ({
  slug: `bai-${n}`,
  title: `Bài ${n}`,
  description: `Mô tả ${n}`,
  coverImage: null,
  coverAlt: null,
  publishedAt: '2026-11-30T15:00:00.000Z',
  updatedAt: '2026-11-30T15:00:00.000Z',
});

const params = Promise.resolve({ slug: 'me-va-be' });
const html = async () => {
  const el = (await GuideTopicPage({ params })) as ReactElement;
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
  return box;
};

beforeEach(() => {
  mocks.get.mockReset();
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/articles/topics/me-va-be') return TOPIC;
    if (path === '/articles') return { data: [item(1), item(2)], meta: { page: 1, limit: 12, total: 2 } };
    throw new mocks.FakeNotFound(path);
  });
});
afterEach(() => vi.clearAllMocks());

describe('/cam-nang/chu-de/[slug] — trang chủ đề (server)', () => {
  it('dựng sẵn ở server: h1 là tên chủ đề, đoạn mở, lưới bài của đúng chủ đề (lọc theo topic), revalidate 300', async () => {
    const box = await html();
    expect(box.querySelectorAll('h1')).toHaveLength(1);
    expect(box.querySelector('h1')!.textContent).toBe('Mẹ & bé');
    expect(box.textContent).toContain(TOPIC.intro);
    expect(mocks.get).toHaveBeenCalledWith('/articles', { query: { page: '1', limit: '12', topic: 'me-va-be' }, anonymous: true });
    const cards = box.querySelectorAll('[data-testid="article-card"]');
    expect([...cards].map((c) => c.getAttribute('href'))).toEqual(['/cam-nang/bai-1', '/cam-nang/bai-2']);
    expect(revalidate).toBe(300);
  });

  it('breadcrumb Trang chủ › Cẩm nang › chủ đề (hai mục đầu là link) và JSON-LD CollectionPage + BreadcrumbList cùng vệt', async () => {
    const box = await html();
    const crumbs = box.querySelector('nav[aria-label="Breadcrumb"]')!;
    expect([...crumbs.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/', '/cam-nang']);
    expect(crumbs.querySelector('[aria-current="page"]')!.textContent).toBe('Mẹ & bé');
    const ld = JSON.parse(box.querySelector('script[type="application/ld+json"]')!.textContent!);
    const [page, trail] = ld['@graph'];
    expect(page['@type']).toBe('CollectionPage');
    expect(page.url).toMatch(/\/cam-nang\/chu-de\/me-va-be$/);
    expect(page.mainEntity.itemListElement.map((e: { url: string }) => new URL(e.url).pathname)).toEqual(['/cam-nang/bai-1', '/cam-nang/bai-2']);
    expect(trail['@type']).toBe('BreadcrumbList');
    expect(trail.itemListElement.map((c: { name: string }) => c.name)).toEqual(['Trang chủ', 'Cẩm nang', 'Mẹ & bé']);
  });

  it('metadata: tiêu đề, mô tả, canonical tự trỏ, og ảnh của chủ đề', async () => {
    const meta = await generateMetadata({ params });
    expect(meta.title).toBe('Cẩm nang: Mẹ & bé');
    expect(meta.description).toBe(TOPIC.intro);
    expect(meta.alternates).toEqual({ canonical: '/cam-nang/chu-de/me-va-be' });
    expect(meta.robots).toBeUndefined();
    const og = meta.openGraph as Record<string, unknown>;
    expect(og.url).toBe('/cam-nang/chu-de/me-va-be');
    expect(og.images).toEqual([{ url: TOPIC.coverImage, alt: 'Mẹ & bé' }]);
  });

  it('đoạn mở dài được cắt ở ranh giới từ cho mô tả Google', async () => {
    const long = 'Mẹo nhỏ cho nhà có bé. '.repeat(20).trim();
    mocks.get.mockImplementation(async (path: string) => (path === '/articles/topics/me-va-be' ? { ...TOPIC, intro: long } : { data: [], meta: { page: 1, limit: 12, total: 0 } }));
    const meta = await generateMetadata({ params });
    expect(String(meta.description).length).toBeLessThanOrEqual(155);
    expect(String(meta.description).endsWith('…')).toBe(true);
  });

  it('chủ đề không có hoặc đã tắt (API 404): trang 404, metadata noindex; API lỗi tạm thì ném', async () => {
    const missing = Promise.resolve({ slug: 'khong-co' });
    await expect(GuideTopicPage({ params: missing })).rejects.toThrow('NEXT_NOT_FOUND');
    const meta = await generateMetadata({ params: missing });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toBeUndefined();
    mocks.get.mockImplementation(async () => {
      throw new Error('503');
    });
    await expect(GuideTopicPage({ params })).rejects.toThrow('503');
  });

  it('chủ đề chưa có bài đã đăng: trạng thái rỗng có lối về Cẩm nang, noindex (không nộp trang mỏng)', async () => {
    mocks.get.mockImplementation(async (path: string) => (path === '/articles/topics/me-va-be' ? { ...TOPIC, articleCount: 0 } : { data: [], meta: { page: 1, limit: 12, total: 0 } }));
    const box = await html();
    expect(box.querySelector('[data-testid="article-card"]')).toBeNull();
    expect(box.textContent).toContain('Chủ đề này chưa có bài nào');
    expect(box.textContent).not.toContain('Xem thêm');
    const meta = await generateMetadata({ params });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toBeUndefined();
  });
});
