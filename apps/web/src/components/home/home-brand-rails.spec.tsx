// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';
import { __resetDeferForTest } from './defer-until-near';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/core-http', () => ({
  coreHttp: { get: mocks.get, post: vi.fn(), delete: vi.fn() },
  rawCoreHttp: { get: mocks.get, post: vi.fn(), delete: vi.fn() },
  setCoreGetInterceptor: vi.fn(),
}));
vi.mock('@/lib/use-flash-sales', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/use-flash-sales')>()), useActiveFlashSales: () => [] }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest', useAuthRestoring: () => false }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: null }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/' }));

import { HomeBrandRails } from './home-brand-rails';

const card = (id: string): ProductCard => ({ id, slug: id, brand: 'B', name: `Món ${id}`, thumbnail: `https://img.test/${id}.webp`, basePrice: 50_000, salePrice: null, isFeatured: false, inStock: true });
const BRANDS = ['fuwa3e', 'sokfarm', 'bhnong', 'p-lang', 'pineboo', 'hector'].map((slug) => ({ name: `Hiệu ${slug}`, slug }));
const DATA = { brands: BRANDS, lead: ['a', 'b', 'c'].map(card) };
const tree = (priorityCount = 2) => (
  <QueryClientProvider client={newTestClient()}>
    <HomeBrandRails data={DATA} flashSlugs={new Set()} priorityCount={priorityCount} />
  </QueryClientProvider>
);
const rails = (c: ParentNode) => Array.from(c.querySelectorAll<HTMLElement>('[data-testid="home-brand-rail"]')).map((el) => el.dataset.brand);
const asked = () => mocks.get.mock.calls.filter(([p]) => p === '/products').length;
const waits = (c: ParentNode) => Array.from(c.querySelectorAll('[data-testid="home-defer"]')).filter((el) => !el.closest('[hidden]')).length;

let mounted: Rendered | null = null;
beforeEach(() => {
  mocks.get.mockReset();
  mocks.get.mockImplementation(async (_p: string, o?: { query?: { brand?: string } }) => ({ data: [card(`${o?.query?.brand}-1`)], meta: { page: 1, limit: 12, total: 1 } }));
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
});

describe('HomeBrandRails', () => {
  it('HTML máy chủ: dải đầu đủ món, có tên thương hiệu và lối Xem tất cả; hai dải sau là khung giữ chỗ, dải còn lại chưa chiếm chỗ', () => {
    __resetDeferForTest();
    const host = document.createElement('div');
    host.innerHTML = renderToString(tree());
    expect(rails(host)).toEqual(['fuwa3e']);
    expect(host.querySelector('h2')!.textContent).toBe('Hiệu fuwa3e');
    expect(host.querySelector('a[aria-label="Xem tất cả Hiệu fuwa3e"]')!.getAttribute('href')).toBe('/brand/fuwa3e');
    expect(host.querySelectorAll('[data-ds="product-tile"]')).toHaveLength(3);
    expect(host.querySelectorAll('img[fetchpriority="high"]')).toHaveLength(2);
    expect(waits(host)).toBe(2);
    expect(asked()).toBe(0);
  });

  it('phía trên đã có Giá sốc thì dải đầu không giành ảnh ưu tiên', () => {
    __resetDeferForTest();
    const host = document.createElement('div');
    host.innerHTML = renderToString(tree(0));
    expect(host.querySelectorAll('img[fetchpriority="high"]')).toHaveLength(0);
  });

  it('dải sau chỉ hỏi máy chủ khi khung giữ chỗ gần tới; thương hiệu một món vẫn có dải', async () => {
    const watched: { cb: IntersectionObserverCallback; el: Element }[] = [];
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private cb: IntersectionObserverCallback) {}
      observe(el: Element) { watched.push({ cb: this.cb, el }); }
      unobserve() {}
      disconnect() {}
    });
    __resetDeferForTest();
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.innerHTML = renderToString(tree());
    const { hydrateRoot } = await import('react-dom/client');
    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => { root = hydrateRoot(host, tree()); });
    await flush(5);
    expect(rails(host)).toEqual(['fuwa3e']);
    expect(asked()).toBe(0);
    const next = watched.find((w) => w.el === host.querySelector('[data-testid="home-defer"]'))!;
    await act(async () => next.cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    await flush(10);
    expect(rails(host)).toEqual(['fuwa3e', 'sokfarm']);
    expect(asked()).toBe(1);
    expect(host.querySelectorAll('[data-brand="sokfarm"] [data-ds="product-tile"]')).toHaveLength(1);

    expect(waits(host)).toBe(1);
    await act(async () => void window.dispatchEvent(new Event('scroll')));
    expect(waits(host)).toBe(4);
    act(() => root.unmount());
    host.remove();
  });

  it('mở lại Trang chủ trong app: mọi hàng thẻ bỏ vẽ ngay khi ngoài màn hình, giữ chỗ đúng chiều cao; tiêu đề và Xem tất cả đứng ngoài hộp bị cắt', async () => {
    mounted = render(tree());
    await flush(20);
    const sections = Array.from(mounted.container.querySelectorAll<HTMLElement>('[data-testid="home-brand-rail"]'));
    expect(sections).toHaveLength(BRANDS.length);
    for (const el of sections) {
      const row = el.querySelector<HTMLElement>('.tubu-rail-offscreen')!;
      expect(row, el.dataset.brand).not.toBeNull();
      expect(row.style.getPropertyValue('--rail-row-wait')).toBe('254px');
      expect(row.querySelector('ul')).not.toBeNull();
      expect(row.querySelector('h2, a[aria-label^="Xem tất cả"]')).toBeNull();
      expect(el.closest('.tubu-rail-offscreen')).toBeNull();
    }
  });

  it('lần mở đầu: hàng thẻ chỉ được bỏ vẽ sau khi đã vào rồi rời màn hình, để ảnh tải trước lúc khách cuộn tới và hàng không nháy trước mắt khách', async () => {
    const watched: { cb: IntersectionObserverCallback; el: Element }[] = [];
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private cb: IntersectionObserverCallback) {}
      observe(el: Element) { watched.push({ cb: this.cb, el }); }
      unobserve() {}
      disconnect() {}
    });
    __resetDeferForTest();
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.innerHTML = renderToString(tree());
    expect(host.querySelector('.tubu-rail-offscreen')).toBeNull();
    const { hydrateRoot } = await import('react-dom/client');
    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => { root = hydrateRoot(host, tree()); });
    const fire = async (el: Element, isIntersecting: boolean) => {
      const w = watched.filter((x) => x.el === el).at(-1)!;
      await act(async () => w.cb([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver));
      await flush(10);
    };
    await fire(host.querySelector('[data-testid="home-defer"]')!, true);
    const row = host.querySelector('[data-brand="sokfarm"] ul')!.closest('[data-rail-row]')!;
    expect(row.classList.contains('tubu-rail-offscreen')).toBe(false);
    await fire(row, false);
    expect(row.classList.contains('tubu-rail-offscreen')).toBe(false);
    await fire(row, true);
    expect(row.classList.contains('tubu-rail-offscreen'), 'đang trên màn: gắn lúc này thì hàng trống một khung hình').toBe(false);
    await fire(row, false);
    expect(row.classList.contains('tubu-rail-offscreen')).toBe(true);
    act(() => root.unmount());
    host.remove();
  });

  it('một dải lỗi tải: báo ngay tại dải đó kèm Thử lại, dải khác vẫn hiện', async () => {
    mocks.get.mockImplementation(async (_p: string, o?: { query?: { brand?: string } }) => {
      if (o?.query?.brand === 'Hiệu sokfarm') throw new Error('503');
      return { data: [card(`${o?.query?.brand}-1`)], meta: { page: 1, limit: 12, total: 1 } };
    });
    mounted = render(tree());
    await flush(20);
    expect(rails(mounted.container)).toEqual(['fuwa3e', 'bhnong', 'p-lang', 'pineboo', 'hector']);
    expect(mounted.container.querySelectorAll('[data-testid="home-block-error"]')).toHaveLength(1);
  });
});
