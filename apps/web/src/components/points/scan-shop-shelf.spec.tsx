// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  track: vi.fn(),
  push: vi.fn(),
  cfg: {} as Record<string, unknown>,
}));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
vi.mock('@/lib/guest-now', () => ({ isGuestNow: () => true }));
vi.mock('@/lib/guest-cart/flag', () => ({ guestCartFlagNow: async () => mocks.cfg.webGuestCartEnabled === true }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => mocks.cfg }));
vi.mock('@/lib/analytics', () => ({ trackWebEvent: mocks.track, trackingDisabled: () => false }));
vi.mock('@/lib/cart-feedback', () => ({ playCartFeedback: vi.fn() }));
vi.mock('@/lib/use-flash-sales', () => ({ useActiveFlashSales: () => [] }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/quet-ma',
}));

import { resetScanFunnel, setScanFunnelEnabled } from '@/lib/scan-funnel';
import ScanShopShelf from './scan-shop-shelf';

const TUBU = { kind: 'TUBU', name: 'Tubu Tree', shippingFee: null, freeShipFrom: null };
const card = (id: string, inStock = true) => ({
  id, slug: id, name: `Món ${id}`, brand: 'Tubu', thumbnail: null, basePrice: 50_000, salePrice: null, isFeatured: false, inStock, fulfiller: TUBU,
});
const variation = (id: string, stock: number) => ({ id, sku: id, name: 'Chai', attributes: {}, retailPrice: 50_000, salePrice: null, stock });

let list: unknown;
let stock = 5;
let mounted: Rendered | null = null;
const mount = async () => {
  mounted = render(<ScanShopShelf />);
  await flush(8);
  return mounted.container;
};
const shelf = (c: Element) => c.querySelector('[data-testid="scan-shop-shelf"]');
const adds = (c: Element) => [...c.querySelectorAll<HTMLButtonElement>('button')].filter((b) => /^Thêm .* vào giỏ/.test(b.getAttribute('aria-label') ?? ''));
const steps = () => mocks.track.mock.calls.filter((c) => c[0] === 'scan_funnel').map((c) => (c[1] as { step: string }).step);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetScanFunnel();
  setScanFunnelEnabled(true);
  mocks.track.mockReset();
  mocks.push.mockReset();
  mocks.post.mockReset();
  stock = 5;
  mocks.cfg = {
    isLoaded: true,
    webGuestCartEnabled: true,
    loginZaloFirst: true,
    freeshipThreshold: 199_000,
    newCustomer: { welcomeVoucher: { amount: 30_000, minOrder: 199_000 }, firstOrderFreeShip: { enabled: true, minSubtotal: 99_000 } },
  };
  list = { data: [card('het', false), ...Array.from({ length: 8 }, (_, i) => card(`m${i}`))], meta: { page: 1, limit: 12, total: 9 } };
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/products') {
      if (list instanceof Error) throw list;
      return list;
    }
    if (path.startsWith('/products/')) return { ...card(path.split('/')[2]!), variations: [variation('v1', stock)] };
    throw new Error(`chưa mock ${path}`);
  });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('ScanShopShelf', () => {
  it('hỏi API bán chạy đúng món còn hàng; tối đa 6 thẻ, món hết hàng không xuất hiện; dòng quyền lợi theo cấu hình; ghi bước shelf', async () => {
    const c = await mount();
    expect(mocks.get).toHaveBeenCalledWith('/products', { query: expect.objectContaining({ sort: 'best_seller_30d', inStock: 'true' }) });
    expect(adds(c)).toHaveLength(6);
    expect(c.textContent).not.toContain('Món het');
    expect(c.querySelector('[data-testid="scan-shop-offer"]')?.textContent).toContain('30.000đ');
    expect(steps()).toEqual(['shelf']);
  });

  it('đang chờ API: có khung chờ, chưa hiện dòng quyền lợi (API lỗi thì dòng đó không loé lên rồi mất)', async () => {
    mocks.get.mockImplementation(() => new Promise(() => undefined));
    const c = await mount();
    expect(shelf(c)).not.toBeNull();
    expect(c.querySelector('[data-testid="scan-shop-offer"]')).toBeNull();
  });

  it('ưu đãi khách mới tắt: không có dòng quyền lợi', async () => {
    mocks.cfg = { ...mocks.cfg, newCustomer: { welcomeVoucher: { amount: 0, minOrder: 0 }, firstOrderFreeShip: { enabled: false, minSubtotal: 0 } } };
    expect((await mount()).querySelector('[data-testid="scan-shop-offer"]')).toBeNull();
  });

  it('thêm giỏ: món vào giỏ trình duyệt, không gọi /cart, không sang đăng nhập; bước add ghi một lần', async () => {
    const c = await mount();
    await act(async () => adds(c)[0]!.click());
    await flush(6);
    expect(JSON.parse(localStorage.getItem('tubu.guestCart.v1') ?? '[]')).toEqual([expect.objectContaining({ variationId: 'v1', slug: 'm0', quantity: 1 })]);
    await act(async () => adds(c)[1]!.click());
    await flush(6);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(steps()).toEqual(['shelf', 'add']);
  });

  it('món vừa hết hàng lúc bấm: báo lỗi, không ghi bước add', async () => {
    stock = 0;
    const c = await mount();
    await act(async () => adds(c)[0]!.click());
    await flush(6);
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
    expect(localStorage.getItem('tubu.guestCart.v1')).toBeNull();
    expect(steps()).toEqual(['shelf']);
  });

  it('API bán chạy lỗi hay không còn món nào: không vẽ kệ, không ghi bước shelf', async () => {
    list = new Error('offline');
    expect(shelf(await mount())).toBeNull();
    mounted!.unmount();
    list = { data: [card('het', false)], meta: { page: 1, limit: 12, total: 1 } };
    expect(shelf(await mount())).toBeNull();
    expect(steps()).toEqual([]);
  });
});
