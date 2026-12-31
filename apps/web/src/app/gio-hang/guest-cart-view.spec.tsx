// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { subtotalBucket } from '@tubutree/shared-types';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { formatVnd } from '@/lib/format-vnd';

// /gio-hang khi chưa đăng nhập: cờ web.guest_cart_enabled bật thì hiện giỏ khách (localStorage + giá lấy lại từ API công khai),
// tắt thì giữ tường đăng nhập cũ; đăng nhập xong mà có lời báo gộp giỏ thì hiện một lần ở đầu giỏ.

const state = vi.hoisted(() => ({
  auth: { user: null, status: 'idle', initialized: true } as Record<string, unknown>,
  track: vi.fn(),
  cart: null as unknown,
  addToCart: vi.fn(),
  getProductStock: vi.fn(),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/gio-hang',
}));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => state.auth }));
vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  trackPurchase: state.track,
}));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: async () => state.cart,
  addToCart: (variationId: string, quantity: number) => state.addToCart(variationId, quantity),
  getProductStock: (slug: string) => state.getProductStock(slug),
  getMyCoupons: async () => [],
  getCouponPreviews: async () => [],
  getCartSelection: async () => {
    throw new Error('chưa mock');
  },
}));

import CartPage from './cart-page';
import { GuestCartView } from './guest-cart-view';
import { CART_EMPTY, CART_OUT_OF_STOCK } from '@tubutree/app-core/cart-copy';
import { resetFlashSales } from '@/lib/use-flash-sales';
import { PUBLIC_CONFIG_FALLBACK } from '@/lib/use-public-config';
import { CHECKOUT_DRAFT_KEY, saveCheckoutDraft } from '@tubutree/app-core/commerce/checkout-draft';
import { GUEST_CART_KEY } from '@/lib/guest-cart/store';
import { GUEST_MERGE_NOTE_KEY } from '@/lib/guest-cart/after-login';
import { GUEST_REORDER_NOTE_KEY } from '@/lib/guest-cart/reorder';
import { GUEST_MERGE_CLAIM_KEY, resetGuestMergeForTest } from '@/lib/guest-cart/merge';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

const PRODUCT = {
  id: 'p1',
  slug: 'dau-goi',
  brand: 'Tubu',
  name: 'Dầu gội bồ kết',
  shortDesc: null,
  description: '',
  images: [],
  thumbnail: null,
  basePrice: 200_000,
  salePrice: 150_000,
  certifications: [],
  variations: [{ id: 'v1', sku: 'S1', name: '250ml', retailPrice: 200_000, salePrice: 150_000, stock: 5 }],
};

const SOLD_OUT = {
  ...PRODUCT,
  id: 'p2',
  slug: 'het-hang',
  name: 'Xà phòng thảo mộc',
  variations: [{ id: 'v2', sku: 'S2', name: '100g', retailPrice: 50_000, salePrice: null, stock: 0 }],
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let calls: URL[] = [];
let configHangs = false;

const clientWith = (flag: boolean | null) => {
  // retryDelay 0: giá sản phẩm giỏ khách tự thử lại một lần (products.ts), không để test chờ 1 giây.
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } } });
  if (flag !== null) qc.setQueryData(['public-config'], { ...PUBLIC_CONFIG_FALLBACK, webGuestCartEnabled: flag });
  return qc;
};
const putGuestLines = (lines: { variationId: string; slug: string; quantity: number }[]) =>
  localStorage.setItem(GUEST_CART_KEY, JSON.stringify(lines.map((l) => ({ ...l, addedAt: 1 }))));
const named = (name: string) => state.track.mock.calls.filter((c) => c[0] === name);

let mounted: Rendered[] = [];
const mount = async (qc: QueryClient, until: (c: HTMLElement) => boolean) => {
  const r = render(<CartPage />, qc);
  mounted.push(r);
  for (let i = 0; i < 100 && !until(r.container); i++) await flush(1);
  await flush(4);
  return r.container;
};

// Giỏ trống là chunk dynamic(): nạp sẵn một lần (như trình duyệt đã có chunk), để ca chờ "Giỏ còn trống" không phụ thuộc thời gian dịch module khi máy bận.
beforeAll(async () => {
  await import('./empty-cart');
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetFlashSales();
  state.auth = { user: null, status: 'idle', initialized: true };
  state.track.mockReset();
  state.cart = null;
  state.addToCart.mockReset().mockImplementation(async () => state.cart);
  state.getProductStock.mockReset().mockResolvedValue({});
  resetGuestMergeForTest();
  calls = [];
  configHangs = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = new URL(url);
      calls.push(u);
      if (u.pathname.endsWith('/config/public')) {
        if (configHangs) return new Promise<Response>(() => {});
        return json({ ...PUBLIC_CONFIG_FALLBACK, webGuestCartEnabled: true });
      }
      if (u.pathname.endsWith('/products/dau-goi')) return json(PRODUCT);
      if (u.pathname.endsWith('/products/het-hang')) return json(SOLD_OUT);
      if (u.pathname.endsWith('/products/da-go')) return json({ message: 'Không tìm thấy' }, 404);
      if (u.pathname.endsWith('/products/loi')) return json({ message: 'Lỗi máy chủ' }, 500);
      if (u.pathname.endsWith('/products')) return json({ data: [], meta: { page: 1, limit: 4, total: 0 } });
      if (u.pathname.endsWith('/flash-sales/active')) return json([]);
      if (u.pathname.includes('/wishlist')) return json([]);
      return json({});
    }),
  );
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

describe('/gio-hang — khách chưa đăng nhập, cờ giỏ khách bật', () => {
  it('giá món chưa về: giữ chỗ ở ô tổng, không ghi 0đ; giá về thì hiện đúng số', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const real = globalThis.fetch;
    let open = () => {};
    const gate = new Promise<void>((r) => (open = r));
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url).includes('/products/dau-goi')) await gate;
      return real(url);
    });
    const c = await mount(clientWith(true), (el) => !!el.querySelector('[data-testid="guest-cart"]'));
    const totals = () => [document.querySelector('[data-testid="cart-total-value"]')!, c.querySelector('[data-testid="cart-summary"]')!];
    for (const t of totals()) {
      expect(t.textContent).not.toMatch(/(^|\D)0đ/);
      expect(t.querySelector('[data-skeleton]')).not.toBeNull();
    }
    open();
    await flush(12);
    for (const t of totals()) {
      expect(t.textContent).toContain(formatVnd(300_000));
      expect(t.querySelector('[data-skeleton]')).toBeNull();
    }
  });

  it('vẽ dòng với giá lấy từ API công khai, một nút chính "Đăng nhập để đặt hàng", không có ô mã giảm giá', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const c = await mount(clientWith(true), (el) => !!el.querySelector('[data-testid="cart-line"][data-state="ok"]'));

    const rows = c.querySelectorAll('[data-testid="cart-line"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.getAttribute('data-variation-id')).toBe('v1');
    expect(rows[0]!.textContent).toContain('Dầu gội bồ kết');
    expect(rows[0]!.textContent).toContain(formatVnd(150_000));
    expect(rows[0]!.textContent).toContain(formatVnd(200_000));
    expect(rows[0]!.textContent).toContain(formatVnd(300_000));
    expect(calls.some((u) => u.pathname.endsWith('/products/dau-goi'))).toBe(true);
    expect(c.querySelector('[data-testid="cart-total-value"]')!.textContent).toBe(formatVnd(300_000));

    // Một nút cho mỗi bố cục: khung tóm tắt (từ lg) và thanh dính đáy (dưới lg), cùng chữ và cùng đích.
    const login = Array.from(c.querySelectorAll<HTMLAnchorElement>('a[href^="/dang-nhap"]'));
    expect(login).toHaveLength(2);
    for (const a of login) {
      expect(a.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fgio-hang');
      expect(a.textContent).toBe('Đăng nhập để đặt hàng');
      expect(a.dataset.testid).toBe('guest-cart-login');
    }
    expect(c.querySelector('[data-testid="cart-summary"]')!.querySelectorAll('a[data-testid="guest-cart-login"]')).toHaveLength(1);
    expect(c.querySelector('[data-testid="sticky-bar"]')!.querySelectorAll('a[data-testid="guest-cart-login"]')).toHaveLength(1);

    expect(c.querySelector('[data-testid="coupon-row"]')).toBeNull();
    expect(c.textContent).not.toContain('Mã giảm giá');
    expect(c.textContent).not.toContain('Đăng nhập để xem giỏ hàng của bạn.');
    expect(c.querySelector('a[href="/thanh-toan"]')).toBeNull();
  });

  it('cart_viewed và login_wall_shown {from:"/gio-hang"} phát đúng một lần, kể cả khi đổi số lượng sau đó', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const c = await mount(clientWith(true), (el) => !!el.querySelector('[data-testid="cart-line"][data-state="ok"]'));

    expect(named('cart_viewed')).toEqual([['cart_viewed', { itemCount: 1, subtotalBucket: subtotalBucket(300_000) }]]);
    expect(named('login_wall_shown')).toEqual([['login_wall_shown', { from: '/gio-hang' }]]);

    click(c.querySelector('button[aria-label="Tăng số lượng Dầu gội bồ kết"]'));
    await flush();
    expect(JSON.parse(localStorage.getItem(GUEST_CART_KEY)!)[0].quantity).toBe(3);
    expect(c.querySelector('[data-testid="cart-total-value"]')!.textContent).toBe(formatVnd(450_000));
    expect(named('cart_viewed')).toHaveLength(1);
    expect(named('login_wall_shown')).toHaveLength(1);
  });

  it('đặt hàng không đăng nhập bật: giỏ không phải tường đăng nhập, không phát login_wall_shown', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const qc = clientWith(null);
    qc.setQueryData(['public-config'], { ...PUBLIC_CONFIG_FALLBACK, webGuestCartEnabled: true, webGuestCheckoutEnabled: true });
    const c = await mount(qc, (el) => !!el.querySelector('a[href="/thanh-toan"]'));
    expect(c.querySelector('a[href="/thanh-toan"]')).not.toBeNull();
    expect(named('cart_viewed')).toHaveLength(1);
    expect(named('login_wall_shown')).toHaveLength(0);
  });

  it('xoá dòng cuối: giỏ khách trống thì hiện giỏ trống', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
    const c = await mount(clientWith(true), (el) => !!el.querySelector('[data-testid="cart-line"][data-state="ok"]'));
    click(c.querySelector('button[aria-label="Xoá Dầu gội bồ kết khỏi giỏ hàng"]'));
    for (let i = 0; i < 100 && !c.textContent?.includes('Giỏ hàng đang trống'); i++) await flush(1);
    expect(localStorage.getItem(GUEST_CART_KEY)).toBeNull();
    expect(c.querySelector('[data-testid="guest-cart"]')).toBeNull();
    expect(c.textContent).toContain('Giỏ hàng đang trống');
  });

  it('giỏ khách trống: hiện giỏ trống, không có tường đăng nhập, không phát login_wall_shown', async () => {
    const c = await mount(clientWith(true), (el) => !!el.textContent?.includes('Giỏ hàng đang trống'));
    expect(c.textContent).toContain('Giỏ hàng đang trống');
    expect(c.querySelector('[data-testid="guest-cart"]')).toBeNull();
    expect(c.textContent).not.toContain('Đăng nhập để xem giỏ hàng của bạn.');
    expect(named('cart_viewed')).toEqual([['cart_viewed', { itemCount: 0, subtotalBucket: subtotalBucket(0) }]]);
    expect(named('login_wall_shown')).toHaveLength(0);
  });

  it('cờ đang tải lần đầu mà giỏ khách có món: khung chờ, không chớp tường đăng nhập', async () => {
    configHangs = true;
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
    const c = await mount(clientWith(null), () => false);
    expect(c.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(c.textContent).not.toContain('Đăng nhập để xem giỏ hàng của bạn.');
    expect(c.querySelector('[data-testid="guest-cart"]')).toBeNull();
  });

  it('cờ đang tải lần đầu mà giỏ khách trống: hiện tường đăng nhập ngay, không chờ cấu hình', async () => {
    configHangs = true;
    const qc = clientWith(null);
    const r = render(<CartPage />, qc);
    mounted.push(r);
    await flush(2);
    expect(qc.getQueryState(['public-config'])?.status).toBe('pending');
    expect(r.container.textContent).toContain('Đăng nhập để xem giỏ hàng của bạn.');
    expect(r.container.querySelector('[aria-busy="true"]')).toBeNull();
  });
});

describe('/gio-hang — khách chưa đăng nhập, cờ giỏ khách tắt', () => {
  it('giữ tường đăng nhập cũ; giỏ khách trong máy không bị đụng và không tải giá', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const before = localStorage.getItem(GUEST_CART_KEY);
    const c = await mount(clientWith(false), (el) => !!el.textContent?.includes('Đăng nhập để xem giỏ hàng của bạn.'));
    expect(c.textContent).toContain('Đăng nhập để xem giỏ hàng của bạn.');
    expect(c.querySelector('[data-testid="guest-cart"]')).toBeNull();
    expect(c.querySelector('[data-testid="cart-line"]')).toBeNull();
    expect(c.querySelector('a[href="/dang-nhap?returnTo=%2Fgio-hang"]')!.textContent).toBe('Đăng nhập');
    expect(calls.some((u) => u.pathname.endsWith('/products/dau-goi'))).toBe(false);
    expect(localStorage.getItem(GUEST_CART_KEY)).toBe(before);
  });
});

describe('/gio-hang — đã đăng nhập, lời báo gộp giỏ khách', () => {
  const cartOf = (items: unknown[]) => ({
    items, couponCode: null, subtotal: 300000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 2,
  });
  const serverLine = {
    id: 'i1', variationId: 'v1', productName: 'Dầu gội bồ kết', variationName: '500ml', slug: 'dau-goi', thumbnail: null,
    unitPrice: 150000, quantity: 2, stock: 5, total: 300000,
  };

  beforeEach(() => {
    state.auth = { user: { id: 'u' }, status: 'authenticated', initialized: true };
    state.cart = cartOf([serverLine]);
  });

  it('dòng "Giao tới …" (tubu-w75-03): khách vừa chọn địa chỉ khác ở Thanh toán rồi về giỏ sửa: theo bản nháp Thanh toán sẽ mở lại, không xoá nháp', async () => {
    saveCheckoutDraft(sessionStorage, 'u', { addressId: 'b', note: '' }, Date.now());
    const qc = clientWith(true);
    qc.setQueryData(['addresses'], [
      { id: 'a', ward: 'Phường Hải Châu', province: 'Thành phố Đà Nẵng', isDefault: true },
      { id: 'b', ward: 'Phường Bến Nghé', province: 'Thành phố Hồ Chí Minh', isDefault: false },
    ]);
    const c = await mount(qc, (el) => el.querySelector('[data-testid="cart-ship-to"]')?.getAttribute('data-state') === 'known');
    const row = c.querySelector('a[data-testid="cart-ship-to"]')!;
    expect(row.textContent).toContain('Giao tới Phường Bến Nghé, Thành phố Hồ Chí Minh');
    expect(row.getAttribute('href')).toBe('/tai-khoan/dia-chi');
    expect(sessionStorage.getItem(`${CHECKOUT_DRAFT_KEY}:u`)).not.toBeNull();
    sessionStorage.removeItem(`${CHECKOUT_DRAFT_KEY}:u`);
  });

  it('có lời báo còn hạn: hiện một lần ở đầu giỏ (số món lỗi và số món bị giảm), rồi xoá khỏi bộ nhớ', async () => {
    sessionStorage.setItem(GUEST_MERGE_NOTE_KEY, JSON.stringify({ failedLines: 1, reduced: 2, at: Date.now() }));
    const c = await mount(clientWith(true), (el) => !!el.querySelector('[data-testid="guest-merge-note"]'));
    const note = c.querySelector('[data-testid="guest-merge-note"]')!;
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent).toContain(fillWebCopy('guestCart.mergeFailed', { n: 1 }));
    expect(note.textContent).toContain(fillWebCopy('guestCart.mergeReduced', { n: 2 }));
    expect(sessionStorage.getItem(GUEST_MERGE_NOTE_KEY)).toBeNull();
    expect(c.querySelector('[data-testid="cart-line"]')).not.toBeNull();
  });

  it('không có lời báo: không có khối báo', async () => {
    const c = await mount(clientWith(true), (el) => !!el.querySelector('[data-testid="cart-line"]'));
    expect(c.querySelector('[data-testid="guest-merge-note"]')).toBeNull();
    expect(state.addToCart).not.toHaveBeenCalled();
  });

  it('cờ bật mà giỏ khách còn món (lúc đăng nhập chưa gộp được): mở giỏ thì gộp nốt và báo món không chuyển được', async () => {
    putGuestLines([
      { variationId: 'v8', slug: 'con-hang', quantity: 2 },
      { variationId: 'v9', slug: 'het-hang', quantity: 1 },
    ]);
    state.getProductStock.mockImplementation(async (slug: string) => (slug === 'con-hang' ? { v8: 10 } : { v9: 0 }));
    const c = await mount(clientWith(true), (el) => !!el.querySelector('[data-testid="guest-merge-note"]'));

    expect(state.addToCart.mock.calls).toEqual([['v8', 2]]);
    expect(localStorage.getItem(GUEST_CART_KEY)).toBeNull();
    expect(sessionStorage.getItem(GUEST_MERGE_CLAIM_KEY)).toBeNull();
    const note = c.querySelector('[data-testid="guest-merge-note"]')!;
    expect(note.textContent).toContain(fillWebCopy('guestCart.mergeFailed', { n: 1 }));
    expect(sessionStorage.getItem(GUEST_MERGE_NOTE_KEY)).toBeNull();
  });

  it('gộp nốt gặp lỗi tạm: món ở lại giỏ khách và báo "chưa chuyển được"', async () => {
    putGuestLines([{ variationId: 'v8', slug: 'con-hang', quantity: 1 }]);
    state.getProductStock.mockResolvedValue({ v8: 10 });
    state.addToCart.mockRejectedValue(Object.assign(new Error('Bảo trì'), { status: 503 }));
    const c = await mount(clientWith(true), (el) => !!el.querySelector('[data-testid="guest-merge-note"]'));
    expect(c.querySelector('[data-testid="guest-merge-note"]')!.textContent).toContain(fillWebCopy('guestCart.mergeKept', { n: 1 }));
    expect(JSON.parse(localStorage.getItem(GUEST_CART_KEY)!).map((l: { variationId: string }) => l.variationId)).toEqual(['v8']);
  });

  it('cờ tắt: không gộp giỏ khách khi mở giỏ', async () => {
    putGuestLines([{ variationId: 'v8', slug: 'con-hang', quantity: 1 }]);
    const c = await mount(clientWith(false), (el) => !!el.querySelector('[data-testid="cart-line"]'));
    expect(state.addToCart).not.toHaveBeenCalled();
    expect(state.getProductStock).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="guest-merge-note"]')).toBeNull();
    expect(localStorage.getItem(GUEST_CART_KEY)).not.toBeNull();
  });
});

describe('GuestCartView — dòng giỏ khách (khuôn Mini)', () => {
  const mountView = async (until: (c: HTMLElement) => boolean) => {
    const r = render(<GuestCartView empty={<p>Giỏ trống</p>} gridClassName="grid" />, clientWith(true));
    mounted.push(r);
    for (let i = 0; i < 100 && !until(r.container); i++) await flush(1);
    await flush(2);
    return r.container;
  };
  const btn = (c: HTMLElement, label: string) => c.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const storedQty = () => JSON.parse(localStorage.getItem(GUEST_CART_KEY)!)[0].quantity as number;

  it('giỏ khách trống: vẽ phần `empty` được truyền vào', async () => {
    const c = await mountView((el) => !!el.textContent?.includes('Giỏ trống'));
    expect(c.textContent).toBe('Giỏ trống');
  });

  describe('dải Miễn phí giao hàng về muộn: chỗ của dải giữ sẵn, danh sách món không bị đẩy xuống', () => {
    const goal = (c: HTMLElement) => c.querySelector('[data-testid="cart-freeship"]');
    const held = (c: HTMLElement) => c.querySelector('[data-testid="cart-freeship-pending"]');
    const list = (c: HTMLElement) => c.querySelector('section[aria-label="Sản phẩm trong giỏ"]')!;
    const mountWith = async (qc: QueryClient, until: (c: HTMLElement) => boolean) => {
      const r = render(<GuestCartView empty={null} gridClassName="grid" />, qc);
      mounted.push(r);
      for (let i = 0; i < 100 && !until(r.container); i++) await flush(1);
      await flush(2);
      return r.container;
    };
    const rowOk = (el: HTMLElement) => !!el.querySelector('[data-state="ok"]');

    it('món đã có giá, cấu hình chưa về, giỏ dưới ngưỡng: giữ chỗ dải có thanh và dòng gợi ý, ngay trên danh sách, không có chữ', async () => {
      configHangs = true;
      putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
      const c = await mountWith(clientWith(null), rowOk);
      expect(goal(c)).toBeNull();
      expect(held(c)).not.toBeNull();
      expect(held(c)!.getAttribute('aria-hidden')).toBe('true');
      expect(held(c)!.textContent).toBe('');
      // Hàng "Chọn tất cả" đã có từ lúc chờ cấu hình nên không chen vào sau; danh sách món nằm ngay dưới hàng đó.
      const pickAll = held(c)!.nextElementSibling!;
      expect(pickAll.querySelector('input[aria-label="Chọn tất cả sản phẩm"]')).not.toBeNull();
      expect(pickAll.nextElementSibling!.firstElementChild).toBe(list(c));
      expect(held(c)!.querySelector('.tubu-freeship-track')).not.toBeNull();
      expect(held(c)!.querySelector('[data-testid="freeship-addons-pending"]')).not.toBeNull();
    });

    it('giỏ đã qua ngưỡng: giữ chỗ dải thấp như dải "đã đạt", không giữ chỗ thanh hay dòng gợi ý', async () => {
      configHangs = true;
      putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 3 }]);
      const c = await mountWith(clientWith(null), rowOk);
      expect(held(c)).not.toBeNull();
      expect(held(c)!.querySelector('.tubu-freeship-track')).toBeNull();
      expect(held(c)!.querySelector('[data-testid="freeship-addons-pending"]')).toBeNull();
    });

    it('cấu hình đã có, giá món chưa về: cũng giữ chỗ; đủ cả hai thì dải thật thay vào', async () => {
      putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
      const r = render(<GuestCartView empty={null} gridClassName="grid" />, clientWith(true));
      mounted.push(r);
      expect(r.container.querySelector('[data-state="ok"]')).toBeNull();
      expect(held(r.container)).not.toBeNull();
      for (let i = 0; i < 100 && !goal(r.container); i++) await flush(1);
      expect(goal(r.container)).not.toBeNull();
      expect(held(r.container)).toBeNull();
    });

    describe('cấu hình có sẵn, giá món về sau', () => {
      const MERCHANT = { ...PRODUCT, slug: 'hoa', fulfilment: 'MERCHANT', variations: [{ ...PRODUCT.variations[0]!, id: 'v9' }] };
      /** Món trong `slow` treo tới khi gọi hàm trả về. */
      const serve = (slow: string[]) => {
        let open = () => {};
        const gate = new Promise<void>((r) => (open = r));
        vi.stubGlobal('fetch', async (url: string) => {
          const slug = new URL(url).pathname.split('/').pop()!;
          if (slow.includes(slug)) await gate;
          return json(slug === 'hoa' ? MERCHANT : slug === 'dau-goi' ? PRODUCT : []);
        });
        return open;
      };
      const open = () => {
        const r = render(<GuestCartView empty={null} gridClassName="grid" />, clientWith(true));
        mounted.push(r);
        return r.container;
      };
      const settle = async (c: HTMLElement) => {
        for (let i = 0; i < 100 && !rowOk(c); i++) await flush(1);
        await flush(3);
      };

      it('giỏ đã đạt ngưỡng ở lần xem trước: lần sau giữ chỗ dải thấp ngay từ đầu', async () => {
        putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 3 }]);
        await settle(open());
        const c = open();
        expect(rowOk(c)).toBe(false);
        expect(held(c)).not.toBeNull();
        expect(held(c)!.querySelector('.tubu-freeship-track')).toBeNull();
      });

      it('giỏ chỉ có hàng gian hàng tự giao ở lần xem trước: lần sau không giữ chỗ cho dải không bao giờ hiện', async () => {
        serve([]);
        putGuestLines([{ variationId: 'v9', slug: 'hoa', quantity: 1 }]);
        const first = open();
        await settle(first);
        expect(goal(first)).toBeNull();
        expect(held(first)).toBeNull();
        const c = open();
        expect(rowOk(c)).toBe(false);
        expect(held(c)).toBeNull();
      });

      it('một dòng về trước đã đủ ngưỡng: theo dòng đó ngay, không chờ dòng còn lại', async () => {
        const release = serve(['hoa']);
        putGuestLines([
          { variationId: 'v1', slug: 'dau-goi', quantity: 3 },
          { variationId: 'v9', slug: 'hoa', quantity: 1 },
        ]);
        const c = open();
        await settle(c);
        expect(goal(c)).toBeNull();
        expect(held(c)!.querySelector('.tubu-freeship-track')).toBeNull();
        release();
        for (let i = 0; i < 100 && !goal(c); i++) await flush(1);
        expect(goal(c)).not.toBeNull();
      });
    });

    it('cấu hình tải lỗi: không có dải nào sắp về nên không giữ chỗ trống mãi', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          const path = new URL(url).pathname;
          if (path.endsWith('/config/public')) return json({ message: 'Lỗi' }, 500);
          return json(path.endsWith('/products/dau-goi') ? PRODUCT : []);
        }),
      );
      putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
      const qc = clientWith(null);
      const c = await mountWith(qc, (el) => rowOk(el) && qc.getQueryState(['public-config'])?.status === 'error');
      expect(qc.getQueryState(['public-config'])?.status).toBe('error');
      expect(goal(c)).toBeNull();
      expect(held(c)).toBeNull();
    });
  });

  it('lưới nhận từ gridClassName', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
    const c = await mountView((el) => !!el.querySelector('[data-state="ok"]'));
    expect(c.querySelector('[data-testid="guest-cart"]')!.className).toBe('grid');
  });

  it('chạm trần tồn thấp: nút + aria-disabled và bấm không đổi gì; nút − kéo về 1 rồi cũng aria-disabled', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 5 }]);
    const c = await mountView((el) => !!el.querySelector('[data-state="ok"]'));
    const plus = btn(c, 'Tăng số lượng Dầu gội bồ kết')!;
    expect(plus.getAttribute('aria-disabled')).toBe('true');
    expect(c.textContent).toContain('Chỉ còn 5 sản phẩm');
    click(plus);
    await flush(1);
    expect(storedQty()).toBe(5);

    const minus = () => btn(c, 'Giảm số lượng Dầu gội bồ kết')!;
    expect(minus().getAttribute('aria-disabled')).toBe('false');
    for (let i = 0; i < 4; i++) {
      click(minus());
      await flush(1);
    }
    expect(storedQty()).toBe(1);
    expect(minus().getAttribute('aria-disabled')).toBe('true');
    click(minus());
    await flush(1);
    expect(storedQty()).toBe(1);
    expect(btn(c, 'Tăng số lượng Dầu gội bồ kết')!.getAttribute('aria-disabled')).toBe('false');
  });

  it('dòng không mua được (hết hàng, đã gỡ): chỉ câu trạng thái và nút xoá, không có bộ chọn số lượng, không vào tạm tính', async () => {
    putGuestLines([
      { variationId: 'v1', slug: 'dau-goi', quantity: 1 },
      { variationId: 'v2', slug: 'het-hang', quantity: 2 },
      { variationId: 'v3', slug: 'da-go', quantity: 1 },
    ]);
    const c = await mountView((el) => el.querySelectorAll('[data-testid="cart-line"]:not([data-state="loading"])').length === 3);
    const rows = Array.from(c.querySelectorAll<HTMLElement>('[data-testid="cart-line"]'));
    expect(rows.map((r) => r.dataset.state)).toEqual(['ok', 'soldOut', 'gone']);

    const [, soldOut, gone] = rows;
    expect(soldOut!.textContent).toContain(CART_OUT_OF_STOCK);
    expect(soldOut!.querySelector('button[aria-label^="Tăng số lượng"], button[aria-label^="Giảm số lượng"]')).toBeNull();
    expect(soldOut!.querySelector('button[aria-label="Xoá Xà phòng thảo mộc khỏi giỏ hàng"]')).not.toBeNull();
    expect(gone!.textContent).toContain(fillWebCopy('guestCart.gone'));
    expect(gone!.querySelector('button[aria-label^="Tăng số lượng"]')).toBeNull();
    expect(gone!.querySelectorAll('button')).toHaveLength(1);
    expect(c.querySelector('[data-testid="cart-total-value"]')!.textContent).toBe(formatVnd(150_000));

    click(soldOut!.querySelector('button[aria-label="Xoá Xà phòng thảo mộc khỏi giỏ hàng"]'));
    await flush(1);
    expect(JSON.parse(localStorage.getItem(GUEST_CART_KEY)!).map((l: { variationId: string }) => l.variationId)).toEqual(['v1', 'v3']);
  });
});

describe('GuestCartView — tiêu đề dòng khi chưa có tên sản phẩm', () => {
  it('tải giá lỗi: tiêu đề "Sản phẩm trong giỏ", có nút Thử lại; sản phẩm đã gỡ vẫn ghi "Sản phẩm đã ngừng bán"', async () => {
    putGuestLines([
      { variationId: 'v4', slug: 'loi', quantity: 1 },
      { variationId: 'v3', slug: 'da-go', quantity: 1 },
    ]);
    const r = render(<GuestCartView empty={null} gridClassName="grid" />, clientWith(true));
    mounted.push(r);
    const c = r.container;
    const settled = () => c.querySelectorAll('[data-testid="cart-line"][data-state="error"], [data-testid="cart-line"][data-state="gone"]').length === 2;
    for (let i = 0; i < 100 && !settled(); i++) await flush(1);

    const title = (slug: string) => c.querySelector(`a[href="/san-pham/${slug}"]:not([aria-hidden])`)!.textContent;
    expect(title('loi')).toBe(fillWebCopy('guestCart.itemFallback'));
    expect(title('loi')).toBe('Sản phẩm trong giỏ');
    expect(c.querySelector('[data-state="error"]')!.textContent).toContain(fillWebCopy('guestCart.loadFailed'));
    expect(c.querySelector('[data-state="error"]')!.textContent).toContain(fillWebCopy('guestCart.retry'));
    expect(title('da-go')).toBe('Sản phẩm đã ngừng bán');
    // Món chưa biết giá thì chưa có tổng để nói.
    expect(document.querySelector('[data-testid="cart-total-value"]')!.textContent).toBe('Chưa tính');
  });
});

describe('bản dựng sẵn cho khách (/gio-hang/khach): HTML máy chủ', () => {
  const tree = async (flag: boolean | null) => {
    const { QueryClientProvider } = await import('@tanstack/react-query');
    const { PrebuiltGuest } = await import('@/lib/auth-phase');
    const { QuerySeed } = await import('@/components/query-seed');
    // Chunk giỏ trống đã nạp (như trình duyệt đã có chunk khi hydrate): HTML máy chủ có nội dung thật, không phải khung chờ của dynamic().
    await import('./empty-cart');
    const entries = flag === null ? [] : [{ queryKey: ['public-config'], data: { ...PUBLIC_CONFIG_FALLBACK, webGuestCartEnabled: flag }, fetchedAt: Date.now() }];
    return (
      <QueryClientProvider client={new QueryClient()}>
        <PrebuiltGuest>
          <QuerySeed entries={entries}>
            <CartPage />
          </QuerySeed>
        </PrebuiltGuest>
      </QueryClientProvider>
    );
  };
  const ssr = async (flag: boolean | null, lines: { variationId: string; slug: string; quantity: number }[] = []) => {
    const { renderToString } = await import('react-dom/server');
    putGuestLines(lines);
    state.auth = { user: null, status: 'idle', initialized: false };
    return renderToString(await tree(flag));
  };

  /** HTML máy chủ (giỏ trống) rồi hydrate trên máy có giỏ khách trong localStorage mà chưa có cookie (giỏ từ trước khi có cookie, cookie hết hạn). */
  const hydrateWithLines = async (flag: boolean | null, lines: { variationId: string; slug: string; quantity: number }[]) => {
    const { hydrateRoot } = await import('react-dom/client');
    const { act } = await import('react');
    const html = await ssr(flag);
    putGuestLines(lines);
    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    const recoverable: unknown[] = [];
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const element = await tree(flag);
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, element, { onRecoverableError: (e) => recoverable.push(e) });
    });
    await flush(10);
    const hydrationLogs = errors.mock.calls.map((c) => String(c[0])).filter((m) => /hydrat/i.test(m));
    errors.mockRestore();
    return {
      container,
      recoverable,
      hydrationLogs,
      cleanup: () => {
        act(() => root!.unmount());
        container.remove();
      },
    };
  };

  it('cờ giỏ khách bật: HTML đầu là giỏ khách trống (không phải khung chờ đăng nhập hay tường đăng nhập)', async () => {
    const html = await ssr(true);
    expect(html).toContain(CART_EMPTY.heading);
    expect(html).not.toContain('Đăng nhập để xem giỏ hàng');
  });

  it('cờ tắt: HTML đầu là tường đăng nhập như bản thường sau khi tải xong', async () => {
    expect(await ssr(false)).toContain('Đăng nhập để xem giỏ hàng');
  });

  it('máy chủ không đọc localStorage: giỏ khách có món vẫn vẽ giỏ trống ở máy chủ (middleware không đưa khách có món tới đây)', async () => {
    const html = await ssr(true, [{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
    expect(html).toContain(CART_EMPTY.heading);
    expect(html).not.toContain('Dầu gội bồ kết');
  });

  it('khách có món mà chưa có cookie vẫn tới bản dựng sẵn: hydrate không lệch, rồi hiện món; cart_viewed đếm đúng số món, không phát với giỏ trống', async () => {
    const h = await hydrateWithLines(true, [{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    try {
      expect(h.recoverable).toEqual([]);
      expect(h.hydrationLogs).toEqual([]);
      expect(h.container.textContent).toContain('Dầu gội bồ kết');
      const viewed = state.track.mock.calls.filter((c) => c[0] === 'cart_viewed');
      expect(viewed).toHaveLength(1);
      expect(viewed[0]![1]).toMatchObject({ itemCount: 1 });
    } finally {
      h.cleanup();
    }
  });

  it('cấu hình chưa có lúc dựng mà máy khách có món: hydrate không lệch (giỏ đọc qua hook, không đọc thẳng localStorage lúc vẽ)', async () => {
    const h = await hydrateWithLines(null, [{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
    try {
      expect(h.recoverable).toEqual([]);
      expect(h.hydrationLogs).toEqual([]);
    } finally {
      h.cleanup();
    }
  });
});

describe('/gio-hang — khách chưa đăng nhập, lời báo "Mua lại đơn này"', () => {
  it('có lời báo còn hạn: hiện một lần ở đầu giỏ khách (tên món và lý do), rồi xoá khỏi bộ nhớ', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
    sessionStorage.setItem(
      GUEST_REORDER_NOTE_KEY,
      JSON.stringify({ skipped: [{ name: 'Xà phòng thảo mộc (100g)', reason: 'OUT_OF_STOCK' }, { name: 'Nước lau sàn', reason: 'INACTIVE' }], at: Date.now() }),
    );
    const c = await mount(clientWith(true), (el) => !!el.querySelector('[data-testid="guest-reorder-note"]') && !!el.querySelector('[data-testid="guest-cart"]'));
    const note = c.querySelector('[data-testid="guest-reorder-note"]')!;
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent).toContain('2 món không thêm được vào giỏ:');
    expect(note.textContent).toContain('Xà phòng thảo mộc (100g) (hết hàng)');
    expect(note.textContent).toContain('Nước lau sàn (ngừng bán)');
    expect(sessionStorage.getItem(GUEST_REORDER_NOTE_KEY)).toBeNull();
  });

  it('đặt lại đơn cũ: dòng có giá khác lần trước ghi giá lần trước, giá như cũ thì không ghi; không có khối báo món bị bỏ', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
    const open = (paid: number) => {
      sessionStorage.setItem(GUEST_REORDER_NOTE_KEY, JSON.stringify({ skipped: [], paid: { v1: paid }, at: Date.now() }));
      return mount(clientWith(true), (el) => !!el.querySelector('[data-testid="cart-line"][data-state="ok"]'));
    };
    const changed = await open(120_000);
    expect(changed.querySelector('[data-testid="guest-reorder-price"]')?.textContent).toBe('Giá đã đổi, lần trước 120.000đ');
    expect(changed.querySelector('[data-testid="guest-reorder-note"]')).toBeNull();
    expect((await open(150_000)).querySelector('[data-testid="guest-reorder-price"]')).toBeNull();
  });

  it('không có lời báo: không có khối báo', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
    const c = await mount(clientWith(true), (el) => !!el.querySelector('[data-testid="cart-line"][data-state="ok"]'));
    expect(c.querySelector('[data-testid="guest-reorder-note"]')).toBeNull();
  });
});

// PO A4 (30/11): đặt hàng không đăng nhập bật thì giỏ khách hỏi máy chủ (`POST /checkout/guest/quote` không kèm địa chỉ) khi giỏ đứng yên,
// để giảm combo, Hộp Xanh, phí giao và tổng cùng số với /thanh-toan. Chưa có báo giá khớp giỏ hiện tại thì giữ cách tính trên máy.
describe('GuestCartView — số tiền của máy chủ khi đặt hàng không đăng nhập bật', () => {
  type Quote = { subtotal: number; comboDiscount: number; greenBoxDiscount?: number; shippingFee: number | null; total: number | null; shipTo?: { ward: string; province: string } | null; shippingEstimate?: number; totalEstimate?: number };
  let quote: (lines: { variationId: string; quantity: number }[]) => Response;
  let quoteBodies: { lines: { variationId: string; quantity: number }[]; address?: unknown }[];
  let quoteDevices: (string | null)[];
  const reply = (q: Quote) => () => json(q);

  beforeEach(() => {
    quoteBodies = [];
    quoteDevices = [];
    quote = reply({ subtotal: 300_000, comboDiscount: 40_000, greenBoxDiscount: 10_000, shippingFee: null, total: null });
    const base = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = new URL(url);
        if (u.pathname.endsWith('/config/public')) {
          calls.push(u);
          return json({ ...PUBLIC_CONFIG_FALLBACK, webGuestCartEnabled: true, webGuestCheckoutEnabled: true });
        }
        if (u.pathname.endsWith('/checkout/guest/quote')) {
          calls.push(u);
          const body = JSON.parse(String(init?.body)) as (typeof quoteBodies)[number];
          quoteBodies.push(body);
          quoteDevices.push(new Headers(init?.headers).get('x-guest-device'));
          return quote(body.lines);
        }
        return base(url, init);
      }),
    );
  });

  const qcOn = () => {
    const qc = clientWith(null);
    qc.setQueryData(['public-config'], { ...PUBLIC_CONFIG_FALLBACK, webGuestCartEnabled: true, webGuestCheckoutEnabled: true });
    return qc;
  };
  const mountOn = async (until: (c: HTMLElement) => boolean) => {
    const r = render(<GuestCartView empty={<p>Giỏ trống</p>} gridClassName="grid" />, qcOn());
    mounted.push(r);
    await waitUntil(() => until(r.container));
    return r.container;
  };
  const waitUntil = async (cond: () => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    while (!cond() && Date.now() < end) {
      await act(async () => {
        await new Promise((res) => setTimeout(res, 20));
      });
    }
  };
  const text = (c: HTMLElement, id: string) => c.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
  const summary = (c: HTMLElement) => c.querySelector('[data-testid="cart-summary"]')!.textContent ?? '';

  it('chưa có địa chỉ: một lần hỏi (chỉ các dòng, kèm mã thiết bị), hiện giảm combo và Hộp Xanh tách dòng, tổng là tiền hàng đã giảm', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const c = await mountOn((el) => !!el.querySelector('[data-testid="cart-combo-discount"]'));

    expect(quoteBodies).toEqual([{ lines: [{ variationId: 'v1', quantity: 2 }] }]);
    expect(quoteDevices[0]).toMatch(/\S{8,}/);
    expect(text(c, 'cart-combo-discount')).toBe(`Giảm giá combo-${formatVnd(30_000)}`);
    expect(text(c, 'cart-green-box-discount')).toBe(`${fillCopy('greenBox.name')}-${formatVnd(10_000)}`);
    expect(summary(c)).toContain(`${fillCopy('cart.subtotalNet')}${formatVnd(260_000)}`);
    expect(text(c, 'cart-total-value')).toBe(formatVnd(260_000));
    expect(text(c, 'cart-saving')).toBe(fillCopy('cart.saving', { x: formatVnd(40_000) }));
    expect(c.querySelector('a[data-testid="guest-cart-login"]')!.getAttribute('href')).toBe('/thanh-toan');
  });

  it('thiết bị đã có địa chỉ: phí và tổng đúng số máy chủ, cùng nhãn trang thanh toán', async () => {
    quote = reply({ subtotal: 300_000, comboDiscount: 30_000, shippingFee: 0, total: 270_000 });
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const c = await mountOn((el) => text(el, 'cart-total-value') === formatVnd(270_000));

    expect(text(c, 'cart-ship-estimate')).toBe(`Phí vận chuyển${fillCopy('cart.shipEstimateFree')}`);
    expect(summary(c)).toContain(`Tổng cộng${formatVnd(270_000)}`);
    expect(c.querySelector('[data-testid="cart-green-box-discount"]')).toBeNull();
    expect(text(c, 'cart-combo-discount')).toBe(`Giảm giá combo-${formatVnd(30_000)}`);
  });

  it('chưa có địa chỉ mà máy chủ trả phí giao ước tính (giỏ có hàng gian hàng tự giao): hiện phí và tổng đã gồm phí ngay ở giỏ', async () => {
    quote = reply({ subtotal: 300_000, comboDiscount: 0, shippingFee: null, total: null, shippingEstimate: 30_000, totalEstimate: 330_000 });
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const c = await mountOn((el) => text(el, 'cart-total-value') === formatVnd(330_000));
    expect(text(c, 'cart-ship-estimate')).toBe(`${fillCopy('cart.shipEstimate')}${formatVnd(30_000)}`);
    expect(summary(c)).toContain(`${fillCopy('cart.totalEstimate')}${formatVnd(330_000)}`);
  });

  it('dòng "Giao tới …" (tubu-w75-03): phường, tỉnh của địa chỉ máy chủ vừa tính phí, chạm mở Thanh toán', async () => {
    quote = reply({ subtotal: 300_000, comboDiscount: 0, shippingFee: 19_000, total: 319_000, shipTo: { ward: 'Phường Bến Thành', province: 'TP. Hồ Chí Minh' } });
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const c = await mountOn((el) => el.querySelector('[data-testid="cart-ship-to"]')?.getAttribute('data-state') === 'known');
    const row = c.querySelector('a[data-testid="cart-ship-to"]')!;
    expect(row.getAttribute('href')).toBe('/thanh-toan');
    expect(row.getAttribute('aria-label')).toBe('Giao tới Phường Bến Thành, TP. Hồ Chí Minh. Đổi địa chỉ giao hàng');
    expect(row.textContent).toContain('Giao tới Phường Bến Thành, TP. Hồ Chí Minh');
  });

  it('giỏ có Thực phẩm/Hoa, địa chỉ máy ngoài TP.HCM: hiện gợi ý (không phí giao, không tổng của máy chủ) kèm lối đổi địa chỉ', async () => {
    const message = 'Thực phẩm Chợ Deli chỉ giao trong TP.HCM. Bạn chọn địa chỉ ở TP.HCM, hoặc bỏ hàng này khỏi giỏ để đặt hàng giao toàn quốc nhé.';
    quote = reply({ subtotal: 300_000, comboDiscount: 0, shippingFee: null, total: null, shipTo: { ward: 'Phường Cầu Giấy', province: 'Thành phố Hà Nội' }, zoneHint: { code: 'ZONE_HCM_ONLY', zones: ['food'], message } } as never);
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const c = await mountOn((el) => !!el.querySelector('[data-testid="cart-zone-hint"]'));
    const hint = c.querySelector('[data-testid="cart-zone-hint"]')!;
    expect(hint.textContent).toContain(message);
    expect(hint.querySelector('a')!.getAttribute('href')).toBe('/thanh-toan');
    // Không ước tính phí theo mức chung khi địa chỉ ngoài khu giao.
    expect(c.querySelector('[data-testid="cart-total-value"]')).not.toBeNull();
    expect(c.textContent).not.toContain('Phí vận chuyển');
  });

  it('đơn trên trần COD: giỏ báo sớm phải chuyển khoản, nút vẫn sang Thanh toán; đổi số lượng không làm câu báo nháy', async () => {
    const message = 'Đơn trên 500.000đ khi chưa đăng nhập cần chuyển khoản trước. Bạn chọn Chuyển khoản nhé.';
    quote = reply({ subtotal: 600_000, comboDiscount: 0, shippingFee: null, total: null, blockedPaymentMethods: { COD: message } } as never);
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 4 }]);
    const c = await mountOn((el) => !!el.querySelector('[data-testid="cart-payment-notice"]'));
    const notice = () => c.querySelector('[data-testid="cart-payment-notice"]');
    expect(notice()!.textContent).toBe(message);
    for (const a of c.querySelectorAll('a[data-testid="guest-cart-login"]')) expect(a.getAttribute('href')).toBe('/thanh-toan');
    act(() => putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 5 }]));
    expect(notice()).not.toBeNull();
  });

  it('không còn cách trả nào khi chưa đăng nhập: giỏ nói lý do và nút chính là Đăng nhập', async () => {
    const message = 'Đơn trên 500.000đ cần đăng nhập Zalo để trả tiền khi nhận hàng.';
    quote = reply({ subtotal: 600_000, comboDiscount: 0, shippingFee: null, total: null, blockedPaymentMethods: { COD: message, BANK_TRANSFER: 'x' }, loginRequired: true } as never);
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 4 }]);
    const c = await mountOn((el) => !!el.querySelector('[data-testid="cart-payment-notice"]'));
    expect(c.querySelector('[data-testid="cart-payment-notice"]')!.textContent).toBe(message);
    const ctas = [...c.querySelectorAll('a[data-testid="guest-cart-login"]')];
    expect(ctas.map((a) => a.textContent)).toEqual(['Đăng nhập để đặt hàng', 'Đăng nhập để đặt hàng']);
    expect(ctas[0]!.getAttribute('href')).toContain('/dang-nhap');
    expect(named('login_wall_shown')).toEqual([['login_wall_shown', { from: '/gio-hang' }]]);
  });

  it('đơn trong trần: không có câu báo cách trả tiền', async () => {
    quote = reply({ subtotal: 300_000, comboDiscount: 0, shippingFee: 19_000, total: 319_000, blockedPaymentMethods: {} } as never);
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const c = await mountOn((el) => text(el, 'cart-total-value') === formatVnd(319_000));
    expect(c.querySelector('[data-testid="cart-payment-notice"]')).toBeNull();
  });

  it('giỏ không có hàng khu: không có gợi ý', async () => {
    quote = reply({ subtotal: 300_000, comboDiscount: 0, shippingFee: 19_000, total: 319_000, shipTo: { ward: 'Phường Bến Thành', province: 'TP. Hồ Chí Minh' } });
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const c = await mountOn((el) => el.querySelector('[data-testid="cart-ship-to"]')?.getAttribute('data-state') === 'known');
    expect(c.querySelector('[data-testid="cart-zone-hint"]')).toBeNull();
  });

  it('tạm ngưng đặt hàng: giỏ không còn "Giao tới" hay "Đổi địa chỉ" dẫn sang màn tạm ngưng', async () => {
    quote = reply({ subtotal: 300_000, comboDiscount: 0, shippingFee: null, total: null, shipTo: { ward: 'Phường Cầu Giấy', province: 'Thành phố Hà Nội' }, zoneHint: { code: 'ZONE_HCM_ONLY', zones: ['food'], message: 'Chỉ giao TP.HCM.' } } as never);
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const qc = qcOn();
    qc.setQueryData(['public-config'], { ...PUBLIC_CONFIG_FALLBACK, webGuestCartEnabled: true, webGuestCheckoutEnabled: true, orderingPaused: true });
    const r = render(<GuestCartView empty={<p>Giỏ trống</p>} gridClassName="grid" />, qc);
    mounted.push(r);
    await waitUntil(() => !!r.container.querySelector('[data-testid="cart-total-value"]'));
    await flush(10);
    expect(r.container.querySelector('[data-testid="cart-ship-to"]')).toBeNull();
    expect(r.container.querySelector('[data-testid="cart-zone-hint"]')).toBeNull();
    expect(r.container.querySelector('a[href="/thanh-toan"]')).toBeNull();
  });

  it('dòng "Giao tới …": máy chưa có địa chỉ (shipTo null) thì mời chọn địa chỉ', async () => {
    quote = reply({ subtotal: 300_000, comboDiscount: 0, shippingFee: null, total: null, shipTo: null });
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const c2 = await mountOn((el) => el.querySelector('[data-testid="cart-ship-to"]')?.getAttribute('data-state') === 'pick');
    expect(c2.querySelector('[data-testid="cart-ship-to"]')!.textContent).toBe('Chọn địa chỉ giao hàng');
  });

  it('bấm + liên tục: không hiện số của giỏ cũ lúc chờ, chỉ hỏi lại một lần khi giỏ đứng yên', async () => {
    quote = (lines) => {
      const qty = lines[0]!.quantity;
      return json({ subtotal: 150_000 * qty, comboDiscount: 10_000 * qty, shippingFee: null, total: null });
    };
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 1 }]);
    const c = await mountOn((el) => text(el, 'cart-total-value') === formatVnd(140_000));
    expect(quoteBodies).toHaveLength(1);

    click(c.querySelector('button[aria-label="Tăng số lượng Dầu gội bồ kết"]'));
    await flush(2);
    click(c.querySelector('button[aria-label="Tăng số lượng Dầu gội bồ kết"]'));
    await flush(2);
    // Đang chờ: tính trên máy (3 × 150.000), không còn dòng giảm của giỏ 1 món.
    expect(text(c, 'cart-total-value')).toBe(formatVnd(450_000));
    expect(c.querySelector('[data-testid="cart-combo-discount"]')).toBeNull();

    await waitUntil(() => text(c, 'cart-total-value') === formatVnd(420_000));
    expect(text(c, 'cart-total-value')).toBe(formatVnd(420_000));
    expect(quoteBodies.map((b) => b.lines[0]!.quantity)).toEqual([1, 3]);
  });

  it('máy chủ từ chối (API cũ bắt buộc địa chỉ): giữ cách tính trên máy, không dòng giảm', async () => {
    quote = () => json({ message: 'address must be an object' }, 400);
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const c = await mountOn(() => quoteBodies.length > 0);
    await flush(4);
    expect(text(c, 'cart-total-value')).toBe(formatVnd(300_000));
    expect(c.querySelector('[data-testid="cart-combo-discount"]')).toBeNull();
    expect(c.querySelector('[data-testid="cart-saving"]')).toBeNull();
  });

  it('đặt hàng không đăng nhập tắt: không hỏi báo giá', async () => {
    putGuestLines([{ variationId: 'v1', slug: 'dau-goi', quantity: 2 }]);
    const r = render(<GuestCartView empty={<p>Giỏ trống</p>} gridClassName="grid" />, clientWith(true));
    mounted.push(r);
    await waitUntil(() => !!r.container.querySelector('[data-state="ok"]'));
    await act(async () => {
      await new Promise((res) => setTimeout(res, 800));
    });
    expect(quoteBodies).toHaveLength(0);
    expect(text(r.container, 'cart-total-value')).toBe(formatVnd(300_000));
  });
});
