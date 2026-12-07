// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BundleDTO, BundleItemDTO, ProductBundles } from '@tubutree/app-core/api/bundle';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { ApiError } from '@/lib/client-api';
import { addGuestLine, GUEST_CART_MAX_LINES, readGuestCart } from '@/lib/guest-cart/store';

const mocks = vi.hoisted(() => ({ addAll: vi.fn(), push: vi.fn(), phase: 'authenticated' as string, get: vi.fn() }));

vi.mock('@/lib/shop-combo', () => ({ addAllToCart: mocks.addAll }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => '/san-pham/sp-anchor' }));

import { PdpBundles } from './pdp-bundles';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

const FUTURE = new Date(Date.now() + 86_400_000).toISOString();
const PAST = new Date(Date.now() - 1_000).toISOString();

const card = (id: string, o: Partial<ProductCard> = {}): ProductCard => ({
  id, slug: `sp-${id}`, brand: 'Tubu', name: `Sản phẩm ${id}`, thumbnail: null, basePrice: 100_000, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}`, ...o,
});
const item = (id: string, o: Partial<BundleItemDTO> = {}): BundleItemDTO => ({
  productId: id, variationId: `v-${id}`, maxQty: 1, addonPrice: null, inStock: true, product: card(id), ...o,
});
const combo = (id: string, items: BundleItemDTO[], o: Partial<BundleDTO> = {}): BundleDTO => ({
  id, kind: 'BUNDLE_PCT', title: `Combo ${id}`, pct: 10, endAt: FUTURE, anchorProductId: null, items, ...o,
});
const addon = (id: string, items: BundleItemDTO[], o: Partial<BundleDTO> = {}): BundleDTO => ({
  id, kind: 'ADDON', title: `Kèm ${id}`, pct: null, endAt: FUTURE, anchorProductId: 'anchor', items, ...o,
});

let mounted: Rendered[] = [];
const mount = async (initial: ProductBundles | undefined, name: string | null = 'Xà phòng sả') => {
  const r = render(<PdpBundles slug="sp-anchor" productName={name ?? undefined} initialBundles={initial} />);
  mounted.push(r);
  await flush();
  return r.container;
};
const buttonText = (c: HTMLElement, text: RegExp | string) =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('button')).find((b) => (typeof text === 'string' ? b.textContent === text : text.test(b.textContent ?? '')));
const rows = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLInputElement>('[data-testid="addon-row"] input[type="checkbox"]'));

const ONE_COMBO = [combo('c1', [item('a'), item('b')])];
const TWO_ADDONS = [addon('a1', [item('x', { addonPrice: 60_000 }), item('y', { addonPrice: 70_000 })])];

beforeEach(() => {
  mocks.addAll.mockReset().mockResolvedValue({});
  mocks.push.mockReset();
  mocks.get.mockReset().mockRejectedValue(new Error('offline'));
  mocks.phase = 'authenticated';
  localStorage.clear();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('PdpBundles (web): ẩn hẳn khi không có gì để mời', () => {
  it('server trả rỗng: không render gì, không gọi lại API', async () => {
    const c = await mount({ combos: [], addons: [] });
    expect(c.innerHTML).toBe('');
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('server lỗi (không có dữ liệu đầu) và trình duyệt cũng lỗi: ẩn, không báo lỗi', async () => {
    const c = await mount(undefined);
    expect(mocks.get).toHaveBeenCalledWith('/products/sp-anchor/bundles', { anonymous: true });
    expect(c.innerHTML).toBe('');
  });

  it('server lỗi nhưng trình duyệt tải được: hiện khối', async () => {
    mocks.get.mockResolvedValue({ combos: ONE_COMBO, addons: [] });
    const c = await mount(undefined);
    expect(c.querySelector('[data-testid="pdp-combos"]')).not.toBeNull();
  });

  it('bộ đã quá hạn theo giờ máy chủ: ẩn cả combo lẫn mua kèm', async () => {
    const c = await mount({ combos: [combo('c1', [item('a'), item('b')], { endAt: PAST })], addons: [addon('a1', [item('x', { addonPrice: 10_000 })], { endAt: PAST })] });
    expect(c.innerHTML).toBe('');
  });
});

describe('PdpBundles (web): dữ liệu server của trang ISR có thể cũ tới 5 phút', () => {
  const mountAt = async (fetchedAt: number | undefined) => {
    const r = render(<PdpBundles slug="sp-anchor" initialBundles={{ combos: ONE_COMBO, addons: [] }} initialFetchedAt={fetchedAt} />);
    mounted.push(r);
    const first = r.container.querySelector('[data-testid="pdp-combos"]') !== null;
    await flush();
    return { first, c: r.container };
  };

  it('dữ liệu server đã quá 30 giây: hiện ngay, rồi tải lại; bộ vừa tắt KHÔNG bị gỡ giữa trang (đẩy phần dưới) mà ghi "Đã kết thúc", mờ và không bấm được', async () => {
    mocks.get.mockResolvedValue({ combos: [], addons: [] });
    const { first, c } = await mountAt(Date.now() - 5 * 60_000);
    expect(first).toBe(true);
    expect(mocks.get).toHaveBeenCalledWith('/products/sp-anchor/bundles', { anonymous: true });
    const section = c.querySelector('[data-testid="pdp-combos"]')!;
    expect(section.querySelector('h2')!.textContent).toBe('Combo ưu đãi · Đã kết thúc');
    const body = section.querySelector('[data-testid="bundle-ended"]')!;
    expect(body.hasAttribute('inert')).toBe(true);
    expect(body.getAttribute('aria-hidden')).toBe('true');
    click(buttonText(c, /Thêm cả combo/)!);
    await flush();
    expect(mocks.addAll).not.toHaveBeenCalled();
  });

  it('dữ liệu server còn mới: không tải lại', async () => {
    const { c } = await mountAt(Date.now() - 1_000);
    expect(mocks.get).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="pdp-combos"]')).not.toBeNull();
  });
});

describe('PdpBundles (web): HTML dựng sẵn (ISR) và lần hydrate đầu phải khớp, dù trang đã cũ hay đồng hồ máy lệch', () => {
  const NOW = new Date('2026-11-01T20:00:00Z').getTime();
  const END = new Date(NOW + 2 * 3_600_000).toISOString();
  const bundles = (): ProductBundles => ({ combos: [combo('c1', [item('a'), item('b')], { endAt: END })], addons: [addon('a1', [item('x', { addonPrice: 60_000 })], { endAt: END })] });
  const ui = (client: QueryClient) => (
    <QueryClientProvider client={client}>
      <PdpBundles slug="sp-anchor" productName="Xà phòng sả" initialBundles={bundles()} initialFetchedAt={NOW} />
    </QueryClientProvider>
  );

  afterEach(() => vi.useRealTimers());

  async function hydrateAt(visitTime: number) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const html = renderToString(ui(new QueryClient()));
    expect(html).toContain('Combo ưu đãi');
    expect(html).toContain('Mua kèm giá tốt');
    vi.setSystemTime(visitTime);
    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    const errors: unknown[] = [];
    const consoleError = vi.spyOn(console, 'error').mockImplementation((...a) => void errors.push(a));
    // Dữ liệu cũ hơn 30 giây nên trình duyệt tải lại ngay; nhánh này không có API thật nên hỏng và giữ dữ liệu cũ.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, ui(client), { onRecoverableError: (e) => void errors.push(e) });
    });
    consoleError.mockRestore();
    return {
      errors,
      final: container,
      cleanup: () => {
        act(() => root.unmount());
        container.remove();
      },
    };
  }

  /** Lần vẽ đầu của trình duyệt dùng cùng nhánh với máy chủ (chưa hydrate): chạy nó ở giờ khách mở trang phải ra đúng HTML đã dựng. */
  const firstPassAt = (visitTime: number) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const built = renderToString(ui(new QueryClient()));
    vi.setSystemTime(visitTime);
    const firstClientPass = renderToString(ui(new QueryClient()));
    return { built, firstClientPass };
  };

  it('bộ hết hạn sau lúc dựng HTML nhưng trước lúc khách mở trang (HTML cũ hàng giờ): lần vẽ đầu của trình duyệt giống HTML đã dựng, hydrate không lỗi', async () => {
    const { built, firstClientPass } = firstPassAt(NOW + 3 * 3_600_000);
    expect(built).toContain('Combo ưu đãi');
    expect(firstClientPass).toBe(built);
    const r = await hydrateAt(NOW + 3 * 3_600_000);
    expect(r.errors).toEqual([]);
    r.cleanup();
  });

  it('đồng hồ điện thoại lệch vài phút quanh giờ kết thúc: lần vẽ đầu vẫn giống HTML đã dựng', async () => {
    for (const skew of [-4 * 60_000, 4 * 60_000]) {
      const { built, firstClientPass } = firstPassAt(NOW + 2 * 3_600_000 + skew);
      expect(firstClientPass).toBe(built);
    }
    const r = await hydrateAt(NOW + 2 * 3_600_000 + 4 * 60_000);
    expect(r.errors).toEqual([]);
    r.cleanup();
  });

  it('sau khi hydrate xong mới lọc theo giờ: bộ đã hết hạn không bị gỡ (khối giữ chỗ, ghi "Đã kết thúc")', async () => {
    const r = await hydrateAt(NOW + 3 * 3_600_000);
    await act(async () => {
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(r.final.querySelector('[data-testid="pdp-combos"] h2')!.textContent).toBe('Combo ưu đãi · Đã kết thúc');
    expect(r.final.querySelector('[data-testid="pdp-addons"] h2')!.textContent).toBe('Mua kèm giá tốt · Đã kết thúc');
    expect(r.final.querySelectorAll('[data-testid="bundle-ended"]').length).toBe(2);
    r.cleanup();
  });
});

describe('PdpBundles (web): khối đã hiện thì không gỡ giữa trang', () => {
  it('chỉ phía Mua kèm hết bộ: Combo vẫn bình thường, Mua kèm giữ chỗ và khoá nút', async () => {
    mocks.get.mockResolvedValue({ combos: ONE_COMBO, addons: [] });
    const r = render(<PdpBundles slug="sp-anchor" productName="Xà phòng sả" initialBundles={{ combos: ONE_COMBO, addons: TWO_ADDONS }} initialFetchedAt={Date.now() - 5 * 60_000} />);
    mounted.push(r);
    await flush();
    const c = r.container;
    expect(c.querySelector('[data-testid="pdp-combos"] h2')!.textContent).toBe('Combo ưu đãi');
    expect(c.querySelector('[data-testid="pdp-combos"] [data-testid="bundle-ended"]')).toBeNull();
    expect(c.querySelector('[data-testid="pdp-addons"] h2')!.textContent).toBe('Mua kèm giá tốt · Đã kết thúc');
    expect(rows(c).length).toBe(2);
    expect(buttonText(c, 'Chọn món muốn mua kèm')!.disabled).toBe(true);
  });

  describe('hết hàng không phải kết thúc: "Tạm hết hàng", vẫn ở nguyên chỗ', () => {
    const mountStale = async (refetched: ProductBundles) => {
      mocks.get.mockResolvedValue(refetched);
      const r = render(<PdpBundles slug="sp-anchor" productName="Xà phòng sả" initialBundles={{ combos: ONE_COMBO, addons: TWO_ADDONS }} initialFetchedAt={Date.now() - 5 * 60_000} />);
      mounted.push(r);
      await flush();
      return r.container;
    };

    it('bộ Mua kèm còn hạn nhưng mọi món vừa hết hàng: tiêu đề "Tạm hết hàng", khối mờ, không bấm được, nút khoá', async () => {
      const soldOut = [addon('a1', [item('x', { addonPrice: 60_000, inStock: false }), item('y', { addonPrice: 70_000, inStock: false })])];
      const c = await mountStale({ combos: ONE_COMBO, addons: soldOut });
      expect(c.querySelector('[data-testid="pdp-addons"] h2')!.textContent).toBe('Mua kèm giá tốt · Tạm hết hàng');
      expect(c.querySelector('[data-testid="pdp-addons"] [data-testid="bundle-ended"]')!.hasAttribute('inert')).toBe(true);
      expect(rows(c).length).toBe(2);
      expect(buttonText(c, 'Chọn món muốn mua kèm')!.disabled).toBe(true);
      expect(c.querySelector('[data-testid="pdp-combos"] h2')!.textContent).toBe('Combo ưu đãi');
    });

    it('sản phẩm chính vừa hết hàng (API báo addonsSoldOut, addons rỗng): cũng "Tạm hết hàng"', async () => {
      const c = await mountStale({ combos: ONE_COMBO, addons: [], addonsSoldOut: true });
      expect(c.querySelector('[data-testid="pdp-addons"] h2')!.textContent).toBe('Mua kèm giá tốt · Tạm hết hàng');
      expect(rows(c).length).toBe(2);
    });

    it('bộ đang hiện (a1) bị tắt trong khi bộ khác (b1) còn chạy nhưng mọi món hết hàng: vẫn "Đã kết thúc", không bị kéo thành "Tạm hết hàng"', async () => {
      const otherSoldOut = [addon('b1', [item('z', { addonPrice: 60_000, inStock: false })])];
      const c = await mountStale({ combos: ONE_COMBO, addons: otherSoldOut });
      expect(c.querySelector('[data-testid="pdp-addons"] h2')!.textContent).toBe('Mua kèm giá tốt · Đã kết thúc');
      expect(rows(c).length).toBe(2);
    });

    it('bộ quá hạn thì vẫn "Đã kết thúc" (không lẫn với hết hàng)', async () => {
      const expired = [addon('a1', [item('x', { addonPrice: 60_000 })], { endAt: PAST })];
      const c = await mountStale({ combos: ONE_COMBO, addons: expired });
      expect(c.querySelector('[data-testid="pdp-addons"] h2')!.textContent).toBe('Mua kèm giá tốt · Đã kết thúc');
    });
  });

  it('bộ mới về sau khi một bộ đã hết: khối hiện lại bình thường', async () => {
    mocks.get.mockResolvedValue({ combos: [], addons: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(container);
    act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <PdpBundles slug="sp-anchor" initialBundles={{ combos: ONE_COMBO, addons: [] }} initialFetchedAt={Date.now() - 5 * 60_000} />
        </QueryClientProvider>,
      );
    });
    await flush();
    expect(container.querySelector('[data-testid="pdp-combos"] h2')!.textContent).toBe('Combo ưu đãi · Đã kết thúc');
    await act(async () => {
      client.setQueryData(['bundles', 'product', 'sp-anchor'], { combos: [combo('c2', [item('m'), item('n')])], addons: [] });
    });
    await flush();
    expect(container.querySelector('[data-testid="pdp-combos"] h2')!.textContent).toBe('Combo ưu đãi');
    expect(container.querySelector('[data-testid="bundle-ended"]')).toBeNull();
    expect(container.textContent).toContain('Combo c2');
    act(() => root.unmount());
    container.remove();
  });
});

describe('PdpBundles (web): Combo ưu đãi', () => {
  it('vẽ thẻ combo nằm trong khối bọc của PDP, tiêu đề mục là h2', async () => {
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    expect(c.querySelector('[data-testid="pdp-bundle-slots"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="pdp-combos"] h2')!.textContent).toBe('Combo ưu đãi');
    expect(c.querySelector('[data-testid="pdp-combos"]')!.textContent).toContain('Combo c1');
    expect(c.querySelector('[data-testid="pdp-addons"]')).toBeNull();
  });

  it('"Thêm cả combo": một lệnh với mỗi món một đơn vị, báo thành công trong vùng role=status', async () => {
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    click(buttonText(c, /Thêm cả combo/)!);
    await flush();
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    expect(mocks.addAll).toHaveBeenCalledWith([{ variationId: 'v-a', quantity: 1 }, { variationId: 'v-b', quantity: 1 }]);
    expect(c.querySelector('[data-testid="pdp-combos"] [role="status"]')!.textContent).toBe('Đã thêm cả combo vào giỏ');
  });

  it('khách chưa đăng nhập: chuyển sang đăng nhập kèm đường quay lại, không gọi giỏ', async () => {
    mocks.phase = 'guest';
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    click(buttonText(c, /Thêm cả combo/)!);
    await flush();
    expect(mocks.addAll).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith(expect.stringContaining('/dang-nhap'));
    expect(String(mocks.push.mock.calls[0]![0])).toContain(encodeURIComponent('/san-pham/sp-anchor'));
    expect(readGuestCart()).toHaveLength(0);
  });

  it('khách chưa đăng nhập, cờ giỏ khách bật: cả combo vào giỏ trình duyệt bằng một lần ghi, không sang đăng nhập, không gọi giỏ máy chủ', async () => {
    mocks.phase = 'guest';
    mocks.get.mockResolvedValue({ webGuestCartEnabled: true });
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    click(buttonText(c, /Thêm cả combo/)!);
    await flush();
    expect(mocks.addAll).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(readGuestCart().map(({ variationId, slug, quantity }) => ({ variationId, slug, quantity }))).toEqual([
      { variationId: 'v-a', slug: 'sp-a', quantity: 1 },
      { variationId: 'v-b', slug: 'sp-b', quantity: 1 },
    ]);
    expect(c.querySelector('[data-testid="pdp-combos"] [role="status"]')!.textContent).toBe('Đã thêm cả combo vào giỏ');
  });

  it('khách chưa đăng nhập, cờ giỏ khách bật: chạm đúp "Thêm cả combo" chỉ cộng một lần', async () => {
    mocks.phase = 'guest';
    mocks.get.mockResolvedValue({ webGuestCartEnabled: true });
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    const add = buttonText(c, /Thêm cả combo/)!;
    click(add);
    click(add);
    await flush();
    expect(readGuestCart().map((l) => l.quantity)).toEqual([1, 1]);
  });

  it('khách chưa đăng nhập, cờ giỏ khách bật, giỏ khách đã đủ 30 dòng: báo giỏ đầy, không ghi gì, không sang đăng nhập', async () => {
    mocks.phase = 'guest';
    mocks.get.mockResolvedValue({ webGuestCartEnabled: true });
    for (let i = 0; i < GUEST_CART_MAX_LINES; i += 1) addGuestLine({ variationId: `full-${i}`, slug: `full-${i}`, quantity: 1 });
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    click(buttonText(c, /Thêm cả combo/)!);
    await flush();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(readGuestCart()).toHaveLength(GUEST_CART_MAX_LINES);
    expect(c.querySelector('[data-testid="pdp-combos"] [role="status"]')!.textContent).toBe(fillWebCopy('guestCart.full', { n: GUEST_CART_MAX_LINES }));
  });

  it('w81-01: khách chạm "Thêm cả combo" lúc cấu hình chưa về: nút báo đang bận trong lúc chờ (tối đa 1,5 giây), xong thì hết bận', async () => {
    mocks.phase = 'guest';
    let release!: (v: unknown) => void;
    mocks.get.mockImplementation(() => new Promise((r) => (release = r)));
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    const add = buttonText(c, /Thêm cả combo/)!;
    click(add);
    await flush();
    expect(buttonText(c, /Thêm cả combo/)!.getAttribute('aria-busy')).toBe('true');
    expect(mocks.push).not.toHaveBeenCalled();
    release({ webGuestCartEnabled: true });
    await flush();
    expect(buttonText(c, /Thêm cả combo/)!.getAttribute('aria-busy')).toBeNull();
    expect(readGuestCart()).toHaveLength(2);
  });

  it.each(['loading', 'unavailable'])('w81-01: pha %s, máy không có cờ phiên (không có phiên để khôi phục): đi lối khách, không gọi giỏ máy chủ (không 401)', async (phase) => {
    mocks.phase = phase;
    mocks.get.mockResolvedValue({ webGuestCartEnabled: true });
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    click(buttonText(c, /Thêm cả combo/)!);
    await flush();
    expect(mocks.addAll).not.toHaveBeenCalled();
    expect(readGuestCart()).toHaveLength(2);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it.each(['loading', 'unavailable'])('w81-01: pha %s, máy còn cờ phiên (phiên đang khôi phục): gọi giỏ máy chủ như đã đăng nhập, không sang đăng nhập, không ghi giỏ khách', async (phase) => {
    mocks.phase = phase;
    localStorage.setItem('tubu_web_session', '1');
    mocks.get.mockResolvedValue({ webGuestCartEnabled: true });
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    click(buttonText(c, /Thêm cả combo/)!);
    await flush();
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    expect(readGuestCart()).toHaveLength(0);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('lỗi nghiệp vụ 4xx đọc thẳng lời máy chủ; lỗi khác dùng câu cố định (giỏ không đổi)', async () => {
    mocks.addAll.mockRejectedValueOnce(new ApiError('Sản phẩm Sản phẩm b đã hết hàng', 409));
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    click(buttonText(c, /Thêm cả combo/)!);
    await flush();
    expect(c.querySelector('[role="status"]')!.textContent).toBe('Sản phẩm Sản phẩm b đã hết hàng');
    mocks.addAll.mockRejectedValueOnce(new Error('mạng'));
    click(buttonText(c, /Thêm cả combo/)!);
    await flush();
    expect(c.querySelector('[role="status"]')!.textContent).toContain('giỏ vẫn như cũ');
  });

  describe('"Tiết kiệm" là số giỏ trừ thật khi máy chủ kẹp trần bộ nhân viên (thô 150.000đ, giỏ trừ 100.000đ)', () => {
    const trio = (saving?: number) => combo('c1', ['a', 'b', 'c'].map((k) => item(k, { product: card(k, { basePrice: 500_000 }) })), { saving });
    const cardText = async (saving?: number) => (await mount({ combos: [trio(saving)], addons: [] })).querySelector('[data-testid="pdp-combos"]')!.textContent ?? '';

    it('DTO có saving 100.000đ: thẻ ghi Tiết kiệm 100.000đ và giá cả bộ 1.400.000đ, không ghi 150.000đ, không ghi giá trong bộ từng món (450.000đ)', async () => {
      const text = await cardText(100_000);
      expect(text).toContain('Tiết kiệm 100.000đ');
      expect(text).toContain('1.400.000đ');
      expect(text).not.toContain('150.000đ');
      expect(text).not.toContain('450.000đ');
    });

    it('bộ không bị kẹp (saving bằng phép %): vẫn ghi giá trong bộ từng món; API cũ thiếu saving: giữ phép tính ở máy khách', async () => {
      const exact = await cardText(150_000);
      expect(exact).toContain('Tiết kiệm 150.000đ');
      expect(exact).toContain('450.000đ');
      expect(await cardText(undefined)).toContain('Tiết kiệm 150.000đ');
    });

    it('bộ 2 món 500.000đ giảm 20% bị kẹp còn 100.000đ: tổng giá từng món vẫn khớp nhưng giỏ cắt theo dòng, nên KHÔNG ghi giá trong bộ từng món', async () => {
      const duo = combo('c2', ['a', 'b'].map((k) => item(k, { product: card(k, { basePrice: 500_000 }) })), { saving: 100_000, pct: 20 });
      const text = (await mount({ combos: [duo], addons: [] })).querySelector('[data-testid="pdp-combos"]')!.textContent ?? '';
      expect(text).toContain('Tiết kiệm 100.000đ');
      expect(text).not.toContain('450.000đ');
    });
  });

  it('chỉ hai combo đầu được hiện', async () => {
    const three = ['c1', 'c2', 'c3'].map((id) => combo(id, [item(`${id}a`), item(`${id}b`)]));
    const c = await mount({ combos: three, addons: [] });
    expect(c.querySelectorAll('[data-testid="pdp-combos"] h3').length).toBe(2);
  });
});

describe('PdpBundles (web): Mua kèm giá tốt', () => {
  it('vẽ dòng mua kèm với điều kiện, giá kèm và nhãn % giảm; nút khoá tới khi chọn', async () => {
    const c = await mount({ combos: [], addons: TWO_ADDONS });
    const section = c.querySelector('[data-testid="pdp-addons"]')!;
    expect(section.querySelector('h2')!.textContent).toBe('Mua kèm giá tốt');
    expect(section.textContent).toContain('Chỉ khi mua cùng Xà phòng sả');
    expect(rows(c).length).toBe(2);
    expect(section.textContent).toContain('-40%');
    expect(section.textContent).toContain('-30%');
    const button = buttonText(c, 'Chọn món muốn mua kèm')!;
    expect(button.disabled || button.getAttribute('aria-disabled') === 'true').toBe(true);
  });

  it('không có tên sản phẩm chính: bỏ dòng điều kiện', async () => {
    const c = await mount({ combos: [], addons: TWO_ADDONS }, null);
    expect(c.querySelector('[data-testid="pdp-addons"]')!.textContent).not.toContain('Chỉ khi mua cùng');
  });

  it('chọn món: nhãn nút theo số món, dòng "Tiết kiệm" theo tổng; bỏ chọn thì khoá lại', async () => {
    const c = await mount({ combos: [], addons: TWO_ADDONS });
    click(rows(c)[0]!);
    expect(buttonText(c, 'Thêm 1 món vào giỏ')).toBeDefined();
    expect(c.querySelector('[data-testid="addon-save"]')!.textContent).toBe('Tiết kiệm 40.000đ');
    click(rows(c)[1]!);
    expect(buttonText(c, 'Thêm 2 món vào giỏ')).toBeDefined();
    expect(c.querySelector('[data-testid="addon-save"]')!.textContent).toBe('Tiết kiệm 70.000đ');
    click(rows(c)[0]!);
    click(rows(c)[1]!);
    expect(buttonText(c, 'Chọn món muốn mua kèm')).toBeDefined();
    // Dòng giữ chỗ: bỏ chọn hết thì chữ rỗng nhưng phần tử còn (nút bên dưới không nhảy 22px mỗi lần chọn).
    expect(c.querySelector('[data-testid="addon-save"]')!.textContent).toBe('');
  });

  it('chưa chọn món nào: dòng "Tiết kiệm" đã có sẵn trong DOM (giữ chỗ, đọc lên khi có chữ), nên chọn món không đẩy nút xuống', async () => {
    const c = await mount({ combos: [], addons: TWO_ADDONS });
    const save = c.querySelector('[data-testid="addon-save"]') as HTMLElement;
    expect(save).not.toBeNull();
    expect(save.textContent).toBe('');
    expect(save.getAttribute('aria-live')).toBe('polite');
    expect(save.className).toContain('min-h-4');
    click(rows(c)[0]!);
    expect(c.querySelector('[data-testid="addon-save"]')).toBe(save);
  });

  it('dòng giữ chỗ "Tiết kiệm" theo thang Mini ở điện thoại (chữ 13/20px như Text caption, chỗ giữ 20px), từ md giữ 12/16px', async () => {
    const c = await mount({ combos: [], addons: TWO_ADDONS });
    const classes = (c.querySelector('[data-testid="addon-save"]') as HTMLElement).className.split(/\s+/);
    expect(classes).toContain('max-md:text-[length:var(--type-caption-size)]');
    expect(classes).toContain('max-md:leading-[var(--type-caption-lh)]');
    expect(classes).toContain('min-h-5');
    expect(classes).toContain('md:min-h-4');
    expect(classes).not.toContain('min-h-4');
  });

  it('thêm: chỉ các món đã chọn (không kèm món chính), rồi bỏ chọn và nhãn nút báo đã thêm', async () => {
    const c = await mount({ combos: [], addons: TWO_ADDONS });
    click(rows(c)[1]!);
    click(buttonText(c, 'Thêm 1 món vào giỏ')!);
    await flush();
    expect(mocks.addAll).toHaveBeenCalledWith([{ variationId: 'v-y', quantity: 1 }]);
    expect(buttonText(c, 'Đã thêm vào giỏ')).toBeDefined();
    expect(rows(c).every((r) => !r.checked)).toBe(true);
    expect(c.querySelector('[data-testid="pdp-addons"] [role="status"]')!.textContent).toBe('Đã thêm vào giỏ');
  });

  it('thêm lỗi: giữ lựa chọn để thử lại và báo lỗi, nút không đổi nhãn "đã thêm"', async () => {
    mocks.addAll.mockRejectedValueOnce(new Error('mạng'));
    const c = await mount({ combos: [], addons: TWO_ADDONS });
    click(rows(c)[0]!);
    click(buttonText(c, 'Thêm 1 món vào giỏ')!);
    await flush();
    expect(rows(c)[0]!.checked).toBe(true);
    expect(buttonText(c, 'Đã thêm vào giỏ')).toBeUndefined();
    expect(c.querySelector('[data-testid="pdp-addons"] [role="status"]')!.textContent).toContain('Chưa thêm được món mua kèm');
  });

  it('khách chưa đăng nhập: chuyển sang đăng nhập, không gọi giỏ', async () => {
    mocks.phase = 'guest';
    const c = await mount({ combos: [], addons: TWO_ADDONS });
    click(rows(c)[0]!);
    click(buttonText(c, 'Thêm 1 món vào giỏ')!);
    await flush();
    expect(mocks.addAll).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });

  it('khách chưa đăng nhập, cờ giỏ khách bật: món mua kèm đã chọn vào giỏ trình duyệt kèm slug, không sang đăng nhập', async () => {
    mocks.phase = 'guest';
    mocks.get.mockResolvedValue({ webGuestCartEnabled: true });
    const c = await mount({ combos: [], addons: TWO_ADDONS });
    click(rows(c)[0]!);
    click(buttonText(c, 'Thêm 1 món vào giỏ')!);
    await flush();
    expect(mocks.addAll).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(readGuestCart().map(({ variationId, slug, quantity }) => ({ variationId, slug, quantity }))).toEqual([{ variationId: 'v-x', slug: 'sp-x', quantity: 1 }]);
  });

  describe('"Chọn tất cả"', () => {
    const selectAll = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('[data-testid="addon-select-all"]');
    const addBtn = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('[data-testid="addon-add"]')!;

    it('có từ 2 dòng và chưa chọn đủ: nút nằm cạnh tiêu đề, tên đọc kèm tiêu đề khối; chọn thiếu một món vẫn còn nút', async () => {
      const c = await mount({ combos: [], addons: TWO_ADDONS });
      const all = selectAll(c)!;
      expect(all.textContent).toBe('Chọn tất cả');
      expect(all.getAttribute('aria-label')).toBe('Chọn tất cả — Mua kèm giá tốt');
      expect(all.closest('[data-testid="pdp-addons"]')!.querySelector('h2')!.parentElement).toBe(all.parentElement);
      click(rows(c)[0]!);
      expect(selectAll(c)).not.toBeNull();
    });

    it('bấm: tick hết, nhãn nút Thêm và dòng Tiết kiệm đổi theo, nút tự gỡ và tiêu điểm sang nút Thêm', async () => {
      const c = await mount({ combos: [], addons: TWO_ADDONS });
      click(selectAll(c));
      expect(rows(c).every((r) => r.checked)).toBe(true);
      expect(addBtn(c).textContent).toBe('Thêm 2 món vào giỏ');
      expect(c.querySelector('[data-testid="addon-save"]')!.textContent).toBe('Tiết kiệm 70.000đ');
      expect(selectAll(c)).toBeNull();
      expect(document.activeElement).toBe(addBtn(c));
    });

    it('chọn đủ từng dòng bằng tay thì nút cũng gỡ nhưng tiêu điểm không bị cướp khỏi dòng đang bấm', async () => {
      const c = await mount({ combos: [], addons: TWO_ADDONS });
      click(rows(c)[0]!);
      click(rows(c)[1]!);
      expect(selectAll(c)).toBeNull();
      expect(document.activeElement).not.toBe(addBtn(c));
    });

    it('sau "Chọn tất cả" bấm Thêm gửi đủ mọi dòng một lệnh', async () => {
      const c = await mount({ combos: [], addons: TWO_ADDONS });
      click(selectAll(c));
      click(addBtn(c));
      await flush();
      expect(mocks.addAll).toHaveBeenCalledTimes(1);
      expect(mocks.addAll).toHaveBeenCalledWith([{ variationId: 'v-x', quantity: 1 }, { variationId: 'v-y', quantity: 1 }]);
    });

    it('bấm ngay lúc "Đã thêm vào giỏ": nhãn nút về "Thêm 2 món vào giỏ" để tiêu điểm nói đúng việc sắp làm', async () => {
      const c = await mount({ combos: [], addons: TWO_ADDONS });
      click(rows(c)[1]!);
      click(addBtn(c));
      await flush();
      expect(addBtn(c).textContent).toBe('Đã thêm vào giỏ');
      click(selectAll(c));
      expect(addBtn(c).textContent).toBe('Thêm 2 món vào giỏ');
      expect(document.activeElement).toBe(addBtn(c));
    });

    it('chỉ một dòng: không có nút', async () => {
      const c = await mount({ combos: [], addons: [addon('a1', [item('x', { addonPrice: 60_000 })])] });
      expect(rows(c).length).toBe(1);
      expect(selectAll(c)).toBeNull();
    });

    it('khối đã kết thúc: không có nút và tiêu đề không còn chỗ cho nó', async () => {
      mocks.get.mockResolvedValue({ combos: ONE_COMBO, addons: [] });
      const r = render(<PdpBundles slug="sp-anchor" productName="Xà phòng sả" initialBundles={{ combos: ONE_COMBO, addons: TWO_ADDONS }} initialFetchedAt={Date.now() - 5 * 60_000} />);
      mounted.push(r);
      await flush();
      expect(r.container.querySelector('[data-testid="pdp-addons"] h2')!.textContent).toBe('Mua kèm giá tốt · Đã kết thúc');
      expect(rows(r.container).length).toBe(2);
      expect(selectAll(r.container)).toBeNull();
    });
  });

  it('bấm nút Thêm đúng lúc "Đã thêm vào giỏ" (đã bỏ chọn hết): không gửi lệnh thứ hai', async () => {
    const c = await mount({ combos: [], addons: TWO_ADDONS });
    click(rows(c)[1]!);
    click(c.querySelector('[data-testid="addon-add"]'));
    await flush();
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    const add = c.querySelector<HTMLButtonElement>('[data-testid="addon-add"]')!;
    expect(add.textContent).toBe('Đã thêm vào giỏ');
    expect(add.disabled).toBe(false);
    click(add);
    await flush();
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
  });

  it('một sản phẩm nằm ở hai bộ: một dòng, lấy giá kèm thấp nhất', async () => {
    const c = await mount({
      combos: [],
      addons: [addon('a1', [item('x', { addonPrice: 70_000 })]), addon('a2', [item('x', { addonPrice: 50_000 })])],
    });
    expect(rows(c).length).toBe(1);
    expect(c.querySelector('[data-testid="pdp-addons"]')!.textContent).toContain('-50%');
  });

  it('tiết kiệm dưới 0,5%: dòng vẫn có nhưng không có nhãn %, tên đọc không ghi "giảm"', async () => {
    const c = await mount({ combos: [], addons: [addon('a1', [item('x', { addonPrice: 99_950 })])] });
    expect(rows(c)).toHaveLength(1);
    expect(c.querySelector('[data-testid="pdp-addons"]')!.textContent).not.toMatch(/-\d+%/);
    expect(rows(c)[0]!.getAttribute('aria-label')).toBe('Chọn mua kèm Sản phẩm x, 99.950đ');
  });

  it('dòng mua kèm có tên đọc được và vùng chạm 44px; không nút/ô thiếu tên', async () => {
    const c = await mount({ combos: ONE_COMBO, addons: TWO_ADDONS });
    expect(rows(c)[0]!.getAttribute('aria-label')).toBe('Chọn mua kèm Sản phẩm x, 60.000đ, giảm 40%');
    expect(smallTouchTargets(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
  });
});

describe('PdpBundles (web): khoá chạm đúp "Thêm cả combo" và "Thêm n món" bằng ref của useBundleAdd', () => {
  const pending = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };
  const comboButtons = (c: HTMLElement) =>
    Array.from(c.querySelectorAll<HTMLButtonElement>('button')).filter((b) => /^Thêm cả combo/.test(b.textContent ?? ''));
  // Hai cú bấm trong CÙNG một act: React chưa vẽ lại giữa chúng nên `busyId` (state) vẫn trống ở cả hai.
  const twice = (a: HTMLElement, b: HTMLElement = a) =>
    act(() => {
      a.click();
      b.click();
    });

  it('chạm đúp "Thêm cả combo" trong cùng một khung hình: chỉ một lệnh lô', async () => {
    const call = pending<object>();
    mocks.addAll.mockReturnValue(call.promise);
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    twice(comboButtons(c)[0]!);
    await flush(2);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    await act(async () => call.resolve({}));
    await flush();
  });

  it('chạm hai combo khác nhau liền nhau: mỗi lúc chỉ một lệnh bay, combo chạm sau bị bỏ', async () => {
    const call = pending<object>();
    mocks.addAll.mockReturnValue(call.promise);
    const c = await mount({ combos: [combo('c1', [item('a'), item('b')]), combo('c2', [item('c'), item('d')])], addons: [] });
    const [first, second] = comboButtons(c);
    twice(first!, second!);
    await flush(2);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    expect(mocks.addAll).toHaveBeenCalledWith([{ variationId: 'v-a', quantity: 1 }, { variationId: 'v-b', quantity: 1 }]);
    await act(async () => call.resolve({}));
    await flush();
  });

  it('lệnh combo lỗi thì nhả khoá: chạm lại gửi được lần hai, thành công thì nhả tiếp', async () => {
    mocks.addAll.mockRejectedValueOnce(new Error('x')).mockResolvedValue({});
    const c = await mount({ combos: ONE_COMBO, addons: [] });
    click(comboButtons(c)[0]!);
    await flush();
    expect(c.querySelector('[data-testid="pdp-combos"] [role="status"]')!.textContent).toContain('giỏ vẫn như cũ');
    click(comboButtons(c)[0]!);
    await flush();
    expect(c.querySelector('[data-testid="pdp-combos"] [role="status"]')!.textContent).toBe('Đã thêm cả combo vào giỏ');
    click(comboButtons(c)[0]!);
    await flush();
    expect(mocks.addAll).toHaveBeenCalledTimes(3);
  });

  it('chạm đúp "Thêm n món vào giỏ" của Mua kèm trong cùng một khung hình: chỉ một lệnh lô', async () => {
    const call = pending<object>();
    mocks.addAll.mockReturnValue(call.promise);
    const c = await mount({ combos: [], addons: [addon('a1', [item('x', { addonPrice: 40_000 })])] });
    click(rows(c)[0]!);
    twice(c.querySelector<HTMLElement>('[data-testid="addon-add"]')!);
    await flush(2);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    expect(mocks.addAll).toHaveBeenCalledWith([{ variationId: 'v-x', quantity: 1 }]);
    await act(async () => call.resolve({}));
    await flush();
  });

  it('Mua kèm đang bay: chạm "Thêm cả combo" cùng lúc bị bỏ, vì cả khối dùng chung một khoá', async () => {
    const call = pending<object>();
    mocks.addAll.mockReturnValue(call.promise);
    const c = await mount({
      combos: [combo('c1', [item('a'), item('b')])],
      addons: [addon('a1', [item('x', { addonPrice: 40_000 })])],
    });
    click(rows(c)[0]!);
    twice(c.querySelector<HTMLElement>('[data-testid="addon-add"]')!, comboButtons(c)[0]!);
    await flush(2);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    expect(mocks.addAll).toHaveBeenCalledWith([{ variationId: 'v-x', quantity: 1 }]);
    await act(async () => call.resolve({}));
    await flush();
  });
});

describe('PdpBundles (web): lệnh lô bị máy chủ từ chối vì trạng thái đã đổi (W98B)', () => {
  const setup = async (reload: Promise<void> | null) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(qc, 'invalidateQueries').mockImplementation(() => (reload ?? Promise.resolve()) as Promise<void>);
    const r = render(<PdpBundles slug="sp-anchor" initialBundles={{ combos: ONE_COMBO, addons: [] }} />, qc);
    mounted.push(r);
    await flush();
    const c = r.container;
    invalidate.mockClear();
    return { c, invalidate };
  };
  const keysOf = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((call) => JSON.stringify((call[0] as { queryKey: unknown }).queryKey));

  it.each([400, 404, 409])('HTTP %i: tải lại bộ combo/mua kèm của sản phẩm (đúng khoá), giữ khoá tới khi về (chạm lại không gọi API) rồi nhả', async (status) => {
    let release!: () => void;
    const reload = new Promise<void>((r) => (release = r));
    mocks.addAll.mockRejectedValue(new ApiError('Sản phẩm đã hết hàng', status));
    const { c, invalidate } = await setup(reload);
    click(buttonText(c, /Thêm cả combo/)!);
    await flush(6);
    expect(keysOf(invalidate)).toEqual([JSON.stringify(['bundles', 'product', 'sp-anchor'])]);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    click(buttonText(c, /Thêm cả combo/)!);
    await flush(4);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    await act(async () => release());
    await flush(6);
    mocks.addAll.mockResolvedValue({});
    click(buttonText(c, /Thêm cả combo/)!);
    await flush(6);
    expect(mocks.addAll).toHaveBeenCalledTimes(2);
  });

  it.each([401, 500, 503])('HTTP %i (lỗi tạm): không tải lại, nhả khoá ngay', async (status) => {
    mocks.addAll.mockRejectedValue(new ApiError('Máy chủ bận', status));
    const { c, invalidate } = await setup(new Promise<void>(() => undefined));
    click(buttonText(c, /Thêm cả combo/)!);
    await flush(6);
    expect(invalidate).not.toHaveBeenCalled();
    mocks.addAll.mockResolvedValue({});
    click(buttonText(c, /Thêm cả combo/)!);
    await flush(6);
    expect(mocks.addAll).toHaveBeenCalledTimes(2);
  });
});
