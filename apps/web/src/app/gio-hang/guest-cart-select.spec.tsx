// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, render, type Rendered } from '@/test-utils/dom';

// Giỏ khách chưa đăng nhập: chọn món để thanh toán và chia theo nơi giao, như giỏ của tài khoản.

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/gio-hang',
}));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: null, status: 'idle', initialized: true }) }));

import { GuestCartView } from './guest-cart-view';
import { resetFlashSales } from '@/lib/use-flash-sales';
import { PUBLIC_CONFIG_FALLBACK } from '@/lib/use-public-config';
import { GUEST_CART_KEY } from '@/lib/guest-cart/store';

const PICK_KEY = 'tubu_guest_checkout_selection';
const product = (id: string, name: string, price: number, fulfiller: { kind: string; name: string }, stock = 5) => ({
  id: `p-${id}`, slug: id, brand: 'Tubu', name, shortDesc: null, description: '', images: [], thumbnail: null, basePrice: price, salePrice: null, certifications: [], fulfiller,
  variations: [{ id: `v-${id}`, sku: id, name: '', retailPrice: price, salePrice: null, stock }],
});
const TUBU = { kind: 'TUBU', name: 'Tubu Tree' };
const PRODUCTS = [
  product('het-hang', 'Món hết hàng', 40_000, TUBU, 0),
  product('dau-goi', 'Dầu gội', 150_000, TUBU),
  product('xa-bong', 'Xà bông', 60_000, TUBU),
  product('ga-ta', 'Gà ta', 180_000, { kind: 'MERCHANT', name: 'Chợ Deli' }),
];
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

let asked: { variationId: string; quantity: number }[][] = [];
let quoteExtra: Record<string, unknown> = {};
let quoteFor: ((ids: string[]) => Response) | null = null;
let mounted: Rendered[] = [];
const waitUntil = async (cond: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
};
const open = async (slugs: string[], checkoutOn = true) => {
  localStorage.setItem(GUEST_CART_KEY, JSON.stringify(slugs.map((s) => ({ variationId: `v-${s}`, slug: s, quantity: 1, addedAt: 1 }))));
  const config = { ...PUBLIC_CONFIG_FALLBACK, webGuestCartEnabled: true, webGuestCheckoutEnabled: checkoutOn };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/config/public')) return json(config);
      if (path.endsWith('/flash-sales/active')) return json([]);
      if (path.endsWith('/checkout/guest/quote')) {
        const { lines } = JSON.parse(String(init?.body)) as { lines: { variationId: string; quantity: number }[] };
        asked.push(lines);
        if (quoteFor) return quoteFor(lines.map((l) => l.variationId));
        const subtotal = lines.reduce((s, l) => s + PRODUCTS.find((p) => `v-${p.slug}` === l.variationId)!.basePrice * l.quantity, 0);
        return json({ subtotal, comboDiscount: 0, shippingFee: null, total: null, ...quoteExtra });
      }
      const hit = PRODUCTS.find((p) => path.endsWith(`/products/${p.slug}`));
      return json(hit ?? { data: [], meta: { page: 1, limit: 4, total: 0 } });
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } } });
  qc.setQueryData(['public-config'], config);
  const r = render(<GuestCartView empty={<p>Giỏ trống</p>} gridClassName="grid" />, qc);
  mounted.push(r);
  await waitUntil(() => r.container.querySelectorAll('[data-testid="cart-line"]').length === slugs.length);
  return r.container;
};
const box = (c: HTMLElement, name: string) => c.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="${name}"]`);
const cta = (c: HTMLElement) => c.querySelector('a[data-testid="guest-cart-login"]');
const text = (c: HTMLElement, id: string) => c.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
const picked = () => JSON.parse(sessionStorage.getItem(PICK_KEY)!) as { itemIds: string[] | null };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetFlashSales();
  asked = [];
  quoteExtra = {};
  quoteFor = null;
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

describe('Giỏ khách: chọn món', () => {
  it('bỏ chọn một món: tổng và báo giá chỉ còn món đang chọn, Đặt hàng mang đúng lựa chọn; món bỏ chọn vẫn ở giỏ', async () => {
    const c = await open(['dau-goi', 'xa-bong']);
    expect(box(c, 'Chọn tất cả sản phẩm')!.checked).toBe(true);
    expect(text(c, 'cart-total-value')).toBe('210.000đ');
    click(box(c, 'Chọn Xà bông để thanh toán'));
    expect(text(c, 'cart-total-value')).toBe('150.000đ');
    expect(box(c, 'Chọn tất cả sản phẩm')!.checked).toBe(false);
    await waitUntil(() => asked.length > 0);
    expect(asked.at(-1)).toEqual([{ variationId: 'v-dau-goi', quantity: 1 }]);
    expect(c.querySelectorAll('[data-testid="cart-line"]')).toHaveLength(2);
    click(cta(c));
    expect(picked()).toEqual({ itemIds: ['v-dau-goi'] });
  });

  it('chọn đủ: Đặt hàng ghi là cả giỏ, xoá lựa chọn cũ của lần Mua ngay trước', async () => {
    sessionStorage.setItem(PICK_KEY, JSON.stringify({ itemIds: ['v-dau-goi'] }));
    const c = await open(['dau-goi', 'xa-bong']);
    click(cta(c));
    expect(picked()).toEqual({ itemIds: null });
  });

  it('bỏ chọn hết: không đặt được, nói lý do; chọn lại tất cả thì đặt được', async () => {
    const c = await open(['dau-goi', 'xa-bong']);
    click(box(c, 'Chọn tất cả sản phẩm'));
    expect(cta(c)).toBeNull();
    const off = Array.from(c.querySelectorAll<HTMLButtonElement>('button[data-testid="guest-cart-login"]'));
    expect(off.length).toBeGreaterThan(0);
    expect(off.every((b) => b.disabled)).toBe(true);
    expect(c.textContent).toContain('Chọn ít nhất một sản phẩm để thanh toán.');
    click(box(c, 'Chọn tất cả sản phẩm'));
    expect(cta(c)).not.toBeNull();
  });

  it.each([
    ['mọi món', 'xa-bong', 'Chọn tất cả sản phẩm'],
    ['món còn hàng duy nhất', 'het-hang', 'Chọn Dầu gội để thanh toán'],
  ])('bỏ chọn %s rồi bấm "Giao tới": trang thanh toán nhận lựa chọn rỗng, không phải cả giỏ', async (_n, other, name) => {
    const c = await open(['dau-goi', other]);
    click(box(c, name));
    click(c.querySelector('a[data-testid="cart-ship-to"]'));
    expect(picked()).toEqual({ itemIds: [] });
  });

  it('đơn phải đăng nhập: chọn một phần thì đăng nhập xong vào thẳng thanh toán đúng phần đó; chọn đủ thì về giỏ', async () => {
    quoteExtra = { loginRequired: true, blockedPaymentMethods: { COD: 'Đơn này cần đăng nhập.' } };
    const c = await open(['ga-ta', 'xa-bong']);
    await waitUntil(() => c.querySelector('[data-testid="cart-payment-notice"]') !== null);
    expect(cta(c)!.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fgio-hang');
    click(box(c, 'Chọn Xà bông để thanh toán'));
    expect(cta(c)!.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fthanh-toan%3Fcan-dang-nhap%3D1');
    click(cta(c));
    expect(picked()).toEqual({ itemIds: ['v-ga-ta'] });
  });

  describe('đơn phải đăng nhập, khách bỏ món đắt rồi báo giá không về được', () => {
    const NEED_LOGIN = { subtotal: 240_000, comboDiscount: 0, shippingFee: null, total: null, loginRequired: true, blockedPaymentMethods: { COD: 'Đơn này cần đăng nhập.' } };
    const serverError = () => new Response('{"message":"Lỗi máy chủ"}', { status: 500 });
    const hrefs = (c: HTMLElement) => [...c.querySelectorAll('a[data-testid="guest-cart-login"]')].map((a) => a.getAttribute('href'));
    const notice = (c: HTMLElement) => c.querySelector('[data-testid="cart-payment-notice"]');
    const dropExpensive = async (failing: () => Response) => {
      quoteFor = (ids) => (ids.includes('v-ga-ta') ? json(NEED_LOGIN) : failing());
      const c = await open(['ga-ta', 'xa-bong']);
      await waitUntil(() => notice(c) !== null);
      expect(hrefs(c)).toEqual(['/dang-nhap?returnTo=%2Fgio-hang', '/dang-nhap?returnTo=%2Fgio-hang']);
      click(box(c, 'Chọn Gà ta để thanh toán'));
      await waitUntil(() => asked.length === 2);
      expect(asked.at(-1)).toEqual([{ variationId: 'v-xa-bong', quantity: 1 }]);
      await waitUntil(() => notice(c) === null, 1000);
      return c;
    };

    it.each([
      ['máy chủ lỗi', serverError],
      ['quá lượt hỏi', () => new Response('{"message":"Thử lại sau"}', { status: 429 })],
      ['số trả về hỏng', () => json({ comboDiscount: 0, shippingFee: null, total: null })],
    ])('%s: nút trở lại Đặt hàng, bỏ câu báo của giỏ cũ, mang đúng món còn chọn', async (_n, failing) => {
      const c = await dropExpensive(failing);
      expect(hrefs(c)).toEqual(['/thanh-toan', '/thanh-toan']);
      expect(notice(c)).toBeNull();
      click(cta(c));
      expect(picked()).toEqual({ itemIds: ['v-xa-bong'] });
    });

    it('chọn lại món đắt: lại mời đăng nhập', async () => {
      const c = await dropExpensive(serverError);
      expect(notice(c)).toBeNull();
      click(box(c, 'Chọn Gà ta để thanh toán'));
      await waitUntil(() => notice(c) !== null);
      expect(hrefs(c)).toEqual(['/dang-nhap?returnTo=%2Fgio-hang', '/dang-nhap?returnTo=%2Fgio-hang']);
    });
  });

  it('đặt hàng không đăng nhập tắt: đăng nhập chuyển cả giỏ nên không có ô chọn', async () => {
    const c = await open(['dau-goi', 'xa-bong'], false);
    expect(c.querySelector('input[type="checkbox"]')).toBeNull();
    expect(cta(c)!.getAttribute('href')).toContain('/dang-nhap');
  });
});

describe('Giỏ khách: hàng của nhiều nơi giao', () => {
  it('hàng Tubu lẫn hàng Chợ Deli: báo "2 kiện giao riêng", mỗi món nằm dưới tên nơi giao của nó', async () => {
    const c = await open(['ga-ta', 'dau-goi']);
    expect(text(c, 'parcel-summary')).toBe('2 kiện giao riêng');
    const heads = Array.from(c.querySelectorAll('[data-testid="parcel-head"]')).map((h) => h.parentElement!.textContent ?? '');
    expect(heads).toHaveLength(2);
    expect(heads[0]).toContain('Tubu Tree');
    expect(heads[0]).toContain('Dầu gội');
    expect(heads[0]).not.toContain('Gà ta');
    expect(heads[1]).toContain('Chợ Deli');
    expect(heads[1]).toContain('Gà ta');
  });

  it('giỏ toàn hàng Tubu: không có đầu kiện, không báo số kiện', async () => {
    const c = await open(['dau-goi', 'xa-bong']);
    expect(c.querySelector('[data-testid="parcel-summary"]')).toBeNull();
    expect(c.querySelector('[data-testid="parcel-head"]')).toBeNull();
  });
});

describe('Giỏ khách: nhớ món đã bỏ chọn và đếm kiện theo món đang chọn', () => {
  it('mở lại giỏ (kể cả tab mới) thì món đã bỏ chọn vẫn bỏ, tăng số lượng ngay tại giỏ cũng vậy', async () => {
    const first = await open(['dau-goi', 'xa-bong']);
    click(box(first, 'Chọn Xà bông để thanh toán'));
    click(first.querySelector('button[aria-label="Tăng số lượng Xà bông"]'));
    expect(box(first, 'Chọn Xà bông để thanh toán')!.checked).toBe(false);
    mounted.pop()!.unmount();
    sessionStorage.clear();
    const again = await open(['dau-goi', 'xa-bong']);
    expect(box(again, 'Chọn Xà bông để thanh toán')!.checked).toBe(false);
    expect(box(again, 'Chọn Dầu gội để thanh toán')!.checked).toBe(true);
    expect(text(again, 'cart-total-value')).toBe('150.000đ');
  });

  it('bỏ chọn hết món của một gian thì không còn ghi "2 kiện giao riêng"', async () => {
    const c = await open(['ga-ta', 'xa-bong']);
    expect(text(c, 'parcel-summary')).toBe('2 kiện giao riêng');
    click(box(c, 'Chọn Gà ta để thanh toán'));
    expect(text(c, 'parcel-summary')).toBeNull();
  });
});
