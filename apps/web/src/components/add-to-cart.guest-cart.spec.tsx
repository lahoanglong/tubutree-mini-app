// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

// Khách chưa đăng nhập bấm mua khi cờ web.guest_cart_enabled bật: món vào giỏ khách ngay, không sang đăng nhập.
// Cờ tắt (hoặc trình duyệt chặn bộ nhớ) thì giữ lối cũ: nhớ món rồi sang đăng nhập.

const mocks = vi.hoisted(() => ({
  auth: { status: 'idle' as string, initialized: true, user: null as unknown },
  push: vi.fn(),
  addToCart: vi.fn(),
  applyCoupon: vi.fn(),
  getProductStock: vi.fn(),
  getActiveFlashSales: vi.fn(),
  getFlashAllowance: vi.fn(),
  getCart: vi.fn(),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }) }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  addToCart: mocks.addToCart,
  applyCoupon: mocks.applyCoupon,
  getProductStock: mocks.getProductStock,
  getActiveFlashSales: mocks.getActiveFlashSales,
  getFlashAllowance: mocks.getFlashAllowance,
  getCart: mocks.getCart,
}));

import AddToCart from './add-to-cart';
import { resetFlashSales } from '@/lib/use-flash-sales';
import { PUBLIC_CONFIG_FALLBACK } from '@/lib/use-public-config';
import { GUEST_BUY_FLAG_WAIT_MS } from '@/lib/guest-cart/flag';
import { GUEST_CART_KEY, readGuestCart } from '@/lib/guest-cart/store';

const VARIATIONS = [{ id: 'v1', name: '250ml', retailPrice: 200000, salePrice: 150000, stock: 5 }];
const PENDING_ADD_KEY = 'tubu_pending_add';

const clientWith = (flag: boolean | null, guestCheckout?: boolean) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  if (flag !== null) qc.setQueryData(['public-config'], { ...PUBLIC_CONFIG_FALLBACK, webGuestCartEnabled: flag, ...(guestCheckout === undefined ? {} : { webGuestCheckoutEnabled: guestCheckout }) });
  return qc;
};

let mounted: Rendered[] = [];
const mount = async (qc: QueryClient) => {
  const r = render(<AddToCart slug="dau-goi" variations={VARIATIONS} />, qc);
  mounted.push(r);
  await flush();
  return r;
};
// Bản máy tính (nút cạnh số lượng) và thanh dính đáy cùng có mặt trong DOM của jsdom.
const addBtn = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('[data-testid="pdp-add-to-cart"]')!;
const buyBtn = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('[data-testid="pdp-buy-now"]')!;
const tap = async (...els: HTMLElement[]) => {
  await act(async () => {
    for (const el of els) el.click();
  });
};
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const guestQty = () => readGuestCart().find((l) => l.variationId === 'v1')?.quantity ?? 0;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mocks.auth = { status: 'idle', initialized: true, user: null };
  mocks.push.mockReset();
  mocks.addToCart.mockReset();
  mocks.applyCoupon.mockReset();
  mocks.getProductStock.mockReset().mockResolvedValue({ v1: 5 });
  resetFlashSales();
  mocks.getActiveFlashSales.mockReset().mockResolvedValue([]);
  mocks.getCart.mockReset().mockResolvedValue({ items: [], itemCount: 0 });
  mocks.getFlashAllowance.mockReset().mockRejectedValue(new Error('404'));
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AddToCart — giỏ khách (cờ bật)', () => {
  it('bấm "Thêm vào giỏ": món vào giỏ khách, không sang trang nào, báo "Đã thêm vào giỏ!"', async () => {
    const { container } = await mount(clientWith(true));
    await tap(addBtn(container));
    await flush();

    expect(readGuestCart()).toEqual([{ variationId: 'v1', slug: 'dau-goi', quantity: 1, addedAt: expect.any(Number) }]);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.addToCart).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(PENDING_ADD_KEY)).toBeNull();
    expect(container.textContent).toContain('Đã thêm vào giỏ!');
    expect(container.querySelector('a[href="/gio-hang"][aria-label="Xem giỏ hàng"]')!.textContent).toContain('1');
  });

  it('bấm lần hai khi khoá còn giữ (dưới 400ms) không cộng thêm; hết khoá thì bấm lại được', async () => {
    const { container } = await mount(clientWith(true));
    await tap(addBtn(container));
    await flush(1);
    expect(guestQty()).toBe(1);
    expect(addBtn(container).getAttribute('aria-disabled')).toBe('true');

    await tap(addBtn(container));
    await flush(1);
    expect(guestQty()).toBe(1);

    await wait(450);
    expect(addBtn(container).hasAttribute('aria-disabled')).toBe(false);
    await tap(addBtn(container));
    await flush(1);
    expect(guestQty()).toBe(2);
  });

  it('thêm được vào giỏ khách thì bỏ món chờ cũ của chính trang này (nút ở trang đăng nhập không cộng đôi); món chờ của trang khác giữ nguyên', async () => {
    const pend = (slug: string) => sessionStorage.setItem(PENDING_ADD_KEY, JSON.stringify({ variationId: 'v1', quantity: 1, slug, at: Date.now() }));
    const { container } = await mount(clientWith(true));
    pend('mon-khac');
    await tap(addBtn(container));
    await wait(450);
    expect(sessionStorage.getItem(PENDING_ADD_KEY)).not.toBeNull();
    pend('dau-goi');
    await tap(addBtn(container));
    await flush();
    expect(guestQty()).toBe(2);
    expect(sessionStorage.getItem(PENDING_ADD_KEY)).toBeNull();
  });

  it('chạm đúp trong cùng một khung hình chỉ thêm một lần', async () => {
    const { container } = await mount(clientWith(true));
    await tap(addBtn(container), addBtn(container));
    await flush();
    expect(guestQty()).toBe(1);
  });

  const stubConfig = (config: () => Promise<Response>) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (String(url).includes('/config/public') ? config() : new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }))),
    );
  const configAfter = (ms: number, flags: object) => () =>
    new Promise<Response>((resolve) => {
      setTimeout(() => resolve(new Response(JSON.stringify({ ...PUBLIC_CONFIG_FALLBACK, ...flags }), { status: 200, headers: { 'Content-Type': 'application/json' } })), ms);
    });

  it('mạng chậm, cấu hình về sau lúc bấm "Mua ngay": nút báo đang xử lý, chờ rồi sang thẳng /thanh-toan, không bắt đăng nhập; bấm thêm lúc chờ không cộng đôi', async () => {
    stubConfig(configAfter(300, { webGuestCartEnabled: true, webGuestCheckoutEnabled: true }));
    const { container } = await mount(clientWith(null));
    await tap(buyBtn(container));
    expect(mocks.push).not.toHaveBeenCalled();
    expect(buyBtn(container).getAttribute('aria-busy')).toBe('true');
    await tap(buyBtn(container));
    await wait(450);
    await flush();
    expect(mocks.push.mock.calls).toEqual([['/thanh-toan']]);
    expect(guestQty()).toBe(1);
    expect(sessionStorage.getItem(PENDING_ADD_KEY)).toBeNull();
  });

  it('mạng chậm, "Thêm vào giỏ" trước khi cấu hình về: món vào giỏ khách, ở lại trang', async () => {
    stubConfig(configAfter(300, { webGuestCartEnabled: true, webGuestCheckoutEnabled: true }));
    const { container } = await mount(clientWith(null));
    await tap(addBtn(container));
    await wait(450);
    await flush();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(guestQty()).toBe(1);
  });

  it('cấu hình về muộn mà giỏ khách tắt, hoặc cấu hình lỗi: sang đăng nhập như cũ, nút không kẹt', async () => {
    for (const config of [configAfter(100, { webGuestCartEnabled: false }), async () => new Response('{}', { status: 500 })]) {
      mocks.push.mockReset();
      stubConfig(config);
      const { container } = await mount(clientWith(null));
      await tap(buyBtn(container));
      await wait(250);
      await flush();
      expect(mocks.push.mock.calls).toEqual([['/dang-nhap?returnTo=%2Fsan-pham%2Fdau-goi']]);
      expect(JSON.parse(sessionStorage.getItem(PENDING_ADD_KEY)!)).toMatchObject({ variationId: 'v1', quantity: 1, buyNow: true, slug: 'dau-goi', maxQty: 5 });
      expect(readGuestCart()).toEqual([]);
      expect(buyBtn(container).hasAttribute('aria-busy')).toBe(false);
    }
  });

  it('cấu hình đã lỗi trước lúc bấm (mạng chập chờn): bấm "Mua ngay" thì hỏi lại, về được là sang /thanh-toan', async () => {
    let down = true;
    stubConfig(async () => (down ? new Response('{}', { status: 500 }) : configAfter(0, { webGuestCartEnabled: true, webGuestCheckoutEnabled: true })()));
    const { container } = await mount(clientWith(null));
    await wait(100);
    await flush();
    down = false;
    await tap(buyBtn(container));
    await wait(200);
    await flush();
    expect(mocks.push.mock.calls).toEqual([['/thanh-toan']]);
    expect(guestQty()).toBe(1);
  });

  it('khách rời trang trong lúc chờ cấu hình: không kéo họ sang trang khác, không thêm món', async () => {
    stubConfig(configAfter(200, { webGuestCartEnabled: true, webGuestCheckoutEnabled: true }));
    const r = await mount(clientWith(null));
    await tap(buyBtn(r.container));
    r.unmount();
    mounted = [];
    await wait(350);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(readGuestCart()).toEqual([]);
  });

  it('cấu hình không bao giờ về: chờ có hạn rồi mới sang đăng nhập', async () => {
    stubConfig(() => new Promise<Response>(() => {}));
    const { container } = await mount(clientWith(null));
    await tap(buyBtn(container));
    await wait(1_600);
    expect(mocks.push).not.toHaveBeenCalled();
    await wait(GUEST_BUY_FLAG_WAIT_MS - 1_400);
    expect(mocks.push.mock.calls).toEqual([['/dang-nhap?returnTo=%2Fsan-pham%2Fdau-goi']]);
  }, 15_000);

  it('"Mua ngay": món vào giỏ khách rồi sang /gio-hang (đặt hàng cần đăng nhập ở đó)', async () => {
    const { container } = await mount(clientWith(true));
    await tap(buyBtn(container));
    await flush();
    expect(guestQty()).toBe(1);
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith('/gio-hang');
    expect(mocks.addToCart).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(PENDING_ADD_KEY)).toBeNull();
  });

  it('"Mua ngay" khi đặt hàng không đăng nhập bật (web.guest_checkout_enabled): món vào giỏ khách rồi đi thẳng /thanh-toan', async () => {
    const { container } = await mount(clientWith(true, true));
    await tap(buyBtn(container));
    await flush();
    expect(guestQty()).toBe(1);
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith('/thanh-toan');
    expect(mocks.addToCart).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(PENDING_ADD_KEY)).toBeNull();
  });

  it('"Mua ngay" khi đặt hàng không đăng nhập bật mà giỏ khách đã đủ số còn hàng: không cộng thêm, vẫn đi /thanh-toan', async () => {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify([{ variationId: 'v1', slug: 'dau-goi', quantity: 5, addedAt: 1 }]));
    const { container } = await mount(clientWith(true, true));
    await tap(buyBtn(container));
    await flush();
    expect(guestQty()).toBe(5);
    expect(mocks.push).toHaveBeenCalledWith('/thanh-toan');
  });

  it('"Mua ngay", Back rồi "Mua ngay" lần nữa: vẫn một sản phẩm, trang không báo thanh toán gộp', async () => {
    const first = await mount(clientWith(true, true));
    await tap(buyBtn(first.container));
    await flush();
    first.unmount();
    mounted = [];

    const { container } = await mount(clientWith(true, true));
    expect(container.querySelector('[data-section="pdp-flash-limit"]')!.textContent).toBe('');
    expect(container.querySelector('[data-testid="buy-now"]')!.getAttribute('aria-label')).toMatch(/150\.000/);
    await tap(buyBtn(container));
    await flush();
    expect(guestQty()).toBe(1);
    expect(mocks.push.mock.calls).toEqual([['/thanh-toan'], ['/thanh-toan']]);
  });

  it('khách tự thêm 2 vào giỏ trước rồi "Mua ngay" hai lần: giữ phần đã thêm, chỉ tính một lần mua', async () => {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify([{ variationId: 'v1', slug: 'dau-goi', quantity: 2, addedAt: 1 }]));
    const first = await mount(clientWith(true, true));
    await tap(buyBtn(first.container));
    await flush();
    expect(guestQty()).toBe(3);
    first.unmount();
    mounted = [];

    const { container } = await mount(clientWith(true, true));
    expect(container.querySelector('[data-section="pdp-flash-limit"]')!.textContent).toContain('3');
    await tap(buyBtn(container));
    await flush();
    expect(guestQty()).toBe(3);
  });

  it('Giờ vàng giới hạn 2, giỏ có 1 khách tự thêm và 1 từ "Mua ngay": vẫn báo trước rằng thêm nữa là mất giá Giờ vàng', async () => {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify([{ variationId: 'v1', slug: 'dau-goi', quantity: 2, addedAt: 1, buyNow: 1 }]));
    mocks.getActiveFlashSales.mockResolvedValue([
      { itemId: 'f1', variationId: 'v1', productSlug: 'dau-goi', flashPrice: 100000, retailPrice: 200000, salePrice: 150000, soldCount: 0, quota: 50, perUserLimit: 2, endAt: '2099-10-14T16:00:00.000Z' },
    ]);
    const { container } = await mount(clientWith(true, true));
    await flush();
    expect(container.querySelector('[data-section="pdp-flash-limit"]')!.textContent).toBe('Giỏ đã có 2. Thêm 1 thì cả 3 sản phẩm tính giá thường.');
  });

  it('điện thoại, hai phân loại, Back sau "Mua ngay": bảng chọn ghi tiền một sản phẩm và không báo thanh toán gộp', async () => {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify([{ variationId: 'v1', slug: 'dau-goi', quantity: 1, addedAt: 1, buyNow: 1 }]));
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    const two = [...VARIATIONS, { id: 'v2', name: '500ml', retailPrice: 300000, salePrice: 250000, stock: 5 }];
    const r = render(<AddToCart slug="dau-goi" variations={two} />, clientWith(true, true));
    mounted.push(r);
    await flush();
    await tap(r.container.querySelector<HTMLButtonElement>('[data-testid="buy-now"]')!);
    // Bảng chọn vẽ khung trước, phân loại mặc định và giá nút về sau một nhịp.
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Mua ngay · 150.000đ'), { timeout: 5_000 });
    const sheet = document.querySelector('[role="dialog"]')!.textContent!;
    expect(sheet).toContain('Chọn phân loại');
    expect(sheet).not.toContain('sẽ thanh toán cả');
  }, 15_000);

  it('giỏ đang có món khác, bấm "Mua ngay": chỉ món vừa bấm đi thanh toán, món cũ vẫn nằm trong giỏ', async () => {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify([{ variationId: 'v-cu', slug: 'mon-cu', quantity: 1, addedAt: 1 }]));
    const { container } = await mount(clientWith(true, true));
    await tap(buyBtn(container));
    await flush();
    expect(mocks.push).toHaveBeenCalledWith('/thanh-toan');
    expect(readGuestCart().map((l) => l.variationId)).toEqual(['v-cu', 'v1']);
    expect(JSON.parse(sessionStorage.getItem('tubu_guest_checkout_selection') ?? 'null')).toEqual({ itemIds: ['v1'] });
  });

  it('"Mua ngay" khi đặt hàng không đăng nhập tắt rõ ràng: vẫn dừng ở /gio-hang', async () => {
    const { container } = await mount(clientWith(true, false));
    await tap(buyBtn(container));
    await flush();
    expect(mocks.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('"Thêm vào giỏ" không đổi khi đặt hàng không đăng nhập bật: ở lại trang, không sang /thanh-toan', async () => {
    const { container } = await mount(clientWith(true, true));
    await tap(addBtn(container));
    await flush();
    expect(guestQty()).toBe(1);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('"Mua ngay" khi giỏ khách đã đủ số còn hàng: không cộng thêm, vẫn sang /gio-hang', async () => {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify([{ variationId: 'v1', slug: 'dau-goi', quantity: 5, addedAt: 1 }]));
    const { container } = await mount(clientWith(true));
    await tap(buyBtn(container));
    await flush();
    expect(guestQty()).toBe(5);
    expect(mocks.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('trình duyệt chặn bộ nhớ: đi lối cũ (nhớ món, sang đăng nhập)', async () => {
    const { container } = await mount(clientWith(true));
    const realSet = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === GUEST_CART_KEY) throw new DOMException('quota', 'QuotaExceededError');
      return realSet.call(this, key, value);
    });
    await tap(addBtn(container));
    await flush();
    expect(readGuestCart()).toEqual([]);
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fsan-pham%2Fdau-goi');
    expect(JSON.parse(sessionStorage.getItem(PENDING_ADD_KEY)!)).toMatchObject({ variationId: 'v1', quantity: 1 });
  });
});

describe('AddToCart: chọn phân loại không làm hàng chip chạy khỏi ngón tay', () => {
  const TWO = [...VARIATIONS, { id: 'v2', name: '500ml', retailPrice: 300000, salePrice: 250000, stock: 5 }];
  const pick = async (phone: boolean) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: phone && query.includes('max-width'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    const scrollBy = vi.fn();
    vi.stubGlobal('scrollBy', scrollBy);
    const r = render(<AddToCart slug="dau-goi" variations={TWO} />, clientWith(true));
    mounted.push(r);
    await flush();
    const group = r.container.querySelector<HTMLElement>('[data-section="pdp-variation-chips"]')!;
    const chip = group.querySelectorAll('button')[1]!;
    // Khối giá Giờ vàng cao hơn 96px chen vào phía trên khi chip thứ hai được chọn.
    group.getBoundingClientRect = () => ({ top: chip.getAttribute('aria-pressed') === 'true' ? 396 : 300 }) as DOMRect;
    await tap(chip);
    return scrollBy;
  };

  it('điện thoại: cuộn bù đúng phần khối giá phía trên cao thêm', async () => {
    const scrollBy = await pick(true);
    expect(scrollBy.mock.calls).toEqual([[{ top: 96, behavior: 'instant' }]]);
  });

  it('máy tính: không tự cuộn', async () => {
    expect(await pick(false)).not.toHaveBeenCalled();
  });
});

describe('AddToCart — giỏ khách tắt (hành vi cũ)', () => {
  it('"Thêm vào giỏ": nhớ món rồi sang đăng nhập, giỏ khách không đổi', async () => {
    const { container } = await mount(clientWith(false));
    await tap(addBtn(container));
    await flush();
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fsan-pham%2Fdau-goi');
    expect(JSON.parse(sessionStorage.getItem(PENDING_ADD_KEY)!)).toMatchObject({ variationId: 'v1', quantity: 1 });
    expect(readGuestCart()).toEqual([]);
    expect(mocks.addToCart).not.toHaveBeenCalled();
  });

  it('"Mua ngay": nhớ món kèm ý định mua ngay rồi sang đăng nhập', async () => {
    const { container } = await mount(clientWith(false));
    await tap(buyBtn(container));
    await flush();
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fsan-pham%2Fdau-goi');
    expect(JSON.parse(sessionStorage.getItem(PENDING_ADD_KEY)!)).toMatchObject({ variationId: 'v1', quantity: 1, buyNow: true });
    expect(readGuestCart()).toEqual([]);
  });
});
