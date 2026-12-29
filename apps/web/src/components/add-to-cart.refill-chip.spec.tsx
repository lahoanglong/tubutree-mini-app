// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import type { RefillOfferDTO } from '@tubutree/app-core/refill/refill-api';
import { PdpSelectionProvider, usePdpSelection } from './pdp-selection';
import { PdpPrice } from './flash-price';

// W301/R2: chip "Túi Refill" nằm CÙNG nhóm chọn Loại nhưng KHÔNG nằm trong mảng `variations` (giỏ khách, mã mua chung, Giờ vàng, Báo khi có hàng chỉ biết chai).
// Chọn chip thì giá đầu trang là giá gói, nút "Thêm vào giỏ" thêm gói qua `useRefillOfferAdd`; chọn lại cỡ chai thì về luồng của chai.

const mocks = vi.hoisted(() => ({
  auth: { status: 'authenticated' as string, initialized: true, user: { id: 'u1' } as unknown },
  push: vi.fn(),
  addToCart: vi.fn(),
  applyCoupon: vi.fn(),
  getProductStock: vi.fn(),
  getActiveFlashSales: vi.fn(),
  getFlashAllowance: vi.fn(),
  getCart: vi.fn(),
  refillAdd: vi.fn(),
}));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => mocks.auth }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  addToCart: mocks.addToCart,
  applyCoupon: mocks.applyCoupon,
  getProductStock: mocks.getProductStock,
  getActiveFlashSales: mocks.getActiveFlashSales,
  getFlashAllowance: mocks.getFlashAllowance,
  getCart: mocks.getCart,
}));
vi.mock('@/components/refill/use-refill-offer-add', () => ({
  useRefillOfferAdd: () => ({ add: mocks.refillAdd, busyVariationId: null, feedback: null }),
}));

import AddToCart from './add-to-cart';
import { resetFlashSales } from '@/lib/use-flash-sales';

const BOTTLES = [
  { id: 'v1', name: '500ml', retailPrice: 68_000, salePrice: null, stock: 9 },
  { id: 'v2', name: '1L', retailPrice: 120_000, salePrice: null, stock: 9 },
];
const PAIR: RefillOfferDTO = {
  productId: 'p-refill',
  slug: 'refill-nuoc-rua-chen-fuwa3e-10l',
  name: 'Túi Refill Nước rửa chén Fuwa3e 10L',
  thumbnail: null,
  variationId: 'v-refill',
  price: 890_000,
  compareAt: null,
  sizeLabel: '10L',
  inStock: true,
  tubu: true,
};
const CART = { items: [], itemCount: 1 };

function OutsidePick() {
  const sel = usePdpSelection();
  return (
    <button type="button" data-testid="outside-pick-v2" onClick={() => sel?.setSelectedId('v2')}>
      outside
    </button>
  );
}

let mounted: Rendered[] = [];
const mount = (opts: { pair?: RefillOfferDTO | null; variations?: typeof BOTTLES } = {}) => {
  const variations = opts.variations ?? BOTTLES;
  const pair = opts.pair === undefined ? PAIR : opts.pair;
  const r = render(
    <PdpSelectionProvider initialId={variations[0]!.id}>
      <OutsidePick />
      <PdpPrice product={{ id: 'p-nrc', slug: 'nuoc-rua-chen', basePrice: 68_000, variations }} />
      <AddToCart slug="nuoc-rua-chen" productId="p-bottle" productName="Nước rửa chén Fuwa3e" variations={variations} refillPair={pair} />
    </PdpSelectionProvider>,
  );
  mounted.push(r);
  return r;
};
const chip = (c: HTMLElement, text: RegExp) => byText(c, 'button', text) as HTMLButtonElement;
const addButton = (c: HTMLElement) => c.querySelector('[data-testid="pdp-add-to-cart"]') as HTMLButtonElement;
const price = (c: HTMLElement) => c.querySelector('[data-testid="pdp-price"]')?.textContent ?? '';
const saveLine = (c: HTMLElement) => c.querySelector('[data-testid="pdp-refill-save-line"]')?.textContent ?? null;

beforeEach(() => {
  sessionStorage.clear();
  mocks.auth = { status: 'authenticated', initialized: true, user: { id: 'u1' } };
  mocks.push.mockReset();
  mocks.refillAdd.mockReset();
  mocks.addToCart.mockReset().mockResolvedValue(CART);
  mocks.getProductStock.mockReset().mockResolvedValue({ v1: 9, v2: 9 });
  resetFlashSales();
  mocks.getActiveFlashSales.mockReset().mockResolvedValue([]);
  mocks.getCart.mockReset().mockResolvedValue({ items: [], itemCount: 1 });
  mocks.getFlashAllowance.mockReset().mockRejectedValue(new Error('404'));
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('AddToCart — chai một phân loại không đặt tên, có chip Refill bên cạnh', () => {
  const chipsOf = async (productName: string) => {
    const only = [{ id: 'v1', name: '', retailPrice: 440_000, salePrice: 385_000, stock: 9 }];
    const r = render(<AddToCart slug="nuoc-rua-chen" productId="p-bottle" productName={productName} variations={only} refillPair={PAIR} />);
    mounted.push(r);
    await flush();
    return Array.from(r.container.querySelectorAll('button[aria-pressed]')).map((b) => b.textContent ?? '');
  };

  it('chip ghi dung tích lấy từ tên món, không ghi "Mặc định"', async () => {
    const chips = await chipsOf('Nước rửa chén Fuwa3e 3,8L');
    expect(chips).toHaveLength(2);
    expect(chips[0]).toMatch(/^3,8L/);
    expect(chips.join()).not.toContain('Mặc định');
  });

  it('tên món không có dung tích đọc chắc được: vẫn "Mặc định" để phân biệt với chip Refill', async () => {
    expect((await chipsOf('Nước rửa chén Fuwa3e'))[0]).toMatch(/^Mặc định/);
  });
});

describe('AddToCart — chip Túi Refill trong bảng chọn phân loại di động (W301c)', () => {
  const realMatchMedia = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
    document.body.innerHTML = '';
  });
  const dialog = () => document.body.querySelector('[role="dialog"]') as HTMLElement | null;
  const waitDialog = async () => {
    for (let i = 0; i < 20 && !dialog(); i++) await act(async () => new Promise((r) => setTimeout(r, 25)));
  };

  it('bấm Thêm vào giỏ mở bảng; chọn cỡ 1L rồi chip Refill trong bảng: bảng đóng, khối mua chuyển sang gói theo cỡ 1L (310.000đ), focus ở nút thêm gói, bấm thì thêm đúng gói', async () => {
    const { container } = mount();
    await flush();
    await act(async () => {
      click(addButton(container));
    });
    await waitDialog();
    expect(dialog()).not.toBeNull();
    const inSheet = (re: RegExp) => byText(dialog()!, 'button', re) as HTMLButtonElement;
    click(inSheet(/1L/));
    const refillInSheet = inSheet(/Túi Refill 10L/);
    // Chip hành động: không có aria-pressed, có nhãn nói việc sẽ xảy ra.
    expect(refillInSheet.hasAttribute('aria-pressed')).toBe(false);
    expect(refillInSheet.getAttribute('aria-label')).toContain('Chọn gói Refill và đóng bảng');
    await act(async () => {
      click(refillInSheet);
      await new Promise((r) => setTimeout(r, 30));
    });
    await flush();
    expect(dialog()).toBeNull();
    expect(chip(container, /Túi Refill 10L/).getAttribute('aria-pressed')).toBe('true');
    expect(chip(container, /1L/).getAttribute('aria-pressed')).toBe('false');
    expect(saveLine(container)).toBe('Tiết kiệm 310.000đ so với chai cùng lượng');
    expect(price(container)).toContain('890.000');
    const active = document.activeElement as HTMLElement;
    expect(active.getAttribute('data-testid')).toBe('pdp-add-to-cart');
    expect(active.getAttribute('data-refill-variation')).toBe('v-refill');
    await act(async () => {
      click(addButton(container));
    });
    await flush();
    expect(mocks.refillAdd).toHaveBeenCalledTimes(1);
    expect(mocks.refillAdd.mock.calls[0]![0]).toMatchObject({ variationId: 'v-refill', productId: 'p-refill' });
    expect(mocks.addToCart).not.toHaveBeenCalled();
  });
});

describe('AddToCart — chip Túi Refill cùng nhóm chọn Loại (W301/R2)', () => {
  it('có cặp: chip "Túi Refill 10L" đứng cạnh các cỡ chai trong nhóm chọn Loại; mặc định vẫn là chai, chưa có dòng tiết kiệm', async () => {
    const { container } = mount();
    await flush();
    const row = container.querySelector('[data-section="pdp-variation-chips"]') as HTMLElement;
    expect(row).not.toBeNull();
    expect(chip(row, /Túi Refill 10L/)).toBeTruthy();
    expect(chip(row, /500ml/).getAttribute('aria-pressed')).toBe('true');
    expect(chip(row, /Túi Refill 10L/).getAttribute('aria-pressed')).toBe('false');
    expect(saveLine(container)).toBeNull();
    expect(price(container)).toContain('68.000');
  });

  it('chọn chip: giá đầu trang là giá gói; dòng "Tiết kiệm … so với chai cùng lượng"; không còn Số lượng, tồn chai và Mua ngay; nút thêm nêu giá gói', async () => {
    const { container } = mount();
    await flush();
    click(chip(container, /Túi Refill 10L/));
    await flush();
    expect(chip(container, /Túi Refill 10L/).getAttribute('aria-pressed')).toBe('true');
    expect(chip(container, /500ml/).getAttribute('aria-pressed')).toBe('false');
    expect(price(container)).toContain('890.000');
    expect(saveLine(container)).toBe('Tiết kiệm 470.000đ so với chai cùng lượng');
    expect(container.querySelector('[data-section="pdp-quantity"]')).toBeNull();
    expect(container.querySelector('[data-testid="atc-stock-label"]')).toBeNull();
    expect(container.querySelector('[data-testid="pdp-buy-now"]')).toBeNull();
    expect(addButton(container).textContent).toBe('Thêm vào giỏ · 890.000đ');
  });

  it('số tiết kiệm theo PHÂN LOẠI ĐANG CHỌN: chọn 1L rồi chip → 310.000đ, không phải số của 500ml', async () => {
    const { container } = mount();
    await flush();
    click(chip(container, /1L/));
    await flush();
    click(chip(container, /Túi Refill 10L/));
    await flush();
    expect(saveLine(container)).toBe('Tiết kiệm 310.000đ so với chai cùng lượng');
  });

  it('bấm Thêm vào giỏ khi chip đang chọn: thêm GÓI qua useRefillOfferAdd (đúng phân loại của gói), luồng thêm giỏ của chai không chạy', async () => {
    const { container } = mount();
    await flush();
    click(chip(container, /Túi Refill 10L/));
    await flush();
    await act(async () => {
      click(addButton(container));
    });
    await flush();
    expect(mocks.refillAdd).toHaveBeenCalledTimes(1);
    expect(mocks.refillAdd.mock.calls[0]![0]).toMatchObject({ variationId: 'v-refill', productId: 'p-refill', slug: 'refill-nuoc-rua-chen-fuwa3e-10l', price: 890_000 });
    expect(mocks.addToCart).not.toHaveBeenCalled();
  });

  it('chọn lại một cỡ chai: về luồng của chai (giá, Số lượng, Mua ngay, dòng tiết kiệm biến mất); thêm giỏ gọi đúng phân loại chai, productId gói không lọt vào giỏ', async () => {
    const { container } = mount();
    await flush();
    click(chip(container, /Túi Refill 10L/));
    await flush();
    click(chip(container, /1L/));
    await flush();
    expect(saveLine(container)).toBeNull();
    expect(price(container)).toContain('120.000');
    expect(container.querySelector('[data-section="pdp-quantity"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="pdp-buy-now"]')).not.toBeNull();
    await act(async () => {
      click(addButton(container));
    });
    await flush();
    expect(mocks.addToCart).toHaveBeenCalledTimes(1);
    expect(mocks.addToCart).toHaveBeenCalledWith('v2', 1);
    expect(mocks.refillAdd).not.toHaveBeenCalled();
    for (const call of mocks.addToCart.mock.calls) expect(call[0]).not.toBe('v-refill');
  });

  it('đổi chai từ chỗ khác (dải câu chuyện…) khi chip đang chọn: chip tự bỏ chọn, giá và nút về chai', async () => {
    const { container } = mount();
    await flush();
    click(chip(container, /Túi Refill 10L/));
    await flush();
    click(container.querySelector('[data-testid="outside-pick-v2"]') as HTMLElement);
    await flush();
    expect(chip(container, /Túi Refill 10L/).getAttribute('aria-pressed')).toBe('false');
    expect(chip(container, /1L/).getAttribute('aria-pressed')).toBe('true');
    expect(saveLine(container)).toBeNull();
    expect(price(container)).toContain('120.000');
    expect(container.querySelector('[data-testid="pdp-buy-now"]')).not.toBeNull();
  });

  it('chai chỉ có một phân loại: vẫn có hàng hai chip (chai | Túi Refill), chip chai chọn sẵn', async () => {
    const { container } = mount({ variations: [BOTTLES[0]] as typeof BOTTLES });
    await flush();
    const row = container.querySelector('[data-section="pdp-variation-chips"]') as HTMLElement;
    expect(row).not.toBeNull();
    expect(chip(row, /500ml/).getAttribute('aria-pressed')).toBe('true');
    expect(chip(row, /Túi Refill 10L/)).toBeTruthy();
  });

  it('không có cặp (cờ tắt hoặc chưa ghép): hàng chọn Loại y như cũ, không chip, không dòng tiết kiệm', async () => {
    const { container } = mount({ pair: null });
    await flush();
    expect(container.textContent).not.toContain('Refill');
    expect(saveLine(container)).toBeNull();
  });

  it('chai hết hàng cả hai cỡ: chip không tự được chọn; chọn chip thì vẫn mua được gói (còn hàng) và chai không bị đụng', async () => {
    mocks.getProductStock.mockResolvedValue({ v1: 0, v2: 0 });
    const { container } = mount();
    await flush();
    expect(chip(container, /Túi Refill 10L/).getAttribute('aria-pressed')).toBe('false');
    click(chip(container, /Túi Refill 10L/));
    await flush();
    await act(async () => {
      click(addButton(container));
    });
    await flush();
    expect(mocks.refillAdd).toHaveBeenCalledTimes(1);
    expect(mocks.addToCart).not.toHaveBeenCalled();
  });
});

describe('AddToCart — chip Túi Refill theo suất Giờ vàng còn lại của khách cho gói (W353b)', () => {
  const PACK_FLASH = { itemId: 'f-pack', variationId: 'v-refill', productSlug: 'refill-nuoc-rua-chen-fuwa3e-10l', flashPrice: 700_000, retailPrice: 890_000, salePrice: null, soldCount: 1, quota: 10, perUserLimit: 2, endAt: '2099-10-14T16:00:00.000Z' };

  it('gói đang Giờ vàng, chưa biết suất: giá đầu trang và nút là giá Giờ vàng 700.000đ, không dòng tiết kiệm', async () => {
    mocks.getActiveFlashSales.mockResolvedValue([PACK_FLASH]);
    const { container } = mount();
    await flush();
    click(chip(container, /Túi Refill 10L/));
    await flush();
    expect(price(container)).toContain('700.000');
    expect(addButton(container).textContent).toBe('Thêm vào giỏ · 700.000đ');
    expect(saveLine(container)).toBeNull();
  });

  it('khách ĐÃ HẾT suất Giờ vàng của gói (perUserLeft 0): giá đầu trang và nút là giá thường 890.000đ như máy chủ tính; request suất gồm cả suất của gói', async () => {
    mocks.getActiveFlashSales.mockResolvedValue([PACK_FLASH]);
    mocks.getFlashAllowance.mockResolvedValue({ items: { 'f-pack': { perUserLeft: 0, allowance: 0 } } });
    const { container } = mount();
    await flush();
    click(chip(container, /Túi Refill 10L/));
    await flush();
    await flush();
    expect(mocks.getFlashAllowance).toHaveBeenCalledWith(['f-pack']);
    expect(price(container)).toContain('890.000');
    expect(addButton(container).textContent).toBe('Thêm vào giỏ · 890.000đ');
    // Hết suất = giá thường: so được với chai nên dòng tiết kiệm trở lại (500ml 68.000đ → 470.000đ).
    expect(saveLine(container)).toBe('Tiết kiệm 470.000đ so với chai cùng lượng');
  });

  it('còn suất 2 nhưng giỏ đã có 2 gói (700.000đ/gói): thêm gói thứ 3 làm CẢ DÒNG mất giá Giờ vàng nên giỏ tăng 3×890.000 − 2×700.000 = 1.270.000đ: nút ghi đúng số đó, giá đầu trang là giá thường, có câu báo', async () => {
    mocks.getActiveFlashSales.mockResolvedValue([PACK_FLASH]);
    mocks.getFlashAllowance.mockResolvedValue({ items: { 'f-pack': { perUserLeft: 2, allowance: 2 } } });
    mocks.getCart.mockResolvedValue({ items: [{ id: 'l1', variationId: 'v-refill', quantity: 2, unitPrice: 700_000, lineTotal: 1_400_000 }], itemCount: 2 });
    const { container } = mount();
    await flush();
    click(chip(container, /Túi Refill 10L/));
    await flush();
    await flush();
    expect(addButton(container).textContent).toBe('Thêm vào giỏ · 1.270.000đ');
    expect(price(container)).toContain('890.000');
    expect(container.querySelector('[data-testid="pdp-refill-flash-note"]')).not.toBeNull();
  });

  it('suất khách còn 1 (perUserLeft 1) và giỏ đã có 1 gói: gói thứ 2 vượt suất, giỏ tăng 2×890.000 − 700.000 = 1.080.000đ (chứng minh suất cá nhân được trộn vào: không có nó thì còn trong giới hạn 2 và là 700.000đ)', async () => {
    mocks.getActiveFlashSales.mockResolvedValue([PACK_FLASH]);
    mocks.getFlashAllowance.mockResolvedValue({ items: { 'f-pack': { perUserLeft: 1, allowance: 1 } } });
    mocks.getCart.mockResolvedValue({ items: [{ id: 'l1', variationId: 'v-refill', quantity: 1, unitPrice: 700_000, lineTotal: 700_000 }], itemCount: 1 });
    const { container } = mount();
    await flush();
    click(chip(container, /Túi Refill 10L/));
    await flush();
    await flush();
    expect(addButton(container).textContent).toBe('Thêm vào giỏ · 1.080.000đ');
  });

  it('còn suất 2 và giỏ chưa có gói: nút ghi giá Giờ vàng 700.000đ, không câu báo', async () => {
    mocks.getActiveFlashSales.mockResolvedValue([PACK_FLASH]);
    mocks.getFlashAllowance.mockResolvedValue({ items: { 'f-pack': { perUserLeft: 2, allowance: 2 } } });
    const { container } = mount();
    await flush();
    click(chip(container, /Túi Refill 10L/));
    await flush();
    await flush();
    expect(addButton(container).textContent).toBe('Thêm vào giỏ · 700.000đ');
    expect(container.querySelector('[data-testid="pdp-refill-flash-note"]')).toBeNull();
  });
});
