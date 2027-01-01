// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { ApiError } from '@/lib/client-api';
import { readGuestCart } from '@/lib/guest-cart/store';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  push: vi.fn(),
  get: vi.fn(),
  addAll: vi.fn(),
  getCart: vi.fn(),
  getProductStock: vi.fn(),
  flash: [] as unknown[],
  paused: false,
}));
vi.mock('@/components/ordering-pause', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useOrderingPaused: () => mocks.paused,
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => '/san-pham/sp-0' }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: vi.fn() } }));
vi.mock('@/lib/shop-combo', () => ({ addAllToCart: mocks.addAll }));
vi.mock('@/lib/cart-key', () => ({ cartStorefrontSlug: () => null, useCartKey: () => ['cart', null], cartKey: () => ['cart', null] }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: mocks.getCart,
  getProductStock: mocks.getProductStock,
}));
vi.mock('@/lib/use-flash-sales', () => ({
  useActiveFlashSales: () => mocks.flash,
  useRunningFlash: () => ({ flash: (mocks.flash as { endAt?: string }[]).filter((f) => !f.endAt || Date.parse(f.endAt) > Date.now()), now: Date.now() }),
}));

import { PdpSelectionProvider } from '@/components/pdp-selection';
import { PdpFbt } from './pdp-fbt';

const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  id: `p${n}`, slug: `sp-${n}`, brand: 'Tubu', name: `Món ${n}`, thumbnail: null, basePrice: 50_000, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v${n}`, ...over,
});
const VARIATIONS = [
  { id: 'v0a', retailPrice: 100_000, salePrice: null, stock: 10 },
  { id: 'v0b', retailPrice: 180_000, salePrice: 150_000, stock: 5 },
];
const CART = { items: [], itemCount: 3, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 199_000, couponCode: null };

let mounted: Rendered[] = [];
const mount = async (over: Partial<React.ComponentProps<typeof PdpFbt>> = {}, selected = 'v0a') => {
  const r = render(
    <PdpSelectionProvider initialId={selected}>
      <PdpFbt productId="p0" slug="sp-0" name="Dầu gội bưởi" thumbnail={null} variations={VARIATIONS} initialBoughtTogether={[card(1), card(2)]} {...over} />
    </PdpSelectionProvider>,
  );
  mounted.push(r);
  await flush(6);
  return r.container;
};
const rows = (c: ParentNode) => Array.from(c.querySelectorAll<HTMLElement>('[data-testid="fbt-row"]'));
const adds = (c: ParentNode) => Array.from(c.querySelectorAll<HTMLButtonElement>('[data-testid="fbt-add"]'));
const addBtn = (c: ParentNode) => adds(c)[0]!;
const status = (c: ParentNode) => c.querySelector('[data-testid="fbt-status"]')!;

beforeEach(() => {
  mocks.phase = 'authenticated';
  mocks.flash = [];
  mocks.paused = false;
  localStorage.clear();
  mocks.push.mockReset();
  mocks.get.mockReset().mockRejectedValue(new Error('offline'));
  mocks.addAll.mockReset().mockResolvedValue(CART);
  mocks.getCart.mockReset().mockResolvedValue({ items: [] });
  mocks.getProductStock.mockReset().mockRejectedValue(new Error('offline'));
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('PdpFbt (web): hiện và ẩn', () => {
  it('chỉ các món kèm (không món đang xem), mỗi ô một nút "+"; nằm sẵn trong HTML server', async () => {
    const c = await mount();
    expect(rows(c).map((r) => r.dataset.variationId)).toEqual(['v1', 'v2']);
    expect(adds(c)).toHaveLength(2);
    expect(c.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it('ẩn hẳn: không còn món bổ trợ (rỗng, hết hàng, món đang xem lặp)', async () => {
    expect((await mount({ initialBoughtTogether: [] })).innerHTML).toBe('');
    expect((await mount({ initialBoughtTogether: [card(1, { inStock: false }), card(0)] })).innerHTML).toBe('');
  });

  it('ẩn hẳn: gian hàng tạm nghỉ, hoặc phân loại đang chọn hết hàng (tồn thật về muộn hơn HTML)', async () => {
    expect((await mount({ blockedReason: 'Gian hàng tạm nghỉ' })).innerHTML).toBe('');
    mocks.getProductStock.mockResolvedValue({ v0a: 0, v0b: 5 });
    expect((await mount()).innerHTML).toBe('');
  });

  it('ẩn hẳn: chưa có phân loại nào được chọn', async () => {
    expect((await mount({}, '')).innerHTML).toBe('');
  });

  it('món bổ trợ đã có trong giỏ lúc giỏ tải xong thì không gợi ý lại; tối đa 3 ô', async () => {
    mocks.getCart.mockResolvedValue({ items: [{ productId: 'p1', variationId: 'v1', quantity: 1 }] });
    const c = await mount({ initialBoughtTogether: [card(1), card(2), card(3), card(4), card(5)] });
    expect(rows(c).map((r) => r.dataset.variationId)).toEqual(['v2', 'v3', 'v4']);
  });

  it('chỉ lấy món cùng kiện: món đang xem do Tubu giao thì bỏ món của gian hàng khác', async () => {
    const merchant = { kind: 'MERCHANT' as const, name: 'Tiệm hoa', shippingFee: null, freeShipFrom: null };
    const c = await mount({ initialBoughtTogether: [card(1, { fulfiller: merchant }), card(2)] });
    expect(rows(c).map((r) => r.dataset.variationId)).toEqual(['v2']);
  });

  it('bỏ món đắt hơn trần theo giá món đang xem', async () => {
    const c = await mount({ initialBoughtTogether: [card(1, { basePrice: 900_000 }), card(2)] });
    expect(rows(c).map((r) => r.dataset.variationId)).toEqual(['v2']);
  });

  it('câu miễn phí giao: có khi một món kèm là đủ mốc, không có khi không món nào đủ', async () => {
    mocks.getCart.mockResolvedValue({ items: [], freeship: false, freeshipThreshold: 120_000 });
    const c = await mount({ initialBoughtTogether: [card(1)] });
    expect(c.querySelector('[data-testid="fbt-freeship"]')?.textContent).toBe('Mua kèm 1 món là được miễn phí giao');
    mocks.getCart.mockResolvedValue({ items: [], freeship: false, freeshipThreshold: 999_000 });
    const far = await mount({ initialBoughtTogether: [card(1)] });
    expect(far.querySelector('[data-testid="fbt-freeship"]')).toBeNull();
  });

  it('tạm ngưng đặt hàng: không còn câu miễn phí giao (khoá tắt thì có, ca trên)', async () => {
    mocks.paused = true;
    mocks.getCart.mockResolvedValue({ items: [], freeship: false, freeshipThreshold: 120_000 });
    const c = await mount({ initialBoughtTogether: [card(1)] });
    expect(rows(c)).toHaveLength(1);
    expect(c.querySelector('[data-testid="fbt-freeship"]')).toBeNull();
  });

  it('khách chưa đăng nhập vẫn thấy khối (không đòi giỏ)', async () => {
    mocks.phase = 'guest';
    const c = await mount();
    expect(rows(c)).toHaveLength(2);
    expect(mocks.getCart).not.toHaveBeenCalled();
  });

  it('Giờ vàng đang chạy của món bổ trợ: ghi giá Giờ vàng và thêm đúng phân loại của suất', async () => {
    mocks.flash = [{ itemId: 'f', productSlug: 'sp-1', variationId: 'v1-flash', flashPrice: 30_000, endAt: new Date(Date.now() + 3_600_000).toISOString() }];
    const c = await mount();
    expect(rows(c)[0]!.dataset.variationId).toBe('v1-flash');
    expect(rows(c)[0]!.textContent).toContain('30.000đ');
  });
});

describe('PdpFbt (web): thêm từng món', () => {
  it('"+" của một ô thêm đúng MỘT đơn vị của món đó bằng một lệnh một dòng; ô thành ✓ và vùng báo đọc "Đã thêm vào giỏ"', async () => {
    const c = await mount();
    click(adds(c)[1]!);
    await flush(6);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    expect(mocks.addAll).toHaveBeenCalledWith([{ variationId: 'v2', quantity: 1 }]);
    expect(status(c).textContent).toContain('Đã thêm vào giỏ');
    expect(adds(c).map((b) => b.hasAttribute('data-added'))).toEqual([false, true]);
    expect(adds(c)[1]!.getAttribute('aria-disabled')).toBe('true');
    expect(adds(c)[0]!.getAttribute('aria-disabled')).toBeNull();
  });

  it('thêm lần lượt hai ô: hai lệnh riêng, cả hai ô thành ✓', async () => {
    const c = await mount();
    click(adds(c)[0]!);
    await flush(6);
    click(adds(c)[1]!);
    await flush(6);
    expect(mocks.addAll.mock.calls.map((call) => call[0])).toEqual([[{ variationId: 'v1', quantity: 1 }], [{ variationId: 'v2', quantity: 1 }]]);
    expect(adds(c).every((b) => b.hasAttribute('data-added'))).toBe(true);
  });

  it('máy chủ từ chối (hết hàng): hiện đúng lời nghiệp vụ ở vùng báo, ô không thành ✓, nút mở khoá', async () => {
    mocks.addAll.mockRejectedValue(new ApiError('Sản phẩm Món 1 đã hết hàng', 400));
    const c = await mount();
    click(addBtn(c));
    await flush(6);
    expect(status(c).textContent).toContain('Sản phẩm Món 1 đã hết hàng');
    expect(status(c).textContent).not.toContain('Đã thêm');
    expect(addBtn(c).disabled).toBe(false);
    expect(addBtn(c).hasAttribute('data-added')).toBe(false);
  });

  it('lỗi mạng: câu cố định', async () => {
    mocks.addAll.mockRejectedValue(new ApiError('Network', 503));
    const c = await mount();
    click(addBtn(c));
    await flush(6);
    expect(status(c).textContent).toBe('Chưa thêm được vào giỏ. Bạn thử lại nhé.');
  });

  it('lỗi là role=alert nằm trong vùng báo có sẵn; thành công chỉ là role=status, không có alert', async () => {
    mocks.addAll.mockRejectedValueOnce(new ApiError('Sản phẩm Món 1 đã hết hàng', 400));
    const c = await mount();
    const region = status(c);
    click(addBtn(c));
    await flush(6);
    expect(status(c)).toBe(region);
    expect(region.querySelector('[role="alert"]')?.textContent).toContain('Sản phẩm Món 1 đã hết hàng');
    click(addBtn(c));
    await flush(6);
    expect(region.textContent).toContain('Đã thêm vào giỏ');
    expect(region.querySelector('[role="alert"]')).toBeNull();
  });

  it('bấm "+" hai lần trong cùng một act: chỉ MỘT lệnh; nút báo aria-busy và khoá', async () => {
    mocks.addAll.mockImplementation(() => new Promise(() => undefined));
    const c = await mount();
    const btn = addBtn(c);
    act(() => {
      btn.click();
      btn.click();
    });
    await flush(2);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
  });

  it('khách chưa đăng nhập: sang đăng nhập kèm đường quay lại trang sản phẩm, chưa ghi gì vào giỏ', async () => {
    mocks.phase = 'guest';
    const c = await mount();
    click(addBtn(c));
    await flush(2);
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fsan-pham%2Fsp-0');
    expect(mocks.addAll).not.toHaveBeenCalled();
  });

  it('khách chưa đăng nhập, cờ giỏ khách bật: món đó vào giỏ trình duyệt kèm slug, không sang đăng nhập, không gọi giỏ máy chủ', async () => {
    mocks.phase = 'guest';
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/config/public') return { webGuestCartEnabled: true };
      throw new Error('offline');
    });
    const c = await mount();
    click(adds(c)[1]!);
    await flush(4);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.addAll).not.toHaveBeenCalled();
    expect(readGuestCart().map(({ variationId, slug, quantity }) => ({ variationId, slug, quantity }))).toEqual([{ variationId: 'v2', slug: 'sp-2', quantity: 1 }]);
    expect(status(c).textContent).toBe('Đã thêm vào giỏ');
  });

  it('vùng báo luôn có mặt (role=status) kể cả khi chưa có kết quả', async () => {
    const c = await mount();
    expect(status(c).getAttribute('role')).toBe('status');
    expect(status(c).textContent).toBe('');
  });
});

describe('PdpFbt (web): lệnh bị máy chủ từ chối vì trạng thái đã đổi (W98B)', () => {
  const setup = async (reload: Promise<void> | null, gateOf?: (key: string) => Promise<void>) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi
      .spyOn(qc, 'invalidateQueries')
      .mockImplementation((filters) => (gateOf ? gateOf(JSON.stringify((filters as { queryKey: unknown }).queryKey)) : (reload ?? Promise.resolve())) as Promise<void>);
    const r = render(
      <PdpSelectionProvider initialId="v0a">
        <PdpFbt productId="p0" slug="sp-0" name="Dầu gội bưởi" thumbnail={null} variations={VARIATIONS} initialBoughtTogether={[card(1), card(2)]} />
      </PdpSelectionProvider>,
      qc,
    );
    mounted.push(r);
    await flush(6);
    const c = r.container;
    invalidate.mockClear();
    return { c, invalidate };
  };
  const keysOf = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((call) => JSON.stringify((call[0] as { queryKey: unknown }).queryKey));

  it.each([400, 404, 409])('HTTP %i: tải lại danh sách "Khách thường mua cùng" và tồn kho của món đang xem (đúng khoá), giữ khoá tới khi về rồi nhả', async (status) => {
    let release!: () => void;
    const reload = new Promise<void>((r) => (release = r));
    mocks.addAll.mockRejectedValue(new ApiError('Sản phẩm đã hết hàng', status));
    const { c, invalidate } = await setup(reload);
    click(addBtn(c));
    await flush(6);
    expect(keysOf(invalidate)).toEqual([JSON.stringify(['bought-together', 'sp-0']), JSON.stringify(['product-stock', 'sp-0'])]);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    click(adds(c)[1]!);
    await flush(4);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    await act(async () => release());
    await flush(6);
    mocks.addAll.mockResolvedValue({});
    click(adds(c)[1]!);
    await flush(6);
    expect(mocks.addAll).toHaveBeenCalledTimes(2);
  });

  it('khoá chỉ nhả khi CẢ HAI khoá đã về', async () => {
    let releaseStock!: () => void;
    const stock = new Promise<void>((r) => (releaseStock = r));
    mocks.addAll.mockRejectedValue(new ApiError('Sản phẩm đã hết hàng', 409));
    const { c } = await setup(null, (key) => (key === JSON.stringify(['product-stock', 'sp-0']) ? stock : Promise.resolve()));
    click(addBtn(c));
    await flush(6);
    click(adds(c)[1]!);
    await flush(4);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    await act(async () => releaseStock());
    await flush(6);
    mocks.addAll.mockResolvedValue({});
    click(adds(c)[1]!);
    await flush(6);
    expect(mocks.addAll).toHaveBeenCalledTimes(2);
  });

  it.each([401, 500, 503])('HTTP %i (lỗi tạm): không tải lại, nhả khoá ngay', async (status) => {
    mocks.addAll.mockRejectedValue(new ApiError('Máy chủ bận', status));
    const { c, invalidate } = await setup(new Promise<void>(() => undefined));
    click(addBtn(c));
    await flush(6);
    expect(invalidate).not.toHaveBeenCalled();
    mocks.addAll.mockResolvedValue({});
    click(addBtn(c));
    await flush(6);
    expect(mocks.addAll).toHaveBeenCalledTimes(2);
  });
});
