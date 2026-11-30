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
  usePathname: () => '/cam-nang/qua-tet-cho-bo-me',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: null, retrySession: vi.fn() }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/core-http-server', () => ({
  ApiNotFoundError: mocks.FakeNotFound,
  createServerHttp: () => ({ get: mocks.get }),
}));

import GuideArticlePage, { generateMetadata, revalidate } from './page';

const card = (n: number) => ({ id: `p${n}`, slug: `sp-${n}`, brand: 'BH.Nong', name: `Sữa hạt ${n}`, thumbnail: null, basePrice: 10_000 * n, salePrice: null, isFeatured: false, inStock: true });
const ARTICLE = {
  slug: 'qua-tet-cho-bo-me',
  title: 'Quà Tết cho bố mẹ: gợi ý theo thói quen ăn uống',
  description: 'Gợi ý quà Tết cho bố mẹ theo thói quen ăn uống hằng ngày.',
  coverImage: 'https://blog.tubutree.com/wp-content/uploads/2026/11/a.jpg',
  coverAlt: 'Lon sữa hạt',
  publishedAt: '2026-11-30T15:03:05.000Z',
  updatedAt: '2026-12-02T03:00:00.000Z',
  bodyHtml:
    '<p>Mở đầu <a href="/san-pham/sp-1">Sữa hạt 1</a> và <a href="javascript:alert(1)">bẫy</a>.</p><h2>Gợi ý 1</h2><script>alert(1)</script><p><a href="https://blog.tubutree.com/x/">bài cũ</a></p>',
  products: [card(1), card(2)],
  related: [{ slug: 'qua-tet-ca-phe', title: 'Quà Tết cà phê', description: 'Gợi ý hộp quà cà phê.', coverImage: null, coverAlt: null, publishedAt: '2026-11-30T15:03:06.000Z', updatedAt: '2026-11-30T15:03:06.000Z' }],
};

const params = Promise.resolve({ slug: 'qua-tet-cho-bo-me' });
const html = async () => {
  const el = (await GuideArticlePage({ params })) as ReactElement;
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
  return box;
};

beforeEach(() => {
  mocks.get.mockReset();
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/articles/qua-tet-cho-bo-me') return ARTICLE;
    throw new mocks.FakeNotFound(path);
  });
});
afterEach(() => vi.clearAllMocks());

describe('/cam-nang/[slug] — trang bài (server)', () => {
  it('dựng sẵn ở server: h1 là tiêu đề, ngày đăng và ngày sửa, ảnh đại diện, thân bài, thẻ sản phẩm, bài khác', async () => {
    const box = await html();
    expect(box.querySelectorAll('h1')).toHaveLength(1);
    expect(box.querySelector('h1')!.textContent).toBe(ARTICLE.title);
    expect(box.textContent).toContain('Đăng 30/11/2026 · Cập nhật 02/12/2026');
    expect(box.querySelector('img[src="https://blog.tubutree.com/wp-content/uploads/2026/11/a.jpg"]')!.getAttribute('alt')).toBe('Lon sữa hạt');
    expect(box.querySelector('[data-testid="article-body"] h2')!.textContent).toBe('Gợi ý 1');
    const products = box.querySelector('[data-testid="article-products"]')!;
    expect(products.textContent).toContain('Mua chính hãng tại Tubu Tree');
    expect(products.querySelectorAll('[data-testid="catalog-grid"] > li')).toHaveLength(2);
    expect(box.querySelector('[data-testid="article-related"] a[href="/cam-nang/qua-tet-ca-phe"]')).not.toBeNull();
    expect(revalidate).toBe(300);
  });

  it('thân bài lọc an toàn: không có script, link javascript: mất href, link trong site giữ tab, link ngoài mở tab mới', async () => {
    const box = await html();
    const body = box.querySelector('[data-testid="article-body"]')!;
    expect(body.querySelector('script')).toBeNull();
    expect(body.innerHTML).not.toContain('javascript:');
    expect(body.querySelector('a[href="/san-pham/sp-1"]')!.hasAttribute('target')).toBe(false);
    const ext = body.querySelector('a[href="https://blog.tubutree.com/x/"]')!;
    expect(ext.getAttribute('target')).toBe('_blank');
    expect(ext.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('JSON-LD: Article (tiêu đề, ảnh, ngày đăng/sửa) và BreadcrumbList Trang chủ › Cẩm nang › bài', async () => {
    const box = await html();
    const ld = JSON.parse(box.querySelector('script[type="application/ld+json"]')!.textContent!);
    const [article, crumbs] = ld['@graph'];
    expect(article['@type']).toBe('Article');
    expect(article.headline).toBe(ARTICLE.title);
    expect(article.image).toEqual([ARTICLE.coverImage]);
    expect(article.datePublished).toBe(ARTICLE.publishedAt);
    expect(article.dateModified).toBe(ARTICLE.updatedAt);
    expect(article.mainEntityOfPage).toMatch(/\/cam-nang\/qua-tet-cho-bo-me$/);
    expect(crumbs['@type']).toBe('BreadcrumbList');
    expect(crumbs.itemListElement.map((c: { name: string }) => c.name)).toEqual(['Trang chủ', 'Cẩm nang', ARTICLE.title]);
  });

  it('metadata: tiêu đề, mô tả, canonical tự trỏ, og kiểu article với ảnh đại diện', async () => {
    const meta = await generateMetadata({ params });
    expect(meta.title).toBe(ARTICLE.title);
    expect(meta.description).toBe(ARTICLE.description);
    expect(meta.alternates).toEqual({ canonical: '/cam-nang/qua-tet-cho-bo-me' });
    const og = meta.openGraph as Record<string, unknown>;
    expect(og.type).toBe('article');
    expect(og.url).toBe('/cam-nang/qua-tet-cho-bo-me');
    expect(og.images).toEqual([{ url: ARTICLE.coverImage, alt: 'Lon sữa hạt' }]);
    expect(og.publishedTime).toBe(ARTICLE.publishedAt);
  });

  it('bài nháp hay không có (API 404): trang 404, metadata noindex; API lỗi tạm thì ném (không báo không tìm thấy nhầm)', async () => {
    const missing = Promise.resolve({ slug: 'ban-nhap' });
    await expect(GuideArticlePage({ params: missing })).rejects.toThrow('NEXT_NOT_FOUND');
    const meta = await generateMetadata({ params: missing });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toBeUndefined();
    mocks.get.mockRejectedValueOnce(new Error('503'));
    await expect(GuideArticlePage({ params })).rejects.toThrow('503');
  });

  it('bài chưa sửa sau khi đăng không lặp "Cập nhật"; không có sản phẩm gắn kèm thì vẫn có link "Mua chính hãng tại Tubu Tree"', async () => {
    mocks.get.mockResolvedValueOnce({ ...ARTICLE, updatedAt: ARTICLE.publishedAt, products: [], related: [], coverImage: null });
    const box = await html();
    expect(box.textContent).toContain('Đăng 30/11/2026');
    expect(box.textContent).not.toContain('Cập nhật');
    const link = box.querySelector('[data-testid="article-products"] a')!;
    expect(link.textContent).toBe('Mua chính hãng tại Tubu Tree');
    expect(link.getAttribute('href')).toBe('/san-pham');
    expect(box.querySelector('[data-testid="article-related"]')).toBeNull();
  });
});
