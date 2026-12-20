// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';

const mocks = vi.hoisted(() => ({ get: vi.fn(), push: vi.fn(), phase: 'guest', desktop: false, wide: false, now: 0 }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase, useAuthRestoring: () => false }));
vi.mock('@/lib/use-flash-sales', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/use-flash-sales')>()), useActiveFlashSales: () => [] }));
vi.mock('@tubutree/app-core/server-clock', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), serverNow: () => mocks.now }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));

import { homeCopy } from '@tubutree/app-core/home-copy';
import { SUGGEST_HOME_CAP } from '@tubutree/app-core/home-suggest';
import { resetPickSlugsLock } from '@tubutree/app-core/home-personal';
import { SuggestFeed } from './suggest-feed';

const TITLE = 'Gợi ý cho bạn';
const card = (n: number) => ({
  id: `p${n}`, slug: `sp-${n}`, brand: 'Tubu', name: `Sản phẩm ${n}`, thumbnail: null, basePrice: 100000, salePrice: null, isFeatured: false, inStock: true,
});
const cards = (from: number, n: number) => Array.from({ length: n }, (_, i) => card(from + i));
const page = (data: unknown[], extra: Record<string, number> = {}) => ({ data, meta: { page: 1, limit: 20, total: data.length, ...extra } });

let mounted: Rendered | null = null;
const mount = async (props: Partial<React.ComponentProps<typeof SuggestFeed>> = {}) => {
  mounted = render(
    <QueryClientProvider client={newTestClient()}>
      <SuggestFeed exclude={new Set()} kind="new" {...props} />
    </QueryClientProvider>,
  );
  await flush(8);
  return mounted.container;
};
const productCalls = () => mocks.get.mock.calls.filter(([path]) => path === '/products');
const tiles = (c: HTMLElement) => Array.from(c.querySelectorAll('a.tubu-tile-link'));
const button = (c: HTMLElement, text: string) => Array.from(c.querySelectorAll('button')).find((b) => b.textContent === text) ?? null;
beforeEach(() => {
  resetPickSlugsLock();
  mocks.phase = 'guest';
  mocks.desktop = false;
  mocks.wide = false;
  // 08:00 ngày 01/11/2026 giờ Việt Nam.
  mocks.now = Date.parse('2026-11-01T01:00:00.000Z');
  mocks.get.mockReset().mockImplementation(async (path: string) => (path === '/products' ? page(cards(1, 4)) : []));
  mocks.push.mockReset();
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width: 1024px') ? mocks.desktop : query.includes('min-width: 768px') ? mocks.desktop || mocks.wide : false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    onchange: null,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('SuggestFeed (web): "Gợi ý cho bạn", một lưới cuối Trang chủ (W47)', () => {
  it('tiêu đề "Gợi ý cho bạn" bằng SectionHeader, không hàng chip, không mục theo thương hiệu; mọi lời gọi gửi seed là ngày Việt Nam; hai lần mở cùng ngày gửi cùng seed', async () => {
    const c = await mount();
    expect(c.querySelector('h2')?.textContent).toBe(TITLE);
    expect(c.querySelector('[data-testid="section-header"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="home-suggest"]')).not.toBeNull();
    expect(c.querySelector('[role="region"][aria-label*="Lọc gợi ý"]')).toBeNull();
    expect(c.querySelector('[data-testid="home-brand-section"]')).toBeNull();
    expect(productCalls()[0]).toEqual(['/products', { query: { page: 1, limit: 20, seed: '20261101' } }]);
    mounted!.unmount();
    mocks.get.mockClear();
    await mount();
    expect(productCalls()[0]![1]).toEqual({ query: { page: 1, limit: 20, seed: '20261101' } });
  });

  it('dữ liệu dựng sẵn của máy chủ khớp hạt giống: có lưới ngay ở lần vẽ đầu, không gọi lại trang 1', async () => {
    mounted = render(
      <QueryClientProvider client={newTestClient()}>
        <SuggestFeed exclude={new Set()} kind="new" initial={page(cards(1, 4)) as never} seed="20261101" />
      </QueryClientProvider>,
    );
    expect(tiles(mounted.container)).toHaveLength(4);
    await flush(8);
    expect(productCalls()).toHaveLength(0);
  });

  it('hạt giống của máy chủ được giữ cho cả lần mở (HTML đầu và trang sau cùng một thứ tự), khác hạt giống ngày của máy khách', async () => {
    mounted = render(
      <QueryClientProvider client={newTestClient()}>
        <SuggestFeed exclude={new Set()} kind="new" initial={page(cards(1, 5), { total: 60 }) as never} seed="20261031" />
      </QueryClientProvider>,
    );
    await flush(8);
    expect(tiles(mounted.container)).toHaveLength(5);
    expect(productCalls().at(-1)![1]).toEqual({ query: { page: 2, limit: 20, seed: '20261031' } });
  });

  it('món có slug trong exclude (đã nằm ở kệ trên) không vẽ ở lưới', async () => {
    const c = await mount({ exclude: new Set(['sp-2']) });
    const names = tiles(c).map((t) => t.textContent);
    expect(names).toEqual(['Sản phẩm 1', 'Sản phẩm 3', 'Sản phẩm 4'].map((n) => expect.stringContaining(n)));
  });

  it('dừng cứng ở SUGGEST_HOME_CAP món dù API có 240: không cuộn vô tận, không tải trang sau, nút "Khám phá tất cả (240 sản phẩm)" dẫn tới trang sản phẩm', async () => {
    mocks.get.mockImplementation(async () => page(cards(1, 120), { limit: 120, total: 240 }));
    const c = await mount();
    expect(tiles(c)).toHaveLength(SUGGEST_HOME_CAP);
    expect(SUGGEST_HOME_CAP).toBeLessThanOrEqual(6);
    expect(c.textContent).not.toContain('Bạn đã xem hết gợi ý hôm nay');
    expect(button(c, 'Xem thêm')).toBeNull();
    click(button(c, 'Khám phá tất cả (240 sản phẩm)'));
    expect(mocks.push).toHaveBeenCalledWith('/san-pham');
    expect(productCalls()).toHaveLength(1);
  });

  it('máy tính cũng dừng ở SUGGEST_HOME_CAP món rồi nút cửa hàng dẫn tới trang sản phẩm (không tải tiếp)', async () => {
    mocks.desktop = true;
    mocks.get.mockImplementation(async () => page(cards(1, 60), { limit: 60, total: 240 }));
    const c = await mount();
    expect(tiles(c)).toHaveLength(SUGGEST_HOME_CAP);
    click(button(c, homeCopy.suggest.shopAll(240)));
    expect(mocks.push).toHaveBeenCalledWith('/san-pham');
    expect(productCalls()).toHaveLength(1);
  });

  it('còn trang sau và chưa tới trần (kệ trên đã lấy bớt): tự tải ngầm trang kế tới trần rồi dừng, không tải quá', async () => {
    mocks.get.mockImplementation(async (_path: string, opts?: { query?: { page?: number } }) =>
      opts?.query?.page === 2 ? { data: cards(6, 20), meta: { page: 2, limit: 20, total: 60 } } : page(cards(1, 5), { total: 60 }),
    );
    const c = await mount();
    await flush(8);
    expect(tiles(c)).toHaveLength(SUGGEST_HOME_CAP);
    expect(productCalls()).toHaveLength(2);
    click(button(c, homeCopy.suggest.shopAll(60)));
    expect(mocks.push).toHaveBeenCalledWith('/san-pham');
    expect(productCalls()).toHaveLength(2);
  });

  it('đã tải hết mà chưa tới trần: vẽ đúng số món có, vẫn có nút vào cửa hàng, không dòng "hết gợi ý"', async () => {
    const c = await mount();
    expect(tiles(c)).toHaveLength(4);
    expect(c.textContent).not.toContain('Bạn đã xem hết gợi ý hôm nay');
    click(button(c, homeCopy.suggest.shopAll(4)));
    expect(mocks.push).toHaveBeenCalledWith('/san-pham');
  });

  it('khách đã đăng nhập: gợi ý cá nhân kèm seed đứng đầu lưới', async () => {
    mocks.phase = 'authenticated';
    mocks.get.mockImplementation(async (path: string) => (path === '/products/for-you' ? [card(99)] : path === '/products' ? page(cards(1, 4)) : []));
    const c = await mount();
    expect(mocks.get).toHaveBeenCalledWith('/products/for-you', { query: { seed: '20261101' } });
    expect(tiles(c)[0]!.textContent).toContain('Sản phẩm 99');
  });

  it('khách vãng lai: không gọi gợi ý cá nhân', async () => {
    await mount();
    expect(mocks.get).not.toHaveBeenCalledWith('/products/for-you', expect.anything());
  });

  it('trang 1 toàn món đã nằm ở kệ trên nhưng còn trang sau: tải tiếp và hiện món của trang 2, không ẩn khối', async () => {
    mocks.get.mockImplementation(async (_path: string, opts?: { query?: { page?: number } }) =>
      opts?.query?.page === 2 ? { data: cards(21, 3), meta: { page: 2, limit: 20, total: 23 } } : page(cards(1, 20), { total: 23 }),
    );
    const c = await mount({ exclude: new Set(cards(1, 20).map((x) => x.slug)) });
    await flush(8);
    expect(tiles(c).map((t) => t.textContent)).toEqual(['Sản phẩm 21', 'Sản phẩm 22', 'Sản phẩm 23'].map((n) => expect.stringContaining(n)));
    expect(c.querySelector('h2')?.textContent).toBe(TITLE);
    expect(productCalls()).toHaveLength(2);
  });

  it('mọi trang đều là món đã nằm ở kệ trên và hết trang: ẩn khối sau khi tải hết', async () => {
    const c = await mount({ exclude: new Set(cards(1, 4).map((x) => x.slug)) });
    expect(c.textContent).toBe('');
  });

  it('đã tải xong, rỗng, không lỗi: ẩn cả khối, không để tiêu đề trên khoảng trống', async () => {
    mocks.get.mockImplementation(async () => page([]));
    const c = await mount();
    expect(c.textContent).toBe('');
    expect(c.querySelector('h2')).toBeNull();
  });

  it('trang đầu rỗng do server dựng sẵn (catalog trống) cũng ẩn khối, không chờ tải', async () => {
    const c = await mount({ initial: page([]) as never, seed: '20261101' });
    expect(c.textContent).toBe('');
    expect(productCalls()).toHaveLength(0);
  });

  it('đang tải: giữ tiêu đề và khung chờ (trang không nhảy)', async () => {
    mocks.get.mockReturnValue(new Promise(() => undefined));
    const c = await mount();
    expect(c.querySelector('h2')?.textContent).toBe(TITLE);
    expect(c.querySelector('[data-testid="catalog-grid-skeleton"]')).not.toBeNull();
  });

  it('lỗi tải (không phải rỗng): hiện khối lỗi kèm "Thử lại", không mất khối im lặng', async () => {
    mocks.get.mockRejectedValue(new Error('x'));
    const c = await mount();
    expect(c.querySelector('[data-testid="home-block-error"]')).not.toBeNull();
    expect(c.querySelector('button[aria-label^="Thử lại"]')).not.toBeNull();
  });

  it('lỗi tải: đúng MỘT vùng và MỘT tiêu đề "Gợi ý cho bạn" (không trùng nhãn landmark)', async () => {
    mocks.get.mockRejectedValue(new Error('x'));
    const c = await mount();
    const labelled = [...c.querySelectorAll(`section[aria-label="${TITLE}"]`)];
    expect(labelled).toHaveLength(1);
    expect(c.querySelectorAll('h2')).toHaveLength(1);
    expect(c.querySelector('[data-testid="home-block-error"]')).toBe(labelled[0]);
  });

  describe('cờ home.personal_feed_enabled: gợi ý theo món vừa xem', () => {
    const viewTwo = () =>
      localStorage.setItem(
        'tubu_recently_viewed',
        JSON.stringify([
          { slug: 'moi', name: 'Mới', thumbnail: null, viewedAt: 2 },
          { slug: 'cu', name: 'Cũ', thumbnail: null, viewedAt: 1 },
        ]),
      );
    const answer = (personalOn: boolean) =>
      mocks.get.mockImplementation(async (path: string, opts?: { query?: { slugs?: string } }) => {
        // Dải Đã xem hỏi giá hiện hành theo slug: trả đúng các slug đó, không thì dải dọn lịch sử xem (món "đã gỡ").
        const slugs = opts?.query?.slugs;
        if (path === '/products' && slugs) return page(slugs.split(',').map((s) => ({ ...card(0), id: s, slug: s, name: s })));
        if (path === '/products') return page(cards(1, 4));
        if (path === '/config/public') return personalOn ? { homePersonalFeedEnabled: true } : {};
        if (path === '/products/viewed-picks') return [card(77)];
        return [];
      });
    const picksCalls = () => mocks.get.mock.calls.filter(([path]) => path === '/products/viewed-picks');
    afterEach(() => localStorage.clear());

    it('cờ tắt: không gọi API gợi ý theo món xem, không có dải Đã xem gần đây', async () => {
      answer(false);
      viewTwo();
      const c = await mount();
      expect(picksCalls()).toHaveLength(0);
      expect(c.querySelector('[aria-label="Đã xem gần đây"]')).toBeNull();
    });

    it('cờ bật, khách mới: hỏi slug mới nhất trước, món gợi ý đứng đầu lưới, dải Đã xem gần đây đứng trên lưới', async () => {
      answer(true);
      viewTwo();
      const c = await mount();
      expect(picksCalls()[0]![1]).toMatchObject({ query: { slugs: 'moi,cu' } });
      expect(tiles(c.querySelector('[data-testid="home-suggest"]')!)[0]!.textContent).toContain('Sản phẩm 77');
      const rail = c.querySelector('[aria-label="Đã xem gần đây"]');
      expect(rail).not.toBeNull();
      expect(rail!.compareDocumentPosition(c.querySelector('[data-testid="home-suggest"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('chưa biết loại khách: chưa vẽ dải', async () => {
      answer(true);
      viewTwo();
      const c = await mount({ kind: 'unknown' });
      expect(c.querySelector('[aria-label="Đã xem gần đây"]')).toBeNull();
    });

    it('có dải Đã xem: món đã xem không lặp lại trong lưới ngay dưới', async () => {
      answer(true);
      localStorage.setItem('tubu_recently_viewed', JSON.stringify([{ slug: 'sp-2', name: 'Sản phẩm 2', thumbnail: null, viewedAt: 1 }]));
      const c = await mount();
      const grid = c.querySelector('[data-testid="home-suggest"]')!;
      expect(grid.textContent).toContain('Sản phẩm 1');
      expect(grid.textContent).not.toContain('Sản phẩm 2');
    });

    it('API gợi ý theo món xem lỗi: lưới vẫn hiện như thường', async () => {
      answer(true);
      const base = mocks.get.getMockImplementation()!;
      mocks.get.mockImplementation(async (path: string, opts?: unknown) => {
        if (path === '/products/viewed-picks') throw Object.assign(new Error('x'), { status: 404 });
        return base(path, opts);
      });
      viewTwo();
      const c = await mount();
      expect(tiles(c.querySelector('[data-testid="home-suggest"]')!)[0]!.textContent).toContain('Sản phẩm 1');
    });

    it('lưới đã hiện thì Back từ trang sản phẩm (xem thêm món) không xáo: vẫn hỏi đúng danh sách cũ', async () => {
      answer(true);
      viewTwo();
      await mount();
      mounted?.unmount();
      localStorage.setItem(
        'tubu_recently_viewed',
        JSON.stringify([{ slug: 'vua-xem', name: 'Vừa xem', thumbnail: null, viewedAt: 3 }, ...JSON.parse(localStorage.getItem('tubu_recently_viewed')!)]),
      );
      await mount();
      expect(picksCalls().map((c) => (c[1] as { query: { slugs: string } }).query.slugs)).toEqual(['moi,cu', 'moi,cu']);
    });

    it('cờ bật, khách cũ: vẫn ưu tiên món theo lịch sử xem nhưng không vẽ dải lần hai', async () => {
      answer(true);
      viewTwo();
      const c = await mount({ kind: 'returning' });
      expect(tiles(c)[0]!.textContent).toContain('Sản phẩm 77');
      expect(c.querySelector('[aria-label="Đã xem gần đây"]')).toBeNull();
    });
  });
});
