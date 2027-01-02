// @vitest-environment jsdom
import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), view: vi.fn() }));
vi.mock('@/lib/core-http-server', () => ({ createServerHttp: () => ({ get: mocks.get }) }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`307 ${url}`);
  },
  permanentRedirect: (url: string) => {
    throw new Error(`308 ${url}`);
  },
  notFound: () => {
    throw new Error('404');
  },
}));
vi.mock('@/components/catalog/browse-view', () => ({
  default: (props: { about?: ReactNode }) => {
    mocks.view(props);
    return <div data-testid="browse-view">{props.about}</div>;
  },
}));

import CategoryPage, { generateMetadata } from './page';

const PRODUCT = { id: 'p1', slug: 'nuoc-rua-chen', brand: 'Fuwa3e', name: 'Nước rửa chén', thumbnail: null, basePrice: 68000, salePrice: null, isFeatured: false, inStock: true };
const TREE = [
  {
    id: 'cat-cleaning', parentId: null, name: 'Tẩy rửa sinh học', slug: 'tay-rua-sinh-hoc', image: null, sortOrder: 1, productCount: 4,
    children: [{ id: 'cat-rua', parentId: 'cat-cleaning', name: 'Rửa chén', slug: 'rua-chen', image: null, sortOrder: 1, productCount: 2 }],
  },
];
const ARTICLES = Array.from({ length: 4 }, (_, i) => ({ slug: `bai-${i + 1}`, title: `Bài ${i + 1}`, description: '', coverImage: null, coverAlt: null, publishedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }));

let fail: Set<string>;
beforeEach(() => {
  fail = new Set();
  mocks.view.mockReset();
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (fail.has(path)) throw new Error(`API lỗi ${path}`);
    if (path === '/categories') return TREE;
    if (path === '/brands') return [{ brand: 'Fuwa3e', count: 4 }];
    if (path === '/products') return { data: [PRODUCT], meta: { page: 1, limit: 20, total: 1 } };
    if (path === '/articles') return { data: ARTICLES, meta: { page: 1, limit: 3, total: 4 } };
    return {};
  });
});

type Query = Record<string, string | string[] | undefined>;
const props = (slug: string, q: Query = {}) => ({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(q) });
const render = async (slug: string, q?: Query) => renderToStaticMarkup(await CategoryPage(props(slug, q)));
const viewProps = () => mocks.view.mock.calls[0]![0] as { initial: { urlKey: string; startPage: number }; category: unknown; categories: unknown; about: ReactNode };

describe('/danh-muc/<slug>: định tuyến', () => {
  it('slug lạ: 404, không tải danh sách', async () => {
    await expect(render('khong-co')).rejects.toThrow(/^404$/);
    expect(mocks.get.mock.calls.some(([p]) => p === '/products')).toBe(false);
  });

  it('API danh mục lỗi: ném lỗi, không trả 404 làm địa chỉ thật rớt khỏi chỉ mục', async () => {
    fail.add('/categories');
    await expect(render('tay-rua-sinh-hoc')).rejects.toThrow('API lỗi /categories');
    await expect(generateMetadata(props('tay-rua-sinh-hoc'))).rejects.toThrow('API lỗi /categories');
  });

  it('id danh mục ở chỗ slug (banner cũ lưu id): 308 về slug, giữ tham số lạ', async () => {
    await expect(render('cat-cleaning', { ref: 'AN1', src: 'qr' })).rejects.toThrow('308 /danh-muc/tay-rua-sinh-hoc?ref=AN1&src=qr');
  });

  it('kèm bộ lọc hay trang 2: sang /san-pham với đúng danh mục, giữ tham số lạ', async () => {
    await expect(render('tay-rua-sinh-hoc', { sort: 'newest', utm_source: 'zalo' })).rejects.toThrow(/^307 \/san-pham\?sort=newest&utm_source=zalo&category=cat-cleaning$/);
    await expect(render('tay-rua-sinh-hoc', { page: '2' })).rejects.toThrow('307 /san-pham?page=2&category=cat-cleaning');
  });

  it('tham số theo dõi, focus và ?category= khác không chuyển hướng: slug quyết định danh mục', async () => {
    for (const q of [{ utm_source: 'zalo', ref: 'AN1' }, { focus: 'search' }, { category: 'cat-rua' }, { utm_source: ['a', 'b'] }] as Query[]) {
      mocks.view.mockReset();
      await render('tay-rua-sinh-hoc', q);
      expect(viewProps().initial.urlKey, JSON.stringify(q)).toBe('category=cat-cleaning');
    }
  });
});

describe('/danh-muc/<slug>: nhóm không còn món đang bán', () => {
  const withCount = (productCount: number | undefined) =>
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/categories') return [...TREE, { id: 'cat-mom', parentId: null, name: 'Cho mẹ bầu', slug: 'cho-me-bau', image: null, sortOrder: 4, productCount, children: [] }];
      if (path === '/products') return { data: [PRODUCT], meta: { page: 1, limit: 20, total: 1 } };
      return [];
    });

  it('chuyển tạm về /san-pham, giữ tham số lạ và bộ lọc khác; không tải danh sách, không cho lập chỉ mục', async () => {
    withCount(0);
    await expect(render('cho-me-bau')).rejects.toThrow(/^307 \/san-pham$/);
    await expect(render('cho-me-bau', { utm_source: 'zalo', ref: 'AN1', category: 'cat-mom' })).rejects.toThrow(/^307 \/san-pham\?utm_source=zalo&ref=AN1$/);
    await expect(render('cho-me-bau', { sort: 'newest' })).rejects.toThrow(/^307 \/san-pham\?sort=newest$/);
    expect(mocks.get.mock.calls.some(([p]) => p === '/products')).toBe(false);
    expect(await generateMetadata(props('cho-me-bau'))).toEqual({ robots: { index: false, follow: true } });
  });

  it('có món trở lại thì trang tự mở lại; API cũ thiếu số đếm cũng không bị coi là trống', async () => {
    for (const n of [1, undefined]) {
      withCount(n);
      await expect(render('cho-me-bau')).resolves.toContain('browse-view');
      expect((await generateMetadata(props('cho-me-bau'))).alternates).toEqual({ canonical: '/danh-muc/cho-me-bau' });
    }
  });
});

describe('/danh-muc/<slug>: dữ liệu và SEO', () => {
  it('gieo danh sách đầu của danh mục cho BrowseView, gọi API theo id', async () => {
    await render('rua-chen');
    const call = mocks.get.mock.calls.find(([p]) => p === '/products')!;
    expect(call[1].query).toMatchObject({ page: 1, limit: 20, category: 'cat-rua' });
    expect(viewProps()).toMatchObject({ initial: { urlKey: 'category=cat-rua', startPage: 1 }, category: { id: 'cat-rua', slug: 'rua-chen' }, categories: TREE });
  });

  it('danh sách hay nhãn lỗi: trang vẫn dựng, trình duyệt tự tải lại', async () => {
    fail.add('/products').add('/brands').add('/articles');
    await render('tay-rua-sinh-hoc');
    expect(viewProps().initial).toBeNull();
  });

  it('tiêu đề, mô tả, canonical và og:url theo địa chỉ mới, bỏ tham số theo dõi', async () => {
    const m = await generateMetadata(props('tay-rua-sinh-hoc', { utm_source: 'zalo' }));
    expect(m.title).toMatch(/^Tẩy rửa sinh học/);
    expect(m.description).toContain('Tẩy rửa sinh học');
    expect(m.alternates).toEqual({ canonical: '/danh-muc/tay-rua-sinh-hoc' });
    expect(m.openGraph).toMatchObject({ url: '/danh-muc/tay-rua-sinh-hoc' });
    expect(m.robots).toBeUndefined();
  });

  it('một khối JSON-LD: CollectionPage + BreadcrumbList qua danh mục cha, cùng URL với canonical', async () => {
    const html = await render('rua-chen');
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]!));
    expect(blocks).toHaveLength(1);
    const [page, crumbs] = blocks[0]['@graph'];
    expect(page).toMatchObject({ '@type': 'CollectionPage', url: 'https://tubutree.com/danh-muc/rua-chen', mainEntity: { numberOfItems: 1 } });
    expect(crumbs.itemListElement.map((i: { item: string }) => i.item)).toEqual([
      'https://tubutree.com/', 'https://tubutree.com/san-pham', 'https://tubutree.com/danh-muc/tay-rua-sinh-hoc', 'https://tubutree.com/danh-muc/rua-chen',
    ]);
  });
});

describe('/danh-muc/<slug>: tạm ngưng đặt hàng', () => {
  it('thẻ mô tả và thẻ chia sẻ không hứa mua, giao', async () => {
    const base = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation(async (path: string, ...rest: unknown[]) => (path === '/config/public' ? { orderingPaused: true } : base(path, ...rest)));
    const m = await generateMetadata(props('tay-rua-sinh-hoc'));
    expect(m.description).toContain('xem giá và đánh giá');
    expect(`${m.description} ${m.openGraph?.description}`).not.toMatch(/mua online|giao nhanh/);
  });
});

describe('/danh-muc/<slug>: giới thiệu và Cẩm nang', () => {
  it('nhóm có chữ: một đoạn giới thiệu và tối đa 3 bài cùng chủ đề', async () => {
    const html = await render('tay-rua-sinh-hoc');
    expect(html).toContain('Chọn đồ trong nhóm Tẩy rửa sinh học');
    expect(html.match(/href="\/cam-nang\/bai-\d"/g)).toHaveLength(3);
    expect(mocks.get.mock.calls.find(([p]) => p === '/articles')![1].query).toMatchObject({ topic: 'da-tay-rua-chen', limit: '3' });
  });

  it('Cẩm nang lỗi: còn đoạn giới thiệu, không khối rỗng; nhóm chưa có chữ thì không có gì và không hỏi API bài', async () => {
    fail.add('/articles');
    const html = await render('tay-rua-sinh-hoc');
    expect(html).toContain('category-about');
    expect(html).not.toContain('related-articles');
    mocks.view.mockReset();
    mocks.get.mockClear();
    await render('rua-chen');
    expect(isValidElement(viewProps().about)).toBe(false);
    expect(mocks.get.mock.calls.some(([p]) => p === '/articles')).toBe(false);
  });
});
