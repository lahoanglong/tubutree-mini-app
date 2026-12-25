// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fillBootCopy } from '@tubutree/app-core/shop-copy-boot';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { formatVnd } from '@/lib/format-vnd';

// Dòng giỏ mất giá Giờ vàng (vượt suất, đợt vừa hết suất, khách đã mua hết suất) phải nói lý do trong vùng role=status có sẵn của dòng;
// giá nhảy mà không có lời thì khách tưởng web tự tăng giá.

const state = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  cart: null as unknown,
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/gio-hang',
}));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => state.auth }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: async () => state.cart,
  updateCartItem: async () => state.cart,
  getMyCoupons: async () => [],
  getCouponPreviews: async () => [],
  getCartSelection: async () => {
    throw new Error('chưa mock');
  },
}));

import CartPage from './cart-page';
import { GuestCartView } from './guest-cart-view';
import { GUEST_CART_KEY } from '@/lib/guest-cart/store';
import { GUEST_CART_QUOTE_DEBOUNCE_MS } from '@/lib/guest-cart/use-guest-cart-quote';
import { guestCopy } from '@/lib/guest-checkout/copy';
import { loadActiveFlashSales, resetFlashSales } from '@/lib/use-flash-sales';
import { PUBLIC_CONFIG_FALLBACK } from '@/lib/use-public-config';
import { resetSpentFlash } from '@/lib/use-spent-flash';

const PRODUCT = {
  id: 'p1', slug: 'dau-goi', brand: 'Tubu', name: 'Dầu gội', shortDesc: null, description: '', images: [], thumbnail: null,
  basePrice: 200_000, salePrice: 150_000, certifications: [],
  variations: [{ id: 'v1', sku: 'S1', name: '250ml', retailPrice: 200_000, salePrice: 150_000, stock: 50 }],
};
const FLASH = {
  itemId: 'f1', variationId: 'v1', productSlug: 'dau-goi', flashPrice: 99_000, retailPrice: 200_000, salePrice: 150_000,
  soldCount: 0, quota: 20, perUserLimit: 2, endAt: '2099-01-01T00:00:00Z',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let flashList: unknown[] = [];
let flashFails = false;
let guestQuote: ((quantity: number) => unknown) | null = null;
let mounted: Rendered[] = [];

const waitUntil = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
};
const row = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="cart-line"]')!;
const note = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="cart-flash-note"]')!;
const press = async (c: HTMLElement, what: 'Tăng' | 'Giảm') => {
  click(c.querySelector(`button[aria-label="${what} số lượng Dầu gội"]`));
  await flush(4);
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetFlashSales();
  resetSpentFlash();
  flashList = [FLASH];
  flashFails = false;
  guestQuote = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/products/dau-goi')) return json(PRODUCT);
      if (path.endsWith('/products')) return json({ data: [], meta: { page: 1, limit: 4, total: 0 } });
      if (path.endsWith('/flash-sales/active')) return flashFails ? json({ message: 'Lỗi' }, 500) : json(flashList);
      if (path.endsWith('/checkout/guest/quote')) {
        const body = JSON.parse(String(init?.body)) as { lines: { quantity: number }[] };
        const quote = await guestQuote?.(body.lines[0]!.quantity);
        return quote ? json(quote) : json({ message: 'Lỗi' }, 400);
      }
      return json({});
    }),
  );
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('giỏ khách chưa đăng nhập', () => {
  const open = async (quantity: number, checkoutOn = false) => {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify([{ variationId: 'v1', slug: 'dau-goi', quantity, addedAt: 1 }]));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    qc.setQueryData(['public-config'], { ...PUBLIC_CONFIG_FALLBACK, webGuestCartEnabled: true, webGuestCheckoutEnabled: checkoutOn });
    const r = render(<GuestCartView empty={<p>Giỏ trống</p>} gridClassName="grid" />, qc);
    mounted.push(r);
    await waitUntil(() => !!r.container.querySelector('[data-state="ok"]') && (flashList.length === 0 || row(r.container).textContent!.includes('Giờ vàng')));
    return r.container;
  };
  /** Kho Giờ vàng dùng lại kết quả dưới 10 giây: dời đồng hồ để lần gọi này thật sự hỏi lại. */
  const refetchFlash = async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    await act(async () => void (await loadActiveFlashSales().catch(() => undefined)));
    clock.mockRestore();
    await flush(4);
  };

  it('bấm + quá 2 suất: vùng role=status có sẵn đổi từ trống sang câu lý do; giảm về 2 thì hết câu, giá Giờ vàng trở lại', async () => {
    const c = await open(2);
    const region = note(c);
    expect(region.getAttribute('role')).toBe('status');
    expect(region.textContent).toBe('');
    expect(row(c).textContent).toContain(formatVnd(99_000));

    await press(c, 'Tăng');
    expect(note(c)).toBe(region);
    expect(region.textContent).toBe(fillBootCopy('flash.sheetOverLimit', { n: 2, qty: 3 }));
    expect(row(c).textContent).toContain(formatVnd(450_000));

    await press(c, 'Giảm');
    expect(note(c)).toBe(region);
    expect(region.textContent).toBe('');
    expect(row(c).textContent).toContain(formatVnd(99_000));
  });

  it('đợt còn chạy mà món vừa hết suất (biến khỏi danh sách): giá thường kèm câu "không còn suất"', async () => {
    const c = await open(1);
    flashList = [];
    await refetchFlash();
    expect(row(c).textContent).toContain(formatVnd(150_000));
    expect(note(c).textContent).toBe(fillBootCopy('flash.sheetSpent'));
  });

  it('danh sách Giờ vàng tải lỗi: không báo nhầm là hết suất', async () => {
    const c = await open(1);
    flashFails = true;
    await refetchFlash();
    expect(row(c).textContent).toContain(formatVnd(150_000));
    expect(note(c).textContent).toBe('');
  });

  it('dòng không có Giờ vàng: vùng báo vẫn có mặt và trống', async () => {
    flashList = [];
    const c = await open(3);
    expect(note(c).getAttribute('role')).toBe('status');
    expect(note(c).textContent).toBe('');
  });

  const refuse = (q: number) => ({
    subtotal: 150_000 * q, discount: 0, comboDiscount: 0, shippingFee: 0, total: 150_000 * q, shipTo: null, flashNotice: true,
    items: [{ variationId: 'v1', unitPrice: 150_000, isFlash: false, quantity: q, total: 150_000 * q }],
  });

  it('máy chủ tính giá thường ngay ở 1 món vì khách đã mua hết suất: dòng theo giá máy chủ và nói "không còn suất", không nháy khi bấm + tiếp', async () => {
    guestQuote = refuse;
    const c = await open(1, true);
    await waitUntil(() => note(c).textContent !== '');
    expect(note(c).textContent).toBe(fillBootCopy('flash.sheetSpent'));
    expect(row(c).textContent).toContain(formatVnd(150_000));

    await press(c, 'Tăng');
    expect(note(c).textContent).toBe(fillBootCopy('flash.sheetSpent'));
    expect(row(c).textContent).toContain(formatVnd(300_000));
  });

  it('báo giá về trước danh sách Giờ vàng (lần tải đầu lỗi): danh sách về thì dòng vẫn theo giá máy chủ và nói lý do', async () => {
    guestQuote = refuse;
    flashFails = true;
    flashList = [];
    const c = await open(2, true);
    await waitUntil(() => c.querySelector('[data-testid="cart-ship-estimate"]') !== null);
    expect(note(c).textContent).toBe('');
    flashFails = false;
    flashList = [FLASH];
    await refetchFlash();
    await waitUntil(() => note(c).textContent !== '');
    expect(note(c).textContent).toBe(guestCopy('flashLimit'));
    expect(row(c).textContent).toContain(formatVnd(300_000));
  });

  it('đợt mở trong lúc danh sách Giờ vàng tải lỗi: danh sách về thì hỏi báo giá mới, báo giá cũ không bị coi là máy chủ từ chối suất', async () => {
    guestQuote = refuse;
    flashFails = true;
    flashList = [];
    const c = await open(2, true);
    await waitUntil(() => c.querySelector('[data-testid="cart-ship-estimate"]') !== null);
    const quotes = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/checkout/guest/quote')).length;
    const before = quotes();

    guestQuote = (q) => ({
      ...refuse(q), subtotal: 99_000 * q, total: 99_000 * q, flashNotice: false,
      items: [{ variationId: 'v1', unitPrice: 99_000, isFlash: true, quantity: q, total: 99_000 * q }],
    });
    flashFails = false;
    flashList = [FLASH];
    await refetchFlash();
    expect(note(c).textContent).toBe('');
    expect(row(c).textContent).toContain(formatVnd(198_000));
    await waitUntil(() => quotes() > before);
    expect(quotes()).toBe(before + 1);
    await flush(4);
    expect(note(c).textContent).toBe('');
    expect(row(c).textContent).toContain(formatVnd(198_000));
  });

  const accept = (q: number) => ({
    ...refuse(q), subtotal: 99_000 * q, total: 99_000 * q, flashNotice: false,
    items: [{ variationId: 'v1', unitPrice: 99_000, isFlash: true, quantity: q, total: 99_000 * q }],
  });
  const quoteCount = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/checkout/guest/quote')).length;
  const total = (c: HTMLElement) => c.querySelector('[data-testid="cart-total-value"]')!.textContent;
  const quoted = (c: HTMLElement) => c.querySelector('[data-testid="cart-ship-estimate"]') !== null;

  it('đợt mới mở khi giỏ đang mở, khách đổi số lượng rồi quay lại: báo giá nhớ từ trước đợt không bị coi là từ chối suất', async () => {
    guestQuote = refuse;
    flashList = [];
    const c = await open(2, true);
    await waitUntil(() => quoted(c));
    await press(c, 'Tăng');
    await waitUntil(() => quoteCount() === 2 && quoted(c));

    guestQuote = (q) => (q <= 2 ? accept(q) : refuse(q));
    flashList = [FLASH];
    await refetchFlash();
    await press(c, 'Giảm');
    await act(async () => void (await new Promise((r) => setTimeout(r, GUEST_CART_QUOTE_DEBOUNCE_MS + 200))));
    await waitUntil(() => quoted(c));
    expect(quoted(c)).toBe(true);
    expect(note(c).textContent).toBe('');
    expect(row(c).textContent).toContain(formatVnd(198_000));
    expect(total(c)).toBe(formatVnd(198_000));
  });

  it('danh sách Giờ vàng về đúng lúc báo giá đầu tiên đang bay: hỏi lại, câu trả lời cũ không được dùng', async () => {
    let answerFirst = (_quote: unknown): void => undefined;
    guestQuote = () => new Promise((resolve) => (answerFirst = resolve));
    flashFails = true;
    flashList = [];
    const c = await open(2, true);
    await waitUntil(() => quoteCount() === 1);

    guestQuote = accept;
    flashFails = false;
    flashList = [FLASH];
    await refetchFlash();
    await act(async () => answerFirst(refuse(2)));
    await waitUntil(() => quoteCount() === 2 && quoted(c));
    expect(quoteCount()).toBe(2);
    expect(note(c).textContent).toBe('');
    expect(row(c).textContent).toContain(formatVnd(198_000));
    expect(total(c)).toBe(formatVnd(198_000));
  });

  it('đợt mở mà lượt hỏi lại báo giá bị lỗi: tổng tính cùng giá Giờ vàng với dòng, không giữ tổng của báo giá cũ', async () => {
    guestQuote = refuse;
    flashFails = true;
    flashList = [];
    const c = await open(2, true);
    await waitUntil(() => quoted(c));
    expect(total(c)).toBe(formatVnd(300_000));

    guestQuote = null;
    flashFails = false;
    flashList = [FLASH];
    await refetchFlash();
    await waitUntil(() => quoteCount() === 2);
    await flush(4);
    expect(quoteCount()).toBe(2);
    expect(row(c).textContent).toContain(formatVnd(198_000));
    expect(total(c)).toBe(formatVnd(198_000));
  });

  it('danh sách Giờ vàng làm mới bị lỗi một nhịp: giữ báo giá đang đúng, không hỏi lại', async () => {
    guestQuote = (q) => ({ ...accept(q), comboDiscount: 20_000, total: 99_000 * q - 20_000 });
    const c = await open(2, true);
    await waitUntil(() => quoted(c));
    expect(total(c)).toBe(formatVnd(178_000));
    const before = quoteCount();

    guestQuote = null;
    flashFails = true;
    await refetchFlash();
    await flush(4);
    expect(total(c)).toBe(formatVnd(178_000));
    expect(quoteCount()).toBe(before);
  });

  it('danh sách Giờ vàng làm mới mà món trong giỏ không đổi suất: không hỏi lại báo giá', async () => {
    guestQuote = accept;
    const c = await open(2, true);
    await waitUntil(() => quoted(c));
    const before = quoteCount();
    flashList = [FLASH, { ...FLASH, itemId: 'f2', variationId: 'v-khac', productSlug: 'mon-khac' }];
    await refetchFlash();
    await flush(4);
    expect(quoteCount()).toBe(before);
    expect(total(c)).toBe(formatVnd(198_000));
  });
});

describe('giỏ khách đã đăng nhập', () => {
  const line = (over: Record<string, unknown> = {}) => ({
    id: 'i1', variationId: 'v1', productName: 'Dầu gội', variationName: '250ml', slug: 'dau-goi', thumbnail: null,
    unitPrice: 150_000, quantity: 2, stock: 50, total: 300_000, isFlash: false, flashLimitNotice: null, ...over,
  });
  const cartOf = (item: { total: number }) => ({
    items: [item], couponCode: null, subtotal: item.total, discount: 0, freeship: false, freeshipThreshold: 500_000, itemCount: 2,
  });
  const inDeal = (over: Record<string, unknown> = {}) => cartOf(line({ unitPrice: 99_000, total: 198_000, isFlash: true, flashEndAt: '2099-01-01T00:00:00Z', ...over }));
  const open = async (cart: unknown) => {
    state.auth = { user: { id: 'u' }, status: 'authenticated', initialized: true };
    state.cart = cart;
    const r = render(<CartPage />);
    mounted.push(r);
    await waitUntil(() => !!r.container.querySelector('[data-testid="cart-line"]'));
    return r.container;
  };

  it('vượt suất: câu của máy chủ hiện trong vùng role=status có sẵn, giảm về trong suất thì hết', async () => {
    const c = await open(inDeal());
    const region = note(c);
    expect(region.getAttribute('role')).toBe('status');
    expect(region.textContent).toBe('');

    state.cart = cartOf(line({ quantity: 3, total: 450_000, flashLimitNotice: 'Câu của máy chủ.' }));
    await press(c, 'Tăng');
    expect(note(c)).toBe(region);
    expect(region.textContent).toBe('Câu của máy chủ.');
    expect(row(c).textContent!.split('Câu của máy chủ.')).toHaveLength(2);

    state.cart = inDeal();
    await press(c, 'Giảm');
    expect(note(c)).toBe(region);
    expect(region.textContent).toBe('');
  });

  it('giỏ mở ra đã vượt suất sẵn: có câu của máy chủ, không giữ chỗ trống cho nhãn chưa từng hiện', async () => {
    const c = await open(cartOf(line({ quantity: 3, total: 450_000, flashLimitNotice: 'Câu của máy chủ.' })));
    expect(note(c).textContent).toBe('Câu của máy chủ.');
    expect(c.querySelector('[data-testid="cart-flash-gap"]')).toBeNull();
  });

  it('đợt vừa hết suất: máy chủ trả giá thường không kèm lý do thì dòng nói "không còn suất"', async () => {
    const c = await open(inDeal());
    state.cart = cartOf(line({ quantity: 3, total: 450_000 }));
    await press(c, 'Tăng');
    expect(note(c).textContent).toBe(fillBootCopy('flash.sheetSpent'));
  });

  it('đợt hết giờ: giá về thường là đúng hẹn đã ghi, không báo hết suất', async () => {
    const c = await open(inDeal({ flashEndAt: new Date(Date.now() - 1000).toISOString() }));
    state.cart = cartOf(line({ quantity: 3, total: 450_000 }));
    await press(c, 'Tăng');
    expect(note(c).textContent).toBe('');
  });
});
