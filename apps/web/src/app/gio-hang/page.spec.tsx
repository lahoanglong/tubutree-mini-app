// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient, focusManager } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { recallCheckoutSelection } from '@/lib/checkout-selection';

// BUYERWEB-10: bấm "+" trên dòng hết hàng làm dòng bị xoá (quantity kẹp về 0) mà không báo gì.
// BUYERWEB-11: tên sản phẩm dài không khoảng trắng làm giỏ tràn ngang ở 390px.

const state = vi.hoisted(() => ({
  cart: null as unknown,
  updates: [] as { id: string; q: number }[],
  removed: [] as string[],
  coupons: [] as unknown[],
  previews: vi.fn<(p: unknown) => Promise<unknown[]>>(),
  selection: vi.fn<(ids: string[]) => Promise<unknown>>(),
  gift: vi.fn<(variationId: string | null, ids?: string[]) => Promise<unknown>>(),
  push: vi.fn<(href: string) => void>(),
  cartCalls: 0,
  hold: null as Promise<void> | null,
}));
// Giỏ trống vẽ EmptyCart (dùng useRouter); không có app router trong jsdom nên thiếu mock này thì giỏ trống làm vỡ cả cây khi test.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: state.push, replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: { id: 'u' }, status: 'authenticated', initialized: true }) }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: async () => {
    state.cartCalls += 1;
    return state.cart;
  },
  getMyCoupons: async () => state.coupons,
  getCouponPreviews: (p: unknown) => state.previews(p),
  getCartSelection: (ids: string[]) => state.selection(ids),
  setCartGift: (variationId: string | null, ids?: string[]) => state.gift(variationId, ids),
  applyCoupon: async () => state.cart,
  removeCoupon: async () => state.cart,
  updateCartItem: async (id: string, q: number) => {
    state.updates.push({ id, q });
    if (state.hold) await state.hold;
    return state.cart;
  },
  removeCartItem: async (id: string) => {
    state.removed.push(id);
    return state.cart;
  },
}));

import CartPage from './cart-page';

const line = (over: Record<string, unknown>) => ({
  id: 'i1', variationId: 'v1', productName: 'Dầu gội bồ kết', variationName: '500ml', slug: 'dau-goi', thumbnail: null,
  unitPrice: 150000, quantity: 2, stock: 5, total: 300000, ...over,
});
const cartOf = (items: unknown[]) => ({
  items, couponCode: null, subtotal: 300000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 2,
});

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CartPage />);
  mounted.push(r);
  await flush(6);
  return r;
};
const button = (c: HTMLElement, label: string) => c.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

// Hộp xác nhận của giỏ là chunk dynamic(): nạp sẵn một lần (như trình duyệt đã có chunk), để ca mở hộp không phụ thuộc thời gian dịch module.
beforeAll(async () => {
  await import('@/components/ui/confirm-sheet');
});

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  state.updates = [];
  state.removed = [];
  state.cart = cartOf([line({})]);
  state.coupons = [];
  state.previews.mockReset();
  state.previews.mockResolvedValue([]);
  state.selection.mockReset();
  state.selection.mockRejectedValue(new Error('chưa mock'));
  state.gift.mockReset();
  state.gift.mockRejectedValue(new Error('chưa mock'));
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/gio-hang — dòng hết hàng / chạm trần tồn kho (BUYERWEB-10)', () => {
  it('dòng hết hàng: chữ như Mini App, nút +/− còn nhưng bị khoá (không thể làm mất dòng), nút Xoá rõ ràng', async () => {
    state.cart = cartOf([line({ stock: 0, quantity: 1 })]);
    const { container } = await mount();
    expect(container.textContent).toContain('Sản phẩm đã hết hàng');
    expect(button(container, 'Tăng số lượng Dầu gội bồ kết')!.disabled).toBe(true);
    expect(button(container, 'Giảm số lượng Dầu gội bồ kết')!.disabled).toBe(true);
    click(button(container, 'Xoá Dầu gội bồ kết khỏi giỏ hàng'));
    await flush();
    expect(state.removed).toEqual(['i1']);
    expect(state.updates).toEqual([]);
  });

  it('hết hàng mà SL ≥ 2: cả − lẫn + đều khoá, bấm không gửi lệnh nào', async () => {
    state.cart = cartOf([line({ stock: 0, quantity: 3 })]);
    const { container } = await mount();
    const minus = button(container, 'Giảm số lượng Dầu gội bồ kết')!;
    expect(minus.disabled).toBe(true);
    expect(button(container, 'Tăng số lượng Dầu gội bồ kết')!.disabled).toBe(true);
    click(minus);
    await flush();
    expect(state.updates).toEqual([]);
  });

  it('vượt tồn nhưng còn hàng (SL 3, tồn 2): nút − vẫn bật và kéo SL về tồn', async () => {
    state.cart = cartOf([line({ stock: 2, quantity: 3 })]);
    const { container } = await mount();
    const minus = button(container, 'Giảm số lượng Dầu gội bồ kết')!;
    expect(minus.disabled).toBe(false);
    click(minus);
    await flush();
    expect(state.updates).toEqual([{ id: 'i1', q: 2 }]);
  });

  it('chạm trần tồn kho: nút + bị khoá kèm chú thích "Chỉ còn N sản phẩm"; bấm không gửi lệnh nào', async () => {
    state.cart = cartOf([line({ stock: 2, quantity: 2 })]);
    const { container } = await mount();
    const plus = button(container, 'Tăng số lượng Dầu gội bồ kết')!;
    expect(plus.disabled).toBe(true);
    expect(container.textContent).toContain('Chỉ còn 2 sản phẩm');
    click(plus);
    await flush();
    expect(state.updates).toEqual([]);
  });

  it('tồn cao (40) mà đã chọn 40: không có dòng tồn kho, nút + vẫn bấm được và gửi 41 cho máy chủ xét (khoá ở 40 là lộ tồn thật, Smart Stock)', async () => {
    state.cart = cartOf([line({ stock: 40, quantity: 40 })]);
    const { container } = await mount();
    expect(container.textContent).not.toMatch(/hàng đang có/);
    expect(container.textContent).not.toMatch(/Còn 40 sản phẩm/);
    const plus = button(container, 'Tăng số lượng Dầu gội bồ kết')!;
    expect(plus.disabled).toBe(false);
    click(plus);
    await flush();
    expect(state.updates).toEqual([{ id: 'i1', q: 41 }]);
  });

  it('tồn cao: nút + dừng ở trần cố định 99, không ở tồn', async () => {
    state.cart = cartOf([line({ stock: 500, quantity: 99 })]);
    const { container } = await mount();
    expect(button(container, 'Tăng số lượng Dầu gội bồ kết')!.disabled).toBe(true);
  });

  it('vượt tồn mà tồn cao (50 trên tồn 40): dòng báo "Vượt số hàng đang có…", cảnh báo, không ghi số tồn; nút Giảm về 20, không về sát tồn', async () => {
    state.cart = cartOf([line({ stock: 40, quantity: 50 })]);
    const { container } = await mount();
    const note = Array.from(container.querySelectorAll('p')).find((p) => p.textContent === 'Vượt số hàng đang có, giảm bớt để thanh toán')!;
    expect(note).toBeTruthy();
    expect(note.className).toContain('text-warning-fg');
    expect(container.textContent).not.toMatch(/Còn 40 sản phẩm/);
    expect(button(container, 'Tăng số lượng Dầu gội bồ kết')!.disabled).toBe(true);
    click(button(container, 'Giảm số lượng Dầu gội bồ kết')!);
    await flush();
    expect(state.updates).toEqual([{ id: 'i1', q: 20 }]);
  });

  it('chạm trần mà tồn thấp (3/3) và vượt tồn (5 trên tồn 3): cảnh báo; chưa chạm trần (2/5) không có dòng (L5 3)', async () => {
    const noteOf = (c: HTMLElement) => Array.from(c.querySelectorAll('p')).find((p) => /^(?:Chỉ còn|Còn) \d+ sản phẩm$/.test(p.textContent ?? ''));
    state.cart = cartOf([line({ stock: 3, quantity: 3 })]);
    const low = await mount();
    expect(noteOf(low.container)!.className).toContain('text-warning-fg');
    // Như Mini (cart.tsx): icon cảnh báo cạnh chữ, chữ không đậm thêm.
    expect(noteOf(low.container)!.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(noteOf(low.container)!.className).not.toContain('font-medium');
    low.unmount();
    mounted = [];
    state.cart = cartOf([line({ stock: 3, quantity: 5 })]);
    const over = await mount();
    expect(noteOf(over.container)!.className).toContain('text-warning-fg');
    over.unmount();
    mounted = [];
    state.cart = cartOf([line({ stock: 5, quantity: 2 })]);
    const free = await mount();
    expect(noteOf(free.container)).toBeUndefined();
  });

  it('còn dư tồn kho: + tăng đúng 1, không bao giờ gửi số lượng 0', async () => {
    const { container } = await mount();
    click(button(container, 'Tăng số lượng Dầu gội bồ kết'));
    await flush();
    expect(state.updates).toEqual([{ id: 'i1', q: 3 }]);
  });

  it('tồn kho tụt dưới số đang có trong giỏ: − kéo số lượng về đúng mức còn lại thay vì chỉ trừ 1', async () => {
    state.cart = cartOf([line({ stock: 3, quantity: 5 })]);
    const { container } = await mount();
    click(button(container, 'Giảm số lượng Dầu gội bồ kết'));
    await flush();
    expect(state.updates).toEqual([{ id: 'i1', q: 3 }]);
  });

  it('mọi dòng đang chọn đều hết hàng: nút Thanh toán bị khoá và giải thích phải xoá dòng đó', async () => {
    state.cart = cartOf([line({ id: 'i2', stock: 0, productName: 'Xà phòng' })]);
    const { container } = await mount();
    expect(container.querySelector('a[href="/thanh-toan"]')).toBeNull();
    const pay = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.startsWith('Thanh toán'))!;
    expect(pay.disabled).toBe(true);
    expect(container.textContent).toContain('"Xà phòng" đã hết hàng. Bỏ chọn hoặc xoá sản phẩm này để thanh toán.');
    expect(container.textContent).not.toContain('Bỏ món hết hàng và thanh toán');
  });

  it('tubu-w26-01: dòng hết hàng cạnh dòng mua được: nút một chạm thay nút khoá, bấm thì bỏ chọn dòng hết (không xoá), nhớ phần còn lại và sang /thanh-toan', async () => {
    state.cart = cartOf([line({}), line({ id: 'i2', stock: 0, productName: 'Xà phòng' }), line({ id: 'i3', productName: 'Nước rửa chén' })]);
    const { container } = await mount();
    expect(container.querySelector('a[href="/thanh-toan"]')).toBeNull();
    const ctas = Array.from(container.querySelectorAll('button')).filter((b) => b.textContent === 'Bỏ món hết hàng và thanh toán');
    // Khung tóm tắt (lg) và thanh dính (dưới lg): CSS chọn một, cả hai đều bấm được.
    expect(ctas.length).toBeGreaterThan(0);
    for (const b of ctas) expect(b.disabled).toBe(false);
    expect(container.textContent).toContain('"Xà phòng" đã hết hàng, được giữ lại trong giỏ.');
    expect(container.textContent).not.toContain('Bỏ chọn hoặc xoá sản phẩm này để thanh toán.');
    click(ctas[0]!);
    await flush(3);
    expect(recallCheckoutSelection()).toEqual(['i1', 'i3']);
    expect(state.push).toHaveBeenCalledWith('/thanh-toan');
    expect(state.removed).toEqual([]);
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Chọn Xà phòng để thanh toán"]')!.checked).toBe(false);
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Chọn Nước rửa chén để thanh toán"]')!.checked).toBe(true);
  });

  it('tubu-w26-01: lệnh ghi giỏ còn bay: bấm nút một chạm chưa đi (cache chưa có kết quả lệnh), lệnh xong thì đi đúng phần còn lại', async () => {
    let release!: () => void;
    state.hold = new Promise<void>((r) => (release = r));
    state.push.mockClear();
    state.cart = cartOf([line({}), line({ id: 'i2', stock: 0, productName: 'Xà phòng' }), line({ id: 'i3', productName: 'Nước rửa chén' })]);
    try {
      const { container } = await mount();
      const cta = () => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Bỏ món hết hàng và thanh toán')!;
      click(button(container, 'Tăng số lượng Nước rửa chén'));
      await flush();
      expect(state.updates).toEqual([{ id: 'i3', q: 3 }]);
      click(cta());
      await flush();
      expect(state.push).not.toHaveBeenCalled();
      expect(recallCheckoutSelection()).toBeUndefined();
      release();
      await flush(8);
      click(cta());
      await flush();
      expect(state.push).toHaveBeenCalledWith('/thanh-toan');
      expect(recallCheckoutSelection()).toEqual(['i1', 'i3']);
    } finally {
      state.hold = null;
    }
  });

  it('tubu-w26-01: dòng hết hàng mà còn dòng vượt tồn: vẫn khoá (khách tự chọn số lượng), không có nút một chạm', async () => {
    state.cart = cartOf([line({ quantity: 5, stock: 2 }), line({ id: 'i2', stock: 0, productName: 'Xà phòng' })]);
    const { container } = await mount();
    expect(container.querySelector('a[href="/thanh-toan"]')).toBeNull();
    expect(container.textContent).not.toContain('Bỏ món hết hàng và thanh toán');
    const pay = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.startsWith('Thanh toán'))!;
    expect(pay.disabled).toBe(true);
  });

  it('giỏ hợp lệ: Thanh toán là liên kết sang /thanh-toan', async () => {
    const { container } = await mount();
    expect(container.querySelector('a[href="/thanh-toan"]')).not.toBeNull();
  });
});

describe('/gio-hang — quay lại tab sau một lúc vắng (tubu-w26-01)', () => {
  beforeEach(() => {
    state.cart = cartOf([line({}), line({ id: 'i2', productName: 'Xà phòng' })]);
  });

  const returnAfter = async (ms: number) => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + ms);
    try {
      await act(async () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      await flush(4);
    } finally {
      spy.mockRestore();
      focusManager.setFocused(undefined);
    }
  };

  it('vắng từ 30 giây: đọc lại giỏ, món vừa hết hàng hiện ngay nút "Bỏ món hết hàng và thanh toán"', async () => {
    const { container } = await mount();
    const before = state.cartCalls;
    expect(container.querySelector('a[href="/thanh-toan"]')).not.toBeNull();
    state.cart = cartOf([line({}), line({ id: 'i2', productName: 'Xà phòng', stock: 0 })]);
    await returnAfter(31_000);
    expect(state.cartCalls).toBe(before + 1);
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent === 'Bỏ món hết hàng và thanh toán')).toBe(true);
  });

  it('vắng chưa tới 30 giây (đổi cửa sổ qua lại): không gọi lại máy chủ', async () => {
    await mount();
    const before = state.cartCalls;
    await returnAfter(5_000);
    expect(state.cartCalls).toBe(before);
  });
});

describe('/gio-hang — tên dài không làm vỡ bố cục 390px (BUYERWEB-11)', () => {
  const LONG = 'A'.repeat(90);

  it('tên + phân loại dài được phép xuống dòng và co lại (min-w-0 + break-words), cột lưới không phình', async () => {
    state.cart = cartOf([line({ productName: LONG, variationName: 'B'.repeat(60) })]);
    const { container } = await mount();
    const name = Array.from(container.querySelectorAll('div')).find((d) => d.textContent === LONG)!;
    expect(name.className).toContain('break-words');
    expect(name.parentElement!.className).toContain('min-w-0');
    expect(container.querySelector('.grid')!.className).toContain('grid-cols-1');
    expect(container.querySelector('.grid > div')!.className).toContain('min-w-0');
  });

  it('danh sách "đã ngừng bán" cũng cho tên dài xuống dòng và giữ nút Xoá không bị đẩy ra ngoài', async () => {
    state.cart = {
      ...cartOf([line({})]),
      unavailableItems: [{ id: 'u1', productName: LONG, variationName: '', quantity: 1 }],
    };
    const { container } = await mount();
    const span = Array.from(container.querySelectorAll('li span')).find((s) => s.textContent?.includes(LONG))!;
    expect(span.className).toContain('min-w-0');
    expect(span.className).toContain('break-words');
    expect(container.querySelector('li button')!.className).toContain('shrink-0');
  });
});

describe('/gio-hang — chia theo nơi giao (D4)', () => {
  it('giỏ toàn hàng Tubu: không có đầu kiện (một kiện Tubu không badge) và không dòng "N kiện giao riêng"', async () => {
    state.cart = cartOf([line({ fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' } })]);
    const { container } = await mount();
    expect(container.querySelector('section h2')).toBeNull();
    expect(container.querySelector('[data-testid="parcel-head"]')).toBeNull();
    expect(container.querySelector('[data-testid="parcel-summary"]')).toBeNull();
    expect(container.textContent).not.toContain('nhiều nơi giao');
  });

  it('có hàng gian hàng tự giao: mỗi nơi giao một nhóm (Tubu trước) với đầu kiện ghi tên nơi giao, "2 kiện giao riêng" cạnh "Chọn tất cả", freeship chỉ cho phần Tubu', async () => {
    state.cart = cartOf([
      line({ id: 'm1', productName: 'Mật ong rừng', fulfiller: { kind: 'MERCHANT', storefrontId: 'sf1', name: 'Mật ong Linh' } }),
      line({ id: 't1', productName: 'Dầu gội bồ kết', fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' } }),
    ]);
    const { container } = await mount();
    // Chỉ lấy nhóm món: dải gợi ý mua thêm phía trên cũng là <section> và còn giữ chỗ tới khi nguồn món trả lời.
    const sections = Array.from(container.querySelectorAll('section.tubu-cart-group'));
    expect(sections.map((s) => s.getAttribute('aria-label'))).toEqual(['Tubu Tree giao', 'Mật ong Linh giao']);
    expect(sections[0]!.textContent).toContain('Dầu gội bồ kết');
    expect(sections[1]!.textContent).toContain('Mật ong rừng');
    expect(Array.from(container.querySelectorAll('[data-testid="parcel-head"] h2')).map((h) => h.textContent)).toEqual(['Tubu Tree', 'Mật ong Linh']);
    const summary = container.querySelector('[data-testid="parcel-summary"]')!;
    expect(summary.textContent).toBe('2 kiện giao riêng');
    expect(summary.parentElement!.textContent).toContain('Chọn tất cả');
    expect(container.textContent).not.toContain('mỗi nơi giao thành một đơn riêng');
    expect(container.querySelector('[data-testid="zone-delivery-notes"]')).toBeNull();
    const freeship = container.querySelector<HTMLElement>('[data-testid="freeship-progress"]')!;
    expect(freeship.textContent).toContain('Thêm 200.000đ hàng Tubu để Miễn phí giao hàng');
    expect(container.querySelectorAll('[data-testid="freeship-progress"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="sticky-bar"]')!.textContent).not.toContain('Miễn phí giao hàng');
  });

  it('kiện Chợ Deli lẫn hàng tươi và món đặt trước: chỉ dòng đặt trước mang "Đặt trước · báo ngày sau", đầu kiện không hứa ngày', async () => {
    const DELI = { kind: 'MERCHANT', storefrontId: 'sf2', name: 'Chợ Deli' };
    state.cart = cartOf([
      line({ id: 'f1', variationId: 'vf1', productName: 'Rau muống', foodLine: true, fulfiller: DELI }),
      line({ id: 'f2', variationId: 'vf2', productName: 'Bánh phở', foodLine: true, preorderLine: true, fulfiller: DELI }),
    ]);
    const { container } = await mount();
    const row = (id: string) => container.querySelector(`[data-testid="cart-line"][data-variation-id="${id}"]`)!;
    expect(row('vf2').querySelector('[data-testid="parcel-line-note"]')?.textContent).toBe('Đặt trước · báo ngày sau');
    expect(row('vf1').textContent).not.toContain('Đặt trước');
    expect(container.querySelector('[data-testid="parcel-head"]')!.textContent).toBe('Chợ DeliChỉ TP.HCM');
  });

  it('ngưỡng miễn phí giao hàng tính trên phần hàng Tubu Tree giao, không cộng hàng gian hàng tự giao', async () => {
    state.cart = {
      ...cartOf([
        line({ id: 'm1', productName: 'Mật ong rừng', fulfiller: { kind: 'MERCHANT', storefrontId: 'sf1', name: 'Mật ong Linh' } }),
        line({ id: 't1', fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' } }),
      ]),
      subtotal: 600000,
    };
    const { container } = await mount();
    expect(container.textContent).toMatch(/Thêm\s*200\.000đ hàng Tubu để Miễn phí giao hàng/);
  });

  it('chỉ có hàng gian hàng tự giao: không hiện lời mời mua thêm để được miễn phí giao hàng', async () => {
    state.cart = cartOf([line({ id: 'm1', fulfiller: { kind: 'MERCHANT', storefrontId: 'sf1', name: 'Mật ong Linh' } })]);
    const { container } = await mount();
    expect(container.textContent).not.toContain('Mua thêm');
  });
});

describe('/gio-hang — chọn món để thanh toán một phần giỏ (R2-BUYERWEB-6)', () => {
  const two = () => ({
    ...cartOf([
      line({ id: 'i1', productName: 'Dầu gội', quantity: 1, total: 150000 }),
      line({ id: 'i2', productName: 'Xà phòng', quantity: 2, unitPrice: 50000, total: 100000 }),
    ]),
    subtotal: 250000,
    itemCount: 3,
  });
  const pick = (c: HTMLElement, name: string) => c.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="Chọn ${name} để thanh toán"]`)!;
  const selectAll = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="checkbox"][aria-label="Chọn tất cả sản phẩm"]')!;
  const pay = (c: HTMLElement) => c.querySelector<HTMLAnchorElement>('a[href="/thanh-toan"]');

  it('mặc định chọn hết; Thanh toán đếm tổng số lượng và nhớ "toàn giỏ"', async () => {
    state.cart = two();
    const { container } = await mount();
    expect(pick(container, 'Dầu gội').checked).toBe(true);
    expect(pick(container, 'Xà phòng').checked).toBe(true);
    expect(selectAll(container).checked).toBe(true);
    expect(pay(container)!.textContent).toBe('Thanh toán (3)');
    click(pay(container));
    expect(recallCheckoutSelection()).toBeNull();
  });

  it('bỏ chọn một món: tạm tính và số lượng theo phần đã chọn, nhớ đúng các dòng đã chọn', async () => {
    state.cart = two();
    const { container } = await mount();
    click(pick(container, 'Dầu gội'));
    await flush(2);
    expect(selectAll(container).checked).toBe(false);
    expect(pay(container)!.textContent).toBe('Thanh toán (2)');
    expect(container.textContent).toMatch(/Tạm tính\s*100\.000đ/);
    click(pay(container));
    expect(recallCheckoutSelection()).toEqual(['i2']);
  });

  it('bỏ chọn hết: không thanh toán được; Chọn tất cả chọn lại hết', async () => {
    state.cart = two();
    const { container } = await mount();
    click(selectAll(container));
    await flush(2);
    expect(pay(container)).toBeNull();
    const payBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.startsWith('Thanh toán'))!;
    expect(payBtn.disabled).toBe(true);
    click(selectAll(container));
    await flush(2);
    expect(pay(container)).not.toBeNull();
  });

  it('chỉ giảm giá khi chọn cả giỏ (phần chọn một phần do báo giá thanh toán tính lại)', async () => {
    state.cart = { ...two(), couponCode: 'WELCOME', discount: 25000 };
    const { container } = await mount();
    expect(container.textContent).toContain('-25.000đ');
    click(pick(container, 'Dầu gội'));
    await flush(2);
    expect(container.textContent).not.toContain('-25.000đ');
  });

  it('giảm giá combo: dòng riêng khi > 0, tổng = tạm tính − combo − mã đúng số máy chủ trả', async () => {
    state.cart = { ...two(), couponCode: 'WELCOME', comboDiscount: 25000, discount: 10000 };
    const { container } = await mount();
    expect(container.textContent).toContain('Giảm giá combo');
    expect(container.textContent).toContain('-25.000đ');
    expect(container.textContent).toContain('-10.000đ');
    expect(container.textContent).toContain('Tạm tính (đã giảm)215.000đ');
  });

  it('ưu đãi hạng thành viên: dòng riêng, tổng = tạm tính − combo − mã − hạng; chọn một phần thì ẩn', async () => {
    state.cart = { ...two(), couponCode: 'WELCOME', comboDiscount: 25000, discount: 10000, tierDiscount: 4000 };
    const { container } = await mount();
    expect(container.textContent).toContain('Ưu đãi hạng thành viên');
    expect(container.textContent).toContain('-4.000đ');
    expect(container.textContent).toContain('Tạm tính (đã giảm)211.000đ');
    click(pick(container, 'Dầu gội'));
    await flush(2);
    expect(container.textContent).not.toContain('Ưu đãi hạng thành viên');
  });

  it('không có combo (0 hoặc API cũ chưa trả): không có dòng combo, tổng như cũ', async () => {
    state.cart = { ...two(), couponCode: 'WELCOME', comboDiscount: 0, discount: 10000 };
    const { container } = await mount();
    expect(container.textContent).not.toContain('combo');
    expect(container.textContent).toContain('Tạm tính (đã giảm)240.000đ');
    mounted.pop()!.unmount();
    state.cart = { ...two(), couponCode: 'WELCOME', discount: 10000 };
    const again = await mount();
    expect(again.container.textContent).not.toContain('combo');
    expect(again.container.textContent).toContain('Tạm tính (đã giảm)240.000đ');
  });

  it('combo cũng chỉ hiện khi chọn cả giỏ (chọn một phần do báo giá thanh toán tính lại)', async () => {
    state.cart = { ...two(), comboDiscount: 25000 };
    const { container } = await mount();
    expect(container.textContent).toContain('Giảm giá combo');
    click(pick(container, 'Dầu gội'));
    await flush(2);
    expect(container.textContent).not.toContain('Giảm giá combo');
  });

  it('dòng hết hàng chỉ chặn khi đang được chọn: bỏ chọn nó thì thanh toán phần còn lại', async () => {
    state.cart = cartOf([line({ id: 'i1' }), line({ id: 'i2', stock: 0, productName: 'Xà phòng' })]);
    const { container } = await mount();
    expect(pay(container)).toBeNull();
    click(pick(container, 'Xà phòng'));
    await flush(2);
    expect(pay(container)).not.toBeNull();
    click(pay(container));
    expect(recallCheckoutSelection()).toEqual(['i1']);
  });

  it('món mới thêm vào giỏ tự được chọn, món đã xoá không còn nằm trong lựa chọn', async () => {
    state.cart = two();
    const { container } = await mount();
    click(pick(container, 'Dầu gội'));
    state.cart = { ...two(), items: [...two().items, line({ id: 'i3', productName: 'Mật ong', quantity: 1, total: 90000 })] };
    click(container.querySelector<HTMLButtonElement>('button[aria-label="Tăng số lượng Xà phòng"]'));
    await flush(4);
    expect(pick(container, 'Mật ong').checked).toBe(true);
    expect(pick(container, 'Dầu gội').checked).toBe(false);
  });
});

describe('/gio-hang — dòng giá Giờ vàng (R4-BUYER-4)', () => {
  it('dòng đang tính giá Giờ vàng được ghi nhãn "Giờ vàng" (như Mini App), dòng thường thì không', async () => {
    state.cart = cartOf([line({ unitPrice: 79000, isFlash: true }), line({ id: 'i2', variationId: 'v2', productName: 'Xà bông' })]);
    const { container } = await mount();
    const badges = container.querySelectorAll('[data-testid="cart-flash-badge"]');
    expect(badges).toHaveLength(1);
    expect(badges[0]!.textContent).toBe('Giờ vàng');
    expect(badges[0]!.closest('[data-testid="cart-line"]')!.textContent).toContain('79.000đ');
  });

  it('vượt giới hạn mua Giờ vàng: hiện câu giải thích của server, dòng tính giá thường không có nhãn', async () => {
    state.cart = cartOf([line({ flashLimitNotice: 'Vượt giới hạn mua giá Giờ vàng, các sản phẩm tính giá thường.' })]);
    const { container } = await mount();
    expect(container.textContent).toContain('Vượt giới hạn mua giá Giờ vàng');
    expect(container.querySelector('[data-testid="cart-flash-badge"]')).toBeNull();
  });
});

describe('/gio-hang — xem trước mức giảm mã theo đúng giỏ đang chọn', () => {
  // Debounce 300ms của trang + dư cho máy CI chậm (React 19 render lại thêm một nhịp).
  const settle = async () => {
    await new Promise((r) => setTimeout(r, 500));
    await flush(6);
  };
  const MIN = { code: 'MIN250', type: 'PERCENT', value: 10, minOrder: 250000, maxDiscount: null, endAt: '2030-01-01T00:00:00Z' };
  const card = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('button[aria-label$="mã MIN250"]')!;

  it('đổi số lượng: hỏi lại máy chủ; trong lúc chờ không hiện số cũ, dưới đơn tối thiểu thì nút khoá', async () => {
    state.coupons = [MIN];
    state.previews.mockResolvedValueOnce([{ code: 'MIN250', eligible: true, discount: 30000 }]);
    const { container } = await mount();
    await settle();
    expect(container.textContent).toContain('Giảm 30.000đ cho đơn này');
    expect(card(container).getAttribute('aria-disabled')).toBeNull();

    state.previews.mockReturnValueOnce(new Promise(() => {}));
    state.cart = cartOf([line({ quantity: 1, total: 150000 })]);
    click(button(container, 'Giảm số lượng Dầu gội bồ kết'));
    await flush(6);
    expect(container.textContent).not.toContain('Giảm 30.000đ cho đơn này');
    expect(card(container).getAttribute('aria-disabled')).toBe('true');
    await settle();
    expect(state.previews).toHaveBeenCalledTimes(2);
    expect(card(container).getAttribute('aria-disabled')).toBe('true');
  });

  it('bỏ chọn hết: không gọi xem trước (itemIds rỗng bị máy chủ coi là cả giỏ)', async () => {
    state.coupons = [MIN];
    state.cart = cartOf([line({}), line({ id: 'i2', variationId: 'v2', productName: 'Xà phòng', total: 100000, quantity: 1 })]);
    const { container } = await mount();
    await settle();
    expect(state.previews).toHaveBeenCalledTimes(1);
    expect(state.previews).toHaveBeenLastCalledWith({ itemIds: undefined });
    click(container.querySelector<HTMLInputElement>('input[type="checkbox"][aria-label="Chọn tất cả sản phẩm"]'));
    await settle();
    expect(state.previews).toHaveBeenCalledTimes(1);
  });
});

describe('/gio-hang — chọn một phần giỏ: giá của phần chọn lấy từ máy chủ (GET /cart?itemIds)', () => {
  // Debounce 300ms của trang + dư cho máy CI chậm (React 19 render lại thêm một nhịp).
  const settle = async () => {
    await new Promise((r) => setTimeout(r, 500));
    await flush(6);
  };
  const two = () => ({
    ...cartOf([
      line({ id: 'i1', productName: 'Dầu gội', quantity: 1, total: 150000 }),
      line({ id: 'i2', productName: 'Xà phòng', quantity: 2, unitPrice: 50000, total: 100000 }),
    ]),
    couponCode: 'WELCOME',
    comboDiscount: 25000,
    discount: 10000,
    tierDiscount: 4000,
    subtotal: 250000,
    itemCount: 3,
  });
  const pick = (c: HTMLElement, name: string) => c.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="Chọn ${name} để thanh toán"]`)!;
  const selectAll = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="checkbox"][aria-label="Chọn tất cả sản phẩm"]')!;

  it('bỏ chọn một dòng: hỏi máy chủ đúng itemIds đã chọn, hiện combo, mã, hạng và tổng đúng số máy chủ trả', async () => {
    state.cart = two();
    state.selection.mockResolvedValue({
      ...cartOf([line({ id: 'i2', productName: 'Xà phòng', quantity: 2, unitPrice: 50000, total: 100000 })]),
      couponCode: 'WELCOME',
      subtotal: 100000,
      comboDiscount: 5000,
      discount: 3000,
      tierDiscount: 1000,
    });
    const { container } = await mount();
    click(pick(container, 'Dầu gội'));
    await settle();
    expect(state.selection).toHaveBeenCalledTimes(1);
    expect(state.selection).toHaveBeenLastCalledWith(['i2']);
    expect(container.textContent).toContain('Giảm giá combo');
    expect(container.textContent).toContain('-5.000đ');
    expect(container.textContent).toContain('-3.000đ');
    expect(container.textContent).toContain('Ưu đãi hạng thành viên');
    expect(container.textContent).toContain('-1.000đ');
    expect(container.textContent).toContain('Tạm tính (đã giảm)91.000đ');
    expect(container.textContent).not.toContain('tính lại ở bước thanh toán');
  });

  describe('tubu-w33-02: chọn cả giỏ mà có nút bỏ món hết một chạm: số tiền là của phần còn lại, không phải cả giỏ', () => {
    // Máy chủ tính giá cả giỏ trên mọi dòng, kể cả dòng hết: số giảm 20.000đ, combo 12.000đ gồm món sẽ không mua.
    const withSoldOut = () => ({
      ...cartOf([
        line({ id: 'i1', productName: 'Dầu gội', quantity: 1, total: 150000 }),
        line({ id: 'i2', productName: 'Xà phòng', quantity: 2, unitPrice: 50000, total: 100000, stock: 0 }),
      ]),
      couponCode: 'WELCOME',
      comboDiscount: 12000,
      discount: 20000,
      tierDiscount: 0,
      subtotal: 250000,
      itemCount: 3,
    });
    const keepPriced = (over: Record<string, unknown> = {}) => ({
      ...cartOf([line({ id: 'i1', productName: 'Dầu gội', quantity: 1, total: 150000 })]),
      couponCode: 'WELCOME',
      subtotal: 150000,
      comboDiscount: 0,
      discount: 5000,
      tierDiscount: 0,
      ...over,
    });

    it('hỏi giá đúng phần còn lại; tổng, dòng giảm và số cạnh mã theo số đó; ô "Chọn tất cả" vẫn đánh dấu', async () => {
      state.cart = withSoldOut();
      state.selection.mockResolvedValue(keepPriced());
      const { container } = await mount();
      await settle();
      expect(state.selection).toHaveBeenLastCalledWith(['i1']);
      expect(container.textContent).toContain('Tạm tính (đã giảm)145.000đ');
      expect(container.textContent).toContain('-5.000đ');
      expect(container.textContent).not.toContain('-20.000đ');
      expect(container.textContent).not.toContain('Giảm giá combo');
      expect(selectAll(container).checked).toBe(true);
      expect(pick(container, 'Xà phòng').checked).toBe(true);
    });

    it('chưa có giá phần còn lại: không mượn số giảm của cả giỏ', async () => {
      state.cart = withSoldOut();
      state.selection.mockReturnValue(new Promise(() => {}));
      const { container } = await mount();
      await settle();
      expect(state.selection).toHaveBeenCalledWith(['i1']);
      expect(container.textContent).not.toContain('-20.000đ');
      expect(container.textContent).not.toContain('-12.000đ');
      expect(container.textContent).not.toContain('250.000đ');
    });

    it('xem trước mã theo đúng phần còn lại', async () => {
      state.coupons = [{ code: 'MIN100', type: 'PERCENT', value: 10, minOrder: 100000, maxDiscount: null, endAt: '2030-01-01T00:00:00Z' }];
      state.cart = { ...withSoldOut(), couponCode: null, discount: 0 };
      state.selection.mockResolvedValue(keepPriced({ couponCode: null, discount: 0 }));
      await mount();
      await settle();
      expect(state.previews).toHaveBeenCalled();
      for (const [p] of state.previews.mock.calls) expect(p).toEqual({ itemIds: ['i1'] });
    });

    it('đổi quà dùng thử đang hiện theo phần còn lại: lưu kèm đúng phần đó, ô quà lấy giá máy chủ trả về và không biến mất lúc giỏ đọc lại', async () => {
      const gift = {
        base: 150000,
        minOrder: 100000,
        nextMinOrder: null,
        shortfall: 0,
        options: [{ variationId: 'v-fuwa', productName: 'Fuwa3e', variationName: '100ml', slug: 'fuwa', thumbnail: null, minOrder: 100000, unlocked: true }],
        selectedVariationId: 'v-fuwa',
        declined: false,
      };
      state.cart = withSoldOut();
      state.selection.mockResolvedValue(keepPriced({ giftTrial: gift }));
      state.gift.mockResolvedValue(keepPriced({ giftTrial: { ...gift, selectedVariationId: null, declined: true } }));
      const { container } = await mount();
      await settle();
      click(container.querySelector<HTMLButtonElement>('[data-testid="gift-trial-change"]'));
      await flush(3);
      const before = container.querySelector('[data-testid="gift-trial-row"]')?.getAttribute('data-state');
      const cartReads = state.cartCalls;
      const selectionReads = state.selection.mock.calls.length;
      const other = Array.from(document.querySelectorAll<HTMLInputElement>('[data-testid="gift-trial-option"] input[type="radio"]')).find((r) => !r.checked);
      click(other!);
      await flush(3);
      expect(state.gift).toHaveBeenCalledWith(null, ['i1']);
      expect(state.cartCalls).toBeGreaterThan(cartReads);
      expect(state.selection).toHaveBeenCalledTimes(selectionReads);
      const row = container.querySelector('[data-testid="gift-trial-row"]');
      expect(row).not.toBeNull();
      expect(row?.getAttribute('data-state')).not.toBe(before);
    });

    it('lỗi giá phần còn lại: báo tại chỗ kèm Thử lại có tên riêng; dòng ghi chú nói "Bỏ món hết", không nói "Mua một phần giỏ"', async () => {
      state.cart = withSoldOut();
      state.selection.mockRejectedValueOnce(new Error('mạng')).mockResolvedValue(keepPriced());
      const { container } = await mount();
      await settle();
      const alert = container.querySelector('[data-testid="cart-selection-error"]');
      expect(alert?.getAttribute('role')).toBe('alert');
      expect(alert?.textContent).toContain('Chưa tính được giá phần đã chọn.');
      expect(container.textContent).toContain('Bỏ món hết: mã giảm giá được tính lại ở bước thanh toán.');
      expect(container.textContent).not.toContain('Mua một phần giỏ');
      click(container.querySelector<HTMLButtonElement>('button[aria-label="Thử lại báo giá phần đã chọn"]'));
      await settle();
      expect(state.selection).toHaveBeenCalledTimes(2);
      expect(container.querySelector('[data-testid="cart-selection-error"]')).toBeNull();
      expect(container.textContent).toContain('Tạm tính (đã giảm)145.000đ');
    });
  });

  it('chọn lại tất cả: về giỏ thường đã có trong bộ nhớ, không hỏi thêm máy chủ', async () => {
    state.cart = two();
    state.selection.mockResolvedValue({ ...cartOf([]), subtotal: 100000, comboDiscount: 5000, discount: 3000, tierDiscount: 1000 });
    const { container } = await mount();
    click(pick(container, 'Dầu gội'));
    await settle();
    expect(state.selection).toHaveBeenCalledTimes(1);
    click(selectAll(container));
    await settle();
    expect(state.selection).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('-25.000đ');
    expect(container.textContent).toContain('Tạm tính (đã giảm)211.000đ');
  });

  it('cả giỏ ngay từ đầu: không gọi giá phần chọn', async () => {
    state.cart = two();
    await mount();
    await settle();
    expect(state.selection).not.toHaveBeenCalled();
  });

  it('mã không đạt với phần chọn: không giảm, hiện đúng câu giải thích máy chủ trả', async () => {
    state.cart = two();
    state.selection.mockResolvedValue({
      ...cartOf([line({ id: 'i1', productName: 'Dầu gội', quantity: 1, total: 150000 })]),
      couponCode: 'WELCOME',
      subtotal: 150000,
      comboDiscount: 0,
      discount: 0,
      tierDiscount: 0,
      couponNotice: 'Mã chưa áp cho đơn này: Đơn tối thiểu 200.000đ.',
    });
    const { container } = await mount();
    click(pick(container, 'Xà phòng'));
    await settle();
    expect(container.querySelector('[data-testid="coupon-notice"]')!.textContent).toContain('Đơn tối thiểu 200.000đ');
    expect(container.textContent).toContain('Tạm tính150.000đ');
  });

  it('chưa có giá phần chọn (đang chờ hoặc lỗi): không hiện số của cả giỏ, tổng là tạm tính phần chọn', async () => {
    state.cart = two();
    state.selection.mockReturnValue(new Promise(() => {}));
    const { container } = await mount();
    click(pick(container, 'Dầu gội'));
    await settle();
    expect(container.textContent).not.toContain('Giảm giá combo');
    expect(container.textContent).toContain('Tạm tính100.000đ');
  });

  it('bỏ mã khi đang chọn một phần: hỏi lại giá phần chọn, không còn giảm giá của mã cũ', async () => {
    state.cart = two();
    state.selection.mockResolvedValueOnce({ ...cartOf([]), couponCode: 'WELCOME', subtotal: 100000, comboDiscount: 0, discount: 3000, tierDiscount: 0 });
    const { container } = await mount();
    click(pick(container, 'Dầu gội'));
    await settle();
    expect(container.textContent).toContain('Tạm tính (đã giảm)97.000đ');
    state.cart = { ...two(), couponCode: null, discount: 0, comboDiscount: 0, tierDiscount: 0 };
    state.selection.mockResolvedValueOnce({ ...cartOf([]), couponCode: null, subtotal: 100000, comboDiscount: 0, discount: 0, tierDiscount: 0 });
    click(container.querySelector('button[aria-label="Bỏ mã giảm giá WELCOME"]'));
    // Bỏ mã → tải lại giỏ → hết debounce mới hỏi lại giá phần chọn: máy CI chậm có thể cần hơn một nhịp settle.
    await vi.waitFor(() => expect(state.selection).toHaveBeenCalledTimes(2), { timeout: 3000, interval: 50 });
    await settle();
    expect(container.textContent).not.toContain('-3.000đ');
    expect(container.textContent).toContain('Tạm tính100.000đ');
  });

  it('áp mã khi đang chọn một phần: hỏi lại giá phần chọn và hiện mức giảm của mã mới', async () => {
    state.cart = { ...two(), couponCode: null, discount: 0, comboDiscount: 0, tierDiscount: 0 };
    state.selection.mockResolvedValueOnce({ ...cartOf([]), couponCode: null, subtotal: 100000, comboDiscount: 0, discount: 0, tierDiscount: 0 });
    const { container } = await mount();
    click(pick(container, 'Dầu gội'));
    await settle();
    expect(container.textContent).toContain('Tạm tính100.000đ');
    state.cart = { ...two(), couponCode: 'WELCOME' };
    state.selection.mockResolvedValueOnce({ ...cartOf([]), couponCode: 'WELCOME', subtotal: 100000, comboDiscount: 0, discount: 3000, tierDiscount: 0 });
    typeInto(container.querySelector('#coupon-code'), 'welcome');
    click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Áp dụng')!);
    // Áp mã → tải lại giỏ → hết debounce mới hỏi lại giá phần chọn: máy CI chậm có thể cần hơn một nhịp settle.
    await vi.waitFor(() => expect(state.selection).toHaveBeenCalledTimes(2), { timeout: 3000, interval: 50 });
    await settle();
    expect(container.textContent).toContain('-3.000đ');
    expect(container.textContent).toContain('Tạm tính (đã giảm)97.000đ');
  });

  it('giá phần chọn đổi so với giỏ đã tải (hết giờ vàng): tạm tính và tổng theo chính tạm tính của phần chọn', async () => {
    state.cart = two();
    state.selection.mockResolvedValue({ ...cartOf([]), couponCode: 'WELCOME', subtotal: 90000, comboDiscount: 0, discount: 3000, tierDiscount: 0 });
    const { container } = await mount();
    click(pick(container, 'Dầu gội'));
    await settle();
    expect(container.textContent).toContain('Tạm tính90.000đ');
    expect(container.textContent).toContain('Tạm tính (đã giảm)87.000đ');
    expect(container.textContent).not.toContain('Tạm tính (đã giảm)97.000đ');
  });

  it('chưa có giá phần chọn: không hiện câu giải thích mã của cả giỏ (không thuộc phần đang chọn)', async () => {
    state.cart = { ...two(), couponNotice: 'Mã chưa áp cho đơn này: phần giảm combo làm hụt đơn tối thiểu.' };
    state.selection.mockReturnValue(new Promise(() => {}));
    const { container } = await mount();
    expect(container.querySelector('[data-testid="coupon-notice"]')).not.toBeNull();
    click(pick(container, 'Dầu gội'));
    await settle();
    expect(container.querySelector('[data-testid="coupon-notice"]')).toBeNull();
  });

  describe('chỉ hiện giá phần chọn khi đúng phần đã hỏi, đã xong và không đang hỏi lại', () => {
    const three = () => ({
      ...cartOf([
        line({ id: 'i1', productName: 'Dầu gội', quantity: 1, total: 100000 }),
        line({ id: 'i2', productName: 'Xà phòng', quantity: 1, total: 100000 }),
        line({ id: 'i3', productName: 'Nước rửa', quantity: 1, total: 100000 }),
      ]),
      couponCode: 'WELCOME',
      subtotal: 300000,
      itemCount: 3,
    });
    const P1 = () => ({ ...cartOf([]), couponCode: 'WELCOME', subtotal: 200000, comboDiscount: 0, discount: 3000, tierDiscount: 0 });

    it('đổi lựa chọn: trước khi hết debounce không hiện số của lựa chọn trước, tổng là tạm tính phần mới chọn', async () => {
      state.cart = three();
      state.selection.mockResolvedValueOnce(P1());
      state.selection.mockReturnValue(new Promise(() => {}));
      const { container } = await mount();
      click(pick(container, 'Dầu gội'));
      await settle();
      expect(container.textContent).toContain('Tạm tính (đã giảm)197.000đ');
      click(pick(container, 'Nước rửa'));
      await flush(3);
      expect(container.textContent).not.toContain('-3.000đ');
      expect(container.textContent).toContain('Tạm tính100.000đ');
    });

    it('hỏi lại cùng lựa chọn (đang tải, còn số cũ trong bộ nhớ): không hiện số cũ cho tới khi trả lời xong', async () => {
      state.cart = three();
      state.selection.mockResolvedValueOnce(P1());
      const { container } = await mount();
      click(pick(container, 'Dầu gội'));
      await settle();
      expect(container.textContent).toContain('Tạm tính (đã giảm)197.000đ');
      click(pick(container, 'Dầu gội'));
      await settle();
      expect(container.textContent).not.toContain('-3.000đ');
      state.selection.mockReturnValueOnce(new Promise(() => {}));
      click(pick(container, 'Dầu gội'));
      await settle();
      expect(state.selection).toHaveBeenCalledTimes(2);
      expect(container.textContent).not.toContain('-3.000đ');
      expect(container.textContent).toContain('Tạm tính200.000đ');
    });
  });
});

describe('/gio-hang — giá gạch, Tiết kiệm, Countdown Giờ vàng (P8)', () => {
  it('dòng có giá niêm yết cao hơn giá bán: gạch giá niêm yết cạnh giá bán; khung tóm tắt và thanh dính ghi Tiết kiệm đúng số', async () => {
    state.cart = cartOf([line({ unitPrice: 33000, listUnitPrice: 50000, quantity: 2, total: 66000 })]);
    const { container } = await mount();
    const strike = container.querySelector('.line-through');
    expect(strike!.textContent).toBe('50.000đ');
    expect(strike!.parentElement!.textContent).toContain('33.000đ');
    const saving = Array.from(container.querySelectorAll('[data-testid="cart-saving"]')).map((e) => e.textContent);
    expect(saving.length).toBeGreaterThanOrEqual(2);
    expect(saving.every((t) => t === 'Tiết kiệm 34.000đ' || t === 'Tiết kiệm 34k')).toBe(true);
  });

  it('thiếu listUnitPrice (API cũ), bằng hoặc thấp hơn giá bán: không gạch, không Tiết kiệm', async () => {
    state.cart = cartOf([line({}), line({ id: 'i2', variationId: 'v2', listUnitPrice: 150000 }), line({ id: 'i3', variationId: 'v3', listUnitPrice: 100000 })]);
    const { container } = await mount();
    expect(container.querySelector('.line-through')).toBeNull();
    expect(container.textContent).not.toContain('Tiết kiệm');
  });

  it('dòng Giờ vàng có giờ kết thúc: "Kết thúc sau …" (role timer) thay cho "Đã bán %"', async () => {
    state.cart = cartOf([line({ isFlash: true, soldPct: 98, flashEndAt: new Date(Date.now() + 2 * 3_600_000 + 30_000).toISOString() })]);
    const { container } = await mount();
    expect(container.querySelector('[role="timer"]')!.textContent).toContain('Kết thúc sau 2 giờ 00 phút');
    expect(container.textContent).not.toMatch(/Đã bán \d+%/);
  });
});

describe('/gio-hang — gom món của combo dưới đầu nhóm, báo trước khi bỏ món (K5, như Mini App)', () => {
  const GROUP = {
    id: 'collection:c1',
    kind: 'STOREFRONT',
    title: 'Bộ giặt sạch',
    discount: 15000,
    lineIds: ['i1', 'i2'],
    keyLineIds: ['i1', 'i2'],
  };
  const soap = line({ id: 'i1', variationId: 'v1', productName: 'Xà bông thảo mộc', slug: 'xb', unitPrice: 50000, quantity: 1, total: 50000 });
  const shampoo = line({ id: 'i2', variationId: 'v2', productName: 'Dầu gội', slug: 'dg', unitPrice: 100000, quantity: 1, total: 100000 });
  const softener = line({ id: 'i3', variationId: 'v3', productName: 'Nước xả vải', slug: 'nxv', unitPrice: 80000, quantity: 1, total: 80000 });
  const comboCart = (over: Record<string, unknown> = {}) => ({
    ...cartOf([soap, softener, shampoo]),
    subtotal: 230000,
    itemCount: 3,
    comboDiscount: 15000,
    comboGroups: [GROUP],
    ...over,
  });
  const groupEl = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="cart-combo-group"]')!;
  const heading = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="cart-combo-heading"]')!;
  const pick = (c: HTMLElement, name: string) => c.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="Chọn ${name} để thanh toán"]`)!;
  const trash = (c: HTMLElement, name: string) => button(c, `Xoá ${name} khỏi giỏ hàng`);
  const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
  const dialogButton = (label: string) => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === label)!;

  it('các dòng của bộ nằm chung một khối có đầu nhóm "Combo: tên · Tiết kiệm số", dòng lẻ nằm ngoài; chân dính vẫn ghi số combo', async () => {
    state.cart = comboCart();
    const { container } = await mount();
    const group = groupEl(container);
    expect(heading(container).textContent).toBe('Combo: Bộ giặt sạch · Tiết kiệm 15.000đ');
    expect(group.getAttribute('aria-label')).toBe('Combo: Bộ giặt sạch · Tiết kiệm 15.000đ');
    expect(group.querySelectorAll('[data-testid="cart-line"]')).toHaveLength(2);
    expect(group.textContent).toContain('Xà bông thảo mộc');
    expect(group.textContent).toContain('Dầu gội');
    expect(group.textContent).not.toContain('Nước xả vải');
    expect(container.querySelectorAll('[data-testid="cart-line"]')).toHaveLength(3);
    expect(container.textContent).toContain('Giảm giá combo');
    expect(container.textContent).toContain('-15.000đ');
  });

  it('máy chủ chưa trả nhóm combo: mọi dòng vẽ như trước, không có đầu nhóm', async () => {
    state.cart = comboCart({ comboGroups: undefined });
    const { container } = await mount();
    expect(groupEl(container)).toBeNull();
    expect(container.querySelectorAll('[data-testid="cart-line"]')).toHaveLength(3);
  });

  it('bỏ chọn một món khoá của bộ: đầu nhóm bỏ số Tiết kiệm và nhắc chọn đủ món để được giảm', async () => {
    state.cart = comboCart();
    const { container } = await mount();
    click(pick(container, 'Dầu gội'));
    await flush();
    expect(heading(container).textContent).toBe('Combo: Bộ giặt sạch');
    expect(container.querySelector('[data-testid="cart-combo-hint"]')!.textContent).toBe('Chọn đủ các món để được giảm 15.000đ');
    click(pick(container, 'Dầu gội'));
    await flush();
    expect(container.querySelector('[data-testid="cart-combo-hint"]')).toBeNull();
    expect(heading(container).textContent).toContain('Tiết kiệm 15.000đ');
  });

  it('bấm Xoá món khoá: hỏi trước "sẽ mất giảm", chưa xoá; "Giữ lại" thì thôi', async () => {
    state.cart = comboCart();
    const { container } = await mount();
    const trashBtn = trash(container, 'Dầu gội')!;
    expect(trashBtn.getAttribute('aria-haspopup')).toBe('dialog');
    click(trashBtn);
    await flush();
    expect(dialog()!.textContent).toContain('Bỏ món khỏi combo?');
    expect(dialog()!.textContent).toContain('Combo Bộ giặt sạch sẽ mất giảm 15.000đ nếu bạn bỏ món này.');
    expect(state.removed).toEqual([]);
    click(dialogButton('Giữ lại'));
    await flush();
    expect(dialog()).toBeNull();
    expect(state.removed).toEqual([]);
    expect(container.textContent).toContain('Dầu gội');
  });

  it('"Vẫn bỏ" xoá đúng dòng; không chặn khách', async () => {
    state.cart = comboCart();
    const { container } = await mount();
    click(trash(container, 'Dầu gội'));
    await flush();
    click(dialogButton('Vẫn bỏ'));
    await flush();
    expect(state.removed).toEqual(['i2']);
    expect(dialog()).toBeNull();
  });

  it('dòng lẻ xoá ngay, không hỏi; nút Xoá dòng lẻ không khai hộp thoại', async () => {
    state.cart = comboCart();
    const { container } = await mount();
    expect(trash(container, 'Nước xả vải')!.getAttribute('aria-haspopup')).toBeNull();
    click(trash(container, 'Nước xả vải'));
    await flush();
    expect(state.removed).toEqual(['i3']);
    expect(dialog()).toBeNull();
  });

  it('món trong bộ nhưng không phải món khoá (bộ vẫn khớp khi bỏ nó) xoá ngay, không hỏi', async () => {
    state.cart = comboCart({ comboGroups: [{ ...GROUP, keyLineIds: ['i1'] }] });
    const { container } = await mount();
    click(trash(container, 'Dầu gội'));
    await flush();
    expect(state.removed).toEqual(['i2']);
    expect(dialog()).toBeNull();
  });

  describe('mua kèm: sản phẩm chính (dòng khoá không mang giảm) nằm trong khối của bộ', () => {
    // i1 là sản phẩm chính, i2 là món kèm duy nhất được giảm; i3 không thuộc bộ.
    const ADDON = { id: 'bundle:a1', kind: 'ADDON', title: 'Mua kèm dầu gội', discount: 11000, lineIds: ['i2'], keyLineIds: ['i1'] };

    it('khối ghi cả sản phẩm chính lẫn món kèm dưới đầu nhóm; món không thuộc bộ nằm ngoài', async () => {
      state.cart = comboCart({ comboDiscount: 11000, comboGroups: [ADDON] });
      const { container } = await mount();
      const group = groupEl(container);
      expect(heading(container).textContent).toBe('Combo: Mua kèm dầu gội · Tiết kiệm 11.000đ');
      expect(group.querySelectorAll('[data-testid="cart-line"]')).toHaveLength(2);
      expect(group.textContent).toContain('Xà bông thảo mộc');
      expect(group.textContent).toContain('Dầu gội');
      expect(group.textContent).not.toContain('Nước xả vải');
    });

    it('bấm Xoá sản phẩm chính (món nằm trong khối) hỏi trước "sẽ mất giảm"; "Vẫn bỏ" mới xoá', async () => {
      state.cart = comboCart({ comboDiscount: 11000, comboGroups: [ADDON] });
      const { container } = await mount();
      const trashBtn = [...groupEl(container).querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Xoá Xà bông thảo mộc khỏi giỏ hàng')!;
      expect(trashBtn).toBeTruthy();
      click(trashBtn);
      await flush();
      expect(dialog()!.textContent).toContain('Combo Mua kèm dầu gội sẽ mất giảm 11.000đ nếu bạn bỏ món này.');
      expect(state.removed).toEqual([]);
      click(dialogButton('Vẫn bỏ'));
      await flush();
      expect(state.removed).toEqual(['i1']);
    });
  });

  describe('chọn một phần giỏ: đầu nhóm theo giá phần chọn của máy chủ', () => {
    const settle = async () => {
      await new Promise((r) => setTimeout(r, 500));
      await flush(6);
    };
    const keyed = { ...GROUP, keyLineIds: ['i1'] };

    it('máy chủ không còn nhóm trong phần chọn: đầu nhóm bỏ số Tiết kiệm và nhắc chọn đủ món', async () => {
      state.cart = comboCart({ comboGroups: [keyed] });
      state.selection.mockResolvedValue({ ...cartOf([soap, softener]), subtotal: 130000, itemCount: 2, comboDiscount: 0, comboGroups: [] });
      const { container } = await mount();
      click(pick(container, 'Dầu gội'));
      await flush();
      expect(heading(container).textContent).toContain('Tiết kiệm 15.000đ');
      await settle();
      expect(heading(container).textContent).toBe('Combo: Bộ giặt sạch');
      expect(container.querySelector('[data-testid="cart-combo-hint"]')!.textContent).toBe('Chọn đủ các món để được giảm 15.000đ');
    });

    // Số đầu nhóm là số của cả giỏ; chọn một phần mà máy chủ chưa trả giá phần đó (debounce, đang tải, lỗi) thì không có số nào đúng để ghi (K5 MINOR).
    describe('chưa có giá phần chọn: đầu nhóm không ghi số của cả giỏ', () => {
      const savingEl = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-testid="cart-combo-saving"]')!;
      const expectHidden = (container: HTMLElement) => {
        expect(savingEl(container).getAttribute('aria-hidden')).toBe('true');
        expect(savingEl(container).className).toContain('invisible');
        expect(groupEl(container).getAttribute('aria-label')).toBe('Combo: Bộ giặt sạch');
      };

      it('vừa bỏ chọn một món không khoá (chờ debounce và đang hỏi máy chủ): chỗ của số giữ nguyên nhưng ẩn, tên khối không có số', async () => {
        state.cart = comboCart({ comboGroups: [keyed] });
        state.selection.mockReturnValue(new Promise(() => {}));
        const { container } = await mount();
        expect(savingEl(container).getAttribute('aria-hidden')).toBeNull();
        click(pick(container, 'Dầu gội'));
        await flush();
        expectHidden(container);
        await settle();
        expect(state.selection).toHaveBeenCalledTimes(1);
        expectHidden(container);
        expect(savingEl(container).textContent).toBe(' · Tiết kiệm 15.000đ');
      });

      it('máy chủ trả lỗi (retry=false): vẫn ẩn số, không quay về số của cả giỏ', async () => {
        state.cart = comboCart({ comboGroups: [keyed] });
        state.selection.mockRejectedValue(new Error('chưa có giá phần chọn'));
        const { container } = await mount();
        click(pick(container, 'Dầu gội'));
        await settle();
        expect(state.selection).toHaveBeenCalledTimes(1);
        expectHidden(container);
      });

      it('máy chủ trả giá phần chọn: số của phần chọn hiện lại; chọn lại cả giỏ thì số cả giỏ hiện, không hỏi thêm', async () => {
        state.cart = comboCart({ comboGroups: [keyed] });
        state.selection.mockResolvedValue({
          ...cartOf([soap, softener]),
          subtotal: 130000,
          itemCount: 2,
          comboDiscount: 6000,
          comboGroups: [{ ...keyed, discount: 6000, lineIds: ['i1'] }],
        });
        const { container } = await mount();
        click(pick(container, 'Dầu gội'));
        await settle();
        expect(savingEl(container).getAttribute('aria-hidden')).toBeNull();
        expect(savingEl(container).textContent).toBe(' · Tiết kiệm 6.000đ');
        click(pick(container, 'Dầu gội'));
        await flush();
        expect(savingEl(container).textContent).toBe(' · Tiết kiệm 15.000đ');
        expect(savingEl(container).getAttribute('aria-hidden')).toBeNull();
        expect(state.selection).toHaveBeenCalledTimes(1);
      });
    });

    it('máy chủ còn nhóm nhưng giảm ít hơn: đầu nhóm ghi số của phần chọn, khớp dòng "Giảm giá combo" ở chân', async () => {
      state.cart = comboCart({ comboGroups: [keyed] });
      state.selection.mockResolvedValue({
        ...cartOf([soap, softener]),
        subtotal: 130000,
        itemCount: 2,
        comboDiscount: 6000,
        comboGroups: [{ ...keyed, discount: 6000, lineIds: ['i1'] }],
      });
      const { container } = await mount();
      click(pick(container, 'Dầu gội'));
      await settle();
      expect(heading(container).textContent).toBe('Combo: Bộ giặt sạch · Tiết kiệm 6.000đ');
      expect(container.textContent).toContain('-6.000đ');
    });
  });

  describe('hộp báo bỏ món gỡ khi dòng chờ xoá không còn trong giỏ', () => {
    const mountWithClient = async () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
      const r = render(<CartPage />, qc);
      mounted.push(r);
      await flush(6);
      return { ...r, qc };
    };

    it('giỏ về trống khi hộp đang mở (tab khác xoá hết): hộp gỡ, không tự bật lại khi giỏ có hàng lần sau', async () => {
      state.cart = comboCart();
      const { container, qc } = await mountWithClient();
      click(trash(container, 'Dầu gội'));
      await flush();
      expect(dialog()).not.toBeNull();
      state.cart = cartOf([]);
      await act(async () => {
        await qc.invalidateQueries({ queryKey: ['cart'] });
      });
      await flush(6);
      expect(dialog()).toBeNull();
      expect(container.querySelector('[data-testid="cart-line"]')).toBeNull();
      state.cart = comboCart();
      await act(async () => {
        await qc.invalidateQueries({ queryKey: ['cart'] });
      });
      await flush(6);
      expect(container.querySelectorAll('[data-testid="cart-line"]')).toHaveLength(3);
      expect(dialog()).toBeNull();
      expect(state.removed).toEqual([]);
    });

    it('dòng chờ xoá đã mất nhưng giỏ còn hàng khác: hộp gỡ, "Vẫn bỏ" không gọi xoá dòng đã mất', async () => {
      state.cart = comboCart();
      const { container, qc } = await mountWithClient();
      click(trash(container, 'Dầu gội'));
      await flush();
      state.cart = comboCart({ items: [soap, softener], subtotal: 130000, itemCount: 2, comboDiscount: 0, comboGroups: [] });
      await act(async () => {
        await qc.invalidateQueries({ queryKey: ['cart'] });
      });
      await flush(6);
      expect(dialog()).toBeNull();
      expect(state.removed).toEqual([]);
    });
  });
});

describe('/gio-hang — W28: đơn tối thiểu của mã khi giỏ đổi', () => {
  const REASON = 'Đơn tối thiểu 200.000đ để dùng mã này.';
  const one = (over: Record<string, unknown> = {}) => ({ ...cartOf([line({ id: 'i1', quantity: 2, stock: 9, total: 300000 })]), ...over });

  it('mã giữ nhưng chưa áp vì thiếu đơn tối thiểu: lời báo nói luôn cần mua thêm bao nhiêu', async () => {
    state.cart = one({ couponCode: 'MIN200', couponNotice: `Mã chưa được áp dụng cho đơn này: ${REASON}`, couponShortfall: 110000 });
    const { container } = await mount();
    expect(container.querySelector('[data-testid="coupon-notice"]')!.textContent).toBe(
      `Mã chưa được áp dụng cho đơn này: ${REASON} Mua thêm 110.000đ để áp mã MIN200.`,
    );
  });

  it('mã giữ nhưng chưa áp vì lý do khác đơn tối thiểu (không có số thiếu): giữ nguyên câu máy chủ, không nói mua thêm', async () => {
    state.cart = one({ couponCode: 'PSGRAN', couponNotice: 'Mã chưa được áp dụng cho đơn này: Sản phẩm áp dụng mã đang có giá Giờ vàng.' });
    const { container } = await mount();
    expect(container.querySelector('[data-testid="coupon-notice"]')!.textContent).not.toContain('Mua thêm');
  });

  it('máy chủ gỡ mã vì giỏ rơi dưới đơn tối thiểu: báo mã nào, cần mua thêm bao nhiêu; lần đọc giỏ sau vẫn còn; bấm Đóng thì mất', async () => {
    state.cart = one({ subtotal: 210000, couponRemoved: { code: 'MIN300', reason: 'Đơn tối thiểu 300.000đ để dùng mã này.', shortfall: 90000 } });
    const { container } = await mount();
    const note = () => container.querySelector('[data-testid="coupon-removed-notice"]');
    expect(note()!.textContent).toContain('Đã gỡ mã MIN300 vì giỏ chưa đủ đơn tối thiểu. Mua thêm 90.000đ để dùng lại.');
    // Lần đọc giỏ sau (bấm +): máy chủ không còn nói gì về mã đã gỡ nhưng lời báo vẫn còn.
    state.cart = one({ subtotal: 210000 });
    click(button(container, 'Tăng số lượng Dầu gội bồ kết'));
    await flush(6);
    expect(note()!.textContent).toContain('Đã gỡ mã MIN300');
    click(note()!.querySelector('button'));
    expect(note()).toBeNull();
  });

  it('giỏ không có mã bị gỡ: không có lời báo', async () => {
    state.cart = one();
    const { container } = await mount();
    expect(container.querySelector('[data-testid="coupon-removed-notice"]')).toBeNull();
  });
});

describe('/gio-hang — quà đổi điểm tặng kèm 0đ (W168)', () => {
  const GIFT = { id: 'g1', code: 'QG-1', giftName: 'Hạt giống rau', kind: 'SEED_PACK', pointsCost: 500 };
  const note = (c: HTMLElement) => c.querySelectorAll('[data-testid="cart-gift-note"]');

  it('giỏ không có hàng Tubu: không hứa quà tự thêm', async () => {
    state.cart = { ...cartOf([line({ id: 'm1', fulfiller: { kind: 'MERCHANT', storefrontId: 'sf1', name: 'Mật ong Linh' } })]), pendingGiftRedemptions: [GIFT] };
    const { container } = await mount();
    expect(note(container)).toHaveLength(0);
  });

  it('có quà chờ gắn đơn: đúng một dòng chỉ đọc, không nút, không ô chọn, không "Để đơn sau"', async () => {
    state.cart = { ...cartOf([line({})]), pendingGiftRedemptions: [GIFT, { ...GIFT, id: 'g2' }] };
    const { container } = await mount();
    const found = note(container);
    expect(found).toHaveLength(1);
    expect(found[0]!.textContent).toBe('🎁 Quà đổi điểm sẽ tự thêm ở bước thanh toán · 0đ');
    expect(found[0]!.querySelector('button, input, a')).toBeNull();
    expect(container.textContent).not.toContain('Để đơn sau');
  });

  it('không có quà (hoặc API cũ chưa trả trường) → không có dòng', async () => {
    state.cart = { ...cartOf([line({})]), pendingGiftRedemptions: [] };
    const { container } = await mount();
    expect(note(container)).toHaveLength(0);
    state.cart = cartOf([line({})]);
    const again = await mount();
    expect(note(again.container)).toHaveLength(0);
  });
});
