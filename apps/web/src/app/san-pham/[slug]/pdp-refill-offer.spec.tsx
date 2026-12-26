// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pdpRefillOffer } from '@tubutree/app-core/refill/refill-saving';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Cùng ý nghĩa thẻ gói Refill trang chi tiết Mini App (product-detail-information.spec): một khối cho mọi khách, "+ Thêm" một chạm.
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  track: vi.fn(),
  addGuest: vi.fn(),
  phase: 'authenticated',
  guest: { enabled: false, pending: false },
  flash: [] as object[],
  cart: { items: [] as object[] },
  cartHang: false,
}));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/shop-client')>()), getCart: async () => (mocks.cartHang ? new Promise<never>(() => {}) : mocks.cart) }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/use-flash-sales', () => ({ useActiveFlashSales: () => [], useRunningFlash: () => ({ flash: mocks.flash, now: Date.now() }) }));
vi.mock('@/lib/cart-key', () => ({ cartStorefrontSlug: () => null, useCartKey: () => ['cart', null], cartKey: () => ['cart', null] }));
vi.mock('@/lib/guest-cart/flag', () => ({ useGuestCartFlag: () => mocks.guest }));
vi.mock('@/lib/analytics', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/analytics')>()), trackWebEvent: mocks.track }));
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }) }));
vi.mock('@/lib/guest-cart/store', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/guest-cart/store')>();
  return { ...real, addGuestLine: (...a: Parameters<typeof real.addGuestLine>) => (mocks.addGuest(...a), real.addGuestLine(...a)) };
});

import { PdpRefillOfferBlock } from './pdp-refill-offer';

const OFFER = {
  productId: 'p-refill', slug: 'refill-nuoc-rua-chen-10l', name: 'Túi Refill nước rửa chén 10L', thumbnail: null, variationId: 'v-refill',
  price: 890_000, compareAt: null, sizeLabel: '10L', inStock: true, tubu: true,
};
const VIEW = pdpRefillOffer({ name: 'Nước rửa chén 500ml', price: 68_000 }, OFFER)!;
const FLASH_VIEW = pdpRefillOffer({ name: 'Nước rửa chén 500ml', price: 68_000 }, OFFER, { packFlashPrice: 690_000 })!;
const PACK_FLASH = { productSlug: 'refill-nuoc-rua-chen-10l', variationId: 'v-refill', flashPrice: 690_000, retailPrice: 890_000, perUserLimit: 1 };
const CART = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 199000, itemCount: 1 };

let mounted: Rendered[] = [];
const mount = async (props: Partial<React.ComponentProps<typeof PdpRefillOfferBlock>> = {}) => {
  const r = render(<PdpRefillOfferBlock view={VIEW} {...props} />);
  mounted.push(r);
  await flush(4);
  return r.container;
};

beforeEach(() => {
  mocks.phase = 'authenticated';
  mocks.guest = { enabled: false, pending: false };
  mocks.flash = [];
  mocks.cart = { items: [] };
  mocks.cartHang = false;
  mocks.get.mockReset().mockResolvedValue({ items: [] });
  mocks.post.mockReset().mockResolvedValue(CART);
  mocks.push.mockReset();
  mocks.refresh.mockReset();
  mocks.addGuest.mockReset();
  mocks.track.mockReset();
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  document.body.innerHTML = '';
});

describe('PdpRefillOfferBlock: giá Giờ vàng của gói (tubu-w386e)', () => {
  const metaOf = (c: HTMLElement) => c.querySelector('[data-testid="pdp-refill-open"]')!.textContent;

  it('gói đang Giờ vàng, giỏ chưa có gói: thẻ ghi giá Giờ vàng 690.000đ', async () => {
    mocks.flash = [PACK_FLASH];
    const c = await mount({ view: FLASH_VIEW });
    expect(metaOf(c)).toBe('Chọn túi Refill 10L690.000đ');
    expect(c.querySelector('[data-testid="pdp-refill-add"]')!.getAttribute('aria-label')).toContain('690.000đ');
  });

  it('admin đổi giá Giờ vàng sau khi trang được dựng (690.000đ → 650.000đ): thẻ ghi giá của danh sách hiện tại, khớp giỏ', async () => {
    mocks.flash = [{ ...PACK_FLASH, flashPrice: 650_000 }];
    const c = await mount({ view: FLASH_VIEW });
    expect(metaOf(c)).toBe('Chọn túi Refill 10L650.000đ');
    expect(c.querySelector('[data-testid="pdp-refill-add"]')!.getAttribute('aria-label')).toContain('650.000đ');
  });

  it('giỏ đã có 1 gói (suất 1): thêm 1 làm cả dòng mất giá Giờ vàng, thẻ ghi số giỏ sẽ tăng thật 1.090.000đ kèm câu nhắc, không hứa 690.000đ, bỏ tiêu đề tiết kiệm', async () => {
    mocks.flash = [PACK_FLASH];
    mocks.cart = { items: [{ variationId: 'v-refill', quantity: 1 }] };
    const c = await mount({ view: FLASH_VIEW });
    expect(metaOf(c)).toContain('1.090.000đ');
    expect(metaOf(c)).not.toContain('690.000đ');
    expect(metaOf(c)).not.toContain('tiết kiệm');
    expect(c.querySelector('[data-testid="pdp-refill-note"]')!.textContent).toBe('Giỏ đã có 1. Thêm 1 thì cả 2 sản phẩm tính giá thường.');
    expect(c.querySelector('[data-testid="pdp-refill-add"]')!.getAttribute('aria-label')).toContain('1.090.000đ');
  });

  it('giỏ chưa về (đang tải): chưa biết dòng giỏ tính giá nào, thẻ không hứa giá Giờ vàng mà ghi giá thường', async () => {
    mocks.flash = [PACK_FLASH];
    mocks.cartHang = true;
    const c = await mount({ view: FLASH_VIEW });
    expect(metaOf(c)).toContain('890.000đ');
    expect(metaOf(c)).not.toContain('690.000đ');
    expect(c.querySelector('[data-testid="pdp-refill-note"]')).toBeNull();
  });

  it('suất chưa về / lỗi nhưng giỏ đã có 1 gói bằng suất theo danh sách: không hứa 690.000đ, ghi số giỏ tăng theo danh sách 1.090.000đ, nút trỏ tới câu nhắc', async () => {
    mocks.flash = [{ ...PACK_FLASH, itemId: 'f-pack' }];
    mocks.cart = { items: [{ variationId: 'v-refill', quantity: 1 }] };
    mocks.get.mockReset().mockRejectedValue(new Error('500'));
    const c = await mount({ view: FLASH_VIEW });
    expect(metaOf(c)).toContain('1.090.000đ');
    expect(metaOf(c)).not.toContain('690.000đ');
    const note = c.querySelector('[data-testid="pdp-refill-note"]')!;
    expect(c.querySelector('[data-testid="pdp-refill-add"]')!.getAttribute('aria-describedby')).toBe(note.id);
  });

  it('suất lỗi, giỏ có 1 gói, giới hạn 3 trong danh sách: ghi trường hợp xấu nhất 1.090.000đ, không ghi 890.000đ', async () => {
    mocks.flash = [{ ...PACK_FLASH, itemId: 'f-pack', perUserLimit: 3 }];
    mocks.cart = { items: [{ variationId: 'v-refill', quantity: 1 }] };
    mocks.get.mockReset().mockRejectedValue(new Error('500'));
    const c = await mount({ view: FLASH_VIEW });
    expect(metaOf(c)).toContain('1.090.000đ');
    expect(c.querySelector('[data-testid="pdp-refill-note"]')).not.toBeNull();
  });

  it('khách với giỏ khách bật nhưng cờ chưa về: chưa biết giỏ, không hứa giá Giờ vàng', async () => {
    mocks.phase = 'guest';
    mocks.guest = { enabled: false, pending: true };
    mocks.flash = [PACK_FLASH];
    const c = await mount({ view: FLASH_VIEW });
    expect(metaOf(c)).toContain('890.000đ');
    expect(metaOf(c)).not.toContain('690.000đ');
  });

  it('suất chưa về, giỏ trống: không hứa giá Giờ vàng (thẻ ghi giá thường)', async () => {
    mocks.flash = [{ ...PACK_FLASH, itemId: 'f-pack' }];
    mocks.get.mockReset().mockRejectedValue(new Error('500'));
    const c = await mount({ view: FLASH_VIEW });
    expect(metaOf(c)).toContain('890.000đ');
    expect(metaOf(c)).not.toContain('690.000đ');
  });

  it('phiên đang tải: chưa biết khách là ai, không hứa giá Giờ vàng', async () => {
    mocks.phase = 'loading';
    mocks.flash = [PACK_FLASH];
    const c = await mount({ view: FLASH_VIEW });
    expect(metaOf(c)).toContain('890.000đ');
  });

  it('hết suất của khách (perUserLeft 0): thẻ ghi giá thường', async () => {
    mocks.flash = [{ ...PACK_FLASH, perUserLeft: 0 }];
    const c = await mount({ view: FLASH_VIEW });
    expect(metaOf(c)).toContain('890.000đ');
    expect(metaOf(c)).not.toContain('690.000đ');
  });

  it('danh sách Giờ vàng ở trình duyệt không còn gói (hết giờ): thẻ ghi giá thường dù trang dựng lúc còn Giờ vàng', async () => {
    const c = await mount({ view: FLASH_VIEW });
    expect(metaOf(c)).toContain('890.000đ');
  });
});

describe('PdpRefillOfferBlock (tubu-w13-01)', () => {
  it('một thẻ: số tiết kiệm, số chai thay, liên kết thật tới trang gói, nút "+ Thêm" 44px có tên đọc; báo đã hiện', async () => {
    const c = await mount();
    expect(c.querySelectorAll('[data-testid="pdp-refill"]')).toHaveLength(1);
    const open = c.querySelector<HTMLAnchorElement>('[data-testid="pdp-refill-open"]')!;
    expect(open.getAttribute('href')).toBe('/san-pham/refill-nuoc-rua-chen-10l');
    expect(open.textContent).toBe('Chọn túi Refill 10L tiết kiệm 470.000đ (~34%)Thay thế 20 chai nhựa · 890.000đ');
    const add = c.querySelector<HTMLButtonElement>('[data-testid="pdp-refill-add"]')!;
    expect(add.textContent).toBe('+ Thêm');
    expect(add.getAttribute('aria-label')).toContain('Túi Refill nước rửa chén 10L');
    expect(c.querySelectorAll('button')).toHaveLength(1);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
    expect(mocks.track).toHaveBeenCalledWith('refill_swap_shown', { surface: 'pdp' });
  });

  it('trackShown=false: thẻ không tự báo đã hiện (trang sản phẩm báo một lần khi dải chọn cách mua có Túi Refill)', async () => {
    await mount({ trackShown: false });
    expect(mocks.track).not.toHaveBeenCalledWith('refill_swap_shown', expect.anything());
  });

  it('đã đăng nhập: "+ Thêm" thêm đúng phân loại gói, số lượng 1, nguồn pdp, một lần dù chạm đúp; thành công thì báo đã đổi', async () => {
    let resolve!: (v: unknown) => void;
    mocks.post.mockImplementation(() => new Promise((r) => (resolve = r)));
    const c = await mount();
    const add = c.querySelector<HTMLButtonElement>('[data-testid="pdp-refill-add"]')!;
    click(add);
    click(add);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post.mock.calls[0]![0]).toBe('/cart/items');
    expect(mocks.post.mock.calls[0]![1]).toMatchObject({ variationId: 'v-refill', quantity: 1, addSource: 'pdp' });
    expect(mocks.track).not.toHaveBeenCalledWith('refill_swap_applied', expect.anything());
    resolve(CART);
    await flush(4);
    expect(byText(document.body, 'span', 'Đã thêm vào giỏ!')).not.toBeNull();
    expect(mocks.track).toHaveBeenCalledWith('refill_swap_applied', { surface: 'pdp' });
    expect(mocks.get.mock.calls.some((x) => String(x[0]).startsWith('/cart'))).toBe(true);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('máy chủ từ chối (gói vừa hết hàng, đổi giá): báo lỗi và làm mới trang để thẻ dựng lại từ cặp mới, không báo đã đổi', async () => {
    mocks.post.mockRejectedValue(Object.assign(new Error('Sản phẩm đã hết hàng'), { status: 409 }));
    const c = await mount();
    click(c.querySelector('[data-testid="pdp-refill-add"]')!);
    await flush(6);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.track).not.toHaveBeenCalledWith('refill_swap_applied', expect.anything());
  });

  it('khách chưa đăng nhập, giỏ khách tắt: nhớ món rồi sang đăng nhập, quay về trang gói Refill', async () => {
    mocks.phase = 'guest';
    const c = await mount();
    click(c.querySelector('[data-testid="pdp-refill-add"]')!);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fsan-pham%2Frefill-nuoc-rua-chen-10l');
    expect(JSON.parse(sessionStorage.getItem('tubu_pending_add')!)).toMatchObject({ variationId: 'v-refill', quantity: 1, slug: 'refill-nuoc-rua-chen-10l' });
  });

  it('khách chưa đăng nhập, giỏ khách bật: thêm vào giỏ khách tại chỗ, không chuyển trang', async () => {
    mocks.phase = 'guest';
    mocks.guest = { enabled: true, pending: false };
    const c = await mount();
    click(c.querySelector('[data-testid="pdp-refill-add"]')!);
    await flush(2);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
    expect(byText(document.body, 'span', 'Đã thêm vào giỏ!')).not.toBeNull();
    expect(mocks.addGuest).toHaveBeenCalledTimes(1);
    expect(mocks.addGuest.mock.calls[0]![0]).toMatchObject({ variationId: 'v-refill', slug: 'refill-nuoc-rua-chen-10l', quantity: 1 });
  });

  it('giỏ khách: chạm đúp chỉ thêm một gói', async () => {
    mocks.phase = 'guest';
    mocks.guest = { enabled: true, pending: false };
    const c = await mount();
    const add = c.querySelector('[data-testid="pdp-refill-add"]')!;
    click(add);
    click(add);
    await flush(2);
    expect(mocks.addGuest).toHaveBeenCalledTimes(1);
  });

  describe('bấm lúc đang khôi phục phiên: không nuốt cú chạm', () => {
    const tapWhileRestoring = async () => {
      mocks.phase = 'loading';
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
      const r = render(<PdpRefillOfferBlock view={VIEW} />, qc);
      mounted.push(r);
      const add = () => r.container.querySelector('[data-testid="pdp-refill-add"]')!;
      click(add());
      click(add());
      const settle = async (phase: string) => {
        mocks.phase = phase;
        await act(async () => r.root.render(<QueryClientProvider client={qc}><PdpRefillOfferBlock view={VIEW} /></QueryClientProvider>));
      };
      return { add, settle };
    };

    it('nút báo bận ngay; có phiên thì thêm đúng một gói dù chạm đúp', async () => {
      const { add, settle } = await tapWhileRestoring();
      expect(add().getAttribute('aria-busy')).toBe('true');
      expect(mocks.post).not.toHaveBeenCalled();
      await settle('authenticated');
      await flush(6);
      expect(mocks.post).toHaveBeenCalledTimes(1);
      expect(mocks.post.mock.calls[0]![1]).toMatchObject({ variationId: 'v-refill', quantity: 1 });
      expect(add().getAttribute('aria-busy')).not.toBe('true');
    });

    it('ra khách, giỏ khách bật: chờ cờ về rồi thêm vào giỏ khách, không đẩy sang đăng nhập', async () => {
      mocks.guest = { enabled: false, pending: true };
      const { settle } = await tapWhileRestoring();
      await settle('guest');
      expect(mocks.push).not.toHaveBeenCalled();
      mocks.guest = { enabled: true, pending: false };
      await settle('guest');
      await flush(2);
      expect(mocks.push).not.toHaveBeenCalled();
      expect(mocks.addGuest).toHaveBeenCalledTimes(1);
    });

    it('phiên không về: hết 9 giây báo lỗi và mở lại nút, phiên về muộn không tự thêm, không làm mới trang', async () => {
      vi.useFakeTimers();
      try {
        const { add, settle } = await tapWhileRestoring();
        await act(async () => void (await vi.advanceTimersByTimeAsync(9_100)));
        expect(document.body.textContent).toContain('Chưa kết nối được tới Tubu Tree nên chưa thêm được vào giỏ.');
        expect(add().getAttribute('aria-busy')).not.toBe('true');
        await settle('authenticated');
        await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
        expect(mocks.post).not.toHaveBeenCalled();
        expect(mocks.refresh).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('lệnh ghi giỏ khác đang chạy: bỏ qua cú chạm', async () => {
    const c = await mount({ blocked: true });
    const add = c.querySelector<HTMLButtonElement>('[data-testid="pdp-refill-add"]')!;
    expect(add.getAttribute('aria-disabled')).toBe('true');
    click(add);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
