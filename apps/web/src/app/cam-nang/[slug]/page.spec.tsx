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

describe('/cam-nang/[slug] — người viết, chủ đề, FAQ, nguồn, thẻ sản phẩm giữa bài', () => {
  const FULL = {
    ...ARTICLE,
    topic: { slug: 'me-va-be', name: 'Mẹ & bé' },
    bylineName: 'Biên tập Tubu Tree',
    expertName: null,
    expertTitle: null,
    reviewedAt: '2026-12-02T03:00:00.000Z',
    faq: [
      { q: 'Ngâm rau bao lâu?', a: 'Khoảng 10 phút.' },
      { q: 'Có cần xả lại không?', a: 'Có, xả dưới vòi nước.' },
    ],
    sources: [{ label: 'Bộ Y tế: rửa rau', url: 'https://moh.gov.vn/rua-rau' }],
    bodyHtml: '<p>Mở đầu.</p><p>{{product:sp-1}}</p><h2>Cách làm</h2><p>{{product:sp-an}}</p><p>Kết.</p>',
  };
  const serve = (article: unknown, products: unknown = { data: [card(1)], meta: { page: 1, limit: 2, total: 1 } }) =>
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/articles/qua-tet-cho-bo-me') return article;
      if (path === '/products') {
        if (products instanceof Error) throw products;
        return products;
      }
      throw new mocks.FakeNotFound(path);
    });
  const ldNodes = (box: HTMLElement) => [...box.querySelectorAll('script[type="application/ld+json"]')].map((n) => JSON.parse(n.textContent!));

  it('người viết và ngày duyệt hiện ngay dưới tiêu đề, trước ảnh đại diện; có chuyên gia thì thêm một dòng', async () => {
    serve({ ...FULL, expertName: 'Bác sĩ Lan', expertTitle: 'Dinh dưỡng' });
    const box = await html();
    const byline = box.querySelector('[data-testid="article-byline"]')!;
    expect([...byline.querySelectorAll('span')].map((x) => x.textContent)).toEqual(['Biên tập Tubu Tree · Đã duyệt 02/12/2026', 'Bác sĩ Lan, Dinh dưỡng']);
    expect(byline.compareDocumentPosition(box.querySelector('img')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('chưa có người duyệt (reviewedAt null): chỉ tên người viết, không có chữ "Đã duyệt"', async () => {
    serve({ ...FULL, reviewedAt: null });
    const box = await html();
    expect(box.querySelector('[data-testid="article-byline"]')!.textContent).toBe('Biên tập Tubu Tree');
  });

  it('breadcrumb hiện chủ đề giữa Cẩm nang và tên bài, link tới trang chủ đề; JSON-LD cùng vệt', async () => {
    serve(FULL);
    const box = await html();
    const crumbs = box.querySelector('nav[aria-label="Breadcrumb"]')!;
    expect([...crumbs.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/', '/cam-nang', '/cam-nang/chu-de/me-va-be']);
    expect(crumbs.querySelector('[aria-current="page"]')!.textContent).toBe(ARTICLE.title);
    const [article] = ldNodes(box);
    expect(article['@graph'][1].itemListElement.map((c: { name: string }) => c.name)).toEqual(['Trang chủ', 'Cẩm nang', 'Mẹ & bé', ARTICLE.title]);
  });

  it('thứ tự cuối bài: thân → FAQ → nguồn → dòng lưu ý → sản phẩm gắn kèm → bài khác; dòng lưu ý là câu chuẩn', async () => {
    serve(FULL);
    const box = await html();
    const marks = ['article-body', 'article-faq', 'article-sources', 'article-disclaimer', 'article-products', 'article-related'].map((id) => box.querySelector(`[data-testid="${id}"]`)!);
    expect(marks.every(Boolean)).toBe(true);
    for (let i = 1; i < marks.length; i++) expect(marks[i - 1]!.compareDocumentPosition(marks[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, `khối ${i}`).toBeTruthy();
    expect(marks[3]!.textContent).toBe('Bài viết chỉ để tham khảo, không thay lời khuyên của bác sĩ.');
  });

  it('FAQ dựng <details> từng câu và khai FAQPage; nguồn mở tab mới với rel nofollow noopener', async () => {
    serve(FULL);
    const box = await html();
    expect(box.querySelectorAll('[data-testid="article-faq"] details')).toHaveLength(2);
    const faqLd = ldNodes(box).find((n) => n['@type'] === 'FAQPage');
    expect(faqLd.mainEntity.map((m: { name: string }) => m.name)).toEqual(['Ngâm rau bao lâu?', 'Có cần xả lại không?']);
    const link = box.querySelector('[data-testid="article-sources"] a')!;
    expect(link.getAttribute('rel')).toBe('nofollow noopener');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('bài chưa có FAQ và nguồn (hay API bản cũ không trả): không có khối FAQ, nguồn, không khai FAQPage; dòng lưu ý vẫn có', async () => {
    serve({ ...ARTICLE, topic: null });
    const box = await html();
    expect(box.querySelector('[data-testid="article-faq"]')).toBeNull();
    expect(box.querySelector('[data-testid="article-sources"]')).toBeNull();
    expect(box.querySelector('[data-testid="article-byline"]')).toBeNull();
    expect(box.querySelector('[data-testid="article-disclaimer"]')).not.toBeNull();
    expect(ldNodes(box).some((n) => n['@type'] === 'FAQPage')).toBe(false);
    expect(box.querySelector('nav[aria-label="Breadcrumb"]')!.querySelectorAll('a')).toHaveLength(2);
  });

  it('thẻ sản phẩm giữa bài: lấy theo slug ở máy chủ; slug không còn bán (không có trong kết quả) bị bỏ cả đoạn, trang vẫn dựng', async () => {
    serve(FULL);
    const box = await html();
    expect(mocks.get).toHaveBeenCalledWith('/products', { query: { slugs: 'sp-1,sp-an', limit: 2 } });
    const body = box.querySelector('[data-testid="article-body"]')!;
    const slots = body.querySelectorAll('[data-testid="article-product-slot"]');
    expect(slots).toHaveLength(1);
    expect(slots[0]!.textContent).toContain('Sữa hạt 1');
    expect(body.textContent).not.toContain('{{');
    expect(body.textContent).toContain('Kết.');
  });

  it('tải sản phẩm giữa bài lỗi: lùi về sản phẩm gắn kèm đã đi cùng bài, không làm hỏng cả trang', async () => {
    serve(FULL, new Error('503'));
    const box = await html();
    const slots = box.querySelectorAll('[data-testid="article-product-slot"]');
    expect(slots).toHaveLength(1);
    expect(slots[0]!.textContent).toContain('Sữa hạt 1');
  });

  it('bài không có thẻ sản phẩm nào trong thân: không gọi /products', async () => {
    serve({ ...FULL, bodyHtml: '<p>Chỉ có chữ.</p>' });
    await html();
    expect(mocks.get.mock.calls.some(([p]) => p === '/products')).toBe(false);
  });

  it('JSON-LD Article: tác giả là tổ chức Tubu Tree; có chuyên gia thì là Person kèm chức danh', async () => {
    serve(FULL);
    expect(ldNodes(await html())[0]['@graph'][0].author).toMatchObject({ '@type': 'Organization', name: 'Tubu Tree' });
    serve({ ...FULL, expertName: 'Bác sĩ Lan', expertTitle: 'Dinh dưỡng' });
    expect(ldNodes(await html())[0]['@graph'][0].author).toEqual({ '@type': 'Person', name: 'Bác sĩ Lan', jobTitle: 'Dinh dưỡng' });
  });
});

