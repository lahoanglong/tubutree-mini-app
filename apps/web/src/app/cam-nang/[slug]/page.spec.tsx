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
  permanentRedirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT 308 ${to}`);
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT 307 ${to}`);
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
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: null, retrySession: vi.fn() }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/core-http-server', () => ({
  ApiNotFoundError: mocks.FakeNotFound,
  createServerHttp: () => ({ get: mocks.get }),
}));

vi.mock('@/lib/tet-landing-copy', async (orig) => ({ ...(await orig<typeof import('@/lib/tet-landing-copy')>()), TET_OFFERS_ON: true }));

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

describe('/cam-nang/[slug]: slug cũ và bài ẩn khỏi Google', () => {
  it('API trả bài khác slug (đã gộp hoặc đổi slug) mà middleware chưa biết: chuyển hướng tạm (307, trình duyệt không nhớ), không dựng bài ở URL cũ', async () => {
    mocks.get.mockImplementation(async () => ARTICLE);
    await expect(GuideArticlePage({ params: Promise.resolve({ slug: 'slug-cu' }) })).rejects.toThrow('NEXT_REDIRECT 307 /cam-nang/qua-tet-cho-bo-me');
  });

  it('bài noindex: vẫn dựng đủ bài, robots noindex và không canonical', async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/articles/qua-tet-cho-bo-me') return { ...ARTICLE, noindex: true };
      throw new mocks.FakeNotFound(path);
    });
    expect((await html()).querySelector('h1')!.textContent).toBe(ARTICLE.title);
    const meta = await generateMetadata({ params });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toBeUndefined();
  });
});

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
    expect(products.querySelectorAll('[data-testid="article-rail-item"]')).toHaveLength(2);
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

  it('sản phẩm do hệ thống gợi ý theo từ khoá (bài chưa gắn món): tiêu đề nói rõ là gợi ý cho chủ đề; biên tập gắn tay thì giữ "Mua chính hãng"', async () => {
    mocks.get.mockResolvedValueOnce({ ...ARTICLE, products: [], suggestedProducts: [card(1)] });
    const sug = await html();
    const head = sug.querySelector('[data-testid="article-products"] h2')!;
    expect(head.textContent).toContain('Gợi ý cho chủ đề này');
    expect(head.textContent).not.toContain('Mua chính hãng');
    mocks.get.mockResolvedValueOnce({ ...ARTICLE, products: [card(1)] });
    const manual = await html();
    expect(manual.querySelector('[data-testid="article-products"] h2')!.textContent).toContain('Mua chính hãng');
  });

  it('khối "Mua chính hãng" bỏ món hết hàng; còn món thì hiện đúng giá của thẻ; hết cả thì quay về link "Mua chính hãng tại Tubu Tree"', async () => {
    mocks.get.mockResolvedValueOnce({ ...ARTICLE, products: [card(1), { ...card(2), inStock: false }] });
    const box = await html();
    const items = box.querySelectorAll('[data-testid="article-products"] [data-testid="article-rail-item"]');
    expect(items).toHaveLength(1);
    expect(items[0]!.textContent).toContain('Sữa hạt 1');
    expect(items[0]!.textContent).toContain('10.000');
    mocks.get.mockResolvedValueOnce({ ...ARTICLE, bodyHtml: '<p>x</p><p>{{product:sp-1}}</p>', products: [card(1), card(2)] });
    const dedup = await html();
    expect([...dedup.querySelectorAll('[data-testid="article-products"] [data-testid="article-rail-item"]')].map((l) => l.textContent)).toEqual([expect.stringContaining('Sữa hạt 2')]);
    mocks.get.mockResolvedValueOnce({ ...ARTICLE, products: [{ ...card(1), inStock: false }] });
    const allOut = await html();
    expect(allOut.querySelector('[data-testid="article-products"] [data-testid="article-rail-item"]')).toBeNull();
    expect(allOut.querySelector('[data-testid="article-products"] a')!.getAttribute('href')).toBe('/san-pham');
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

  it('pill chủ đề dưới tiêu đề: liên kết về trang chủ đề, cao tối thiểu 44px, kèm thời lượng đọc', async () => {
    serve(FULL);
    const box = await html();
    const pill = box.querySelector('[data-testid="article-topic-pill"]');
    expect(pill?.getAttribute('href')).toBe('/cam-nang/chu-de/me-va-be');
    expect(pill?.className).toContain('min-h-11');
    expect(box.querySelector('[data-testid="article-meta"] [data-testid="article-reading-time"]')?.textContent).toBe('1 phút đọc');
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

  it('thanh đầu chỉ ghi "Cẩm nang"; tên bài là h1 duy nhất nằm ngoài thanh đầu, không chen 3 dòng cạnh nút lùi', async () => {
    serve(FULL);
    const box = await html();
    const bar = box.querySelector('header[data-page-bleed]')!;
    expect(bar.textContent).toBe('Cẩm nang');
    expect(bar.querySelector('h1')).toBeNull();
    expect(box.querySelectorAll('h1')).toHaveLength(1);
    expect(box.querySelector('h1')!.textContent).toBe(ARTICLE.title);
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


describe('/cam-nang/[slug] — 5 bài Tết: JSON-LD, canonical và link combo Tết', () => {
  const TET_SLUGS = ['qua-tet-ca-phe', 'qua-tet-cho-bo-me', 'giat-chan-man-cuoi-nam', 'don-nha-don-tet-lich-don-tung-phong', 'cach-lau-ban-tho-ngay-tet'];
  const article = (slug: string) => ({ ...ARTICLE, slug, title: `Bài ${slug}`, topic: null });
  const item = (slug: string, inStock = true) => ({ productId: `id-${slug}`, variationId: `v-${slug}`, maxQty: 1, addonPrice: null, inStock, product: { ...card(1), id: `id-${slug}`, slug, name: `Món ${slug}` } });
  const combo = (id: string, title: string, pct: number, items: ReturnType<typeof item>[]) => ({ id, kind: 'BUNDLE_PCT', title, pct, endAt: '2099-01-01T00:00:00Z', anchorProductId: null, items });
  const AN_KHANG = combo('c1', 'Combo Tết An Khang', 10, [item('an-1'), item('an-2')]);
  const SUM_VAY = combo('c2', 'Combo Tết Sum Vầy', 5, [item('sum-1', false), item('sum-2')]);
  const XANH = combo('c3', 'Combo bếp xanh', 10, [item('xanh-1'), item('xanh-2')]);
  const landing = (...combos: unknown[]) => ({ combos, freeshipThreshold: 199_000, giftTrialMinOrder: null });

  const serve = (slug: string, gift: unknown) =>
    mocks.get.mockImplementation(async (path: string) => {
      if (path === `/articles/${slug}`) return article(slug);
      if (path === '/bundles/gift-landing') {
        if (gift instanceof Error) throw gift;
        return gift;
      }
      throw new mocks.FakeNotFound(path);
    });
  const htmlFor = async (slug: string) => {
    const el = (await GuideArticlePage({ params: Promise.resolve({ slug }) })) as ReactElement;
    const box = document.createElement('div');
    box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
    return box;
  };
  const ldNodes = (box: HTMLElement) => [...box.querySelectorAll('script[type="application/ld+json"]')].map((n) => JSON.parse(n.textContent!));

  it.each(TET_SLUGS)('%s: canonical tự trỏ; JSON-LD ở HTML máy chủ gồm đúng Article và BreadcrumbList Trang chủ › Cẩm nang › bài', async (slug) => {
    serve(slug, landing(AN_KHANG));
    const meta = await generateMetadata({ params: Promise.resolve({ slug }) });
    expect(meta.alternates).toEqual({ canonical: `/cam-nang/${slug}` });
    expect((meta.openGraph as Record<string, unknown>).url).toBe(`/cam-nang/${slug}`);
    const box = await htmlFor(slug);
    const lds = ldNodes(box).filter((n) => n['@graph']);
    expect(lds).toHaveLength(1);
    const [art, crumbs] = lds[0]['@graph'];
    expect(art['@type']).toBe('Article');
    expect(art.mainEntityOfPage).toMatch(new RegExp(`/cam-nang/${slug}$`));
    expect(art.headline).toBe(`Bài ${slug}`);
    expect(crumbs['@type']).toBe('BreadcrumbList');
    expect(crumbs.itemListElement.map((c: { name: string }) => c.name)).toEqual(['Trang chủ', 'Cẩm nang', `Bài ${slug}`]);
    expect(crumbs.itemListElement.map((c: { position: number }) => c.position)).toEqual([1, 2, 3]);
  });

  it('combo Tết đang bán: khối có tiêu đề h2, link từng combo tới món còn hàng, mức giảm, một lối sang /bo-qua-tang; combo không phải Tết bị bỏ', async () => {
    serve('qua-tet-ca-phe', landing(XANH, AN_KHANG, SUM_VAY));
    const box = await htmlFor('qua-tet-ca-phe');
    const sec = box.querySelector('[data-testid="article-tet-combos"]')!;
    expect(sec.querySelector('h2')!.textContent).toBe('Combo Tết đang bán');
    const rows = [...sec.querySelectorAll('ul > li')].map((li) => ({ text: li.textContent, href: li.querySelector('a')!.getAttribute('href') }));
    expect(rows).toEqual([
      { text: 'Combo Tết An KhangGiảm 10%', href: '/san-pham/an-1' },
      { text: 'Combo Tết Sum VầyGiảm 5%', href: '/san-pham/sum-2' },
    ]);
    expect(sec.textContent).not.toContain('Combo bếp xanh');
    const all = [...sec.querySelectorAll('a')].filter((a) => a.getAttribute('href') === '/bo-qua-tang');
    expect(all).toHaveLength(1);
    expect(all[0]!.textContent).toBe('Xem bộ quà tặng');
    expect(mocks.get).toHaveBeenCalledWith('/bundles/gift-landing', { anonymous: true });
  });

  it('khối combo đứng sau sản phẩm gắn kèm và trước bài khác; JSON-LD vẫn chỉ một @graph (khối combo không khai thêm)', async () => {
    serve('qua-tet-ca-phe', landing(AN_KHANG));
    const box = await htmlFor('qua-tet-ca-phe');
    const marks = ['article-products', 'article-tet-combos', 'article-related'].map((id) => box.querySelector(`[data-testid="${id}"]`)!);
    expect(marks.every(Boolean)).toBe(true);
    for (let i = 1; i < marks.length; i++) expect(marks[i - 1]!.compareDocumentPosition(marks[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, `khối ${i}`).toBeTruthy();
    expect(ldNodes(box).filter((n) => n['@graph'])).toHaveLength(1);
  });

  it('không có combo Tết nào đang bán (trạng thái PROD hiện nay: 3 combo còn tắt): không vẽ gì, kể cả lối sang /bo-qua-tang', async () => {
    for (const gift of [landing(), landing(XANH)]) {
      serve('qua-tet-ca-phe', gift);
      const box = await htmlFor('qua-tet-ca-phe');
      expect(box.querySelector('[data-testid="article-tet-combos"]')).toBeNull();
      expect(box.querySelector('a[href="/bo-qua-tang"]')).toBeNull();
      expect(box.querySelector('h1')!.textContent).toBe('Bài qua-tet-ca-phe');
    }
  });

  it('tải combo lỗi (API 503, hay dữ liệu hỏng): bài vẫn dựng đủ, không có khối combo', async () => {
    for (const gift of [new Error('503'), { combos: 'hỏng' }]) {
      serve('qua-tet-cho-bo-me', gift);
      const box = await htmlFor('qua-tet-cho-bo-me');
      expect(box.querySelector('[data-testid="article-tet-combos"]')).toBeNull();
      expect(box.querySelector('[data-testid="article-body"]')).not.toBeNull();
      expect(box.querySelector('[data-testid="article-products"]')).not.toBeNull();
      expect(ldNodes(box).some((n) => n['@graph'])).toBe(true);
    }
  });

  describe('liên kết ngược về /tet theo cờ trang Tết', () => {
    const serveTet = (slug: string, gift: unknown, tet: unknown) =>
      mocks.get.mockImplementation(async (path: string) => {
        if (path === `/articles/${slug}`) return article(slug);
        const reply = path === '/bundles/gift-landing' ? gift : path === '/campaigns/tet-landing' ? tet : new mocks.FakeNotFound(path);
        if (reply instanceof Error) throw reply;
        return reply;
      });
    const ON = { enabled: true, countdownTo: null, coupon: null, orderBy: null };

    it.each(TET_SLUGS)('%s, cờ bật: có combo hay không đều có đúng một link về /tet', async (slug) => {
      for (const gift of [landing(AN_KHANG), landing(), new Error('503')]) {
        serveTet(slug, gift, ON);
        const box = await htmlFor(slug);
        expect(box.querySelectorAll('[data-testid="article-tet-combos"] a[href="/tet"]')).toHaveLength(1);
        expect(box.querySelector('a[href="/bo-qua-tang"]')).toBeNull();
      }
    });

    it('cờ tắt, thân lạ hay API lỗi: không có link nào về /tet (trang đó đang 404)', async () => {
      for (const tet of [{ ...ON, enabled: false }, { enabled: 'true' }, null, new Error('503')]) {
        serveTet('qua-tet-ca-phe', landing(AN_KHANG), tet);
        const box = await htmlFor('qua-tet-ca-phe');
        expect(box.querySelector('a[href="/tet"]')).toBeNull();
        expect(box.querySelectorAll('a[href="/bo-qua-tang"]')).toHaveLength(1);
      }
    });

    it('bài không phải bài Tết: không đọc cờ, không có link', async () => {
      serveTet('meo-giat-do', landing(AN_KHANG), ON);
      const box = await htmlFor('meo-giat-do');
      expect(box.querySelector('a[href="/tet"]')).toBeNull();
      expect(mocks.get.mock.calls.some(([p]) => p === '/campaigns/tet-landing')).toBe(false);
    });
  });

  it('bài không phải bài Tết: không gọi trang Bộ quà tặng, không có khối combo, JSON-LD và canonical như cũ', async () => {
    serve('meo-giat-do', landing(AN_KHANG));
    const box = await htmlFor('meo-giat-do');
    expect(mocks.get.mock.calls.some(([p]) => p === '/bundles/gift-landing')).toBe(false);
    expect(box.querySelector('[data-testid="article-tet-combos"]')).toBeNull();
    expect(ldNodes(box).filter((n) => n['@graph'])).toHaveLength(1);
    expect((await generateMetadata({ params: Promise.resolve({ slug: 'meo-giat-do' }) })).alternates).toEqual({ canonical: '/cam-nang/meo-giat-do' });
  });

  it('bình luận chỉ vẽ ở trình duyệt: HTML máy chủ không chứa khối bình luận (spam không vào chỉ mục, cờ tắt không để lại khung trống)', async () => {
    const box = await html();
    expect(box.querySelector('[data-testid="article-comments"]')).toBeNull();
    expect(box.textContent).not.toContain('Bình luận');
    expect(mocks.get.mock.calls.some(([p]) => String(p).includes('/comments'))).toBe(false);
  });

  it('dòng ngày có thời gian đọc ước tính (bài ngắn thì 1 phút)', async () => {
    const box = await html();
    expect(box.textContent).toContain('Đăng 30/11/2026 · Cập nhật 02/12/2026');
    expect(box.textContent).not.toContain('Cập nhật 02/12/2026 · 1 phút đọc');
    expect(box.querySelector('[data-testid="article-reading-time"]')?.textContent).toBe('1 phút đọc');
    expect(box.querySelector('[data-testid="article-topic-pill"]')).toBeNull();
  });

  it('mục lục chỉ có khi bài có từ 3 đề mục h2; link #id khớp id đề mục trong thân bài', async () => {
    expect((await html()).querySelector('[data-testid="article-toc"]')).toBeNull();
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/articles/qua-tet-cho-bo-me') return { ...ARTICLE, bodyHtml: '<p>a</p><h2>Một</h2><p>x</p><h2>Hai</h2><p>y</p><h2>Ba</h2><p>z</p>' };
      throw new mocks.FakeNotFound(path);
    });
    const box = await html();
    const toc = box.querySelector('[data-testid="article-toc"]')!;
    const hrefs = [...toc.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['#mot', '#hai', '#ba']);
    expect([...box.querySelectorAll('[data-testid="article-body"] h2')].map((h) => `#${h.id}`)).toEqual(hrefs);
  });

  it('tiêu đề khối cuối: "Bài liên quan" khi mọi bài cùng chủ đề với bài này, ngược lại "Bài khác"; tối đa 3 thẻ', async () => {
    const same = { ...ARTICLE.related[0]!, topic: { slug: 'me-va-be', name: 'Mẹ & bé' } };
    const other = { ...ARTICLE.related[0]!, slug: 'bai-khac', topic: { slug: 'khac', name: 'Khác' } };
    const serveRelated = (related: unknown[]) =>
      mocks.get.mockImplementation(async (path: string) => {
        if (path === '/articles/qua-tet-cho-bo-me') return { ...ARTICLE, topic: { slug: 'me-va-be', name: 'Mẹ & bé' }, related };
        throw new mocks.FakeNotFound(path);
      });
    serveRelated([same]);
    expect((await html()).querySelector('[data-testid="article-related"] h2')!.textContent).toContain('Bài liên quan');
    serveRelated([same, other]);
    const box = await html();
    expect(box.querySelector('[data-testid="article-related"] h2')!.textContent).toContain('Bài khác');
    expect(box.querySelector('[data-testid="article-related"] h2')!.textContent).not.toContain('liên quan');
    expect(box.querySelectorAll('[data-testid="article-related"] [data-testid="article-card"]').length).toBeLessThanOrEqual(3);
  });

  it.each([0, 1, 2])('API trả %i bài liên quan: hiện đúng số thẻ, không có bài nào thì bỏ cả khối', async (n) => {
    const related = ['bai-mot', 'bai-hai'].slice(0, n).map((slug) => ({ ...ARTICLE.related[0]!, slug }));
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/articles/qua-tet-cho-bo-me') return { ...ARTICLE, related };
      throw new mocks.FakeNotFound(path);
    });
    const box = await html();
    expect(box.querySelectorAll('[data-testid="article-related"]')).toHaveLength(n === 0 ? 0 : 1);
    expect([...box.querySelectorAll('[data-testid="article-related"] [data-testid="article-card"]')].map((c) => c.getAttribute('href'))).toEqual(related.map((r) => `/cam-nang/${r.slug}`));
    expect(box.querySelector('[data-testid="article-products"]')).not.toBeNull();
  });

  it('món đầu gắn bài hiện ngay sau đoạn mở đầu kèm giá; khối cuối bài vẫn giữ đúng các món như trước', async () => {
    const sec = (n: number) => `<h2>Mục ${n}</h2><p>Chữ ${n}.</p>`;
    mocks.get.mockResolvedValueOnce({ ...ARTICLE, bodyHtml: `<p>Mở đầu.</p>${[1, 2, 3, 4, 5, 6].map(sec).join('')}`, products: [card(1), card(2), card(3)] });
    const box = await html();
    const lead = box.querySelector('[data-testid="article-body"]')!.children[1]!;
    expect(lead.getAttribute('data-testid')).toBe('article-product-slot');
    expect(lead.textContent).toContain('Sữa hạt 1');
    expect(lead.textContent).toContain('10.000');
    const rail = [...box.querySelectorAll('[data-testid="article-products"] [data-testid="article-rail-item"]')].map((x) => x.textContent);
    expect(rail).toEqual([expect.stringContaining('Sữa hạt 3')]);
  });

  it('bài chỉ có món máy chủ gợi ý (biên tập chưa gắn): không có thẻ sau đoạn mở đầu', async () => {
    mocks.get.mockResolvedValueOnce({ ...ARTICLE, products: [], suggestedProducts: [card(1)] });
    expect((await html()).querySelector('[data-testid="article-body"] [data-testid="article-product-slot"]')).toBeNull();
  });

  it('khối sản phẩm gắn kèm là kệ ngang gọn (tối đa 4 thẻ, không còn lưới), vẫn đủ sản phẩm gắn kèm và không thêm chữ quảng cáo', async () => {
    const box = await html();
    const products = box.querySelector('[data-testid="article-products"]')!;
    expect(products.querySelector('[data-testid="catalog-grid"]')).toBeNull();
    const items = products.querySelectorAll('[data-testid="article-rail-item"]');
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(4);
    expect(products.textContent).toContain('Mua chính hãng tại Tubu Tree');
  });

  it('có nút Chia sẻ ở đầu bài, trước thân bài (nút có sẵn trong HTML máy chủ)', async () => {
    const box = await html();
    const b = box.querySelector('[data-testid="article-share"]');
    expect(b).not.toBeNull();
    expect(b!.compareDocumentPosition(box.querySelector('[data-testid="article-body"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('nguồn tham khảo cuối bài: link ra ngoài mở tab mới, rel có nofollow và noopener; link lạ (javascript:) không thành link', async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/articles/qua-tet-cho-bo-me')
        return { ...ARTICLE, sources: [{ label: 'CDC', url: 'https://www.cdc.gov/clean-hands/about/index.html' }, { label: 'Bẫy', url: 'javascript:alert(1)' }] };
      throw new mocks.FakeNotFound(path);
    });
    const box = await html();
    const links = [...box.querySelectorAll('[data-testid="article-sources"] a')] as HTMLAnchorElement[];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://www.cdc.gov/clean-hands/about/index.html']);
    expect(links[0]!.getAttribute('target')).toBe('_blank');
    expect(links[0]!.getAttribute('rel')!.split(' ')).toEqual(expect.arrayContaining(['nofollow', 'noopener']));
  });
});
