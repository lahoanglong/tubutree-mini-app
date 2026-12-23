// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { resetFlashSales } from '@/lib/use-flash-sales';

const mocks = vi.hoisted(() => ({ wide: false, get: vi.fn(), sf: null as unknown }));
vi.mock('@/lib/use-media-query', async (orig) => ({ ...(await orig<typeof import('@/lib/use-media-query')>()), useMediaQuery: () => mocks.wide }));
vi.mock('@/lib/shop-client', async (orig) => ({ ...(await orig<typeof import('@/lib/shop-client')>()), getActiveFlashSales: async () => [] }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: null, status: 'unauthenticated', initialized: true }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: async () => ({}), delete: async () => ({}) } }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/s/x',
  useRouter: () => ({ push: () => undefined }),
  notFound: () => {
    throw new Error('404');
  },
}));
vi.mock('@/components/storefront-tracker', () => ({ StorefrontTracker: () => null }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), getStorefront: async () => mocks.sf, getReturnWindowDays: async () => undefined }));

import StorefrontPage from '@/app/s/[slug]/page';

const item = (n: number) => ({
  id: `i${n}`,
  note: null,
  variationId: null,
  product: {
    id: `p${n}`, slug: `sp-${n}`, brand: 'Chợ Deli', name: `Món ${n}`, thumbnail: null, basePrice: 1_000 * ((n * 7) % 101) + 1_000, salePrice: null,
    ratingAvg: 0, reviewCount: 0, sold: n, inStock: true, createdAt: new Date(2026, 0, 1, 0, n).toISOString(),
  },
});
type Item = ReturnType<typeof item>;
const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => item(from + i));
const col = (id: string, title: string, items: Item[]) => ({ id, title, kind: 'NORMAL', layout: 'GRID', comboDiscountPct: null, items });
const store = (collections: ReturnType<typeof col>[]) => ({ id: 's', slug: 'cho-deli', type: 'MERCHANT', isPartner: true, title: 'Chợ Deli', referralCode: null, collections });
const BIG = store([col('tuoi', 'Đồ tươi', range(1, 700)), col('kho', 'Đồ khô', range(701, 93))]);
const SMALL = store([col('a', 'Bếp xanh', range(1, 25)), col('b', 'Làm đẹp', range(20, 12))]);

/** Thẻ khách đang thấy: bỏ khối dựng sẵn đang ẩn. */
const slugs = (c: Element) =>
  Array.from(c.querySelectorAll<HTMLAnchorElement>('a[href^="/san-pham/"]'))
    .filter((a) => !a.closest('[hidden]'))
    .map((a) => a.getAttribute('href')!.replace('/san-pham/', ''));
const btn = (c: HTMLElement, name: string) => Array.from(c.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name || b.textContent === name);
const names = (from: number, n: number) => range(from, n).map((i) => i.product.slug);
const asked = () => mocks.get.mock.calls.filter(([p]) => p === '/products').map(([, o]) => (o as { query: Record<string, unknown> }).query);

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(await StorefrontPage({ params: Promise.resolve({ slug: 'cho-deli' }) }));
  mounted.push(r);
  await flush();
  return r.container;
};

beforeEach(() => {
  resetFlashSales();
  window.history.replaceState(null, '', '/s/cho-deli');
  mocks.wide = false;
  mocks.sf = BIG;
  mocks.get.mockReset().mockImplementation(async (path: string, o?: { query?: { collection?: string; page?: number; sort?: string } }) => {
    if (path !== '/products') return [];
    const q = o!.query!;
    const list = BIG.collections.filter((c) => q.collection === 'all' || c.id === q.collection).flatMap((c) => c.items.map((i) => ({ ...i.product, isFeatured: true })));
    if (q.sort === 'newest') list.reverse();
    const page = q.page ?? 1;
    return { data: list.slice((page - 1) * 20, page * 20), meta: { page, limit: 20, total: list.length } };
  });
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('trang gian hàng lớn: máy chủ chỉ gửi phần đầu', () => {
  it('HTML dựng sẵn có liên kết thật của 20 món đầu; dữ liệu gửi xuống không mang cả gian', async () => {
    const page = await StorefrontPage({ params: Promise.resolve({ slug: 'cho-deli' }) });
    const box = document.createElement('div');
    box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider>);
    const hrefs = Array.from(box.querySelectorAll('a[href^="/san-pham/"]')).map((a) => a.getAttribute('href')!.replace('/san-pham/', ''));
    expect(hrefs).toEqual(expect.arrayContaining(names(1, 20)));
    const list = box.querySelector('[data-testid="shop-products-prerender"]')!;
    expect(list.hasAttribute('hidden')).toBe(true);
    expect(Array.from(list.querySelectorAll('a')).every((a) => a.textContent!.trim() !== '')).toBe(true);
    expect(list.querySelectorAll('img, button, svg')).toHaveLength(0);
    expect(JSON.stringify(page).match(/"slug":"sp-/g)!.length).toBeLessThan(80);
  });

  it('tab Shop như trước: 6 món mỗi bộ, "Tất cả (n)" và số ở tab là tổng thật; không gọi mạng', async () => {
    const c = await mount();
    expect(slugs(c)).toEqual([...names(1, 6), ...names(701, 6)]);
    expect(c.textContent).toContain('Sản phẩm (793)');
    expect(c.textContent).toContain('Tất cả (700)');
    expect(asked()).toEqual([]);
  });

  it('tab Sản phẩm: 20 món đầu có ngay không gọi mạng, "Xem thêm" tải trang 2 đúng gian hàng', async () => {
    const c = await mount();
    click(btn(c, 'Sản phẩm (793)')!);
    await flush();
    expect(slugs(c)).toEqual(names(1, 20));
    expect(asked()).toEqual([]);
    click(btn(c, 'Xem thêm')!);
    await flush();
    expect(asked()).toEqual([{ storefront: 'cho-deli', collection: 'all', page: 2, limit: 20 }]);
    expect(slugs(c)).toEqual(names(1, 40));
  });

  it('sắp xếp hỏi API từ trang 1', async () => {
    const c = await mount();
    click(btn(c, 'Sản phẩm (793)')!);
    click(btn(c, 'Mới')!);
    await flush();
    expect(asked()).toEqual([{ storefront: 'cho-deli', collection: 'all', page: 1, limit: 20, sort: 'newest' }]);
    expect(slugs(c)[0]).toBe('sp-793');
  });

  it('lọc theo bộ từ Danh mục: số món thật, chỉ hỏi bộ đó, bỏ lọc thì về cả gian', async () => {
    const c = await mount();
    click(btn(c, 'Danh mục')!);
    await flush();
    click(btn(c, 'Đồ khô, 93 món')!);
    await flush();
    expect(asked()).toEqual([{ storefront: 'cho-deli', collection: 'kho', page: 1, limit: 20 }]);
    expect(slugs(c)).toEqual(names(701, 20));
    click(btn(c, 'Đồ khô, bỏ lọc')!);
    await flush();
    expect(slugs(c)).toEqual(names(1, 20));
  });

  it('màn rộng: phân trang số theo tổng thật, trang 2 thay danh sách', async () => {
    mocks.wide = true;
    const c = await mount();
    click(btn(c, 'Sản phẩm (793)')!);
    await flush();
    expect(slugs(c)).toEqual(names(1, 20));
    expect(btn(c, 'Trang 40')).toBeDefined();
    click(btn(c, 'Trang 2')!);
    await flush();
    expect(slugs(c)).toEqual(names(21, 20));
  });

  it('mất mạng ở trang 2: giữ món đã có, báo lỗi, "Thử lại" tải tiếp', async () => {
    const c = await mount();
    click(btn(c, 'Sản phẩm (793)')!);
    mocks.get.mockRejectedValueOnce(new Error('mạng'));
    click(btn(c, 'Xem thêm')!);
    await flush();
    expect(slugs(c)).toEqual(names(1, 20));
    expect(c.querySelector('[data-testid="error-message"]')).not.toBeNull();
    click(btn(c, 'Thử lại')!);
    await flush();
    expect(slugs(c)).toEqual(names(1, 40));
  });

  it.each([false, true])('trang dựng đã lâu (màn rộng: %s): mở tab thấy ngay 20 món, trang 1 được hỏi lại; lượt hỏi lỗi thì món vẫn còn và thử lại được', async (wide) => {
    mocks.wide = wide;
    const page = await StorefrontPage({ params: Promise.resolve({ slug: 'cho-deli' }) });
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now + 10 * 60_000);
    try {
      const r = render(page);
      mounted.push(r);
      await flush();
      const c = r.container;
      mocks.get.mockRejectedValueOnce(new Error('mạng'));
      click(btn(c, 'Sản phẩm (793)')!);
      expect(slugs(c)).toEqual(names(1, 20));
      await flush();
      expect(asked()).toEqual([{ storefront: 'cho-deli', collection: 'all', page: 1, limit: 20 }]);
      expect(slugs(c)).toEqual(names(1, 20));
      click(btn(c, wide ? 'Trang 2' : 'Xem thêm')!);
      await flush();
      expect(slugs(c)).toEqual(wide ? names(21, 20) : names(1, 40));
    } finally {
      clock.mockRestore();
    }
  });

  it('món tải thêm lặp món đã có (gian hàng vừa đổi) thì chỉ hiện một lần', async () => {
    const c = await mount();
    click(btn(c, 'Sản phẩm (793)')!);
    mocks.get.mockResolvedValueOnce({ data: range(20, 20).map((i) => ({ ...i.product, isFeatured: false })), meta: { page: 2, limit: 20, total: 793 } });
    click(btn(c, 'Xem thêm')!);
    await flush();
    expect(slugs(c)).toEqual(names(1, 39));
  });
});

describe('gian hàng nhỏ: như cũ, không gọi mạng', () => {
  it('đủ món ở tab Sản phẩm, lọc theo bộ và sắp xếp ngay trên máy khách', async () => {
    mocks.sf = SMALL;
    const c = await mount();
    expect(c.querySelector('[data-testid="shop-products-prerender"]')).toBeNull();
    click(btn(c, 'Sản phẩm (31)')!);
    click(btn(c, 'Xem thêm')!);
    expect(slugs(c)).toEqual(names(1, 31));
    click(btn(c, 'Mới')!);
    expect(slugs(c)[0]).toBe('sp-31');
    click(btn(c, 'Danh mục')!);
    click(btn(c, 'Làm đẹp, 12 món')!);
    expect(slugs(c)).toEqual(names(20, 12));
    expect(asked()).toEqual([]);
  });
});
