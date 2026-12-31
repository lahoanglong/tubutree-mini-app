// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

/** Quà vòng quay đang trong giỏ phải còn thấy khi admin tắt cờ `event_wheel.enabled` (cấu hình công khai trả `eventWheelEnabled: false`). */
const state = vi.hoisted(() => ({ items: [] as unknown[], gift: null as unknown, outOfStock: undefined as unknown, asked: 0, threshold: 199_000 }));
vi.mock('next/navigation', async (orig) => ({
  ...(await orig<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: { id: 'u' }, status: 'authenticated', initialized: true }) }));
vi.mock('@/lib/shop-client', async (orig) => ({
  ...(await orig<typeof import('@/lib/shop-client')>()),
  getCart: async () => ({ items: state.items, couponCode: null, subtotal: 150_000, discount: 0, freeship: false, freeshipThreshold: state.threshold, itemCount: state.items.length }),
  getPublicConfig: async () => ({ freeshipThreshold: 199_000, eventWheelEnabled: false }),
  getMyCoupons: async () => [],
  getCouponPreviews: async () => [],
}));
vi.mock('@/lib/core-http', async (orig) => {
  const real = await orig<typeof import('@/lib/core-http')>();
  return {
    ...real,
    coreHttp: {
      ...real.coreHttp,
      get: async (path: string) => {
        if (path !== '/event-wheel/cart-gift') throw new Error(`chưa mock ${path}`);
        state.asked += 1;
        return { gift: state.gift, suggestions: [], ...(state.outOfStock ? { outOfStock: state.outOfStock } : {}) };
      },
    },
  };
});

import CartPage from './cart-page';

const GIFT = {
  claimId: 'c1', label: 'Ly tre', productName: 'Ly tre Pineboo', imageUrl: null, expiresAt: '2027-01-05T00:00:00Z',
  freeshipThresholdVnd: 199_000, flatFee: 19_000, freeLine: 'Đơn đã được miễn phí giao', moreLine: 'Mua thêm {0} để được miễn phí giao',
};
const LINE = { id: 'i1', variationId: 'v1', productName: 'Dầu gội bồ kết', variationName: '500ml', slug: 'dau-goi', thumbnail: null, unitPrice: 150_000, quantity: 1, stock: 5, total: 150_000 };

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CartPage />);
  mounted.push(r);
  await flush(8);
  return r.container;
};
beforeAll(async () => {
  await import('@/components/event-wheel/gift-card');
});
beforeEach(() => {
  state.asked = 0;
  state.threshold = 199_000;
  state.gift = GIFT;
  state.outOfStock = undefined;
  state.items = [LINE];
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
});

describe('/gio-hang: bấm quà mở trang món', () => {
  it('quà là liên kết tới trang món, ghi rõ giao cùng đơn', async () => {
    state.gift = { ...GIFT, slug: 'ly-tre' };
    const card = (await mount()).querySelector('.tubu-gift-card')!;
    const link = card.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/san-pham/ly-tre');
    expect(link.textContent).toContain('Ly tre Pineboo');
    expect(link.querySelector('button')).toBeNull();
    expect(card.textContent).toContain('Quà giao cùng đơn hàng');
  });

  it('API cũ chưa trả slug: không có liên kết chết', async () => {
    expect((await mount()).querySelector('.tubu-gift-card a')).toBeNull();
  });
});

describe('/gio-hang: quà vòng quay khi cờ vòng quay tắt', () => {
  it('giỏ có hàng: vẫn thấy quà', async () => {
    expect((await mount()).textContent).toContain('Ly tre Pineboo');
  });

  it('thẻ quà cùng kiểu thẻ "Quà tặng", có ảnh, nằm trong nhóm hàng Tubu Tree ngay sau món cuối', async () => {
    state.gift = { ...GIFT, imageUrl: 'https://cdn.example.vn/ly-tre.jpg', listPrice: 45_000 };
    const c = await mount();
    const card = c.querySelector('.tubu-gift-card')!;
    expect(card.textContent).toContain('Quà vòng quay');
    expect(card.textContent).toContain('Ly tre Pineboo');
    expect(card.textContent).toContain('45.000');
    expect(card.textContent).toContain('x1');
    expect(card.querySelector('img')?.getAttribute('src')).toContain('ly-tre.jpg');
    const group = card.closest('.tubu-cart-group')!;
    expect(group.textContent).toContain('Dầu gội bồ kết');
    expect(group.lastElementChild!.contains(card)).toBe(true);
    // "Bỏ quà" gỡ ngay, không mở tấm chọn quà.
    const drop = [...card.querySelectorAll('button')].find((b) => b.textContent === 'Bỏ quà')!;
    expect(drop.hasAttribute('aria-haspopup')).toBe(false);
    expect(c.querySelectorAll('[aria-label="Quà tặng sự kiện"]')).toHaveLength(1);
  });

  it('giỏ chỉ có quà: vẫn có lối đặt đơn nhận quà', async () => {
    state.items = [];
    const c = await mount();
    const go = [...c.querySelectorAll('a')].find((a) => a.textContent === 'Đặt đơn nhận quà');
    expect(go?.getAttribute('href')).toBe('/thanh-toan');
    const line = c.querySelector('[aria-label="Quà tặng sự kiện"] [role=status]')?.textContent?.replace(/\s/g, ' ');
    expect(line).toBe('Đơn chỉ có quà tính phí giao 19.000đ. Mua thêm đủ 199.000đ để được miễn phí giao.');
  });

  it.each([
    [0, 'Đơn đã được miễn phí giao'],
    [99_000, 'Đơn chỉ có quà tính phí giao 19.000đ. Mua thêm đủ 99.000đ để được miễn phí giao.'],
  ])('giỏ chỉ có quà, ngưỡng miễn phí của khách là %i: nói theo ngưỡng đó', async (threshold, expected) => {
    state.items = [];
    state.threshold = threshold;
    const c = await mount();
    const line = c.querySelector('[aria-label="Quà tặng sự kiện"] [role=status]')?.textContent?.replace(/\s/g, ' ');
    expect(line).toBe(expected);
  });

  it.each([['giỏ có hàng', [LINE]], ['giỏ chỉ có quà', []]])('%s, quà tạm hết hàng: nói rõ, không mời đặt đơn nhận quà', async (_name, items) => {
    state.items = items;
    state.gift = null;
    state.outOfStock = { claimId: 'c1', label: 'Ly tre', line: 'Quà tạm hết hàng.' };
    const c = await mount();
    const card = c.querySelector('[aria-label="Quà tặng sự kiện"]');
    expect(card?.textContent).toContain('Ly tre');
    expect(card?.querySelector('[role=status]')?.textContent).toBe('Quà tạm hết hàng.');
    expect(c.textContent).not.toContain('Đặt đơn nhận quà');
  });

  it('khách không có quà: giỏ như cũ', async () => {
    state.gift = null;
    const c = await mount();
    expect(c.textContent).toContain('Dầu gội bồ kết');
    expect(c.querySelector('[aria-label="Quà tặng sự kiện"]')).toBeNull();
    expect(state.asked).toBe(1);
  });
});
