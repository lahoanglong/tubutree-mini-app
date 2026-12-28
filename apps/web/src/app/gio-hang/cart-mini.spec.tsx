// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

// Giỏ ở khổ điện thoại phải là Mini App (apps/miniapp/src/pages/cart.tsx): chữ, cách đếm, thẻ mã, thanh dính đáy.
// jsdom không có media query nên chỗ chỉ-điện-thoại kiểm bằng lớp `max-md:`/`md:`.

const state = vi.hoisted(() => ({
  cart: null as unknown, coupons: [] as unknown[], previews: [] as unknown[], push: vi.fn(),
  update: null as null | ((id: string, q: number) => Promise<unknown>),
  apply: null as null | ((code: string) => Promise<unknown>),
}));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: { id: 'u' }, status: 'authenticated', initialized: true }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: state.push, replace: vi.fn() }), usePathname: () => '/gio-hang' }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: async () => state.cart,
  getMyCoupons: async () => state.coupons,
  getCouponPreviews: async () => state.previews,
  updateCartItem: (id: string, q: number) => state.update!(id, q),
  applyCoupon: (code: string) => state.apply!(code),
  getCartSelection: async () => {
    throw new Error('chưa mock');
  },
}));

import CartPage from './cart-page';

const line = (over: Record<string, unknown>) => ({
  id: 'i1', variationId: 'v1', productName: 'Serum dưỡng ẩm', variationName: '30ml', slug: 'serum', thumbnail: null,
  unitPrice: 289000, quantity: 2, stock: 9, total: 578000, ...over,
});
const cartOf = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items, couponCode: null, subtotal: 578000, discount: 0, freeship: true, freeshipThreshold: 500000, itemCount: 2, ...over,
});

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CartPage />);
  mounted.push(r);
  await flush(6);
  return r.container;
};
const bar = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="sticky-bar"]')!;
// Thanh Miễn phí giao hàng nằm ĐẦU nội dung giỏ (trên "Chọn tất cả"), không còn ở chân dính.
const freeship = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="freeship-progress"]')!;

beforeEach(() => {
  sessionStorage.clear();
  state.cart = cartOf([line({})]);
  state.coupons = [];
  state.previews = [];
  state.push.mockReset();
  state.update = null;
  state.apply = null;
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

describe('/gio-hang — chữ và cách đếm như Mini App', () => {
  it('"Chọn tất cả" không kèm số dòng', async () => {
    const c = await mount();
    const label = c.querySelector('input[aria-label="Chọn tất cả sản phẩm"]')!.closest('label')!;
    expect(label.textContent?.trim()).toBe('Chọn tất cả');
  });

  it('D7-34: Thanh toán đếm số lượng (6), Chọn tất cả không đếm dòng', async () => {
    state.cart = cartOf(
      [line({ id: 'a', quantity: 3, total: 867000 }), line({ id: 'b', quantity: 2, total: 578000 }), line({ id: 'c', quantity: 1, total: 289000 })],
      { subtotal: 1734000 },
    );
    const c = await mount();
    expect(c.querySelector('label:has(input[aria-label="Chọn tất cả sản phẩm"])')!.textContent?.trim()).toBe('Chọn tất cả');
    expect(bar(c).querySelector('a[href="/thanh-toan"]')!.textContent).toBe('Thanh toán (6)');
  });

  it('nút xoá là icon thùng rác ở điện thoại, chữ "Xoá" chỉ từ md; thành tiền theo dòng chỉ từ md', async () => {
    const c = await mount();
    const del = c.querySelector<HTMLButtonElement>('button[aria-label="Xoá Serum dưỡng ẩm khỏi giỏ hàng"]')!;
    expect(del.querySelector('svg')).not.toBeNull();
    expect(del.querySelector('span')!.className).toMatch(/\bmax-md:hidden\b/);
    const total = Array.from(c.querySelectorAll<HTMLElement>('div')).find((d) => d.textContent === '578.000đ' && /flex-none/.test(d.className))!;
    expect(total.className).toMatch(/\bmax-md:hidden\b/);
  });
});

describe('/gio-hang — dòng "Thành tiền" như Mini App (544c9ad7, 7edb9c02)', () => {
  const thanhTien = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('p, div, span')).filter((e) => e.children.length === 0 && /^Thành tiền /.test(e.textContent ?? ''));

  it('số lượng > 1: ghi "Thành tiền" theo line.total của máy chủ (không tự nhân), chỉ ở điện thoại', async () => {
    state.cart = cartOf([line({ quantity: 2, unitPrice: 289000, total: 500000 })], { subtotal: 500000 });
    const c = await mount();
    const rows = thanhTien(c);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toBe('Thành tiền 500.000đ');
    expect(rows[0]!.className).toMatch(/\bmd:hidden\b/);
  });

  it('số lượng 1: không có dòng "Thành tiền"', async () => {
    state.cart = cartOf([line({ quantity: 1, total: 289000 })], { subtotal: 289000 });
    expect(thanhTien(await mount())).toHaveLength(0);
  });

  it('lệnh PATCH số lượng của dòng đang chạy: ẩn "Thành tiền" cho tới khi máy chủ trả số mới', async () => {
    let done!: (v: unknown) => void;
    state.update = () => new Promise((r) => (done = r));
    state.cart = cartOf([line({ quantity: 2, total: 578000 })]);
    const c = await mount();
    expect(thanhTien(c)).toHaveLength(1);
    click(c.querySelector('button[aria-label="Tăng số lượng Serum dưỡng ẩm"]'));
    await flush(2);
    expect(thanhTien(c)).toHaveLength(0);
    done(cartOf([line({ quantity: 3, total: 867000 })], { subtotal: 867000 }));
    await flush(4);
    expect(thanhTien(c).map((e) => e.textContent)).toEqual(['Thành tiền 867.000đ']);
  });
});

describe('/gio-hang — thẻ mã giảm giá như Mini App', () => {
  it('có phụ đề "Chọn hoặc nhập mã" và "Chọn mã"', async () => {
    const c = await mount();
    const head = c.querySelector<HTMLButtonElement>('button[aria-controls="coupon-panel"]')!;
    expect(head.textContent).toContain('Mã giảm giá');
    expect(head.querySelector('[data-testid="coupon-placeholder"]')?.textContent).toBe('Chọn hoặc nhập mã');
    expect(head.textContent).toContain('Chọn mã');
    expect(head.textContent).not.toContain('Bạn có');
  });
});

describe('/gio-hang — thanh dính đáy như Mini App', () => {
  it('đủ freeship: chúc mừng ở đầu giỏ (không còn ở chân dính), tạm tính (chưa gồm phí giao hàng, không ghi "đã giảm" khi chưa có giảm), một nút "Thanh toán (2)", không có Tổng cộng', async () => {
    const c = await mount();
    expect(freeship(c).textContent).toBe('Đơn hàng đã được Miễn phí giao hàng');
    const b = bar(c).textContent!;
    expect(b).not.toContain('Miễn phí giao hàng');
    expect(b).toContain('Tạm tính');
    expect(b).not.toContain('đã giảm');
    expect(b).toContain('578.000đ');
    expect(b).not.toContain('Tổng cộng');
    expect(bar(c).querySelector('a[href="/thanh-toan"]')!.textContent).toBe('Thanh toán (2)');
  });

  it('có hàng gian hàng tự giao và phần Tubu giao đã đủ ngưỡng: "Miễn phí giao hàng cho phần hàng Tubu Tree giao"', async () => {
    state.cart = cartOf(
      [
        line({ id: 't1', quantity: 2, total: 578000, fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' } }),
        line({ id: 'm1', quantity: 1, total: 100000, fulfiller: { kind: 'MERCHANT', storefrontId: 'sf1', name: 'Mật ong Linh' } }),
      ],
      { subtotal: 678000, freeship: false },
    );
    const c = await mount();
    expect(freeship(c).textContent).toBe('Hàng Tubu Tree đã được Miễn phí giao hàng');
    expect(bar(c).textContent).not.toContain('Miễn phí giao hàng');
  });

  it('chưa đủ freeship: câu mời mua thêm kèm thanh tiến độ theo phần trăm ở đầu giỏ, không ở chân dính', async () => {
    state.cart = cartOf([line({ quantity: 1, total: 289000 })], { subtotal: 289000, freeship: false });
    const c = await mount();
    expect(freeship(c).textContent).toContain('Mua thêm 211.000đ để được Miễn phí giao hàng');
    expect(bar(c).querySelector('[data-testid="freeship-bar"]')).toBeNull();
    const fill = freeship(c).querySelector<HTMLElement>('[data-testid="freeship-fill"]')!;
    expect(fill.style.width).toBe('57%');
    expect(freeship(c).querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('57');
  });

  it('thanh tiến độ chỉ dùng token ngữ nghĩa như Mini App: rãnh bg-track, đầu dải --color-progress-fill-from, không bậc stone/forest (G2 MINOR)', async () => {
    state.cart = cartOf([line({ quantity: 1, total: 289000 })], { subtotal: 289000, freeship: false });
    const c = await mount();
    const track = freeship(c).querySelector<HTMLElement>('[data-testid="freeship-bar"]')!;
    expect(track.className).toBe('tubu-freeship-track');
    expect(track.outerHTML).not.toMatch(/var\(--(?:stone|forest)-\d+\)|\b(?:bg|text)-(?:stone|forest)-\d+\b/);
  });

  it('bỏ chọn hết: thanh ở đầu giỏ vẫn nhắc đúng ngưỡng freeship, không "Mua thêm 0đ"', async () => {
    state.cart = cartOf([line({ id: 'a', quantity: 1, total: 289000 }), line({ id: 'b', quantity: 1, total: 289000 })], { subtotal: 578000, freeship: true });
    const c = await mount();
    click(c.querySelector('input[aria-label="Chọn tất cả sản phẩm"]'));
    await flush(3);
    expect(freeship(c).textContent).toContain('Mua thêm 500.000đ để được Miễn phí giao hàng');
    expect(bar(c).textContent).not.toContain('Mua thêm');
  });

  it('dấu tick nằm trong khung 24px riêng bám đúng ô chọn (chọn tất cả và từng dòng)', async () => {
    const c = await mount();
    for (const input of Array.from(c.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))) {
      const box = input.parentElement!;
      expect(box.tagName).toBe('SPAN');
      expect(box.className).toMatch(/\brelative\b/);
      expect(box.className).toMatch(/\bh-6\b/);
      expect(box.querySelector('svg')).not.toBeNull();
    }
  });

  it('ô chọn của dòng giỏ chiếm cột 24px như Mini App (khung chạm 44px nhô ra, lớp tubu-hit-flush) và ảnh có testid cart-line-thumb (G2 MINOR, PL-19)', async () => {
    const c = await mount();
    const row = c.querySelector<HTMLElement>('[data-testid="cart-line"]')!;
    const label = row.querySelector<HTMLInputElement>('input[type="checkbox"]')!.closest('label')!;
    expect(label.className).toMatch(/\btubu-hit-flush\b/);
    expect(row.querySelector('[data-testid="cart-line-thumb"]')).not.toBeNull();
  });

  it('các khoản giảm nằm trên thanh dính, tạm tính là số đã giảm', async () => {
    state.cart = cartOf([line({})], { discount: 50000, couponCode: 'XANH50' });
    const c = await mount();
    const b = bar(c).textContent!;
    expect(b).toContain('Tạm tính (đã giảm)');
    expect(b).toContain('Giảm giá');
    expect(b).toContain('-50.000đ');
    expect(b).toContain('528.000đ');
  });

  it('khung tóm tắt trong thân trang ẩn ở điện thoại', async () => {
    const c = await mount();
    const card = c.querySelector('[data-testid="cart-summary"]')!;
    expect(card.className).toMatch(/\bmax-md:contents\b/);
    expect(card.querySelector('[data-testid="cart-summary-rows"]')!.className).toMatch(/\bmax-md:hidden\b/);
  });

  it('từ md: khối dòng tóm tắt rỗng thì ẩn, khối kế tiếp bỏ vạch kẻ + khoảng trống đầu (khung không mở đầu bằng vạch)', async () => {
    const c = await mount();
    const card = c.querySelector('[data-testid="cart-summary"]')!;
    const rows = card.querySelector('[data-testid="cart-summary-rows"]')!;
    expect(rows.className).toMatch(/(^|\s)empty:hidden(\s|$)/);
    for (const cls of ['mt-0', 'border-t-0', 'pt-0']) expect(card.className).toContain(`md:[&>[data-testid=cart-summary-rows]:empty+*]:${cls}`);
  });
});

describe('/gio-hang — khổ máy tính bảng và máy tính (W133)', () => {
  it('khung tóm tắt dính dưới header từ lg và KHÔNG có vùng cuộn riêng (không max-h, không overflow-y-auto)', async () => {
    const c = await mount();
    const card = c.querySelector('[data-testid="cart-summary"]')!;
    expect(card.className).toContain('lg:sticky');
    expect(card.className).toContain('lg:top-[calc(var(--header-h)+16px)]');
    expect(card.className).toContain('lg:self-start');
    expect(card.className).not.toMatch(/overflow-y-auto|max-h-/);
  });

  it('thanh dính ở md: nội dung cùng cột 2xl với lưới; các khoản giảm của thanh nằm trong chi tiết gập (khung tóm tắt đã ghi), tổng và nút vẫn hiện', async () => {
    state.cart = cartOf([line({})], { discount: 50000, couponCode: 'XANH50' });
    const c = await mount();
    const inner = bar(c).firstElementChild as HTMLElement;
    expect(inner.className).toContain('md:mx-auto');
    expect(inner.className).toContain('md:max-w-2xl');
    expect(inner.className).not.toMatch(/(^|\s)max-w-/);
    const inBar = Array.from(bar(c).querySelectorAll('*')).find((e) => e.children.length === 0 && e.textContent === 'Giảm giá')!;
    expect(inBar.closest('[data-testid="cart-breakdown"]')).not.toBeNull();
    expect(bar(c).querySelector<HTMLElement>('[data-testid="cart-breakdown"]')!.hidden).toBe(true);
    expect(bar(c).querySelector('[data-testid="cart-total-value"]')!.closest('.md\\:hidden')).toBeNull();
    expect(bar(c).querySelector('a[href="/thanh-toan"]')!.closest('.md\\:hidden')).toBeNull();
    const rows = c.querySelector('[data-testid="cart-summary-rows"]')!;
    expect(rows.textContent).toContain('Giảm giá');
    expect(rows.className).not.toMatch(/(^|\s)(md:)?hidden\b/);
  });

  it('không có khoản giảm: thanh dính không dựng khối giảm giá (không thêm lề trên dòng tổng)', async () => {
    const c = await mount();
    expect(bar(c).querySelector('.md\\:hidden')).toBeNull();
  });

  it('tiêu đề cùng cột với lưới ở md: main chặn ở 45rem tới hết md, nới lại ở lg', async () => {
    const c = await mount();
    const main = c.querySelector('main')!;
    expect(main.className).toContain('md:max-w-[45rem]');
    expect(main.className).toContain('lg:max-w-frame');
  });

  it('khung chờ dùng đúng lớp lưới của giỏ thật và có khung tóm tắt giả từ lg', async () => {
    const r = render(<CartPage />);
    mounted.push(r);
    const sk = r.container.querySelector<HTMLElement>('[role="status"][aria-busy="true"]')!;
    expect(sk).not.toBeNull();
    await flush(6);
    const grid = r.container.querySelector<HTMLElement>('[data-testid="cart-summary"]')!.parentElement!;
    expect(grid.className).toContain('lg:grid-cols-[minmax(0,1fr)_360px]');
    expect(sk.className).toContain(grid.className);
    const aside = sk.lastElementChild as HTMLElement;
    expect(aside.className).toMatch(/\bhidden\b/);
    expect(aside.className).toMatch(/\blg:flex\b/);
  });
});

// P2 #13, #14 của review hình bước chốt: một nhãn cho cùng một số ở 375 và 1280; nút − khoá ở số lượng 1 như Mini; tên dòng cùng độ đậm.
describe('/gio-hang — một nhãn, nút − và tên dòng như Mini App (G2)', () => {
  const summary = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="cart-summary"]')!;
  const decrease = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('button[aria-label="Giảm số lượng Serum dưỡng ẩm"]')!;

  it('có giảm: khung tóm tắt ghi "Tạm tính" (chưa giảm) rồi "Tạm tính (đã giảm)" cho số mà chân dính 375 cũng gọi như vậy; không còn nhãn "Tổng"', async () => {
    state.cart = cartOf([line({})], { discount: 50000, couponCode: 'XANH50' });
    const c = await mount();
    const text = summary(c).textContent!;
    expect(text).toContain('Tạm tính578.000đ');
    expect(text).toContain('Tạm tính (đã giảm)528.000đ');
    expect(text).not.toMatch(/Tổng/);
    expect(bar(c).textContent).toContain('Tạm tính (đã giảm)528.000đ');
  });

  it('chưa có giảm: hàng "Tạm tính" gộp ở trên không lặp lại (không hai hàng cùng nhãn cùng số); hàng cuối vẫn ghi "Tạm tính", không "Tổng"', async () => {
    const c = await mount();
    const text = summary(c).textContent!;
    expect(c.querySelector('[data-testid="cart-summary-rows"]')!.textContent).not.toContain('Tạm tính');
    expect(text).toContain('Tạm tính578.000đ');
    expect(text).not.toMatch(/Tổng/);
  });

  it('nút − khoá khi số lượng là 1 (như Mini), bấm không gửi lệnh; số lượng 2 vẫn giảm được', async () => {
    const updates: [string, number][] = [];
    state.update = async (id, q) => {
      updates.push([id, q]);
      return state.cart;
    };
    state.cart = cartOf([line({ quantity: 1, total: 289000 })], { subtotal: 289000 });
    const one = await mount();
    expect(decrease(one).disabled).toBe(true);
    click(decrease(one));
    await flush(3);
    expect(updates).toEqual([]);

    state.cart = cartOf([line({ quantity: 2 })]);
    const two = await mount();
    expect(decrease(two).disabled).toBe(false);
    click(decrease(two));
    await flush(3);
    expect(updates).toEqual([['i1', 1]]);
  });

  it('tên dòng ở điện thoại cùng độ đậm Mini (500), không nặng hơn (max-md:font-semibold)', async () => {
    const c = await mount();
    const name = c.querySelector<HTMLAnchorElement>('a[href="/san-pham/serum"].tubu-hit-44')!.parentElement!;
    expect(name.className).toMatch(/\bfont-medium\b/);
    expect(name.className).not.toMatch(/font-semibold/);
  });
});

describe('/gio-hang — khổ điện thoại xếp như Mini App', () => {
  const asPhone = () =>
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(max-width: 767px)', addEventListener: () => {}, removeEventListener: () => {} }));

  it('bộ đếm dòng: ô −/+ ở điện thoại 36px (như QuantitySelector sm của Mini App) mà vẫn có vùng chạm 44px, khe 8px; từ md giữ 44px', async () => {
    const c = await mount();
    for (const name of ['Giảm số lượng Serum dưỡng ẩm', 'Tăng số lượng Serum dưỡng ẩm']) {
      const btn = c.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
      expect(btn.className, name).toMatch(/\bmax-md:h-9\b/);
      expect(btn.className, name).toMatch(/\bmax-md:w-9\b/);
      expect(btn.className, name).toMatch(/\btubu-hit-44-square\b/);
      expect(btn.className, name).toMatch(/(^|\s)h-11(\s|$)/);
      expect(btn.className, name).toMatch(/(^|\s)w-11(\s|$)/);
    }
    const stepper = c.querySelector('button[aria-label="Giảm số lượng Serum dưỡng ẩm"]')!.parentElement!;
    expect(stepper.className).toMatch(/\bmax-md:gap-2\b/);
    expect(stepper.className).not.toMatch(/\bmax-md:gap-3\b/);
  });

  it('hàng mã giảm giá nằm trong thanh dính đáy, không còn trong thân trang', async () => {
    asPhone();
    state.coupons = [{ code: 'XANH10', type: 'PERCENT', value: 10, minOrder: null, maxDiscount: null, endAt: '2030-01-01T00:00:00Z' }];
    const c = await mount();
    expect(bar(c).textContent).toContain('Mã giảm giá');
    const row = bar(c).querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
    expect(row.className).toMatch(/\bmin-h-11\b/);
    expect(c.querySelector('[data-testid="cart-summary"] #coupon-panel')).toBeNull();
    expect(c.querySelectorAll('[aria-haspopup="dialog"]')).toHaveLength(1);
  });

  it('bấm hàng mã mở bảng trượt "Mã giảm giá" có ô nhập và danh sách mã; đóng lại thì bảng biến mất', async () => {
    asPhone();
    state.coupons = [{ code: 'XANH10', type: 'PERCENT', value: 10, minOrder: null, maxDiscount: null, endAt: '2030-01-01T00:00:00Z' }];
    const c = await mount();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    click(bar(c).querySelector('button[aria-haspopup="dialog"]'));
    await flush(3);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Mã giảm giá');
    expect(dialog.querySelector('input[name="coupon-code"]')).not.toBeNull();
    expect(dialog.querySelector('button[aria-label$="mã XANH10"]')).not.toBeNull();
    click(dialog.querySelector('button[aria-label="Đóng"]'));
    await flush(3);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('từ md hàng mã vẫn nằm trong khung tóm tắt, thanh dính không mang nó', async () => {
    const c = await mount();
    expect(bar(c).querySelector('[aria-haspopup="dialog"]')).toBeNull();
    expect(c.querySelector('[data-testid="cart-summary"]')!.textContent).toContain('Mã giảm giá');
  });

  it('dòng hàng: nhãn Giờ vàng + đếm ngược trước giá; giá + bộ đếm cùng hàng; Thành tiền sau cùng; thùng rác ở góc trên phải', async () => {
    state.cart = cartOf([line({ unitPrice: 79000, isFlash: true, flashEndAt: new Date(Date.now() + 3_600_000).toISOString(), quantity: 2, total: 150000 })]);
    const c = await mount();
    const lineEl = c.querySelector<HTMLElement>('[data-testid="cart-line"]')!;
    expect(lineEl.className).toMatch(/\bmax-md:relative\b/);
    const order = (el: Element | null) => Number(/max-md:order-(\d)/.exec(el?.className ?? '')?.[1] ?? 0);
    const badgeRow = lineEl.querySelector('[data-testid="cart-flash-badge"]')!.parentElement!;
    const priceRow = Array.from(lineEl.querySelectorAll('div')).find((d) => /max-md:order-3/.test(d.className) && d.textContent!.includes('79.000đ'))!;
    const totalRow = Array.from(lineEl.querySelectorAll('div')).find((d) => d.textContent === 'Thành tiền 150.000đ')!;
    expect(order(badgeRow)).toBeLessThan(order(priceRow));
    expect(order(priceRow)).toBeLessThan(order(totalRow));
    expect(badgeRow.textContent).toContain('Giờ vàng');
    expect(badgeRow.textContent).toContain('Kết thúc sau');
    const stepper = lineEl.querySelector('button[aria-label^="Tăng số lượng"]')!.parentElement!;
    expect(order(stepper)).toBe(order(priceRow));
    const del = lineEl.querySelector('button[aria-label^="Xoá"]')!;
    expect(del.className).toMatch(/\bmax-md:absolute\b/);
    expect(del.className).toMatch(/\bmax-md:top-1\b/);
    // Ảnh bám mép trên như Mini App (ô chọn vẫn giữa dòng), không trôi xuống giữa khi cột chữ cao.
    expect(lineEl.querySelector('a[tabindex="-1"]')!.className).toMatch(/\bmax-md:self-start\b/);
  });
});

describe('/gio-hang — nút "Mua thêm" ở dòng sắp mở khoá mã (W50A)', () => {
  // Giỏ mẫu 578.000đ: thiếu 72.000đ là trong tầm CART_VOUCHER_UNLOCK_MAX_GAP nên dòng sắp mở khoá hiện.
  const SAP_MO = { code: 'GIAM45', eligible: false, discount: 0, reason: 'Đơn tối thiểu 650.000đ để dùng mã này.', shortfall: 72000 };
  const GIAM45 = { code: 'GIAM45', type: 'AMOUNT', value: 45000, minOrder: 650000, maxDiscount: null, endAt: '2030-01-01T00:00:00Z' };
  // Debounce 300ms của trang xem trước mã + dư cho máy CI chậm.
  const settle = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 500));
    });
    await flush(6);
  };

  it('còn thiếu để mở mã: thanh mốc DUY NHẤT ở đầu giỏ có một nút "Mua thêm", bấm thì về trang chủ (w47-01: mã sắp mở khoá gộp vào thanh)', async () => {
    state.coupons = [GIAM45];
    state.previews = [SAP_MO];
    const c = await mount();
    await settle();
    expect(c.querySelectorAll('[data-testid="freeship-progress"]')).toHaveLength(1);
    expect(c.querySelector('[data-testid="cart-voucher-hint"]')).toBeNull();
    const cta = c.querySelector<HTMLElement>('[data-testid="freeship-progress"] [data-testid="freeship-shop-more-cta"]');
    expect(cta?.childNodes).toHaveLength(0);
    expect(cta?.getAttribute('aria-label')).toMatch(/^Mua thêm: Mua thêm .* để mở mã giảm giá/);
    click(cta);
    expect(state.push).toHaveBeenCalledTimes(1);
    expect(state.push).toHaveBeenCalledWith('/');
  });

  it('đã đạt Miễn phí giao hàng nên đầu giỏ là dải Hộp Xanh: gợi ý mã sắp mở khoá đứng riêng ngay dưới, không mất', async () => {
    const tiers = [{ minItems: 2, pct: 5 }, { minItems: 4, pct: 10 }];
    state.cart = cartOf([line({ quantity: 2, total: 578000 })], { greenBox: { items: 2, tier: tiers[0], next: tiers[1], tiers, discount: 2500 } });
    state.coupons = [GIAM45];
    state.previews = [SAP_MO];
    const c = await mount();
    await settle();
    expect(c.querySelector('[data-testid="freeship-progress"]')).toBeNull();
    expect(c.querySelector('[data-testid="cart-voucher-hint"] [data-testid="cart-voucher-unlock"]')).not.toBeNull();
  });

  it('chỉ có mã dùng được, không có dòng sắp mở khoá: thân giỏ không có dải nào và không có nút "Mua thêm"; nút "Áp dụng" nằm ở hàng mã (W166)', async () => {
    state.coupons = [GIAM45];
    state.previews = [{ code: 'GIAM45', eligible: true, discount: 45000 }];
    const c = await mount();
    await settle();
    expect(c.querySelector('[data-testid="cart-voucher-apply-cta"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="cart-voucher-hint"]')).toBeNull();
    expect(c.querySelector('[data-testid="cart-voucher-apply"]')).toBeNull();
    expect(c.querySelector('[data-testid="cart-voucher-unlock"]')).toBeNull();
    expect(c.querySelector('[data-testid="cart-voucher-unlock-cta"]')).toBeNull();
  });
});

describe('/gio-hang — chỉ MỘT nút áp mã, ở cuối hàng "Mã giảm giá", như Mini App (W166)', () => {
  const GIAM45 = { code: 'GIAM45', type: 'AMOUNT', value: 45000, minOrder: null, maxDiscount: null, endAt: '2030-01-01T00:00:00Z' };
  const USABLE = [{ code: 'GIAM45', eligible: true, discount: 45000 }];
  const settle = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 500));
    });
    await flush(6);
  };
  const asPhone = () =>
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(max-width: 767px)', addEventListener: () => {}, removeEventListener: () => {} }));
  const apply = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="cart-voucher-apply-cta"]');

  it('điện thoại: nút "Áp dụng" là nút cuối hàng mã TRONG thanh dính, thay "Chọn mã", gợi ý "N mã · giảm đến X" giữ nguyên; cả màn chỉ một nút áp mã', async () => {
    asPhone();
    state.coupons = [GIAM45];
    state.previews = USABLE;
    const c = await mount();
    await settle();
    const cta = apply(c)!;
    expect(cta.closest('[data-testid="sticky-bar"]')).not.toBeNull();
    expect(cta.textContent).toBe('Áp dụng');
    expect(cta.getAttribute('aria-label')).toBe('Áp dụng ngay mã GIAM45');
    expect(c.querySelectorAll('[data-testid="cart-voucher-apply-cta"]')).toHaveLength(1);
    expect(bar(c).querySelector('[data-testid="coupon-cta"]')).toBeNull();
    expect(bar(c).textContent).not.toContain('Chọn mã');
    expect(bar(c).querySelector('[data-testid="coupon-hint"]')!.textContent).toBe('1 mã · giảm đến 45.000đ');
    expect(c.textContent).not.toContain('Bạn có mã giảm giá');
    expect(c.querySelector('[data-testid="cart-voucher-hint"]')).toBeNull();
  });

  it('điện thoại: nút nằm NGOÀI nút mở bảng (không lồng nút trong nút), vùng chạm 44px, cùng hàng với chữ của hàng', async () => {
    asPhone();
    state.coupons = [GIAM45];
    state.previews = USABLE;
    const c = await mount();
    await settle();
    const cta = apply(c)!;
    const row = bar(c).querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
    expect(row.contains(cta)).toBe(false);
    expect(row.querySelector('button')).toBeNull();
    expect(row.parentElement).toBe(cta.parentElement);
    expect(row.className).toMatch(/\bmin-h-11\b/);
    expect(cta.style.minHeight).toBe('44px');
    expect(cta.className).toContain('tubu-vhint-cta');
    expect(c.querySelectorAll('[aria-haspopup="dialog"]')).toHaveLength(1);
  });

  it('điện thoại: bấm chữ của hàng vẫn mở bảng chọn mã và KHÔNG áp mã', async () => {
    asPhone();
    state.coupons = [GIAM45];
    state.previews = USABLE;
    const asked: string[] = [];
    state.apply = async (code) => {
      asked.push(code);
      return state.cart;
    };
    const c = await mount();
    await settle();
    click(bar(c).querySelector('button[aria-haspopup="dialog"]'));
    await flush(3);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(asked).toEqual([]);
  });

  it('điện thoại: chỉ có mã sắp mở khoá (chưa đủ điều kiện): hàng giữ "Chọn mã ›", không có nút "Áp dụng"', async () => {
    asPhone();
    state.coupons = [{ ...GIAM45, minOrder: 650000 }];
    state.previews = [{ code: 'GIAM45', eligible: false, discount: 0, reason: 'Đơn tối thiểu 650.000đ để dùng mã này.', shortfall: 72000 }];
    const c = await mount();
    await settle();
    expect(apply(c)).toBeNull();
    expect(bar(c).querySelector('[data-testid="coupon-cta"]')!.textContent).toBe('Chọn mã');
    expect(c.querySelector('[data-testid="freeship-progress"] [data-testid="freeship-shop-more-cta"]')).not.toBeNull();
  });

  it('từ md: nút "Áp dụng" nằm ở hàng mã của khung tóm tắt (không phải thanh dính), thay "Chọn mã", cùng test-id và tên truy cập', async () => {
    state.coupons = [GIAM45];
    state.previews = USABLE;
    const c = await mount();
    await settle();
    const cta = apply(c)!;
    const summary = c.querySelector('[data-testid="cart-summary"]')!;
    expect(summary.contains(cta)).toBe(true);
    expect(bar(c).contains(cta)).toBe(false);
    expect(cta.getAttribute('aria-label')).toBe('Áp dụng ngay mã GIAM45');
    const row = summary.querySelector<HTMLButtonElement>('[data-testid="coupon-row"]')!;
    expect(row.contains(cta)).toBe(false);
    expect(row.querySelector('[data-testid="coupon-cta"]')).toBeNull();
    expect(c.querySelectorAll('[data-testid="cart-voucher-apply-cta"]')).toHaveLength(1);
  });

  it('giỏ đã có mã: không có nút "Áp dụng", hàng ghi mã và "Thay đổi"', async () => {
    asPhone();
    state.cart = cartOf([line({})], { couponCode: 'XANH10', discount: 5000 });
    state.coupons = [GIAM45];
    state.previews = USABLE;
    const c = await mount();
    await settle();
    expect(apply(c)).toBeNull();
    expect(bar(c).querySelector('[data-testid="coupon-cta"]')!.textContent).toBe('Thay đổi');
  });
});

describe('/gio-hang — "Áp dụng" ở hàng mã khoá chống chạm đúp (W81B, chuyển từ dải gợi ý xuống hàng mã ở W166)', () => {
  const GIAM45 = { code: 'GIAM45', type: 'AMOUNT', value: 45000, minOrder: null, maxDiscount: null, endAt: '2030-01-01T00:00:00Z' };
  const settle = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 500));
    });
    await flush(6);
  };
  const cta = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="cart-voucher-apply-cta"]');

  it('hai cú chạm sát nhau trong cùng một khung hình chỉ gọi applyCoupon một lần; xong thì nút biến mất, hàng đổi sang mã đã áp và có lời "Đã áp dụng mã" cho trình đọc màn hình', async () => {
    state.coupons = [GIAM45];
    state.previews = [{ code: 'GIAM45', eligible: true, discount: 45000 }];
    const asked: string[] = [];
    let release!: (cart: unknown) => void;
    state.apply = (code) => {
      asked.push(code);
      return new Promise((res) => {
        release = res;
      });
    };
    const c = await mount();
    await settle();
    const button = cta(c)!;
    act(() => {
      button.click();
      button.click();
    });
    await flush(2);
    expect(asked).toEqual(['GIAM45']);
    expect(cta(c)!.getAttribute('aria-busy')).toBe('true');

    await act(async () => release(cartOf([line({})], { couponCode: 'GIAM45', discount: 45000 })));
    await flush(6);
    expect(asked).toEqual(['GIAM45']);
    expect(cta(c)).toBeNull();
    expect(c.textContent).toContain('Đã áp dụng mã GIAM45');
  });

  it('lệnh lỗi thì nhả khoá: lời báo role=alert hiện và chạm lại gọi được lần hai', async () => {
    state.coupons = [GIAM45];
    state.previews = [{ code: 'GIAM45', eligible: true, discount: 45000 }];
    const asked: string[] = [];
    state.apply = async (code) => {
      asked.push(code);
      throw new Error('Mã giảm giá đã hết lượt dùng.');
    };
    const c = await mount();
    await settle();
    click(cta(c));
    await flush(6);
    expect(asked).toHaveLength(1);
    expect(c.querySelector('[data-testid="cart-voucher-error"]')?.getAttribute('role')).toBe('alert');
    click(cta(c));
    await flush(6);
    expect(asked).toHaveLength(2);
  });
});
