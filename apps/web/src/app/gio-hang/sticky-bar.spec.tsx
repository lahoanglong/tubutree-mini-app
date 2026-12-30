// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { recallCheckoutSelection } from '@/lib/checkout-selection';

// D7 việc 4: giỏ hàng trên điện thoại có thanh dính đáy (tạm tính đã giảm + "Thanh toán (N)" như Mini App), checkbox ≥ 24px.

const state = vi.hoisted(() => ({ cart: null as unknown, ship: null as unknown, shipPending: false, shipBase: undefined as number | null | undefined }));
vi.mock('@/components/checkout/use-shipping-estimate', () => ({
  useShippingEstimate: (base: number | null) => {
    state.shipBase = base;
    return { estimate: base ? (state.ship ?? undefined) : undefined, stale: false, pending: !!base && state.shipPending };
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/gio-hang' }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: { id: 'u' }, status: 'authenticated', initialized: true }) }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: async () => state.cart,
  getMyCoupons: async () => [],
  getCouponPreviews: async () => [],
  getCartSelection: async () => {
    throw new Error('chưa mock');
  },
}));

import CartPage from './cart-page';

const line = (over: Record<string, unknown>) => ({
  id: 'i1', variationId: 'v1', productName: 'Dầu gội bồ kết', variationName: '500ml', slug: 'dau-goi', thumbnail: null,
  unitPrice: 150000, quantity: 2, stock: 5, total: 300000, ...over,
});
const cartOf = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items, couponCode: null, subtotal: 300000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 2, ...over,
});

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CartPage />);
  mounted.push(r);
  await flush(6);
  return r.container;
};
const bar = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="sticky-bar"]');
/** Nút chính của thanh dính (Thanh toán / Bỏ món hết): khối tổng cũng là nút (mở chi tiết tính tiền, w47-01) nên bỏ nó ra. */
const payButton = (c: HTMLElement) => bar(c)!.querySelector<HTMLButtonElement>('button:not([data-testid="cart-total-toggle"])')!;
const miniCss = () => readFileSync(resolve(__dirname, '../../components/mini/mini.css'), 'utf8');

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  state.cart = cartOf([line({})]);
  state.ship = null;
  state.shipPending = false;
  state.shipBase = undefined;
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/gio-hang — thanh dính đáy', () => {
  it('hiện tạm tính và liên kết "Thanh toán (số lượng)" sang /thanh-toan; chưa có giảm thì không ghi "đã giảm"', async () => {
    const c = await mount();
    expect(bar(c)!.textContent).toContain('Tạm tính300.000đ');
    expect(bar(c)!.textContent).not.toContain('đã giảm');
    const link = bar(c)!.querySelector<HTMLAnchorElement>('a[href="/thanh-toan"]')!;
    expect(link.textContent).toBe('Thanh toán (2)');
  });

  it('tổng trên thanh dính trừ các khoản giảm như khung tóm tắt', async () => {
    state.cart = cartOf([line({})], { discount: 50000, couponCode: 'XANH50' });
    const c = await mount();
    expect(bar(c)!.textContent).toContain('Tạm tính (đã giảm)250.000đ');
  });

  it.each([
    ['mã giảm giá', { discount: 50000, couponCode: 'XANH50' }, '250.000đ'],
    ['giảm combo', { comboDiscount: 20000 }, '280.000đ'],
    ['ưu đãi hạng thành viên', { tierDiscount: 10000 }, '290.000đ'],
  ])('có %s: nhãn là "Tạm tính (đã giảm)"', async (_name, over, total) => {
    state.cart = cartOf([line({})], over);
    const c = await mount();
    expect(bar(c)!.textContent).toContain(`Tạm tính (đã giảm)${total}`);
  });

  it('chân dính gọn: không còn thanh hay dòng Miễn phí giao hàng (chúng nằm ở đầu giỏ); chưa đạt thì thanh ở đầu giỏ, đạt rồi chỉ còn một dòng chữ, không thanh', async () => {
    const c = await mount();
    expect(bar(c)!.querySelector('[data-testid="freeship-bar"]')).toBeNull();
    expect(bar(c)!.textContent).not.toContain('Miễn phí giao hàng');
    expect(c.querySelector('[data-testid="freeship-progress"] [data-testid="freeship-bar"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="sticky-bar"] [data-testid="freeship-progress"]')).toBeNull();
    state.cart = cartOf([line({})], { freeship: true, freeshipThreshold: 200000 });
    const reached = await mount();
    const done = reached.querySelector<HTMLElement>('[data-testid="freeship-progress"]')!;
    expect(done.dataset.reached).toBe('true');
    expect(done.textContent).toContain('Miễn phí giao hàng');
    expect(done.querySelector('[data-testid="freeship-bar"]')).toBeNull();
  });

  it('chân dính gọn: nhãn và số tiền cùng một khối bên trái, nút Thanh toán là khối riêng cùng hàng', async () => {
    state.cart = cartOf([line({ unitPrice: 33000, listUnitPrice: 50000, quantity: 1, total: 33000 })], { subtotal: 33000 });
    const c = await mount();
    const total = bar(c)!.querySelector<HTMLElement>('[data-testid="cart-total-value"]')!;
    expect(total.textContent).toBe('33.000đ');
    const block = bar(c)!.querySelector<HTMLElement>('[data-testid="cart-total-toggle"]')!;
    expect(block.contains(total)).toBe(true);
    expect(total.parentElement!.textContent).toContain('Tạm tính');
    expect(block.querySelector('[data-testid="cart-saving"]')).not.toBeNull();
    const link = bar(c)!.querySelector<HTMLAnchorElement>('a[href="/thanh-toan"]')!;
    expect(block.contains(link)).toBe(false);
    expect(link.parentElement).toBe(block.parentElement!.parentElement);
  });

  // P2 #12: "Tiết kiệm" gồm cả giảm combo (đúng số dòng "Giảm giá combo") và dùng MỘT màu deal như PDP.
  describe('"Tiết kiệm" cộng cả giảm combo, một màu deal', () => {
    const savings = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-testid="cart-saving"]'));

    it('vừa giá gạch (34.000đ) vừa combo (5.000đ): khung tóm tắt và thanh dính cùng ghi 39.000đ, tổng phải trả không đổi', async () => {
      state.cart = cartOf([line({ unitPrice: 33000, listUnitPrice: 50000, quantity: 2, total: 66000 })], { subtotal: 66000, comboDiscount: 5000 });
      const c = await mount();
      expect(savings(c).length).toBeGreaterThanOrEqual(2);
      expect(savings(c).map((e) => e.textContent)).toEqual(['Tiết kiệm 39.000đ', 'Tiết kiệm 39k']);
      expect(bar(c)!.textContent).toContain('Tạm tính (đã giảm)61.000đ');
    });

    it('chỉ có combo (không dòng nào gạch giá): vẫn ghi Tiết kiệm đúng số combo', async () => {
      state.cart = cartOf([line({})], { comboDiscount: 5000 });
      const c = await mount();
      expect(savings(c).map((e) => e.textContent)).toContain('Tiết kiệm 5.000đ');
    });

    it('chọn một phần giỏ khi chưa có giá phần chọn: không mượn số combo của cả giỏ', async () => {
      state.cart = cartOf(
        [line({ unitPrice: 33000, listUnitPrice: 50000, quantity: 1, total: 33000 }), line({ id: 'i2', variationId: 'v2', productName: 'Xà bông', unitPrice: 100000, quantity: 1, total: 100000 })],
        { subtotal: 133000, comboDiscount: 15000 },
      );
      const c = await mount();
      click(c.querySelector('input[aria-label="Chọn Xà bông để thanh toán"]'));
      await flush(3);
      expect(savings(c).map((e) => e.textContent)).toEqual(['Tiết kiệm 17.000đ', 'Tiết kiệm 17k']);
    });

    it('màu deal (--color-text-price-deal) như dòng "Tiết kiệm" của PDP, không còn xanh success', async () => {
      state.cart = cartOf([line({ unitPrice: 33000, listUnitPrice: 50000, quantity: 1, total: 33000 })], { subtotal: 33000 });
      const c = await mount();
      for (const el of savings(c)) {
        // Thanh dính tô bằng lớp `.tubu-cart-total-saving` (chung với Mini App), khung tóm tắt bằng lớp Tailwind; cả hai cùng màu deal.
        if (el.classList.contains('tubu-cart-total-saving')) expect(el.hasAttribute('data-plain')).toBe(false);
        else expect(el.className).toContain('text-[color:var(--color-text-price-deal)]');
        expect(el.className).not.toContain('text-success-fg');
      }
      expect(miniCss()).toMatch(/\.tubu-cart-total-saving \{[^}]*color: var\(--color-text-price-deal\);/);
    });
  });

  // MINOR F10b: máy 320px, khối tổng chỉ còn ~130px. Hàng cuối xuống dòng có chủ đích thay vì cắt chữ hay chui dưới nút (cùng khuôn với StickyActionBar Mini).
  it('hàng tổng + nút là flex-wrap: khối tổng grow 1000 không min-w-0, nút basis 9.25rem grow 1 không co; số tiền và nhãn không ngắt, "Tiết kiệm" được xuống dòng', async () => {
    state.cart = cartOf([line({ unitPrice: 33000, listUnitPrice: 50000, quantity: 1, total: 33000 })], { subtotal: 33000 });
    const c = await mount();
    const total = bar(c)!.querySelector<HTMLElement>('[data-testid="cart-total-value"]')!;
    const lead = bar(c)!.querySelector<HTMLElement>('[data-testid="cart-total-toggle"]')!.parentElement!;
    const link = bar(c)!.querySelector<HTMLAnchorElement>('a[href="/thanh-toan"]')!;
    const row = lead.parentElement!;
    expect(row.className).toMatch(/\bflex-wrap\b/);
    expect(lead.className).toContain('flex-[1000_1_0%]');
    expect(lead.className).not.toMatch(/\bmin-w-0\b/);
    expect(lead.className).not.toMatch(/\bwhitespace-nowrap\b/);
    // Không ngắt số tiền và nhãn: lớp `.tubu-cart-total-value` / `.tubu-cart-total-label` (mini.css, chung với Mini App).
    expect(total.className).toContain('tubu-cart-total-value');
    expect(lead.querySelector('.tubu-cart-total-label')).not.toBeNull();
    expect(miniCss()).toMatch(/\.tubu-cart-total-value \{[^}]*white-space: nowrap;/);
    expect(miniCss()).toMatch(/\.tubu-cart-total-label \{[^}]*white-space: nowrap;/);
    const saving = lead.querySelector<HTMLElement>('[data-testid="cart-saving"]')!;
    expect(miniCss()).not.toMatch(/\.tubu-cart-total-saving \{[^}]*white-space: nowrap;/);
    expect(saving.className).not.toMatch(/\bwhitespace-nowrap\b/);
    expect(link.className).toContain('flex-[1_0_9.25rem]');
    expect(link.className).not.toMatch(/\bshrink-0\b|\bmin-w-\[9\.25rem\]/);
  });

  it('bấm trên thanh dính cũng nhớ phần giỏ đang chọn (toàn giỏ khi chọn hết)', async () => {
    const c = await mount();
    const link = bar(c)!.querySelector<HTMLAnchorElement>('a[href="/thanh-toan"]')!;
    link.addEventListener('click', (e) => e.preventDefault());
    click(link);
    expect(recallCheckoutSelection()).toBeNull();
  });

  it('bỏ chọn một dòng: thanh dính nhớ đúng các dòng còn chọn và tính theo phần đó', async () => {
    state.cart = cartOf([line({}), line({ id: 'i2', productName: 'Xà phòng', unitPrice: 50000, quantity: 1, total: 50000 })], {
      subtotal: 350000,
      itemCount: 3,
    });
    const c = await mount();
    click(c.querySelector('input[aria-label="Chọn Xà phòng để thanh toán"]'));
    await flush(3);
    expect(bar(c)!.querySelector('a[href="/thanh-toan"]')!.textContent).toContain('Thanh toán (2)');
    const link = bar(c)!.querySelector<HTMLAnchorElement>('a[href="/thanh-toan"]')!;
    link.addEventListener('click', (e) => e.preventDefault());
    click(link);
    expect(recallCheckoutSelection()).toEqual(['i1']);
  });

  it('không chọn dòng nào: nút khoá, ghi rõ lý do', async () => {
    const c = await mount();
    click(c.querySelector('input[aria-label="Chọn tất cả sản phẩm"]'));
    await flush(3);
    const btn = payButton(c);
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe('Thanh toán (0)');
    expect(bar(c)!.textContent).toContain('Chọn ít nhất một sản phẩm');
  });

  it('có dòng hết hàng: nút khoá và thanh dính nói luôn lý do', async () => {
    state.cart = cartOf([line({ id: 'i2', stock: 0, productName: 'Xà phòng' })]);
    const c = await mount();
    expect(bar(c)!.querySelector('a[href="/thanh-toan"]')).toBeNull();
    expect(payButton(c).disabled).toBe(true);
    expect(bar(c)!.textContent).toContain('hết hàng');
  });

  it('tubu-w26-01: dòng hết hàng cạnh dòng mua được: nút một chạm chiếm trọn một hàng dưới tổng, bấm được, mô tả bằng lời báo', async () => {
    state.cart = cartOf([line({}), line({ id: 'i2', stock: 0, productName: 'Xà phòng' })]);
    const c = await mount();
    const btn = payButton(c);
    expect(btn.textContent).toBe('Bỏ món hết hàng và thanh toán');
    expect(btn.disabled).toBe(false);
    expect(btn.className).toContain('flex-[1_0_100%]');
    const hint = bar(c)!.querySelector<HTMLElement>('[role="status"]')!;
    expect(hint.textContent).toBe('1 sản phẩm đã hết hàng, được giữ lại trong giỏ.');
    expect(btn.getAttribute('aria-describedby')).toBe(hint.id);
    click(btn);
    await flush(3);
    expect(recallCheckoutSelection()).toEqual(['i1']);
  });

  // Dưới md khung tóm tắt bị CSS ẩn (display:none, trình đọc màn hình cũng không thấy), nên lời báo vì sao nút khoá chỉ đến được
  // người dùng trình đọc màn hình qua thanh dính: không được aria-hidden và nút phải được mô tả bằng chính lời báo đó.
  it('hết hàng: lời báo trên thanh dính là thông báo cho trình đọc màn hình, gắn vào nút khoá bằng aria-describedby', async () => {
    state.cart = cartOf([line({}), line({ id: 'i2', stock: 0, productName: 'Xà phòng' })]);
    const c = await mount();
    const hint = bar(c)!.querySelector<HTMLElement>('[role="status"]')!;
    expect(hint.textContent).toContain('hết hàng');
    expect(hint.closest('[aria-hidden="true"]')).toBeNull();
    const btn = payButton(c);
    expect(hint.id).not.toBe('');
    expect(btn.getAttribute('aria-describedby')).toBe(hint.id);
  });

  it('không chọn dòng nào: lời báo là role=status, nút khoá được mô tả bằng nó', async () => {
    const c = await mount();
    click(c.querySelector('input[aria-label="Chọn tất cả sản phẩm"]'));
    await flush(3);
    const hint = bar(c)!.querySelector<HTMLElement>('[role="status"]')!;
    expect(hint.textContent).toContain('Chọn ít nhất một sản phẩm');
    expect(hint.closest('[aria-hidden="true"]')).toBeNull();
    expect(payButton(c).getAttribute('aria-describedby')).toBe(hint.id);
  });

  it('mỗi lúc chỉ một bản lời báo lộ ra: bản trong khung tóm tắt nằm trong khối hidden (chỉ từ lg), thanh dính lg:hidden', async () => {
    state.cart = cartOf([line({}), line({ id: 'i2', stock: 0, productName: 'Xà phòng' })]);
    const c = await mount();
    const hints = Array.from(c.querySelectorAll<HTMLElement>('[role="status"]')).filter((el) => el.textContent?.includes('hết hàng'));
    const inCard = hints.find((el) => !bar(c)!.contains(el))!;
    expect(inCard.closest('.hidden')?.className).toMatch(/\blg:block\b/);
    expect(bar(c)!.className).toMatch(/\blg:hidden\b/);
  });

  it('có thể mua: không có lời báo và nút không mang aria-describedby', async () => {
    const c = await mount();
    expect(bar(c)!.querySelector('[role="alert"], [role="status"]')).toBeNull();
    expect(bar(c)!.querySelector('a[href="/thanh-toan"]')!.hasAttribute('aria-describedby')).toBe(false);
  });

  it('giỏ trống hoặc chưa tải: không có thanh dính', async () => {
    state.cart = cartOf([]);
    const c = await mount();
    expect(bar(c)).toBeNull();
  });

  it('vùng chạm 44px và mọi nút có tên', async () => {
    const c = await mount();
    expect(smallTouchTargets(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
  });
});

describe('/gio-hang — checkbox đủ lớn (≥ 24px)', () => {
  it('ô chọn tất cả và ô chọn từng dòng đều h-6 w-6', async () => {
    const c = await mount();
    const boxes = Array.from(c.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(boxes.length).toBe(2);
    expect(boxes.filter((b) => !/\bh-6\b/.test(b.className) || !/\bw-6\b/.test(b.className))).toEqual([]);
  });
});

describe('/gio-hang — phí giao ước tính dưới Tạm tính', () => {
  const est = (over: Record<string, unknown> = {}) => ({
    fee: 19000, feeMin: 19000, feeMax: 19000, freeshipThreshold: 500000, missingForFreeship: 200000, isEstimate: true, provinceCode: null, provinceName: null, ...over,
  });

  it('dưới ngưỡng: thanh dính có một dòng phí và "Tổng tạm tính" cộng phí; khung md có Tạm tính, Phí giao, Tổng; không thêm nút', async () => {
    const before = bar(await mount())!.querySelectorAll('button, a').length;
    state.ship = est();
    const c = await mount();
    expect(state.shipBase).toBe(300000);
    expect(bar(c)!.textContent).toContain('Phí vận chuyển (ước tính)19.000đ');
    expect(bar(c)!.textContent).toContain('Tổng tạm tính319.000đ');
    expect(bar(c)!.querySelectorAll('button, a')).toHaveLength(before);
    const rows = c.querySelector<HTMLElement>('[data-testid="cart-summary-rows"]')!;
    expect(rows.textContent).toContain('Tạm tính300.000đ');
    expect(c.querySelector('[data-testid="cart-ship-estimate"]')!.textContent).toBe('Phí vận chuyển (ước tính)19.000đ');
  });

  it('đã đạt Miễn phí giao hàng: dòng phí "Miễn phí", tổng bằng tiền hàng', async () => {
    state.cart = cartOf([line({})], { freeship: true, freeshipThreshold: 200000 });
    state.ship = est({ fee: 0, feeMin: 0, feeMax: 0, missingForFreeship: 0 });
    const c = await mount();
    expect(bar(c)!.textContent).toContain('Phí vận chuyển (ước tính)Miễn phí');
    expect(bar(c)!.textContent).toContain('Tổng tạm tính300.000đ');
  });

  it('tubu-w8-01: ước tính còn chờ thì dòng phí đã có sẵn ("Đang tính…") để thanh dính không cao thêm khi số về; tổng chưa cộng phí', async () => {
    state.shipPending = true;
    const c = await mount();
    const rowsOf = (el: HTMLElement) => el.querySelectorAll('.md\\:hidden > div').length;
    expect(bar(c)!.textContent).toContain('Phí vận chuyển (ước tính)Đang tính…');
    expect(bar(c)!.textContent).toContain('Tạm tính300.000đ');
    expect(bar(c)!.textContent).not.toContain('Tổng tạm tính');
    expect(c.querySelector('[data-testid="cart-ship-estimate"]')).toBeNull();
    expect(c.querySelector('[data-testid="cart-ship-estimate-pending"]')!.textContent).toBe('Phí vận chuyển (ước tính)Đang tính…');
    const pendingRows = rowsOf(bar(c)!);
    state.shipPending = false;
    state.ship = est();
    const done = await mount();
    expect(rowsOf(bar(done)!)).toBe(pendingRows);
    expect(done.querySelector('[data-testid="cart-ship-estimate-pending"]')).toBeNull();
  });

  it('có hàng gian hàng tự giao: không hỏi ước tính, giữ "Tạm tính" như cũ', async () => {
    state.ship = est();
    state.cart = cartOf([line({}), line({ id: 'i2', variationId: 'v2', fulfiller: { kind: 'MERCHANT', storefrontId: 'sf1', name: 'Mật ong Linh' } })]);
    const c = await mount();
    expect(state.shipBase).toBeNull();
    expect(bar(c)!.textContent).toContain('Tạm tính');
    expect(bar(c)!.textContent).not.toContain('Phí vận chuyển (ước tính)');
  });
});

describe('/gio-hang — chân dính gọn, chi tiết tính tiền gập (w47-01, như Mini App)', () => {
  it('chạm khối tổng mở/gập chi tiết tính tiền (tạm tính, các khoản giảm); chưa có khoản tiết kiệm thì là lời mời xem chi tiết', async () => {
    state.cart = cartOf([line({})], { discount: 50000, couponCode: 'XANH50' });
    const c = await mount();
    const toggle = bar(c)!.querySelector<HTMLButtonElement>('[data-testid="cart-total-toggle"]')!;
    const breakdown = bar(c)!.querySelector<HTMLElement>('[data-testid="cart-breakdown"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe(breakdown.id);
    expect(breakdown.hidden).toBe(true);
    const hint = toggle.querySelector<HTMLElement>('[data-testid="cart-breakdown-hint"]')!;
    expect(hint.dataset.plain).toBe('true');
    const closed = hint.textContent;
    click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(breakdown.hidden).toBe(false);
    expect(breakdown.textContent).toContain('Tạm tính300.000đ');
    expect(breakdown.textContent).toContain('Giảm giá-50.000đ');
    expect(toggle.querySelector('[data-testid="cart-breakdown-hint"]')!.textContent).not.toBe(closed);
    click(toggle);
    expect(breakdown.hidden).toBe(true);
  });
});
