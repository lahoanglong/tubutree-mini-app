// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from 'vitest';
import { forgetRecentSearchesOfSignedOutUser } from '@/lib/recent-searches';
import { QueryClient } from '@tanstack/react-query';
import { byText, click, flush, remount, render, typeInto, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls, unlabeledFields } from '@/test-utils/a11y';

// Chép ý nghĩa pages/browse.spec.tsx của Mini App: hub ở gốc (không tải danh sách), danh sách có SortBar dính, trạng thái nằm trong
// URL, gõ chỉ hiện gợi ý, Enter mới ghi q, bộ lọc có đếm, tải thêm, cảnh báo filtersIgnored, đã xem gần đây, trạng thái rỗng/lỗi.

const nav = vi.hoisted(() => ({
  search: '',
  path: '/san-pham',
  replaces: [] as string[],
  pushes: [] as string[],
  shallows: [] as string[],
  /** Giữ URL như cũ khi router.replace (mô phỏng điều hướng đang chạy). */
  hold: false,
  listeners: new Set<() => void>(),
  go(url: string) {
    const [path, search = ''] = url.split('?', 2);
    nav.path = path!;
    nav.search = search;
    nav.listeners.forEach((l) => l());
  },
}));
// URL hub đổi tại chỗ (History API) thay vì router: middleware sẽ đưa nó sang route tĩnh khác và BrowseView mount lại (lib/use-browse-state.ts).
vi.mock('@/lib/shallow-url', () => ({
  shallowReplace: (url: string) => {
    nav.shallows.push(url);
    nav.go(url);
  },
}));
vi.mock('next/navigation', async () => {
  const React = await import('react');
  const subscribe = (cb: () => void) => {
    nav.listeners.add(cb);
    return () => nav.listeners.delete(cb);
  };
  return {
    usePathname: () => React.useSyncExternalStore(subscribe, () => nav.path, () => nav.path),
    useRouter: () => ({
      push: (url: string) => nav.pushes.push(url),
      replace: (url: string) => {
        nav.replaces.push(url);
        if (!nav.hold) nav.go(url);
      },
    }),
    useSearchParams: () => new URLSearchParams(React.useSyncExternalStore(subscribe, () => nav.search, () => nav.search)),
  };
});

const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: http.get } }));
vi.mock('@/lib/use-flash-sales', () => ({ useActiveFlashSales: () => [] }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/analytics', async (orig) => ({ ...(await orig<typeof import('@/lib/analytics')>()), trackWebEvent: track }));

import BrowseView from './browse-view';
import { browseText } from '@/lib/browse-text';
import { DISCOVER_HOLD_MS } from '@tubutree/app-core/browse/discover';
import { PRIORITY_CARDS } from '@/components/mini';

// Cột lọc và màn không kết quả nạp lười: nạp sẵn chunk để ca đầu không phải chờ.
beforeAll(async () => {
  await Promise.all([import('./filter-sidebar'), import('@/components/mini/empty-state')]);
});

const product = (n: number) => ({
  id: `p${n}`, slug: `sp-${n}`, brand: 'Tubu', name: `Sản phẩm ${n}`, thumbnail: null, basePrice: 100000 + n,
  salePrice: null, isFeatured: false, inStock: true,
});
const pageOf = <T,>(items: T[], total: number, page = 1, limit = 20) => ({ data: items, meta: { page, limit, total } });
const CATEGORIES = [
  { id: 'c-goi', parentId: null, name: 'Dầu gội', slug: 'dau-goi', image: null, sortOrder: 1, productCount: 4, children: [] },
  { id: 'c-trong', parentId: null, name: 'Danh mục trống', slug: 'trong', image: null, sortOrder: 2, productCount: 0, children: [] },
];
const BRANDS = [{ brand: 'Tubu', count: 3, slug: 'tubu-xanh' }, { brand: 'Mộc An', count: 2 }];
const child = (id: string, name: string, productCount: number) => ({ id, parentId: 'c-da', name, slug: id, image: null, sortOrder: 1, productCount, children: [] });
const TREE = [
  { id: 'c-da', parentId: null, name: 'Chăm sóc da', slug: 'cham-soc-da', image: null, sortOrder: 1, productCount: 6, children: [child('c-rua', 'Rửa mặt', 3), child('c-nang', 'Chống nắng', 3), child('c-het', 'Mặt nạ', 0)] },
  ...CATEGORIES,
];
/** Gốc không tham số là hub; các ca về danh sách mở bằng `?all=1`. */
const LIST = 'all=1';

let routes: Record<string, (query: Record<string, unknown> | undefined) => unknown>;
const productCalls = () => http.get.mock.calls.filter(([p]) => p === '/products').map(([, o]) => o?.query as Record<string, unknown>);

let mounted: Rendered | null = null;
const mount = (props: Parameters<typeof BrowseView>[0] = {}) => {
  mounted = render(<BrowseView {...props} />);
  return mounted;
};
const buttonByName = (root: ParentNode, name: string | RegExp) =>
  byText(root, 'button', name) ??
  [...root.querySelectorAll<HTMLElement>('button[aria-label]')].find((b) => (typeof name === 'string' ? b.getAttribute('aria-label') === name : name.test(b.getAttribute('aria-label')!))) ??
  null;

beforeEach(() => {
  nav.path = '/san-pham';
  nav.search = '';
  nav.replaces = [];
  nav.pushes = [];
  nav.shallows = [];
  nav.hold = false;
  localStorage.clear();
  http.get.mockReset().mockImplementation(async (path: string, opts?: { query?: Record<string, unknown> }) => {
    const handler = routes[path];
    if (!handler) throw new Error(`đường dẫn lạ ${path}`);
    return handler(opts?.query);
  });
  routes = {
    '/products': (q) => pageOf([product(1), product(2)], 2, Number(q?.page ?? 1)),
    '/brands': () => BRANDS,
    '/categories': () => CATEGORIES,
    '/search/suggest': () => [{ slug: 'nrc', name: 'Nước rửa chén', thumbnail: null, basePrice: 65000 }],
    '/flash-sales/active': () => [],
    '/search/discover': () => ({ intent: null, rails: [] }),
    '/config/public': () => ({}),
  };
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.useRealTimers();
});

describe('BrowseView — mở từ /danh-muc/<slug>', () => {
  const open = (search = '') => {
    nav.path = '/danh-muc/dau-goi';
    nav.search = search;
    return mount({ categories: CATEGORIES, brands: BRANDS, category: { id: 'c-goi', slug: 'dau-goi' }, about: <p data-testid="about">giới thiệu</p> });
  };

  it('danh mục đọc từ đường dẫn: tải đúng danh mục, tiêu đề là tên danh mục, có khối giới thiệu', async () => {
    const { container } = open('utm_source=zalo');
    await flush();
    expect(productCalls()[0]).toEqual({ page: 1, limit: 20, category: 'c-goi' });
    expect(container.querySelector('h1')!.textContent).toBe('Dầu gội');
    expect(container.querySelector('[data-testid="about"]')).not.toBeNull();
  });

  it('thêm rồi gỡ bộ lọc: đổi URL tại chỗ (không mount lại), giữ ref và utm; đang lọc thì ẩn khối giới thiệu', async () => {
    const { container } = open('utm_source=zalo&ref=AN1');
    await flush();
    click(buttonByName(container.querySelector('[role="group"][aria-label="Sắp xếp"]')!, 'Mới'));
    await flush();
    expect(nav.shallows).toEqual(['/san-pham?category=c-goi&sort=newest&utm_source=zalo&ref=AN1']);
    expect(productCalls().at(-1)).toMatchObject({ category: 'c-goi', sort: 'newest' });
    expect(container.querySelector('[data-testid="about"]')).toBeNull();
    click(buttonByName(container.querySelector('[role="group"][aria-label="Sắp xếp"]')!, 'Phổ biến'));
    await flush();
    expect(nav.replaces).toEqual(['/danh-muc/dau-goi?utm_source=zalo&ref=AN1']);
    expect(container.querySelector('[data-testid="about"]')).not.toBeNull();
  });

  it('chưa có món (đang tải, lỗi, rỗng): khối giới thiệu vẫn trong HTML nhưng ẩn ở điện thoại để không nhảy khi lưới đổi chiều cao', async () => {
    routes['/products'] = () => pageOf([], 0);
    const { container } = open();
    const phoneHidden = () => container.querySelector('[data-testid="about"]')!.closest('.hidden') !== null;
    expect(phoneHidden()).toBe(true);
    await flush();
    expect(phoneHidden()).toBe(true);
    mounted!.unmount();

    routes['/products'] = () => pageOf([product(1)], 1);
    const filled = open().container;
    await flush();
    expect(filled.querySelector('[data-testid="about"]')!.closest('.hidden')).toBeNull();
  });

  it('?focus=search: gỡ cờ mà vẫn ở trang danh mục', async () => {
    open('focus=search&ref=AN1');
    await flush();
    expect(nav.replaces).toEqual(['/danh-muc/dau-goi?ref=AN1']);
  });
});

describe('BrowseView — hub ở gốc', () => {
  it('gốc không tham số: hub có h1 "Danh mục", ô danh mục (bỏ danh mục trống), KHÔNG tải danh sách, không gọi gợi ý', async () => {
    const { container } = mount();
    await flush();
    expect(container.querySelector('h1')!.textContent).toBe('Danh mục');
    expect(buttonByName(container, 'Dầu gội')).not.toBeNull();
    expect(buttonByName(container, 'Xem tất cả Danh mục')).not.toBeNull();
    expect(container.textContent).not.toContain('Danh mục trống');
    expect(container.querySelector('[data-testid="result-count"]')).toBeNull();
    expect(container.querySelector('[role="group"][aria-label="Sắp xếp"]')).toBeNull();
    expect(http.get.mock.calls.some(([p]) => p === '/search/suggest')).toBe(false);
    expect(productCalls().filter((q) => q?.page !== undefined)).toEqual([]);
  });

  it('hub gọi kệ Bán chạy nhất một lần với sort=best_seller_30d, 10 món', async () => {
    const { container } = mount();
    await flush();
    expect(productCalls()).toEqual([{ sort: 'best_seller_30d', limit: 10 }]);
    expect(container.querySelector('section[aria-label="Bán chạy nhất"]')).toBeNull();
  });

  it('kệ Bán chạy nhất hiện từ 3 món; server đưa sẵn vào (bestSellers) thì không gọi lại', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => product(i + 1));
    routes['/products'] = () => pageOf(ten, 10, 1, 10);
    const first = mount({ brands: BRANDS, categories: CATEGORIES });
    await flush();
    expect(first.container.querySelectorAll('section[aria-label="Bán chạy nhất"] [data-ds-part="rank"]')).toHaveLength(10);
    first.unmount();
    http.get.mockClear();
    const seeded = mount({ bestSellers: { data: ten, meta: { page: 1, limit: 10, total: 10 } }, brands: BRANDS, categories: CATEGORIES });
    expect(seeded.container.querySelectorAll('section[aria-label="Bán chạy nhất"] [data-ds-part="rank"]')).toHaveLength(10);
    await flush();
    expect(productCalls()).toEqual([]);
  });

  it('chạm ô danh mục ở hub là PUSH (Back về hub), ghi category vào URL; "Xem tất cả" ở tiêu đề và nút lớn mở ?all=1', async () => {
    routes['/brands'] = () => [...BRANDS, { brand: 'Xanh', count: 1 }, { brand: 'Lá', count: 1 }];
    const { container } = mount();
    await flush();
    click(buttonByName(container, 'Dầu gội'));
    expect(nav.pushes.at(-1)).toBe('/danh-muc/dau-goi');
    click(buttonByName(container, 'Xem tất cả Danh mục'));
    expect(nav.pushes.at(-1)).toBe('/san-pham?all=1');
    click(buttonByName(container, 'Xem tất cả sản phẩm'));
    expect(nav.pushes.at(-1)).toBe('/san-pham?all=1');
    click(container.querySelector('a[aria-label="Mộc An, xem thương hiệu"]'));
    expect(nav.pushes.at(-1)).toBe('/san-pham?brand=M%E1%BB%99c+An');
    expect(nav.replaces).toEqual([]);
  });

  it('PROD chưa có cây danh mục: hub lùi về 4 phân khúc, chạm ô ghi segment', async () => {
    routes['/categories'] = () => [];
    const { container } = mount();
    await flush();
    click(buttonByName(container, 'Sống xanh'));
    expect(nav.pushes.at(-1)).toBe('/san-pham?segment=eco');
  });

  it('API cũ (danh mục phẳng, không productCount): không biết danh mục nào có hàng nên hub dùng 4 phân khúc, không gãy', async () => {
    routes['/categories'] = () => [{ id: 'c-goi', parentId: null, name: 'Dầu gội', slug: 'dau-goi', image: null, sortOrder: 1 }];
    const { container } = mount();
    await flush();
    expect(buttonByName(container, 'Dầu gội')).toBeNull();
    expect(buttonByName(container, 'Sống xanh')).not.toBeNull();
  });

  it('tham số lạ (utm) không đưa trang ra khỏi hub', async () => {
    nav.search = 'utm_source=zalo';
    const { container } = mount();
    await flush();
    expect(container.querySelector('[role="group"][aria-label="Sắp xếp"]')).toBeNull();
    expect(buttonByName(container, 'Xem tất cả sản phẩm')).not.toBeNull();
  });
});

describe('BrowseView — từ md không có hub', () => {
  const origMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = origMatchMedia;
  });
  const wideScreen = () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('min-width: 768px'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  };

  it('?focus=search ở khổ md+: ô tìm riêng của trang bị ẩn nên focus ô tìm của thanh đầu website rồi gỡ cờ khỏi URL', async () => {
    wideScreen();
    const header = document.createElement('input');
    header.type = 'search';
    header.id = 'site-search-q';
    document.body.appendChild(header);
    try {
      nav.search = 'focus=search';
      mount();
      await flush();
      expect(document.activeElement).toBe(header);
      expect(nav.shallows.at(-1)).toBe('/san-pham');
    } finally {
      header.remove();
    }
  });

  it('gốc /san-pham ở khổ md+: danh sách tất cả (SortBar, số kết quả, tải 20 món), h1 "Tất cả sản phẩm", không hub; ô tìm riêng của trang chỉ dựng dưới md', async () => {
    wideScreen();
    const { container } = mount();
    await flush();
    expect(container.querySelector('h1')!.textContent).toBe('Tất cả sản phẩm');
    expect(container.querySelector('[data-testid="result-count"]')).not.toBeNull();
    expect(container.querySelector('[role="group"][aria-label="Sắp xếp"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Xem tất cả sản phẩm');
    expect(productCalls()[0]).toEqual({ page: 1, limit: 20 });
    expect(container.querySelector('form[role="search"]')!.className.split(/\s+/)).toContain('md:hidden');
  });

  it('lối vào Tiết kiệm với Refill do máy chủ dựng: khổ md+ là dòng link dưới h1 (ẩn ở điện thoại), vẫn còn khi gốc đã thành danh sách; có từ khoá thì không có', async () => {
    const entry = { href: '/tiet-kiem-refill', title: 'Tiết kiệm với Refill', sub: 'Túi, can Refill rẻ hơn mua chai mới' };
    wideScreen();
    const view = mount({ refillEntry: entry });
    await flush();
    const caption = view.container.querySelector<HTMLAnchorElement>('a[data-testid="refill-landing-caption"]')!;
    expect(caption.getAttribute('href')).toBe('/tiet-kiem-refill');
    expect(caption.textContent).toBe('Tiết kiệm với Refill · Túi, can Refill rẻ hơn mua chai mới');
    expect(caption.className).toContain('min-h-11');
    expect(caption.className.split(/\s+/)).toEqual(expect.arrayContaining(['hidden', 'md:inline-flex']));
    expect(caption.closest('p')!.className.split(/\s+/)).toContain('max-md:hidden');
    expect(caption.closest('p')!.textContent).toBe('Tiết kiệm với Refill · Túi, can Refill rẻ hơn mua chai mới');
    expect(view.container.querySelector('h1')!.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    view.unmount();

    nav.search = 'q=nuoc';
    const search = mount({ refillEntry: entry });
    await flush();
    expect(search.container.querySelector('[data-testid="refill-landing-caption"]')).toBeNull();
    search.unmount();

    nav.search = '';
    const none = mount({ refillEntry: null });
    await flush();
    expect(none.container.querySelector('[data-testid="refill-landing-caption"]')).toBeNull();
  });

  it('khổ điện thoại: hub vẽ hàng lối vào Refill của máy chủ ngay lượt đầu (link thật trong HTML), cùng dòng chữ ở caption cho md+', async () => {
    const entry = { href: '/tiet-kiem-refill', title: 'Tiết kiệm với Refill', sub: 'Túi, can Refill rẻ hơn mua chai mới' };
    const { container } = mount({ refillEntry: entry });
    const row = container.querySelector<HTMLAnchorElement>('a[data-testid="refill-landing-entry"]');
    expect(row?.getAttribute('href')).toBe('/tiet-kiem-refill');
    expect(row!.closest('.md\\:hidden')).not.toBeNull();
    expect(container.querySelector('a[data-testid="refill-landing-caption"]')).not.toBeNull();
  });

  it('khổ điện thoại (không khớp md): vẫn là hub, không tải danh sách', async () => {
    const { container } = mount();
    await flush();
    expect(container.querySelector('h1')!.textContent).toBe('Danh mục');
    expect(container.querySelector('[data-testid="result-count"]')).toBeNull();
    expect(productCalls().filter((q) => q?.page !== undefined)).toEqual([]);
  });
});

describe('BrowseView — danh sách và trạng thái URL', () => {
  it('?all=1: danh sách không lọc 20 món một trang, SortBar + số kết quả, không có ô danh mục', async () => {
    nav.search = LIST;
    const { container } = mount();
    await flush();
    expect(container.querySelector('h1')!.textContent).toBe('Tất cả sản phẩm');
    expect(container.textContent).toContain('Sản phẩm 1');
    expect(container.querySelector('[data-testid="result-count"]')!.textContent).toBe('2 sản phẩm');
    expect(container.querySelector('section[aria-label="Danh mục"]')).toBeNull();
    expect(container.querySelector('[role="group"][aria-label="Sắp xếp"]')).not.toBeNull();
    expect(http.get.mock.calls.some(([p]) => p === '/search/suggest')).toBe(false);
    expect(productCalls()[0]).toEqual({ page: 1, limit: 20 });
  });

  it('ảnh ưu tiên: PRIORITY_CARDS thẻ đầu của lưới eager + fetchpriority=high, các thẻ sau lazy', async () => {
    nav.search = LIST;
    routes['/products'] = (q) => pageOf(Array.from({ length: 8 }, (_, i) => ({ ...product(i + 1), thumbnail: `https://cdn.example/${i + 1}.jpg` })), 8, Number(q?.page ?? 1));
    const { container } = mount();
    await flush();
    const imgs = Array.from(container.querySelectorAll('ul img'));
    expect(imgs).toHaveLength(8);
    expect(imgs.map((i) => i.getAttribute('loading'))).toEqual([...Array(PRIORITY_CARDS).fill('eager'), ...Array(8 - PRIORITY_CARDS).fill('lazy')]);
    expect(imgs.filter((i) => i.getAttribute('fetchpriority') === 'high')).toHaveLength(PRIORITY_CARDS);
  });

  it('?page=2 ở gốc là danh sách (không phải hub): tải trang 2', async () => {
    nav.search = 'page=2';
    routes['/products'] = (q) => pageOf([product(21)], 40, Number(q?.page), 20);
    const { container } = mount();
    await flush();
    expect(productCalls()[0]).toEqual({ page: 2, limit: 20 });
    expect(container.querySelector('[role="group"][aria-label="Sắp xếp"]')).not.toBeNull();
  });

  it('link phân trang cũ vượt trang cuối (trình duyệt tải): về trang cuối bằng replace, không hiện "không có sản phẩm" trong lúc chờ', async () => {
    nav.search = 'category=c-goi&page=9';
    routes['/products'] = (q) => (Number(q?.page) <= 3 ? pageOf([product(41)], 45, Number(q?.page), 20) : pageOf([], 45, Number(q?.page), 20));
    const { container } = mount();
    await flush();
    expect(productCalls()[0]).toMatchObject({ page: 9, category: 'c-goi' });
    expect(nav.replaces[0]).toBe('/san-pham?category=c-goi&page=3');
    expect(nav.replaces).toHaveLength(1);
    await flush();
    expect(productCalls().at(-1)).toMatchObject({ page: 3, category: 'c-goi' });
    expect(container.textContent).toContain('Sản phẩm 41');
    expect(nav.replaces).toHaveLength(1);
  });

  it('về trang cuối giữ tham số lạ (ref, utm) của URL hiện tại, bỏ focus', async () => {
    const qs = 'category=c-goi&page=9&ref=AN1&utm_source=zalo&focus=search';
    nav.search = qs;
    window.history.replaceState(null, '', `/san-pham?${qs}`);
    routes['/products'] = (q) => pageOf([], 45, Number(q?.page), 20);
    nav.hold = true;
    try {
      mount();
      await flush();
      // Lần replace đầu là gỡ ?focus (dùng một lần); router giả giữ URL nên trang vẫn là 9.
      expect(nav.replaces).toContain('/san-pham?category=c-goi&page=3&ref=AN1&utm_source=zalo');
      expect(productCalls()[0]).not.toHaveProperty('ref');
      expect(productCalls()[0]).not.toHaveProperty('utm_source');
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('trang đang chờ về trang cuối: khung chờ thay cho "không có sản phẩm"', async () => {
    nav.search = 'sort=newest&page=7';
    nav.hold = true;
    routes['/products'] = (q) => pageOf([], 45, Number(q?.page), 20);
    const { container } = mount();
    await flush();
    expect(nav.replaces[0]).toBe('/san-pham?sort=newest&page=3');
    expect(container.textContent).not.toContain(browseText.noResultFiltered);
    expect(container.querySelector('[data-testid="catalog-grid"]')).toBeNull();
    // Đang chuyển về trang cuối thì chưa phải "không có kết quả": không hiện kệ gợi ý, không bắn thêm yêu cầu bán chạy.
    expect(container.querySelector('section[aria-label="Có thể bạn thích"]')).toBeNull();
    expect(productCalls().some((q) => q?.sort === 'best_seller')).toBe(false);
  });

  it('danh sách thật sự rỗng (total = 0) ở trang > 1: không chuyển hướng', async () => {
    nav.search = 'sort=newest&page=4';
    routes['/products'] = (q) => pageOf([], 0, Number(q?.page), 20);
    mount();
    await flush();
    expect(nav.replaces).toEqual([]);
  });

  it('có q trên URL: ẩn ô danh mục, gọi API với q', async () => {
    nav.search = 'q=nuoc';
    const { container } = mount();
    await flush();
    expect(container.querySelector('section[aria-label="Danh mục"]')).toBeNull();
    expect(productCalls()[0]).toEqual({ page: 1, limit: 20, q: 'nuoc' });
  });

  it('danh sách đầu do server đưa vào hiện ngay, không gọi lại /products khi đúng URL ban đầu', async () => {
    nav.search = LIST;
    const initial = { urlKey: LIST, startPage: 1, page: { ...pageOf([product(7)], 1), filtersIgnored: false } };
    const { container } = mount({ initial, brands: BRANDS, categories: CATEGORIES });
    expect(container.textContent).toContain('Sản phẩm 7');
    await flush();
    expect(productCalls()).toEqual([]);
  });

  it('danh sách đầu của URL khác (khách đã đổi bộ lọc) không được dùng', async () => {
    nav.search = 'sort=newest';
    const initial = { urlKey: '', startPage: 1, page: { ...pageOf([product(7)], 1), filtersIgnored: false } };
    const { container } = mount({ initial });
    await flush();
    expect(container.textContent).not.toContain('Sản phẩm 7');
    expect(productCalls()[0]).toEqual({ page: 1, limit: 20, sort: 'newest' });
  });

  it('gợi ý ở hub: chạm danh mục là PUSH như chạm ô danh mục (Back về hub); trong danh sách là replace', async () => {
    vi.useFakeTimers();
    const hub = mount({ categories: CATEGORIES });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const input = hub.container.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => input.focus());
    typeInto(input, 'dầu');
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    click(buttonByName(hub.container, /Dầu gội/));
    expect(nav.pushes.at(-1)).toBe('/danh-muc/dau-goi');
    expect(nav.replaces).toEqual([]);
    mounted!.unmount();

    nav.pushes = [];
    nav.search = 'q=nuoc';
    const list = mount({ categories: CATEGORIES });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const input2 = list.container.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => input2.focus());
    typeInto(input2, 'dầu');
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    click(buttonByName(list.container, /Dầu gội/));
    expect(nav.replaces.at(-1)).toBe('/danh-muc/dau-goi');
    expect(nav.pushes).toEqual([]);
  });

  it('trong danh sách, chạm danh mục ở cột lọc ghi category vào URL (replace) và xoá q', async () => {
    nav.search = 'q=nuoc';
    const { container } = mount();
    await flush();
    click(container.querySelector<HTMLElement>('[data-testid="filter-sidebar"] button[aria-pressed]:not([aria-pressed="true"])'));
    expect(nav.replaces.at(-1)).toBe('/danh-muc/dau-goi');
    expect(nav.pushes).toEqual([]);
  });

  it('danh mục có con: tiêu đề là tên danh mục (một lần), chip "Tất cả" + con còn hàng; chạm con ghi category của con (replace)', async () => {
    nav.search = 'category=c-da';
    routes['/categories'] = () => TREE;
    const { container } = mount();
    await flush();
    expect([...container.querySelectorAll('h2')].map((h) => h.textContent)).toContain('Chăm sóc da');
    const group = container.querySelector('[role="group"][aria-label="Danh mục con"]')!;
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Tất cả', 'Rửa mặt', 'Chống nắng']);
    expect(buttonByName(group, 'Tất cả')!.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('button[aria-label="Bỏ lọc Chăm sóc da"]')).toBeNull();
    click(buttonByName(group, 'Chống nắng'));
    expect(nav.replaces.at(-1)).toBe('/danh-muc/c-nang');
  });

  it('đang ở danh mục con: tiêu đề là tên con, chip của con được chọn, "Tất cả" quay về cha', async () => {
    nav.search = 'category=c-nang';
    routes['/categories'] = () => TREE;
    const { container } = mount();
    await flush();
    expect([...container.querySelectorAll('h2')].map((h) => h.textContent)).toContain('Chống nắng');
    const group = container.querySelector('[role="group"][aria-label="Danh mục con"]')!;
    expect(buttonByName(group, 'Chống nắng')!.getAttribute('aria-pressed')).toBe('true');
    click(buttonByName(group, 'Tất cả'));
    expect(nav.replaces.at(-1)).toBe('/danh-muc/cham-soc-da');
  });

  it('danh mục gốc không có con: không có hàng chip', async () => {
    nav.search = 'category=c-goi';
    const { container } = mount({ categories: CATEGORIES });
    await flush();
    expect(container.querySelector('[role="group"][aria-label="Danh mục con"]')).toBeNull();
  });

  it('chip đang lọc gỡ được từng cái (tên danh mục đã là tiêu đề nên không lặp thành chip); số bộ lọc ghi trên nút Lọc', async () => {
    nav.search = 'category=c-goi&inStock=1&brand=Tubu';
    const { container } = mount({ categories: CATEGORIES, brands: BRANDS });
    await flush();
    expect(buttonByName(container, 'Bỏ lọc Dầu gội')).toBeNull();
    expect(buttonByName(container, 'Lọc, 2 bộ lọc đang bật')!.textContent).toBe('Lọc (2)');
    click(buttonByName(container, 'Bỏ lọc Còn hàng'));
    expect(nav.replaces.at(-1)).toBe('/san-pham?category=c-goi&brand=Tubu');
  });

  it('có từ khoá thì tên danh mục không làm tiêu đề, và vẫn là chip gỡ được', async () => {
    nav.search = 'q=nuoc&category=c-goi';
    const { container } = mount({ categories: CATEGORIES });
    await flush();
    expect(buttonByName(container, 'Bỏ lọc Dầu gội')).not.toBeNull();
    expect([...container.querySelectorAll('h2')].map((h) => h.textContent)).not.toContain('Dầu gội');
  });

  it('gỡ chip cuối khi đang xem danh sách ở lại danh sách (?all=1), không đẩy về hub', async () => {
    nav.search = 'inStock=1';
    const { container } = mount({ brands: BRANDS });
    await flush();
    click(buttonByName(container, 'Bỏ lọc Còn hàng'));
    expect(nav.replaces.at(-1)).toBe('/san-pham?all=1');
    await flush();
    expect(container.querySelector('[role="group"][aria-label="Sắp xếp"]')).not.toBeNull();
  });

  it('?brand=Tubu: tên thương hiệu là tiêu đề DUY NHẤT (không chip trùng); thêm bộ lọc khác vẫn có chip; nhiều thương hiệu thì mỗi cái là chip', async () => {
    nav.search = 'brand=Tubu';
    const { container } = mount({ brands: BRANDS });
    await flush();
    expect([...container.querySelectorAll('h2')].map((h) => h.textContent)).toContain('Tubu');
    expect(buttonByName(container, 'Bỏ lọc Tubu')).toBeNull();
    mounted!.unmount();

    nav.search = 'brand=Tubu&inStock=1';
    const withStock = mount({ brands: BRANDS });
    await flush();
    expect(buttonByName(withStock.container, 'Bỏ lọc Còn hàng')).not.toBeNull();
    expect(buttonByName(withStock.container, 'Bỏ lọc Tubu')).toBeNull();
    mounted!.unmount();

    nav.search = 'brand=Tubu%2CM%E1%BB%99c+An';
    const two = mount({ brands: BRANDS });
    await flush();
    expect(buttonByName(two.container, 'Bỏ lọc Tubu')).not.toBeNull();
    expect(buttonByName(two.container, 'Bỏ lọc Mộc An')).not.toBeNull();
    expect([...two.container.querySelectorAll('h2')].map((h) => h.textContent)).not.toContain('Tubu');
  });

  it('?category=<id> không có trong cây (link cũ, đã xoá): không tên làm tiêu đề nhưng có chip "Danh mục" gỡ được; cây còn tải thì chưa hiện', async () => {
    nav.search = 'category=c-da-xoa';
    const { container } = mount({ categories: CATEGORIES });
    await flush();
    const chip = buttonByName(container, 'Bỏ lọc Danh mục');
    expect(chip).not.toBeNull();
    click(chip);
    expect(nav.replaces.at(-1)).toBe('/san-pham?all=1');
    mounted!.unmount();

    routes['/categories'] = () => new Promise(() => undefined);
    const loading = mount();
    await flush();
    expect(buttonByName(loading.container, 'Bỏ lọc Danh mục')).toBeNull();
  });

  it('nhãn đã công khai: lọc đúng một nhãn có liên kết tới /brand/:slug', async () => {
    nav.search = 'brand=Tubu';
    const { container } = mount({ brands: BRANDS });
    await flush();
    expect(container.querySelector('a[href="/brand/tubu-xanh"]')!.textContent).toMatch(/Tubu.*\d+ sản phẩm.*Vào trang/);
    expect(container.querySelector('[data-testid="result-count"]')!.closest('[data-quiet]')).not.toBeNull();
    mounted!.unmount();
    // Đang lọc thêm thì số là số kết quả, không phải số món của thương hiệu: giữ ở hàng tiêu đề, không đưa vào thẻ.
    nav.search = 'brand=Tubu&inStock=1';
    mount({ brands: BRANDS });
    await flush();
    expect(mounted!.container.querySelector('a[href="/brand/tubu-xanh"]')!.textContent).not.toContain('sản phẩm');
    expect(mounted!.container.querySelector('[data-testid="result-count"]')!.closest('[data-quiet]')).toBeNull();
    mounted!.unmount();
    nav.search = 'brand=M%E1%BB%99c+An';
    mount({ brands: BRANDS });
    await flush();
    expect(mounted!.container.querySelector('a[href^="/brand/"]')).toBeNull();
  });
});

describe('BrowseView — sắp xếp', () => {
  const sortGroup = (c: ParentNode) => c.querySelector('[role="group"][aria-label="Sắp xếp"]')!;

  it('SortBar: Phổ biến (mặc định) chọn sẵn; chạm tab ghi sort vào URL (replace) và gọi lại danh sách; chạm lại tab đang chọn không làm gì', async () => {
    nav.search = LIST;
    const { container } = mount();
    await flush();
    expect([...sortGroup(container).querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Phổ biến', 'Bán chạy', 'Mới', 'Giá ⇅']);
    expect(buttonByName(sortGroup(container), 'Phổ biến')!.getAttribute('aria-pressed')).toBe('true');
    click(buttonByName(sortGroup(container), 'Bán chạy'));
    expect(nav.replaces.at(-1)).toBe('/san-pham?sort=best_seller');
    await flush();
    expect(productCalls().at(-1)).toEqual({ page: 1, limit: 20, sort: 'best_seller' });
    const count = nav.replaces.length;
    click(buttonByName(sortGroup(container), 'Bán chạy'));
    expect(nav.replaces).toHaveLength(count);
  });

  it('tab Giá gộp hai chiều: chạm lần đầu giá thấp, chạm lại giá cao, nhãn đổi theo chiều', async () => {
    nav.search = LIST;
    const { container } = mount();
    await flush();
    click(buttonByName(sortGroup(container), 'Giá ⇅'));
    expect(nav.replaces.at(-1)).toBe('/san-pham?sort=price_asc');
    await flush();
    expect(buttonByName(sortGroup(container), 'Giá thấp')!.getAttribute('aria-pressed')).toBe('true');
    click(buttonByName(sortGroup(container), 'Giá thấp'));
    expect(nav.replaces.at(-1)).toBe('/san-pham?sort=price_desc');
    await flush();
    expect(buttonByName(sortGroup(container), 'Giá cao')).not.toBeNull();
  });

  it('chọn lại Phổ biến khi chỉ còn sort ở lại danh sách (?all=1), không về hub', async () => {
    nav.search = 'sort=newest';
    const { container } = mount();
    await flush();
    click(buttonByName(sortGroup(container), 'Phổ biến'));
    expect(nav.replaces.at(-1)).toBe('/san-pham?all=1');
  });

  it('đang tìm: tab đầu là "Liên quan"', async () => {
    nav.search = 'q=nuoc';
    const { container } = mount();
    await flush();
    expect(sortGroup(container).querySelector('button')!.textContent).toBe('Liên quan');
  });

  it('SortBar dính dưới ô tìm: khung bọc dính theo --sort-bar-top (đặt ở khung trang), nút Lọc ẩn từ lg (cột lọc đã có)', async () => {
    nav.search = LIST;
    const { container } = mount();
    await flush();
    const wrap = sortGroup(container).parentElement!.parentElement as HTMLElement;
    expect(wrap.className).toContain('sticky');
    expect(wrap.className).toContain('top-[var(--sort-bar-top,0px)]');
    expect(wrap.className).toContain('lg:[&>div>button:last-child]:!hidden');
    expect(wrap.closest('[data-browse-scope]')!.className).toContain('--sort-bar-top');
  });

  describe('đổi sắp xếp / bộ lọc khi đang cuộn sâu: về đầu danh sách', () => {
    /** jsdom không có layout: đặt mép trên điểm đánh dấu đầu danh sách (toạ độ khung nhìn) và vạch dính của thanh sắp xếp. */
    const scrollSpy = (container: HTMLElement, sentinelTop: number, stuckTop = 58) => {
      const sentinel = container.querySelector<HTMLElement>('[data-testid="browse-list-top"]')!;
      vi.spyOn(sentinel, 'getBoundingClientRect').mockReturnValue({ top: sentinelTop, bottom: sentinelTop, left: 0, right: 0, width: 0, height: 0, x: 0, y: sentinelTop, toJSON: () => ({}) });
      (sentinel.nextElementSibling as HTMLElement).style.top = `${stuckTop}px`;
      return vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
    };

    it('chạm tab sắp xếp khi điểm đánh dấu đã trượt lên trên vạch dính: cuộn ngược đúng độ lệch, rồi ghi URL', async () => {
      nav.search = LIST;
      const { container } = mount();
      await flush();
      const spy = scrollSpy(container, 140 - 2000);
      click(buttonByName(sortGroup(container), 'Mới'));
      expect(spy).toHaveBeenCalledWith({ top: 140 - 2000 - 58, behavior: 'instant' });
      expect(nav.replaces.at(-1)).toBe('/san-pham?sort=newest');
    });

    it('gỡ chip lọc, chạm chip danh mục con và gửi từ khoá mới cũng về đầu danh sách', async () => {
      nav.search = 'category=c-da&inStock=1';
      routes['/categories'] = () => TREE;
      const { container } = mount();
      await flush();
      const spy = scrollSpy(container, -900);
      click(buttonByName(container, 'Bỏ lọc Còn hàng'));
      expect(spy).toHaveBeenCalledTimes(1);
      click(buttonByName(container.querySelector('[role="group"][aria-label="Danh mục con"]')!, 'Chống nắng'));
      expect(spy).toHaveBeenCalledTimes(2);
      act(() => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect(spy).toHaveBeenCalledTimes(3);
    });

    it('khách còn ở gần đầu trang (điểm đánh dấu chưa qua vạch dính) đổi sắp xếp: không bị kéo đi đâu', async () => {
      nav.search = LIST;
      const { container } = mount();
      await flush();
      const spy = scrollSpy(container, 110);
      click(buttonByName(sortGroup(container), 'Bán chạy'));
      expect(spy).not.toHaveBeenCalled();
      expect(nav.replaces.at(-1)).toBe('/san-pham?sort=best_seller');
    });
  });

  it('hàng ô tìm ở điện thoại cao 58px như Mini: ô 46px (44 + viền) trong đệm dọc 6px, giá trị khớp --sort-bar-top:58px', async () => {
    nav.search = LIST;
    const { container } = mount();
    await flush();
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(input.className).toContain('max-md:h-[46px]');
    expect(input.closest('form')!.className).toContain('max-md:py-1.5');
    expect(input.closest('[data-browse-scope]')!.className).toContain('max-md:[--sort-bar-top:58px]');
  });
});

describe('BrowseView — gõ tìm kiếm', () => {
  it('gõ chỉ hiện gợi ý (không ghi q); Enter ghi q, lưu từ khoá gần đây và thoát chế độ gõ', async () => {
    const { container } = mount();
    await flush();
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => input.focus());
    typeInto(input, 'nước');
    expect(nav.replaces).toEqual([]);
    expect(container.querySelector('section[aria-label="Gợi ý tìm kiếm"]')).not.toBeNull();
    expect(buttonByName(container, 'Tìm “nước”')).not.toBeNull();
    act(() => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    // Ở hub gửi từ khoá là mở MỚI: PUSH (Back về hub), không replace.
    expect(nav.pushes.at(-1)).toBe('/san-pham?q=n%C6%B0%E1%BB%9Bc');
    expect(nav.replaces).toEqual([]);
    expect(JSON.parse(localStorage.getItem('tubu_recent_searches')!)).toEqual(['nước']);
    expect(container.querySelector('section[aria-label="Gợi ý tìm kiếm"]')).toBeNull();
  });

  it('gợi ý sản phẩm (GET /search/suggest) sau 250ms; chạm sản phẩm đi tới trang sản phẩm', async () => {
    vi.useFakeTimers();
    const { container } = mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => input.focus());
    typeInto(input, 'nước');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(http.get).toHaveBeenCalledWith('/search/suggest', { query: { q: 'nước', meta: '1' } });
    click(buttonByName(container, /Nước rửa chén/));
    expect(nav.pushes).toEqual(['/san-pham/nrc']);
  });

  it('gợi ý khi gõ sai: dòng "Đang hiện kết quả cho …" hiện trong nhóm Sản phẩm khi API báo đã sửa', async () => {
    routes['/search/suggest'] = () => ({ items: [{ slug: 'nrc', name: 'Nước rửa chén', thumbnail: null, basePrice: 65000 }], corrected: true, didYouMean: 'nước rửa chén' });
    vi.useFakeTimers();
    const { container } = mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => input.focus());
    typeInto(input, 'nuoc rua chen');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(container.querySelector('[data-testid="suggest-did-you-mean"]')?.textContent).toBe('Đang hiện kết quả cho “nước rửa chén”');
    expect(buttonByName(container, /Nước rửa chén/)).toBeTruthy();
  });

  it('gợi ý khi cờ chịu gõ sai tắt (corrected=false): không có dòng sửa', async () => {
    routes['/search/suggest'] = () => ({ items: [{ slug: 'nrc', name: 'Nước rửa chén', thumbnail: null, basePrice: 65000 }], corrected: false, didYouMean: null });
    vi.useFakeTimers();
    const { container } = mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => input.focus());
    typeInto(input, 'nước');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(buttonByName(container, /Nước rửa chén/)).toBeTruthy();
    expect(container.querySelector('[data-testid="suggest-did-you-mean"]')).toBeNull();
  });

  it('ô trống + có lịch sử: chạm vào ô hiện "Tìm gần đây"; chạm từ khoá ghi q; "Xoá lịch sử tìm" xoá khoá lưu', async () => {
    localStorage.setItem('tubu_recent_searches', JSON.stringify(['xà phòng', 'nước rửa']));
    const { container } = mount();
    await flush();
    act(() => container.querySelector<HTMLInputElement>('input[type="search"]')!.focus());
    expect(container.querySelector('[role="group"][aria-label="Tìm gần đây"]')).not.toBeNull();
    click(buttonByName(container, 'Xoá lịch sử tìm'));
    expect(localStorage.getItem('tubu_recent_searches')).toBeNull();
    expect(container.querySelector('section[aria-label="Gợi ý tìm kiếm"]')).toBeNull();
  });

  it('phiên hết hạn xoá lịch sử sau khi BrowseView đã mount: bảng "Tìm gần đây" không còn hiện từ khoá của người trước', async () => {
    localStorage.setItem('tubu_recent_searches', JSON.stringify(['thuốc X']));
    localStorage.setItem('tubu_recent_searches_owner', 'user-a');
    const { container } = mount();
    await flush();
    act(() => container.querySelector<HTMLInputElement>('input[type="search"]')!.focus());
    expect(container.querySelector('[role="group"][aria-label="Tìm gần đây"]')).not.toBeNull();
    act(() => {
      forgetRecentSearchesOfSignedOutUser();
    });
    expect(container.querySelector('[role="group"][aria-label="Tìm gần đây"]')).toBeNull();
  });

  it('hub: chạm từ khoá gần đây ở bảng gợi ý là PUSH như chạm ô danh mục (Back về hub)', async () => {
    localStorage.setItem('tubu_recent_searches', JSON.stringify(['xà phòng']));
    const { container } = mount();
    await flush();
    act(() => container.querySelector<HTMLInputElement>('input[type="search"]')!.focus());
    click(buttonByName(container, /xà phòng/));
    expect(nav.pushes).toEqual(['/san-pham?q=x%C3%A0+ph%C3%B2ng']);
    expect(nav.replaces).toEqual([]);
  });

  it('hub: gửi từ khoá trống hoặc toàn khoảng trắng không PUSH và không replace (không chồng mục lịch sử)', async () => {
    const { container } = mount();
    await flush();
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => input.focus());
    typeInto(input, '   ');
    act(() => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(nav.pushes).toEqual([]);
    expect(nav.replaces).toEqual([]);
  });

  it('danh sách: gửi từ khoá vẫn là replace (không push)', async () => {
    nav.search = LIST;
    const { container } = mount();
    await flush();
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => input.focus());
    typeInto(input, 'nước');
    act(() => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(nav.replaces.at(-1)).toContain('q=');
    expect(nav.pushes).toEqual([]);
  });

  it('nút Xoá từ khoá bỏ q khỏi URL; "Huỷ" trả ô về q đang lọc', async () => {
    nav.search = 'q=nuoc';
    const { container } = mount();
    await flush();
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => input.focus());
    typeInto(input, 'dở dang');
    click(buttonByName(container, 'Huỷ'));
    expect(input.value).toBe('nuoc');
    click(buttonByName(container, 'Xoá từ khoá'));
    expect(nav.shallows.at(-1)).toBe('/san-pham');
    expect(document.activeElement).toBe(input);
  });

  it('?focus=search từ trang chủ: focus ô tìm rồi gỡ cờ khỏi URL', async () => {
    nav.search = 'focus=search';
    const { container } = mount();
    await flush();
    expect(document.activeElement).toBe(container.querySelector('input[type="search"]'));
    expect(nav.shallows.at(-1)).toBe('/san-pham');
  });
});

describe('BrowseView — bộ lọc', () => {
  it('mở sheet: giá, còn hàng, 4 sao, nhãn; nút áp dụng ghi số kết quả; áp dụng ghi URL đúng một lần', async () => {
    nav.search = LIST;
    routes['/products'] = (q) => (q?.limit === 1 ? pageOf([product(1)], 5, 1, 1) : pageOf([product(1), product(2)], 2));
    const { container } = mount({ brands: BRANDS });
    await flush();
    click(buttonByName(container, 'Lọc'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Khoảng giá');
    click(buttonByName(dialog, 'Dưới 100k'));
    click(buttonByName(dialog, 'Chỉ hiện còn hàng'));
    click(buttonByName(dialog, 'Từ 4★ trở lên'));
    click(buttonByName(dialog, 'Mộc An'));
    expect(buttonByName(dialog, /Xem kết quả/)).not.toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    await flush();
    const apply = buttonByName(dialog, 'Xem 5 sản phẩm')!;
    click(apply);
    click(apply);
    expect(nav.replaces).toEqual(['/san-pham?brand=M%E1%BB%99c+An&maxPrice=100000&inStock=1&rating=4']);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('API cũ từ chối bộ lọc mới (400) → hiện mọi kết quả kèm cảnh báo filtersIgnored', async () => {
    nav.search = 'inStock=1';
    routes['/products'] = (q) => {
      if (q?.inStock) throw Object.assign(new Error('bad'), { status: 400 });
      return pageOf([product(1)], 1);
    };
    const { container } = mount();
    await flush();
    expect(container.querySelector('[role="status"]')!.textContent).toContain('Bộ lọc nâng cao chưa dùng được lúc này');
    expect(container.textContent).toContain('Sản phẩm 1');
  });

  it('đã lọc mà không có gì: báo chưa có sản phẩm khớp, "Xoá bộ lọc" gỡ hết (không nhắc từ khoá)', async () => {
    nav.search = 'inStock=1&sort=newest';
    routes['/products'] = () => pageOf([], 0);
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('Chưa có sản phẩm khớp bộ lọc');
    expect(container.textContent).toContain('Thử bỏ bớt bộ lọc');
    expect(container.textContent).not.toContain('từ khoá khác');
    expect(buttonByName(container, 'Xoá tìm kiếm & bộ lọc')).toBeNull();
    click(buttonByName(container, 'Xoá bộ lọc'));
    expect(nav.replaces.at(-1)).toBe('/san-pham?sort=newest');
  });
});

describe('BrowseView — liên kết phân trang cho crawler', () => {
  const seeded = (startPage: number, total: number) => ({
    urlKey: '', startPage, page: { ...pageOf([product(7)], total, startPage, 20), filtersIgnored: false },
  });
  const hrefs = (root: ParentNode) => [...root.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Phân trang"] a[rel]')].map((a) => [a.getAttribute('rel'), a.getAttribute('href')]);

  it('trang 1 còn trang sau: HTML có thẻ a rel=next tới ?page=2, giữ bộ lọc, không có liên kết trang trước', async () => {
    nav.search = 'brand=Tubu';
    const { container } = mount({ initial: { ...seeded(1, 100), urlKey: 'brand=Tubu' } });
    expect(hrefs(container)).toEqual([['next', '/san-pham?brand=Tubu&page=2']]);
  });

  it('bắt đầu từ trang 3: có liên kết trang trước (?page=2) và trang sau (?page=4)', async () => {
    nav.search = 'page=3';
    const { container } = mount({ initial: seeded(3, 100) });
    expect(hrefs(container)).toEqual([['prev', '/san-pham?page=2'], ['next', '/san-pham?page=4']]);
  });

  it('bắt đầu từ trang 2: liên kết trang trước về trang 1 của danh sách (?all=1: /san-pham trơn là hub)', async () => {
    nav.search = 'page=2';
    const { container } = mount({ initial: seeded(2, 100) });
    expect(hrefs(container)[0]).toEqual(['prev', '/san-pham?all=1']);
  });

  it('trang 1 của danh sách ?all=1: liên kết trang sau là ?page=2 (không mang all, để canonical tự trỏ về chính nó)', async () => {
    nav.search = LIST;
    const { container } = mount({ initial: { ...seeded(1, 100), urlKey: LIST } });
    expect(hrefs(container)).toEqual([['next', '/san-pham?page=2']]);
  });

  it('server không seed được (initial=null) mà URL là ?page=3: tải đúng trang 3, liên kết trước ?page=2 và sau ?page=4', async () => {
    nav.search = 'page=3';
    routes['/products'] = (q) => pageOf([product(30)], 200, Number(q?.page), 20);
    const { container } = mount({ initial: null });
    await flush();
    expect(productCalls()[0]).toMatchObject({ page: 3 });
    expect(hrefs(container)).toEqual([['prev', '/san-pham?page=2'], ['next', '/san-pham?page=4']]);
  });

  it('ít sản phẩm, một trang: không vẽ thanh phân trang', async () => {
    nav.search = LIST;
    const { container } = mount({ initial: { ...seeded(1, 5), urlKey: LIST } });
    expect(container.querySelector('nav[aria-label="Phân trang"]')).toBeNull();
  });
});

describe('BrowseView — khung danh sách cho máy tính (tiêu đề, breadcrumb)', () => {
  const crumbs = (root: ParentNode) => [...root.querySelectorAll('nav[aria-label="Breadcrumb"] li')].map((li) => li.textContent);

  it('h1 theo trạng thái: hub "Danh mục", cả danh sách "Tất cả sản phẩm", từ khoá, danh mục con, phân khúc, một nhãn', async () => {
    routes['/categories'] = () => TREE;
    const h1 = async (search: string) => {
      nav.search = search;
      const view = mount({ brands: BRANDS });
      await flush();
      const text = view.container.querySelector('h1')!.textContent;
      view.unmount();
      return text;
    };
    expect(await h1('')).toBe('Danh mục');
    expect(await h1('all=1')).toBe('Tất cả sản phẩm');
    expect(await h1('q=nuoc')).toBe('Kết quả cho "nuoc"');
    expect(await h1('category=c-nang')).toBe('Chống nắng');
    expect(await h1('segment=eco')).toBe('Sống xanh');
    expect(await h1('brand=Tubu')).toBe('Tubu');
  });

  it('h1 có tên danh mục thì tiêu đề h2 của danh sách nhường chỗ (ẩn từ md), số kết quả đứng đầu hàng từ md', async () => {
    nav.search = 'category=c-goi';
    const { container } = mount({ categories: CATEGORIES });
    await flush();
    const h2 = [...container.querySelectorAll('h2')].find((h) => h.textContent === 'Dầu gội')!;
    expect(h2.className).toContain('md:hidden');
    expect(container.querySelector<HTMLElement>('[data-testid="result-count"]')!.className).toContain('md:!ml-0');
  });

  it('breadcrumb "Trang chủ › Danh mục › cha › con" từ cây danh mục; mục cuối là trang hiện tại', async () => {
    nav.search = 'category=c-nang';
    routes['/categories'] = () => TREE;
    const { container } = mount();
    await flush();
    expect(crumbs(container)).toEqual(['Trang chủ', 'Danh mục', 'Chăm sóc da', 'Chống nắng']);
    const links = [...container.querySelectorAll('nav[aria-label="Breadcrumb"] a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/', '/san-pham', '/danh-muc/cham-soc-da']);
    // Từ lg cột nhóm hàng đã có cha và con: ẩn để cột không tụt xuống dưới con trỏ khi đổi giữa "Tất cả" và một nhóm.
    expect(container.querySelector('nav[aria-label="Breadcrumb"]')!.closest('.lg\\:hidden')).not.toBeNull();
    expect(container.querySelector('nav[aria-label="Breadcrumb"] [aria-current="page"]')!.textContent).toBe('Chống nắng');
  });

  it('không có breadcrumb ngoài trang danh mục: h1 và cột nhóm hàng đã nói đang ở đâu (hub, tất cả, tìm kiếm, một nhãn, Mua xoay vòng)', async () => {
    for (const search of ['', 'all=1', 'q=nuoc', 'brand=Tubu', 'filter=subscription']) {
      nav.search = search;
      const view = mount({ brands: BRANDS });
      await flush();
      expect(view.container.querySelector('nav[aria-label="Breadcrumb"]'), search).toBeNull();
      view.unmount();
    }
  });

  it('có cột lọc ở danh sách (từ lg) và không có ở hub', async () => {
    nav.search = LIST;
    const list = mount();
    await flush();
    expect(list.container.querySelector('aside[data-testid="filter-sidebar"]')).not.toBeNull();
    list.unmount();
    nav.search = '';
    const hub = mount();
    await flush();
    expect(hub.container.querySelector('aside[data-testid="filter-sidebar"]')).toBeNull();
  });
});

describe('BrowseView — phân trang số từ lg', () => {
  const seeded = (startPage: number, total: number) => ({
    urlKey: '', startPage, page: { ...pageOf([product(7)], total, startPage, 20), filtersIgnored: false },
  });
  const numbers = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('nav[aria-label="Phân trang"] ol > li')].map((li) => li.textContent);

  it('trang 5 trên 9: 1 … 4 5 6 … 9 (số là liên kết thật; trang hiện tại có aria-current; mỗi số có tên "Trang n")', async () => {
    nav.search = 'page=5';
    const { container } = mount({ initial: seeded(5, 180) });
    const list = container.querySelector('nav[aria-label="Phân trang"] ol')!;
    expect(list.className).toContain('hidden');
    expect(list.className).toContain('lg:flex');
    expect(numbers(container)).toEqual(['1', '…', '4', '5', '6', '…', '9']);
    const link = (n: number) => list.querySelector<HTMLAnchorElement>(`a[aria-label="Trang ${n}"]`)!;
    expect(link(1).getAttribute('href')).toBe('/san-pham?all=1');
    expect(link(4).getAttribute('href')).toBe('/san-pham?page=4');
    expect(link(9).getAttribute('href')).toBe('/san-pham?page=9');
    expect(link(5).getAttribute('aria-current')).toBe('page');
    expect(link(4).getAttribute('aria-current')).toBeNull();
  });

  it('giữ bộ lọc trong liên kết; trang 1 của danh sách đã lọc không cần all=1', async () => {
    nav.search = 'brand=Tubu&page=2';
    const { container } = mount({ initial: { ...seeded(2, 100), urlKey: 'brand=Tubu' } });
    const hrefOf = (n: number) => container.querySelector<HTMLAnchorElement>(`a[aria-label="Trang ${n}"]`)!.getAttribute('href');
    expect(hrefOf(1)).toBe('/san-pham?brand=Tubu');
    expect(hrefOf(3)).toBe('/san-pham?brand=Tubu&page=3');
  });

  it('nút Trang trước / Trang sau cũ ẩn từ lg (đã có phân trang số)', async () => {
    nav.search = 'page=3';
    const { container } = mount({ initial: seeded(3, 120) });
    const prev = container.querySelector<HTMLElement>('a[rel="prev"]')!;
    expect(prev.parentElement!.className).toContain('lg:hidden');
  });
});

describe('BrowseView — tải thêm, rỗng, lỗi', () => {
  it('còn trang sau: "Xem thêm" tải trang 2 và nối vào cuối, không trùng; hết trang thì ẩn nút', async () => {
    nav.search = LIST;
    routes['/products'] = (q) => (Number(q?.page) === 2 ? pageOf([product(2), product(3)], 3, 2, 2) : pageOf([product(1), product(2)], 3, 1, 2));
    const { container } = mount();
    await flush();
    click(buttonByName(container, 'Xem thêm'));
    await flush();
    expect(productCalls().at(-1)).toEqual({ page: 2, limit: 20 });
    expect(container.querySelectorAll('a[href^="/san-pham/sp-"]')).toHaveLength(3);
    expect(buttonByName(container, 'Xem thêm')).toBeNull();
  });

  it('"Xem thêm" có dòng tiến độ "Đã xem n/tổng" và cập nhật sau khi tải trang kế', async () => {
    nav.search = LIST;
    routes['/products'] = (q) => (Number(q?.page) === 2 ? pageOf([product(3), product(4)], 4, 2, 2) : pageOf([product(1), product(2)], 4, 1, 2));
    const { container } = mount();
    await flush();
    expect(container.querySelector('[data-testid="load-progress"]')!.textContent).toBe('Đã xem 2/4 sản phẩm');
    click(buttonByName(container, 'Xem thêm'));
    await flush();
    expect(container.querySelector('[data-testid="load-progress"]')).toBeNull();
  });

  it('"Xem thêm" khi đang tải: aria-disabled (không disabled, vẫn focus được), bấm lần hai bị bỏ qua, ẩn từ lg', async () => {
    nav.search = LIST;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    routes['/products'] = (q) => (Number(q?.page) === 2 ? gate.then(() => pageOf([product(3), product(4)], 4, 2, 2)) : pageOf([product(1), product(2)], 4, 1, 2));
    const { container } = mount();
    await flush();
    const more = () => buttonByName(container, 'Xem thêm')!;
    expect(more().parentElement!.className).toContain('lg:hidden');
    expect(more().getAttribute('aria-disabled')).toBeNull();
    click(more());
    await flush();
    expect(more().getAttribute('aria-disabled')).toBe('true');
    expect(more().hasAttribute('disabled')).toBe(false);
    click(more());
    expect(productCalls().filter((q) => q?.page === 2)).toHaveLength(1);
    release();
    await flush(8);
    expect(container.querySelectorAll('a[href^="/san-pham/sp-"]').length).toBeGreaterThanOrEqual(4);
  });

  it('"Xem thêm": chạm đúp cùng khung hình chỉ tải trang 2 một lần và nút báo aria-busy', async () => {
    nav.search = LIST;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    routes['/products'] = (q) => (Number(q?.page) === 2 ? gate.then(() => pageOf([product(3), product(4)], 4, 2, 2)) : pageOf([product(1), product(2)], 4, 1, 2));
    const { container } = mount();
    await flush();
    const more = buttonByName(container, 'Xem thêm')!;
    act(() => {
      more.click();
      more.click();
    });
    expect(more.getAttribute('aria-busy')).toBe('true');
    expect(more.getAttribute('aria-disabled')).toBe('true');
    await flush(2);
    expect(productCalls().filter((q) => q?.page === 2)).toHaveLength(1);
    expect(more.getAttribute('aria-busy')).toBe('true');
    expect(more.getAttribute('aria-disabled')).toBe('true');
    release();
    await flush(8);
    expect(productCalls().filter((q) => q?.page === 2)).toHaveLength(1);
  });

  it('"Xem thêm": dựng lại màn khi trang 2 còn tải (khoá ref trống, truy vấn vẫn chạy): chạm lại không tải trang 2 lần hai', async () => {
    nav.search = LIST;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    routes['/products'] = (q) => (Number(q?.page) === 2 ? gate.then(() => pageOf([product(3), product(4)], 4, 2, 2)) : pageOf([product(1), product(2)], 4, 1, 2));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    mounted = render(<BrowseView />, qc);
    const { container } = mounted;
    await flush();
    click(buttonByName(container, 'Xem thêm'));
    await flush(2);
    expect(productCalls().filter((q) => q?.page === 2)).toHaveLength(1);
    remount(mounted, <BrowseView />, qc);
    await flush(4);
    const more = buttonByName(container, 'Xem thêm')!;
    expect(more.getAttribute('aria-disabled')).toBe('true');
    click(more);
    await flush(2);
    expect(productCalls().filter((q) => q?.page === 2)).toHaveLength(1);
    release();
    await flush(8);
    expect(productCalls().filter((q) => q?.page === 2)).toHaveLength(1);
  });

  it('"Xem thêm" xong: focus chuyển vào liên kết của thẻ đầu trang mới (không mất focus về body)', async () => {
    nav.search = LIST;
    routes['/products'] = (q) => (Number(q?.page) === 2 ? pageOf([product(3), product(4)], 4, 2, 2) : pageOf([product(1), product(2)], 4, 1, 2));
    const { container } = mount();
    await flush();
    const trigger = buttonByName(container, 'Xem thêm')!;
    act(() => trigger.focus());
    click(trigger);
    await flush(8);
    const third = container.querySelector('ul[data-testid="catalog-grid"] li:nth-child(3) a') as HTMLElement;
    expect(third.getAttribute('href')).toBe('/san-pham/sp-3');
    expect(document.activeElement).toBe(third);
  });

  it('trang đầu do server tải là trang 2: "Xem thêm" tải tiếp trang 3', async () => {
    nav.search = 'page=2';
    const initial = { urlKey: '', startPage: 2, page: { ...pageOf([product(7)], 100, 2, 20), filtersIgnored: false } };
    const { container } = mount({ initial });
    await flush();
    click(buttonByName(container, 'Xem thêm'));
    await flush();
    expect(productCalls().at(-1)).toEqual({ page: 3, limit: 20 });
  });

  it('vào thẳng ?page=3, đổi bộ lọc rồi gỡ: về lại trang 1, không dùng lại danh sách bắt đầu từ trang 3', async () => {
    nav.search = 'page=3';
    routes['/products'] = (q) => pageOf([product(Number(q?.page ?? 1) * 10)], 100, Number(q?.page ?? 1), 20);
    const initial = { urlKey: '', startPage: 3, page: { ...pageOf([product(30)], 100, 3, 20), filtersIgnored: false } };
    const { container } = mount({ initial });
    await flush();
    expect(container.querySelector('a[href="/san-pham/sp-30"]')).not.toBeNull();
    click(buttonByName(container, 'Dầu gội'));
    await flush();
    click(buttonByName(container, 'Tất cả sản phẩm'));
    await flush(8);
    expect(productCalls().at(-1)).toEqual({ page: 1, limit: 20 });
    expect(container.querySelector('a[href="/san-pham/sp-30"]')).toBeNull();
    expect(container.querySelector('a[href="/san-pham/sp-10"]')).not.toBeNull();
  });

  it('tìm không ra: nói rõ từ khoá, không đổ lỗi cho bộ lọc, có lối thoát', async () => {
    nav.search = 'q=xyz';
    routes['/products'] = () => pageOf([], 0);
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('Không tìm thấy "xyz"');
    // B2: chỉ có từ khoá, không có bộ lọc: không nhắc "bỏ bớt bộ lọc", nút nói đúng việc nó làm.
    expect(container.textContent).toContain('Thử từ khoá khác');
    expect(container.textContent).not.toContain('bộ lọc');
    expect(buttonByName(container, 'Xoá tìm kiếm & bộ lọc')).toBeNull();
    click(Array.from(container.querySelectorAll('button')).filter((b) => b.textContent === 'Xoá từ khoá' && !b.getAttribute('aria-label'))[0]!);
    expect(nav.replaces.at(-1)).toBe('/san-pham?all=1');
  });

  it('tìm không ra mà đang bật bộ lọc: vẫn nhắc bỏ bớt bộ lọc và "Xoá tìm kiếm & bộ lọc"', async () => {
    nav.search = 'q=xyz&inStock=1';
    routes['/products'] = () => pageOf([], 0);
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('bỏ bớt bộ lọc');
    expect(buttonByName(container, 'Xoá tìm kiếm & bộ lọc')).not.toBeNull();
  });

  it('tìm không ra: dưới thông báo có kệ "Bán chạy còn hàng" (tối đa 6 món bán chạy), không để màn trống', async () => {
    nav.search = 'q=mat+hoa+dua';
    routes['/products'] = (q) => (q?.sort === 'best_seller' ? pageOf([product(7), product(8)], 2) : pageOf([], 0));
    const { container } = mount();
    await flush(8);
    expect(container.textContent).toContain('Không tìm thấy "mat hoa dua"');
    const rail = container.querySelector('section[aria-label="Bán chạy còn hàng"]');
    expect(rail).not.toBeNull();
    expect(rail!.querySelector('a[href="/san-pham/sp-7"]')).not.toBeNull();
    // Đã nằm trong cột có đệm: kệ không thêm đệm ngang nữa (trước đó lùi vào 32px so với lề 16px của trang).
    expect(rail!.className).not.toContain('px-4');
    expect(productCalls().some((q) => q?.sort === 'best_seller' && Number(q.limit) === 6)).toBe(true);
  });

  it('có kết quả: không có kệ bán chạy và không tải thêm kệ bán chạy', async () => {
    nav.search = 'q=nuoc';
    const { container } = mount();
    await flush(8);
    expect(container.querySelector('[data-testid="zero-result-paths"]')).toBeNull();
    expect(container.querySelector('section[aria-label="Bán chạy còn hàng"]')).toBeNull();
    expect(productCalls().some((q) => q?.sort === 'best_seller')).toBe(false);
  });

  it('ô tìm ẩn nút xoá gốc của trình duyệt, chỉ còn nút xoá của giao diện (không hiện hai dấu x)', async () => {
    nav.search = 'q=xyz';
    const { container } = mount();
    await flush();
    const input = container.querySelector<HTMLInputElement>('#browse-q')!;
    expect(input.className).toContain('[&::-webkit-search-cancel-button]:hidden');
    expect(container.querySelectorAll(`button[aria-label="${browseText.clearSearch}"]`).length).toBe(1);
  });

  it('catalog trống ở danh sách ?all=1: báo chưa có sản phẩm, không có nút xoá bộ lọc', async () => {
    nav.search = LIST;
    routes['/products'] = () => pageOf([], 0);
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('Chưa có sản phẩm');
    expect(buttonByName(container, 'Xoá tìm kiếm & bộ lọc')).toBeNull();
  });

  it('lỗi tải lần đầu: báo lỗi và "Thử lại" tải lại được', async () => {
    nav.search = LIST;
    let fail = true;
    routes['/products'] = () => {
      if (fail) throw new Error('Mất kết nối');
      return pageOf([product(1)], 1);
    };
    const { container } = mount();
    await flush(8);
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('Mất kết nối');
    expect(container.querySelector('[data-testid="result-count"]')!.textContent?.trim()).toBe('');
    fail = false;
    click(buttonByName(container, 'Thử lại'));
    await flush(8);
    expect(container.textContent).toContain('Sản phẩm 1');
  });

  it('"Thử lại" trả refetch: bấm khi lần tải lại còn chạy thì nút aria-busy + aria-disabled, xong thì danh sách hiện (W79B)', async () => {
    nav.search = LIST;
    let attempts = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    routes['/products'] = async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('Mất kết nối');
      await gate;
      return pageOf([product(1)], 1);
    };
    const { container } = mount();
    await flush(8);
    const retry = buttonByName(container, 'Thử lại') as HTMLButtonElement;
    click(retry);
    await flush(1);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.disabled).toBe(false);
    await act(async () => release());
    await flush(8);
    expect(container.textContent).toContain('Sản phẩm 1');
  });

  it('lỗi khi "Xem thêm": giữ nguyên danh sách, báo và thử lại tại chỗ', async () => {
    nav.search = LIST;
    let failPage2 = true;
    routes['/products'] = (q) => {
      if (Number(q?.page) === 2) {
        if (failPage2) throw new Error('down');
        return pageOf([product(3)], 3, 2, 2);
      }
      return pageOf([product(1), product(2)], 3, 1, 2);
    };
    const { container } = mount();
    await flush();
    click(buttonByName(container, 'Xem thêm'));
    await flush(8);
    expect(container.textContent).toContain('Không tải thêm được sản phẩm');
    expect(container.textContent).toContain('Sản phẩm 1');
    failPage2 = false;
    click(buttonByName(container, 'Thử lại'));
    await flush(8);
    expect(container.textContent).toContain('Sản phẩm 3');
  });
});

describe('BrowseView — "Thử lại" tại chỗ sau lỗi Xem thêm', () => {
  it('bấm khi lần tải còn chạy: nút aria-busy + aria-disabled, KHÔNG disabled (giữ focus), chạm đúp cùng khung hình chỉ tải một lần', async () => {
    nav.search = LIST;
    let failPage2 = true;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    routes['/products'] = (q) => {
      if (Number(q?.page) === 2) {
        if (failPage2) throw new Error('down');
        return gate.then(() => pageOf([product(3)], 3, 2, 2));
      }
      return pageOf([product(1), product(2)], 3, 1, 2);
    };
    const { container } = mount();
    await flush();
    click(buttonByName(container, 'Xem thêm'));
    await flush(8);
    const retry = buttonByName(container, 'Thử lại') as HTMLButtonElement;
    expect(retry).not.toBeNull();
    failPage2 = false;
    const before = productCalls().filter((q) => q?.page === 2).length;
    act(() => retry.focus());
    act(() => {
      retry.click();
      retry.click();
    });
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    await flush(2);
    expect(productCalls().filter((q) => q?.page === 2).length - before).toBe(1);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.disabled).toBe(false);
    expect(document.activeElement).toBe(retry);
    release();
    await flush(8);
    expect(container.textContent).toContain('Sản phẩm 3');
    expect(productCalls().filter((q) => q?.page === 2).length - before).toBe(1);
  });
});

describe('BrowseView — "Thử lại" tại chỗ: dựng lại màn khi lượt thử còn chạy', () => {
  it('khoá ref trống nhưng truy vấn còn tải: chạm "Thử lại" không tải lại lần hai (refetch mặc định huỷ lượt đang chạy)', async () => {
    nav.search = LIST;
    let failPage2 = true;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    routes['/products'] = (q) => {
      if (Number(q?.page) === 2) {
        if (failPage2) throw new Error('down');
        return gate.then(() => pageOf([product(3)], 3, 2, 2));
      }
      return pageOf([product(1), product(2)], 3, 1, 2);
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    mounted = render(<BrowseView />, qc);
    const { container } = mounted;
    await flush();
    click(buttonByName(container, 'Xem thêm'));
    await flush(8);
    failPage2 = false;
    click(buttonByName(container, 'Thử lại'));
    await flush(2);
    const before = productCalls().filter((q) => q?.page === 2).length;
    remount(mounted, <BrowseView />, qc);
    await flush(4);
    const retry = buttonByName(container, 'Thử lại') as HTMLButtonElement;
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    click(retry);
    await flush(2);
    expect(productCalls().filter((q) => q?.page === 2).length).toBe(before);
    release();
    await flush(8);
    expect(container.textContent).toContain('Sản phẩm 3');
    expect(productCalls().filter((q) => q?.page === 2).length).toBe(before);
  });
});

describe('BrowseView — đã xem gần đây', () => {
  const stored = [{ slug: 'sp-9', name: 'Đã xem 9', thumbnail: null, viewedAt: 1 }, { slug: 'an', name: 'Đã ẩn', thumbnail: null, viewedAt: 2 }];

  it('ở trang gốc: dải hiện tên từ máy, giá hiện hành theo slug; sản phẩm đã ẩn/chưa duyệt biến mất', async () => {
    localStorage.setItem('tubu_recently_viewed', JSON.stringify(stored));
    routes['/products'] = (q) =>
      q?.slugs ? pageOf([{ ...product(9), slug: 'sp-9', name: 'Đã xem 9', basePrice: 150000 }], 1) : pageOf([product(1)], 1);
    const { container } = mount();
    await flush();
    const rail = container.querySelector('section[aria-label="Đã xem gần đây"]')!;
    expect(rail.querySelectorAll('[data-ds="product-tile"]')).toHaveLength(1);
    expect(rail.textContent).toContain('150.000đ');
    expect(rail.querySelector('a')!.getAttribute('href')).toBe('/san-pham/sp-9');
  });

  it('chưa xem gì thì không vẽ dải', async () => {
    const { container } = mount();
    await flush();
    expect(container.querySelector('section[aria-label="Đã xem gần đây"]')).toBeNull();
  });

  it('đang có q: dải ẩn khi có kết quả, hiện lại làm lối đi tiếp khi tìm không ra', async () => {
    localStorage.setItem('tubu_recently_viewed', JSON.stringify([stored[0]]));
    routes['/products'] = (q) => (q?.slugs ? pageOf([{ ...product(9), slug: 'sp-9', name: 'Đã xem 9' }], 1) : pageOf([product(1)], 1));
    nav.search = 'q=nuoc';
    const withResults = mount();
    await flush();
    expect(withResults.container.querySelector('section[aria-label="Đã xem gần đây"]')).toBeNull();
    withResults.unmount();
    routes['/products'] = (q) => (q?.slugs ? pageOf([{ ...product(9), slug: 'sp-9', name: 'Đã xem 9' }], 1) : pageOf([], 0));
    const none = mount();
    await flush();
    expect(none.container.querySelector('section[aria-label="Đã xem gần đây"]')).not.toBeNull();
  });
});

describe('BrowseView — truy cập', () => {
  // Chip của bộ thành phần Mini mở rộng vùng chạm tới 44px bằng ::after (`tubu-hit-44`), jsdom không dàn trang nên không đo được.
  const smallTargets = (root: ParentNode) => smallTouchTargets(root).filter((html) => !html.includes('tubu-hit-44'));

  it('danh sách: mọi điều khiển có tên, ô tìm có nhãn, vùng chạm 44px', async () => {
    nav.search = 'q=nuoc&inStock=1';
    const { container } = mount({ brands: BRANDS, categories: CATEGORIES });
    await flush();
    expect(unnamedControls(container)).toEqual([]);
    expect(unlabeledFields(container)).toEqual([]);
    expect(smallTargets(container)).toEqual([]);
  });

  it('hub: mọi điều khiển có tên, ô tìm có nhãn, vùng chạm 44px', async () => {
    const { container } = mount({ brands: BRANDS, categories: CATEGORIES });
    await flush();
    expect(unnamedControls(container)).toEqual([]);
    expect(unlabeledFields(container)).toEqual([]);
    expect(smallTargets(container)).toEqual([]);
  });
});

// Kiểu Mini App ở điện thoại (pages/browse.tsx): tiêu đề chỉ cho trình đọc màn hình, ô tìm dạng viên + nút giỏ cùng hàng, SortBar dính
// thay hàng chip + nút "Bộ lọc"; từ md giữ giao diện máy tính.
describe('BrowseView — kiểu Mini App ở điện thoại', () => {
  it('h1 chỉ cho trình đọc màn hình ở điện thoại, hiện từ md', async () => {
    const { container } = mount();
    await flush();
    expect(container.querySelector('h1')!.className).toContain('max-md:sr-only');
  });

  it('ô tìm dạng viên ở điện thoại; nút giỏ cùng hàng chỉ ở điện thoại, đổi thành "Huỷ" khi đang gõ', async () => {
    const { container } = mount();
    await flush();
    expect(container.querySelector('#browse-q')!.className).toContain('max-md:rounded-full');
    const cart = container.querySelector<HTMLAnchorElement>('a[href="/gio-hang"]')!;
    expect(cart.className).toContain('md:hidden');
    act(() => container.querySelector<HTMLInputElement>('#browse-q')!.focus());
    await flush();
    expect(container.querySelector('a[href="/gio-hang"]')).toBeNull();
    expect(buttonByName(container, 'Huỷ')).not.toBeNull();
  });

  it('danh sách: SortBar cao 44px đứng trước tiêu đề + số kết quả, rồi tới lưới; không còn hàng chip sắp xếp cũ', async () => {
    nav.search = 'category=c-goi';
    const { container } = mount({ categories: CATEGORIES });
    await flush();
    const bar = container.querySelector('[role="group"][aria-label="Sắp xếp"]')!;
    const heading = container.querySelector('[data-testid="result-count"]')!;
    const grid = container.querySelector('a[href^="/san-pham/sp-"]')!;
    expect(bar.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(heading.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const b of bar.querySelectorAll<HTMLElement>('button')) expect(parseFloat(b.style.minHeight)).toBeGreaterThanOrEqual(44);
    expect(container.querySelector('[role="group"][aria-label="Đổi danh mục"]')).toBeNull();
  });

  it('filter=subscription: dải gọn nêu đúng % máy chủ cấu hình (0.12 → 12%), không còn số cứng 17%; chưa có cấu hình thì không nêu số', async () => {
    nav.search = 'filter=subscription';
    routes['/config/public'] = () => ({ freeshipThreshold: 199000, subscribeDiscountPct: 0.12 });
    const withPct = mount();
    await flush(6);
    expect(withPct.container.textContent).toContain('Đặt định kỳ · Tiết kiệm 12%');
    expect(withPct.container.textContent).not.toContain('17%');
    withPct.unmount();
    mounted = null;
    delete routes['/config/public'];
    const noCfg = mount();
    await flush(6);
    expect(noCfg.container.textContent).toContain('Đặt định kỳ · Tiết kiệm mỗi kỳ');
    expect(noCfg.container.textContent).not.toMatch(/tiết kiệm (tới )?\d+%/i);
  });

  it('filter=subscription: không còn hàng tab Mua chung / Mua xoay vòng / Ưu đãi; dải quyền lợi có nút lùi về Ưu đãi và lối tới lịch định kỳ', async () => {
    nav.search = 'filter=subscription';
    const { container } = mount();
    await flush(6);
    expect(container.querySelector('[data-testid="ecosystem-nav-pills"]')).toBeNull();
    const strip = container.querySelector('[data-testid="subscription-browse-banner"]')!;
    const back = strip.querySelector('a[aria-label="Về Ưu đãi"]')!;
    expect(back.getAttribute('href')).toBe('/uu-dai');
    expect(back.className).toContain('tubu-hit-44');
    expect(strip.querySelector('a[href="/tai-khoan/don-hang?tab=subscriptions"]')).not.toBeNull();
  });

  it('filter=subscription: ẩn sản phẩm đối tác tự gửi (MERCHANT / UNAVAILABLE) không hỗ trợ Đặt định kỳ, giữ sản phẩm kho Tubu', async () => {
    nav.search = 'filter=subscription';
    routes['/products'] = () =>
      pageOf(
        [
          { ...product(1), name: 'Nước rửa chén Tubu', fulfiller: { kind: 'TUBU' } },
          { ...product(2), name: 'Mật ong Đối tác tự gửi', fulfiller: { kind: 'MERCHANT', partnerName: 'Shop A' } },
          { ...product(3), name: 'Hàng tạm ngưng đối tác', fulfiller: { kind: 'UNAVAILABLE' } },
        ],
        3,
      );
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('Nước rửa chén Tubu');
    expect(container.textContent).not.toContain('Mật ong Đối tác tự gửi');
    expect(container.textContent).not.toContain('Hàng tạm ngưng đối tác');
    expect(container.querySelector('[data-testid="result-count"]')?.textContent).toContain('1');
  });
});

describe('BrowseView — tìm không ra có lối đi tiếp (wave tubu-w2-05 D)', () => {
  const GIAT = { id: 'c-giat', parentId: null, name: 'Nước giặt', slug: 'nuoc-giat', image: null, sortOrder: 3, productCount: 5, children: [] };
  const blocks = (c: HTMLElement) => {
    const root = c.querySelector<HTMLElement>('[data-testid="zero-result-paths"]')!;
    return [...root.children].map((el) =>
      el.matches('[role="group"]') ? 'categories' : el.matches('section') ? 'bestSellers' : el.querySelector('a,button')?.textContent?.startsWith('Ý bạn là') ? 'didYouMean' : 'chat',
    );
  };
  beforeEach(() => {
    track.mockReset();
    routes['/categories'] = () => [...CATEGORIES, GIAT];
  });

  it('đủ khối theo thứ tự: Ý bạn là, danh mục gần, Bán chạy còn hàng, Nhắn Tubu; khách chưa đăng nhập đi qua trang đăng nhập', async () => {
    nav.search = 'q=nuoc+giat+xanh+la';
    routes['/config/public'] = () => ({ freeshipThreshold: 199_000, subscribeDiscountPct: 0.12, chat: { enabled: true } });
    routes['/products'] = (q) =>
      q?.sort === 'best_seller' ? pageOf([product(7)], 1) : { ...pageOf([], 0), corrected: true, didYouMean: 'nước giặt xả' };
    const { container } = mount();
    await flush(10);
    expect(blocks(container)).toEqual(['didYouMean', 'categories', 'bestSellers', 'chat']);
    const group = container.querySelector('[data-testid="zero-result-paths"] [role="group"]')!;
    expect(group.getAttribute('aria-label')).toBe('Thử danh mục');
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Nước giặt']);
    const chat = [...container.querySelectorAll<HTMLAnchorElement>('[data-testid="zero-result-paths"] a')].find((a) => a.textContent === 'Chưa thấy món cần tìm? Nhắn Tubu')!;
    expect(chat.getAttribute('href')).toContain('/dang-nhap');
    expect(decodeURIComponent(chat.getAttribute('href')!)).toContain('/ho-tro/chat');
    expect(unnamedControls(container)).toEqual([]);
  });

  it('bấm "Ý bạn là": tìm lại bằng cụm gợi ý; bấm danh mục gần: mở danh mục', async () => {
    nav.search = 'q=nuoc+giat+xanh+lb';
    routes['/products'] = (q) =>
      q?.sort === 'best_seller' ? pageOf([], 0) : q?.q ? { ...pageOf([], 0), corrected: true, didYouMean: 'nước giặt xả' } : pageOf([product(1)], 1);
    const { container } = mount();
    await flush(10);
    click(byText(container.querySelector('[data-testid="zero-result-paths"]')!, 'button', 'Ý bạn là "nước giặt xả"?')!);
    await flush(4);
    expect(new URLSearchParams(nav.search).get('q')).toBe('nước giặt xả');
    nav.search = 'q=nuoc+giat+xanh+le';
    nav.listeners.forEach((l) => l());
    await flush(10);
    click(byText(container.querySelector('[data-testid="zero-result-paths"] [role="group"]')!, 'button', 'Nước giặt')!);
    await flush(4);
    expect(nav.path).toBe('/danh-muc/nuoc-giat');
    expect(productCalls().at(-1)).toMatchObject({ category: 'c-giat' });
  });

  it('không có danh mục gần, không chat, không gợi ý: chỉ còn kệ bán chạy', async () => {
    nav.search = 'q=qzxwv';
    routes['/products'] = (q) => (q?.sort === 'best_seller' ? pageOf([product(7)], 1) : pageOf([], 0));
    const { container } = mount();
    await flush(10);
    expect(blocks(container)).toEqual(['bestSellers']);
  });

  it('sự kiện: search_performed và search_zero_result mỗi từ khoá một lần, hadSuggestion theo didYouMean', async () => {
    nav.search = 'q=nuoc+giat+xanh+lc';
    routes['/products'] = (q) => (q?.sort === 'best_seller' ? pageOf([], 0) : { ...pageOf([], 0), corrected: true, didYouMean: 'nước giặt xả' });
    const { container } = mount();
    await flush(10);
    expect(container.textContent).toContain('Không tìm thấy');
    expect(track.mock.calls.filter(([n]) => n === 'search_performed')).toEqual([['search_performed', { q: 'nuoc giat xanh lc', resultsCount: 0 }]]);
    expect(track.mock.calls.filter(([n]) => n === 'search_zero_result')).toEqual([['search_zero_result', { q: 'nuoc giat xanh lc', hadSuggestion: true }]]);
  });

  it('có kết quả: không bắn search_zero_result; API đã sửa từ khoá thì có dòng "Đang hiện kết quả cho …"', async () => {
    nav.search = 'q=nuoc+gait+ld';
    routes['/products'] = () => ({ ...pageOf([product(1)], 1), corrected: true, didYouMean: 'nước giặt' });
    const { container } = mount();
    await flush(10);
    expect(container.textContent).toContain('Đang hiện kết quả cho “nước giặt”');
    expect(track.mock.calls.some(([n]) => n === 'search_zero_result')).toBe(false);
    expect(track.mock.calls.filter(([n]) => n === 'search_performed')).toHaveLength(1);
  });
});

describe('BrowseView — kệ liên khu (GET /search/discover)', () => {
  const BIRTHDAY = {
    intent: 'birthday',
    rails: [
      { zone: 'flower', storefrontSlug: 'la-vie-est-belle', items: [{ ...product(41), name: 'Bó hoa sinh nhật' }] },
      { zone: 'gift', storefrontSlug: null, items: [{ ...product(42), name: 'Hộp quà Tubu' }] },
    ],
  };
  const headings = (root: ParentNode) => [...root.querySelectorAll('h2, h3')].map((h) => h.textContent);

  it('"quà sinh nhật", lưới rỗng: kệ Hoa tươi + Hộp quà xanh thay màn "Không tìm thấy"; "Xem tất cả" về trang khu web', async () => {
    nav.search = 'q=qu%C3%A0+sinh+nh%E1%BA%ADt';
    routes['/products'] = () => pageOf([], 0);
    routes['/search/discover'] = () => BIRTHDAY;
    routes['/config/public'] = () => ({ flowerZoneEnabled: true });
    const { container } = mount();
    await flush();
    expect(headings(container)).toEqual(expect.arrayContaining(['Hoa tươi', 'Hộp quà xanh']));
    expect(container.querySelector('a[href="/san-pham/sp-41"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Không tìm thấy');
    expect(container.querySelector('[data-testid="result-count"]')).toBeNull();
    expect(container.querySelector('a[href="/hoa-tuoi"]')).not.toBeNull();
    expect(container.querySelector('a[href="/bo-qua-tang"]')).not.toBeNull();
    expect(http.get.mock.calls.find(([p]) => p === '/search/discover')?.[1]).toEqual({ query: { q: 'quà sinh nhật' }, anonymous: true });
  });

  it('trang /hoa-tuoi đang 404 (cấu hình chưa bật khu Hoa): kệ Hoa vẫn hiện nhưng không có nút dẫn vào trang lỗi', async () => {
    nav.search = 'q=hoa';
    routes['/products'] = () => pageOf([], 0);
    routes['/search/discover'] = () => BIRTHDAY;
    const { container } = mount();
    await flush();
    expect(headings(container)).toContain('Hoa tươi');
    expect(container.querySelector('a[href="/hoa-tuoi"]')).toBeNull();
    expect(container.querySelector('a[href="/bo-qua-tang"]')).not.toBeNull();
  });

  it('đang lọc (còn hàng): không gọi kệ, màn trống giữ lối xoá bộ lọc', async () => {
    nav.search = 'q=qu%C3%A0+sinh+nh%E1%BA%ADt&inStock=1';
    routes['/products'] = () => pageOf([], 0);
    routes['/search/discover'] = () => BIRTHDAY;
    const { container } = mount();
    await flush();
    expect(http.get.mock.calls.some(([p]) => p === '/search/discover')).toBe(false);
    expect(container.textContent).toContain('Không tìm thấy');
    expect(headings(container)).not.toContain('Hoa tươi');
  });

  const FOOD = { intent: null, rails: [{ zone: 'food', storefrontSlug: 'cho-deli', queryHit: true, items: [{ ...product(43), name: 'Thịt bò xay' }] }] };
  const railBeforeGrid = (root: ParentNode) => {
    const rail = root.querySelector('#browse-discover-food')!;
    return Boolean(rail.compareDocumentPosition(root.querySelector('[data-testid="catalog-grid"]')!) & Node.DOCUMENT_POSITION_FOLLOWING);
  };

  it('kệ về kịp đứng trên lưới; "Xem tất cả" mang từ khoá sang trang khu', async () => {
    nav.search = 'q=th%E1%BB%8Bt+b%C3%B2';
    routes['/search/discover'] = () => FOOD;
    routes['/config/public'] = () => ({ foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCards: [{ key: 'food', slug: 'cho-deli' }] });
    const { container } = mount();
    await flush();
    expect(railBeforeGrid(container)).toBe(true);
    expect(container.querySelector('a[href="/thuc-pham?q=th%E1%BB%8Bt%20b%C3%B2"]')).not.toBeNull();
  });

  it('kệ về muộn: lưới hiện sau hạn chờ ngắn, kệ vào DƯỚI lưới nên không đẩy lưới xuống', async () => {
    vi.useFakeTimers();
    nav.search = 'q=th%E1%BB%8Bt';
    let answer!: (v: unknown) => void;
    routes['/search/discover'] = () => new Promise((r) => (answer = r));
    const { container } = mount();
    const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await tick(50);
    expect(container.querySelector('a[href="/san-pham/sp-1"]')).toBeNull();
    await tick(DISCOVER_HOLD_MS);
    expect(container.querySelector('a[href="/san-pham/sp-1"]')).not.toBeNull();
    answer(FOOD);
    await tick(50);
    expect(container.querySelector('#browse-discover-food')).not.toBeNull();
    expect(railBeforeGrid(container)).toBe(false);
  });

  it('kệ đã đứng dưới lưới, mở món rồi lùi về: vẫn đứng dưới, vị trí cuộn cũ không lệch', async () => {
    vi.useFakeTimers();
    nav.search = 'q=th%E1%BB%8Bt';
    let answer!: (v: unknown) => void;
    routes['/search/discover'] = () => new Promise((r) => (answer = r));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const first = render(<BrowseView />, client);
    await tick(50);
    await tick(DISCOVER_HOLD_MS);
    answer(FOOD);
    await tick(50);
    expect(railBeforeGrid(first.container)).toBe(false);
    first.unmount();
    mounted = render(<BrowseView />, client);
    await tick(50);
    expect(railBeforeGrid(mounted.container)).toBe(false);
  });

  describe('tìm quà Tết có lối tới bộ quà', () => {
    const open = async (q: string, tetOpen: boolean) => {
      nav.search = `q=${encodeURIComponent(q)}`;
      routes['/products'] = () => pageOf([], 0);
      routes['/campaigns/tet-landing'] = () => ({ enabled: tetOpen });
      const view = mount();
      await flush();
      await flush();
      return view;
    };
    const row = (root: ParentNode, label: string) => [...root.querySelectorAll<HTMLElement>('[role="button"]')].find((e) => e.textContent === label)!;

    it.each(['quà tết', 'giỏ quà', 'hộp quà'])('"%s", trang Tết mở: chạm đầu kết quả tới /tet', async (q) => {
      const { container } = await open(q, true);
      click(row(container, 'Xem bộ quà Tết'));
      expect(nav.pushes).toContain('/tet');
    });

    it('hỏi trang Tết chậm: kết quả vẫn hiện, lối quà tạm về /bo-qua-tang', async () => {
      nav.search = `q=${encodeURIComponent('hộp quà')}`;
      routes['/campaigns/tet-landing'] = () => new Promise(() => undefined);
      const { container } = mount();
      await flush();
      await flush();
      expect(container.querySelector('[data-testid="catalog-grid"]')).not.toBeNull();
      expect(row(container, 'Xem bộ quà tặng')).toBeDefined();
    });

    it('trang Tết đóng: tới /bo-qua-tang', async () => {
      const { container } = await open('giỏ quà', false);
      click(row(container, 'Xem bộ quà tặng'));
      expect(nav.pushes).toContain('/bo-qua-tang');
    });

    it('từ khoá thường: không có lối quà, không hỏi trang Tết', async () => {
      const { container } = await open('nước giặt', true);
      expect(container.textContent).not.toContain('Xem bộ quà');
      expect(http.get.mock.calls.some(([p]) => p === '/campaigns/tet-landing')).toBe(false);
    });
  });

  it('cờ tắt hay API lỗi: không có kệ, màn "Không tìm thấy" như cũ', async () => {
    nav.search = 'q=xyz';
    routes['/products'] = () => pageOf([], 0);
    routes['/search/discover'] = () => {
      throw new Error('500');
    };
    const { container } = mount();
    await flush();
    expect(container.textContent).toContain('Không tìm thấy "xyz"');
    expect(headings(container)).not.toContain('Hoa tươi');
  });
});
