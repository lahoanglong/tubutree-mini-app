// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

// Dòng nhắc giỏ khách vãng lai thế chỗ hàng 64px của "Quà khách mới" (cờ web.guest_cart_reminder_enabled).
const m = vi.hoisted(() => ({ config: {} as Record<string, unknown>, phase: 'guest', product: vi.fn(), quote: vi.fn(), track: vi.fn(), once: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: async () => m.config } }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => m.phase, useAuthRestoring: () => false }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: null, zaloLoginConfigured: true }) }));
vi.mock('@/lib/client-api', async (orig) => ({ ...(await orig<object>()), apiFetch: m.product }));
vi.mock('@/lib/guest-checkout/api', () => ({ guestCartQuote: m.quote }));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: [], now: 0 }), useFlashSalesReady: () => true }));
vi.mock('@/lib/analytics', () => ({ trackPurchase: m.track, trackOncePerSession: m.once }));

import { GUEST_CART_REMINDER_KEY } from '@/lib/guest-cart/reminder';
// Nạp sẵn mô-đun tải lười, để ca đầu không phụ thuộc máy biên dịch nó nhanh hay chậm.
import './guest-cart-reminder';
import { NewCustomerGift } from './new-customer-gift';

const HOUR = 3_600_000;
const CONFIG = { freeshipThreshold: 199_000, subscribeDiscountPct: 0.1, webGuestCartEnabled: true, webGuestCheckoutEnabled: true, guestCartReminderEnabled: true };
const product = (id: string, price: number, stock = 9) => ({
  id: `p-${id}`,
  slug: `sp-${id}`,
  brand: 'Tubu',
  name: `Món ${id}`,
  thumbnail: null,
  images: [],
  basePrice: price,
  salePrice: null,
  variations: [{ id: `v-${id}`, sku: id, name: 'Mặc định', attributes: {}, retailPrice: price, salePrice: null, stock }],
});
let products: Record<string, ReturnType<typeof product>>;
const put = (...items: [string, number][]) =>
  localStorage.setItem('tubu.guestCart.v1', JSON.stringify(items.map(([id, ago]) => ({ variationId: `v-${id}`, slug: `sp-${id}`, quantity: 1, addedAt: Date.now() - ago }))));

let mounted: Rendered | null = null;
async function mount(wait = 800) {
  mounted = render(<NewCustomerGift />);
  await flush(8);
  await act(async () => {
    await new Promise((r) => setTimeout(r, wait));
  });
  await flush(4);
  return mounted.container;
}
const row = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="guest-cart-reminder"]');

beforeEach(() => {
  localStorage.clear();
  m.config = { ...CONFIG };
  m.phase = 'guest';
  products = { a: product('a', 80_000), b: product('b', 50_000), c: product('c', 10_000), d: product('d', 5_000) };
  m.product.mockReset().mockImplementation(async (path: string) => {
    const p = products[path.replace('/products/sp-', '')];
    if (!p) throw new Error(`đường lạ ${path}`);
    return p;
  });
  m.quote.mockReset().mockImplementation(async (lines: { variationId: string; quantity: number }[]) => ({
    subtotal: lines.reduce((s, l) => s + products[l.variationId.slice(2)]!.variations[0]!.retailPrice * l.quantity, 0),
    comboDiscount: 0,
    shippingFee: null,
    total: null,
    shipTo: null,
  }));
  m.track.mockReset();
  m.once.mockReset();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('NewCustomerGift: nhắc giỏ khách quay lại', () => {
  it('giỏ cũ: hiện tối đa 3 ảnh, tiền theo báo giá máy chủ (đã trừ giảm combo), còn thiếu bao nhiêu và lối tới giỏ; ghi sự kiện hiện và bấm', async () => {
    put(['a', HOUR], ['b', HOUR], ['c', HOUR], ['d', 0]);
    m.quote.mockResolvedValue({ subtotal: 145_000, comboDiscount: 5_000, shippingFee: null, total: null, shipTo: null });
    const r = row(await mount())!;
    expect(r.querySelectorAll('[data-testid="guest-cart-reminder-thumb"]')).toHaveLength(3);
    expect(r.textContent).toContain('140.000đ');
    expect(r.textContent).toContain('54.000đ');
    expect(r.querySelector('a')!.getAttribute('href')).toBe('/gio-hang');
    expect(r.style.height).toBe('64px');
    expect(m.once).toHaveBeenCalledWith(expect.any(String), 'guest_cart_reminder', { action: 'shown' });
    r.addEventListener('click', (e) => e.preventDefault(), true);
    click(r.querySelector('a'));
    expect(m.track).toHaveBeenCalledWith('guest_cart_reminder', { action: 'open' });
  });

  it('tạm ngưng đặt hàng: không nhắc giỏ; mở lại thì nhắc', async () => {
    put(['a', HOUR]);
    m.config = { ...CONFIG, orderingPaused: true };
    expect(row(await mount())).toBeNull();
    expect(m.once).not.toHaveBeenCalled();
    mounted!.unmount();
    m.config = { ...CONFIG };
    expect(row(await mount())).not.toBeNull();
  });

  it.each([
    [
      'cờ tắt',
      () => {
        delete m.config.guestCartReminderEnabled;
        put(['a', HOUR]);
      },
    ],
    ['giỏ trống', () => {}],
    ['giỏ mới thêm', () => put(['a', 60_000])],
    [
      'đã ẩn',
      () => {
        put(['a', HOUR]);
        localStorage.setItem(GUEST_CART_REMINDER_KEY, String(Date.now() + HOUR));
      },
    ],
    [
      'chưa rõ phiên',
      () => {
        put(['a', HOUR]);
        m.phase = 'loading';
      },
    ],
  ])('%s: không nhắc, không gọi API nào của giỏ', async (_name, setup) => {
    setup();
    const c = await mount();
    expect(row(c)).toBeNull();
    expect(c.querySelector('section[aria-label="Quà khách mới"]')).not.toBeNull();
    expect(m.product).not.toHaveBeenCalled();
    expect(m.quote).not.toHaveBeenCalled();
    expect(m.once).not.toHaveBeenCalled();
  });

  it('món hết hàng không tính tiền, không gửi đi báo giá; hết sạch thì không nhắc', async () => {
    products.b = product('b', 50_000, 0);
    put(['a', HOUR], ['b', HOUR]);
    const r = row(await mount())!;
    expect(r.textContent).toContain('80.000đ');
    expect(r.querySelectorAll('[data-testid="guest-cart-reminder-thumb"]')).toHaveLength(1);
    expect(m.quote).toHaveBeenCalledWith([{ variationId: 'v-a', quantity: 1 }]);
    mounted!.unmount();
    products.a = product('a', 80_000, 0);
    m.quote.mockClear();
    expect(row(await mount())).toBeNull();
    expect(m.quote).not.toHaveBeenCalled();
  });

  it('không tải được giá một món: không nhắc (không hiện tổng thiếu)', async () => {
    put(['a', HOUR], ['x', HOUR]);
    expect(row(await mount(2_500))).toBeNull();
  });

  it('đang chờ báo giá: chưa hiện số nào; báo giá lỗi: dùng giá sản phẩm vừa lấy từ máy chủ như trang giỏ', async () => {
    let fail!: (e: Error) => void;
    m.quote.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    put(['a', HOUR]);
    const c = await mount();
    expect(row(c)).toBeNull();
    fail(new Error('mạng'));
    await flush(4);
    expect(row(c)!.textContent).toContain('80.000đ');
  });

  it('đủ mốc: nói đã được miễn phí giao, không còn số thiếu', async () => {
    products.a = product('a', 250_000);
    put(['a', HOUR]);
    expect(row(await mount())!.textContent).toContain('Đã được miễn phí giao hàng');
  });

  it('máy chủ báo giỏ ngoài khu giao: không hứa miễn phí giao, chỉ nói số món', async () => {
    products.a = product('a', 250_000);
    m.quote.mockResolvedValue({ subtotal: 250_000, comboDiscount: 0, shippingFee: null, total: null, shipTo: null, zoneHint: { code: 'X', zones: [], message: 'x' } });
    put(['a', HOUR]);
    const r = row(await mount())!;
    expect(r.textContent).toContain('1 món trong giỏ');
    expect(r.textContent).not.toContain('miễn phí');
  });

  it('giỏ hết sạch hàng: mở rồi gập chi tiết quà không dựng lại nút, con trỏ bàn phím ở nguyên', async () => {
    products.a = product('a', 80_000, 0);
    put(['a', HOUR]);
    const c = await mount();
    const btn = c.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    btn.focus();
    for (const expanded of ['true', 'false']) {
      click(btn);
      await flush(3);
      expect(btn.isConnected).toBe(true);
      expect(document.activeElement).toBe(btn);
      expect(btn.getAttribute('aria-expanded')).toBe(expanded);
    }
  });

  it('bấm ẩn: trả lại Quà khách mới ngay, nhớ 7 ngày, ghi sự kiện', async () => {
    put(['a', HOUR]);
    const c = await mount();
    expect(c.querySelector('section')!.getAttribute('aria-label')).toBe('Giỏ hàng của bạn');
    click(row(c)!.querySelector('button'));
    await flush(3);
    expect(row(c)).toBeNull();
    expect(c.querySelector('section')!.getAttribute('aria-label')).toBe('Quà khách mới');
    expect(Number(localStorage.getItem(GUEST_CART_REMINDER_KEY))).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    expect(m.track).toHaveBeenCalledWith('guest_cart_reminder', { action: 'dismiss' });
  });
});
