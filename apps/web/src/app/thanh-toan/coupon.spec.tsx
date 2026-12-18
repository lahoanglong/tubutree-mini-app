// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { headingProblems, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// C-025 (A1-014): web thanh toán không có chỗ nhập/chọn Mã giảm giá — khách có mã trong ví mà mua trên web
// vẫn trả nguyên giá. Mã áp vào GIỎ (server tính lại tổng ở /checkout/quote và lúc đặt), nên ở thanh toán
// chỉ cần ô nhập/danh sách mã và tải lại báo giá sau khi đổi mã.

const state = vi.hoisted(() => ({
  couponCode: null as string | null,
  applied: [] as string[],
  removed: 0,
  quoteCalls: 0,
  applyError: null as Error | null,
  quoteError: null as Error | null,
  /** Giữ placeOrder đang bay để quan sát trạng thái "đang đặt hàng". */
  placeGate: null as Promise<void> | null,
  /** Body mà trang gửi cho placeOrder. */
  placedBodies: [] as Record<string, unknown>[],
  /** Báo giá 0đ (điểm quy đổi phủ hết hàng + freeship). */
  zeroQuote: false,
  coupons: [] as unknown[],
  /** Giữ phản hồi của applyCoupon/checkoutQuote cho tới khi test cho chạy, để quan sát trạng thái "đang tính". */
  gate: null as Promise<void> | null,
  /** Server giữ mã nhưng chưa áp cho đơn (MONEY-3). */
  couponNotice: null as string | null,
  /** Số thiếu để mã đạt đơn tối thiểu (W28), máy chủ tính trên phần hàng nó xét. */
  couponShortfall: undefined as number | undefined,
  /** Mã máy chủ vừa gỡ khỏi giỏ ở lần đọc này (W28). */
  couponRemoved: null as { code: string; reason: string; shortfall?: number } | null,
  /** Chưa có địa chỉ nào để chọn. */
  noAddress: false,
  /** Lời báo chỉ có ở giỏ (cả giỏ), báo giá không có. */
  cartNotice: null as string | null,
  /** Tham số trang gửi cho xem trước mã. */
  previewCalls: [] as Record<string, unknown>[],
  /** Kết quả xem trước từng mã. */
  previewData: [] as unknown[],
  /** Giỏ có thêm một dòng thứ hai (để thanh toán một phần). */
  twoItems: false,
  /** Giữ riêng báo giá có mã (sau khi áp) để quan sát lúc báo giá đang tính lại. */
  quoteGate: null as Promise<void> | null,
  /** Mức giảm của mã trong báo giá, khác số lúc xem trước (giỏ đã đổi sau khi tự áp). */
  quoteDiscount: null as number | null,
}));
const SUBTOTAL = 300000;
const discountOf = () => (state.couponCode && !state.couponNotice ? 90000 : 0);
const quoteDiscountOf = () => (state.couponCode && !state.couponNotice && state.quoteDiscount != null ? state.quoteDiscount : discountOf());
const cartNow = () => ({
  items: [
    { id: 'i1', variationId: 'v1', productName: 'Dầu gội bồ kết', variationName: '500ml', slug: 'dau-goi', thumbnail: null, unitPrice: 150000, quantity: 2, stock: 5, total: SUBTOTAL },
    ...(state.twoItems ? [{ id: 'i2', variationId: 'v2', productName: 'Xà bông', variationName: null, slug: 'xb', thumbnail: null, unitPrice: 10000, quantity: 1, stock: 5, total: 10000 }] : []),
  ],
  couponCode: state.couponCode,
  couponNotice: state.cartNotice ?? state.couponNotice,
  couponRemoved: state.couponRemoved,
  subtotal: SUBTOTAL,
  discount: discountOf(),
  freeship: false,
  freeshipThreshold: 500000,
  itemCount: 2,
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'u' }, status: 'authenticated' }) }));
vi.mock('@/lib/geo-client', () => ({ getProvinces: async () => [], getCommunes: async () => [] }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: async () => cartNow(),
  getMyCoupons: async () => state.coupons,
  applyCoupon: async (code: string) => {
    await state.gate;
    if (state.applyError) throw state.applyError;
    state.applied.push(code);
    state.couponCode = code;
    return cartNow();
  },
  removeCoupon: async () => {
    state.removed += 1;
    state.couponCode = null;
    return cartNow();
  },
  getCouponPreviews: async (params: Record<string, unknown>) => {
    state.previewCalls.push(params);
    return state.previewData;
  },
  getAddresses: async () => state.noAddress ? [] : [
    { id: 'a1', recipient: 'An', phone: '0912345678', province: 'Hà Nội', district: '', ward: 'Cầu Giấy', street: '1 Xuân Thuỷ', provinceCode: '84_VN01', districtCode: '', wardCode: '84_VN01_001', isDefault: true },
  ],
  checkoutQuote: async () => {
    state.quoteCalls += 1;
    if (state.quoteError) throw state.quoteError;
    if (state.couponCode) await state.gate;
    if (state.couponCode) await state.quoteGate;
    if (state.zeroQuote) {
      return {
        subtotal: SUBTOTAL, discount: 0, pointsUsed: 300, pointsUsedConverted: 300, pointsDiscount: SUBTOTAL, shippingFee: 0,
        total: 0, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0, pointsConvertedBalance: 300, redeemableConvertedPoints: 300,
      };
    }
    return {
      subtotal: SUBTOTAL, discount: quoteDiscountOf(), couponNotice: state.couponNotice, couponShortfall: state.couponShortfall, pointsUsed: 0, pointsDiscount: 0, shippingFee: 30000,
      total: SUBTOTAL - quoteDiscountOf() + 30000, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0,
    };
  },
  placeOrder: async (body: Record<string, unknown>) => {
    state.placedBodies.push(body);
    await state.placeGate;
    return { code: 'TT0001', total: SUBTOTAL - discountOf() + 30000 };
  },
}));

import CheckoutPage from './page';

import { loadCheckoutPanels } from '@/components/checkout/checkout-panels-load';

// Ô VAT, thẻ chuyển khoản, form địa chỉ và màn đặt xong tải lười (`checkout-panels-lazy`): nạp sẵn như trình duyệt đã tải lúc rảnh, để các khối dựng ngay ở lần vẽ đầu.
beforeAll(() => loadCheckoutPanels());

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CheckoutPage />);
  mounted.push(r);
  await flush(6);
  return r;
};
const btn = (c: HTMLElement, text: string) =>
  Array.from(c.querySelectorAll('button')).find((b) => {
    const label = (b.textContent ?? '').trim();
    return label === text || (text === 'Đặt hàng' && label.startsWith('Đặt hàng · '));
  }) as HTMLButtonElement | undefined;
const voucher = (c: HTMLElement, code: string) => c.querySelector<HTMLButtonElement>(`button[aria-label="Dùng mã ${code}"]`);
const input = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[name="coupon-code"]');
const COUPON = { code: 'WELCOME30', type: 'PERCENT', value: 30, minOrder: null, maxDiscount: null, endAt: '2030-01-01T00:00:00Z' };

beforeEach(() => {
  state.couponCode = null;
  state.applied = [];
  state.removed = 0;
  state.quoteCalls = 0;
  state.applyError = null;
  state.quoteError = null;
  state.placeGate = null;
  state.placedBodies = [];
  state.zeroQuote = false;
  state.coupons = [COUPON];
  state.gate = null;
  state.couponNotice = null;
  state.couponShortfall = undefined;
  state.couponRemoved = null;
  state.noAddress = false;
  state.cartNotice = null;
  state.previewCalls = [];
  state.previewData = [];
  state.twoItems = false;
  state.quoteGate = null;
  state.quoteDiscount = null;
  sessionStorage.clear();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/thanh-toan — xem trước mã không cần địa chỉ (server tính đủ điều kiện trên phần hàng sau combo)', () => {
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 450)); });

  it('chưa chọn địa chỉ: vẫn hỏi máy chủ, không kèm addressId', async () => {
    state.noAddress = true;
    await mount();
    await settle();
    expect(state.previewCalls.length).toBeGreaterThan(0);
    expect(state.previewCalls.every((p) => !('addressId' in p) || p.addressId === undefined)).toBe(true);
  });

  it('đã có địa chỉ: kèm addressId như cũ', async () => {
    await mount();
    await settle();
    expect(state.previewCalls.some((p) => p.addressId === 'a1')).toBe(true);
  });
});

describe('/thanh-toan — Mã giảm giá (C-025)', () => {
  it('có ô "Mã giảm giá" có nhãn và danh sách mã trong ví để chọn', async () => {
    const { container } = await mount();
    const field = input(container);
    expect(field).not.toBeNull();
    expect(container.querySelector(`label[for="${field!.id}"]`)?.textContent).toBe('Nhập mã giảm giá khác');
    expect(voucher(container, 'WELCOME30')).not.toBeNull();
    expect(btn(container, 'Áp dụng')!.disabled).toBe(true);
  });

  it('chọn mã trong ví: áp vào giỏ, báo giá tính lại và hiện dòng giảm giá kèm tổng mới', async () => {
    const { container } = await mount();
    const before = state.quoteCalls;
    expect(container.textContent).toContain('330.000đ');
    click(voucher(container, 'WELCOME30'));
    await flush(8);
    expect(state.applied).toEqual(['WELCOME30']);
    expect(state.quoteCalls).toBeGreaterThan(before);
    expect(container.textContent).toContain('Giảm giá (WELCOME30)');
    expect(container.textContent).toContain('-90.000đ');
    expect(container.textContent).toContain('240.000đ');
    expect(container.textContent).not.toContain('330.000đ');
  });

  it('nhập tay: mã được viết hoa và cắt khoảng trắng trước khi gửi', async () => {
    const { container } = await mount();
    typeInto(input(container), '  welcome30 ');
    expect(btn(container, 'Áp dụng')!.disabled).toBe(false);
    click(btn(container, 'Áp dụng')!);
    await flush(8);
    expect(state.applied).toEqual(['WELCOME30']);
    expect(input(container)).toBeNull();
  });

  it('mã bị từ chối: hiện lý do của server (role=alert), không đổi giá', async () => {
    state.applyError = new Error('Mã giảm giá đã hết lượt dùng.');
    const { container } = await mount();
    typeInto(input(container), 'HETLUOT');
    click(btn(container, 'Áp dụng')!);
    await flush(8);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Mã giảm giá đã hết lượt dùng.');
    expect(container.textContent).toContain('330.000đ');
    expect(container.textContent).not.toContain('Giảm giá (');
  });

  it('bỏ mã: gọi xoá mã khỏi giỏ, báo giá trở về nguyên giá', async () => {
    state.couponCode = 'WELCOME30';
    const { container } = await mount();
    expect(container.textContent).toContain('240.000đ');
    const drop = container.querySelector<HTMLButtonElement>('button[aria-label="Bỏ mã giảm giá WELCOME30"]');
    expect(drop).not.toBeNull();
    click(drop);
    await flush(8);
    expect(state.removed).toBe(1);
    expect(container.textContent).toContain('330.000đ');
    expect(container.textContent).not.toContain('Giảm giá (');
    expect(input(container)).not.toBeNull();
  });

  it('MONEY-3: giỏ giữ mã nhưng chưa áp cho đơn → hiện câu giải thích của server dưới mã, không có dòng giảm giá', async () => {
    state.couponCode = 'UAT50K';
    state.couponNotice = 'Mã chưa được áp dụng cho đơn này (hàng giờ vàng không được tính vào điều kiện của mã): Đơn tối thiểu 150.000đ để dùng mã này.';
    const { container } = await mount();
    expect(container.querySelector('[data-testid="coupon-notice"]')?.textContent).toBe(state.couponNotice);
    expect(container.textContent).not.toContain('Giảm giá (');
  });

  it('W28: mã chưa áp vì thiếu đơn tối thiểu → lời báo của báo giá nói luôn cần mua thêm bao nhiêu', async () => {
    state.couponCode = 'UAT50K';
    state.couponNotice = 'Mã chưa được áp dụng cho đơn này: Đơn tối thiểu 400.000đ để dùng mã này.';
    state.couponShortfall = 100000;
    const { container } = await mount();
    expect(container.querySelector('[data-testid="coupon-notice"]')?.textContent).toBe(`${state.couponNotice} Mua thêm 100.000đ để áp mã UAT50K.`);
  });

  it('W28: máy chủ vừa gỡ mã vì giỏ rơi dưới đơn tối thiểu → thanh toán nói mã nào bị gỡ và cần mua thêm bao nhiêu, bấm Đóng thì mất', async () => {
    state.couponRemoved = { code: 'MIN400', reason: 'Đơn tối thiểu 400.000đ để dùng mã này.', shortfall: 100000 };
    const { container } = await mount();
    const note = () => container.querySelector('[data-testid="coupon-removed-notice"]');
    expect(note()!.textContent).toContain('Đã gỡ mã MIN400 vì giỏ chưa đủ đơn tối thiểu. Mua thêm 100.000đ để dùng lại.');
    click(note()!.querySelector('button'));
    expect(note()).toBeNull();
  });

  it('W28: mã chưa áp vì lý do khác (không có số thiếu): giữ nguyên câu của server', async () => {
    state.couponCode = 'UAT50K';
    state.couponNotice = 'Mã chưa được áp dụng cho đơn này: Bạn đã dùng hết lượt cho mã này.';
    const { container } = await mount();
    expect(container.querySelector('[data-testid="coupon-notice"]')?.textContent).toBe(state.couponNotice);
  });

  it('giỏ giữ mã kèm lời báo nhưng báo giá (phần đang chọn) áp được mã: không hiện lời báo của giỏ', async () => {
    state.couponCode = 'WELCOME30';
    state.cartNotice = 'Mã chưa được áp dụng cho đơn này (phần giảm combo không được tính vào điều kiện của mã): Đơn tối thiểu 95.000đ để dùng mã này.';
    const { container } = await mount();
    expect(container.textContent).not.toContain('chưa được áp dụng');
    expect(container.querySelector('[data-testid="coupon-notice"]')).toBeNull();
  });

  it('mã đòi đơn tối thiểu cao hơn tạm tính bị khoá và nói rõ lý do', async () => {
    state.coupons = [{ ...COUPON, code: 'BIGSPEND', minOrder: 500000 }];
    const { container } = await mount();
    const chip = container.querySelector<HTMLButtonElement>('button[aria-label="Chưa đủ điều kiện dùng mã BIGSPEND"]')!;
    expect(chip.getAttribute('aria-disabled')).toBe('true');
    expect(chip.closest('li')!.textContent).toMatch(/Mua thêm \d+k để dùng/);
  });

  it('đang tính lại báo giá sau khi đổi mã thì chưa cho đặt hàng (tránh đặt khi con số trên màn hình đã cũ)', async () => {
    const { container } = await mount();
    expect(btn(container, 'Đặt hàng')!.disabled).toBe(false);
    let release!: () => void;
    state.gate = new Promise<void>((r) => {
      release = r;
    });
    click(voucher(container, 'WELCOME30'));
    await flush(3);
    // Mã chưa áp xong rồi tới báo giá mới chưa về: nút đặt hàng phải khoá.
    expect(btn(container, 'Đặt hàng')!.disabled).toBe(true);
    release();
    await flush(10);
    expect(btn(container, 'Đặt hàng')!.disabled).toBe(false);
    expect(container.textContent).toContain('240.000đ');
  });

  // React Query giữ `data` cũ khi refetch lỗi: nếu chỉ khoá nút lúc đang fetch thì sau khi bỏ mã mà báo giá
  // mới không về, màn hình còn 240.000đ (có mã) trong khi server đã bỏ mã và thu 330.000đ.
  it('báo giá tính lại sau khi đổi mã bị lỗi: không hiện số tiền cũ và khoá nút đặt hàng', async () => {
    state.couponCode = 'WELCOME30';
    const { container } = await mount();
    expect(container.textContent).toContain('240.000đ');
    state.quoteError = new Error('mất mạng');
    click(container.querySelector<HTMLButtonElement>('button[aria-label="Bỏ mã giảm giá WELCOME30"]'));
    await flush(10);
    expect(state.removed).toBe(1);
    expect(container.textContent).toContain('Không tính được phí vận chuyển và tổng tiền');
    expect(container.textContent).not.toContain('240.000đ');
    expect(btn(container, 'Đặt hàng')!.disabled).toBe(true);
    // Thử lại thành công thì mở khoá và hiện đúng số tiền server sẽ thu.
    state.quoteError = null;
    click(btn(container, 'Thử lại')!);
    await flush(10);
    expect(container.textContent).toContain('330.000đ');
    expect(btn(container, 'Đặt hàng')!.disabled).toBe(false);
  });

  // Server đọc mã từ giỏ lúc tạo đơn: đổi/bỏ mã khi đơn đang bay làm đơn lấy mã khác con số khách đã thấy.
  it('đang đặt hàng thì không đổi/bỏ được Mã giảm giá', async () => {
    state.couponCode = 'WELCOME30';
    const { container } = await mount();
    let release!: () => void;
    state.placeGate = new Promise<void>((r) => {
      release = r;
    });
    click(btn(container, 'Đặt hàng')!);
    await flush(3);
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="Bỏ mã giảm giá WELCOME30"]')!.disabled).toBe(true);
    release();
    await flush(6);
    expect(container.textContent).toContain('Cảm ơn bạn đã chọn Tubu');
  });

  it('đang đặt hàng thì mã trong ví và nút Áp dụng bị khoá', async () => {
    const { container } = await mount();
    typeInto(input(container), 'WELCOME30');
    expect(btn(container, 'Áp dụng')!.disabled).toBe(false);
    let release!: () => void;
    state.placeGate = new Promise<void>((r) => {
      release = r;
    });
    click(btn(container, 'Đặt hàng')!);
    await flush(3);
    expect(btn(container, 'Áp dụng')!.disabled).toBe(true);
    expect(voucher(container, 'WELCOME30')!.getAttribute('aria-disabled')).toBe('true');
    release();
    await flush(4);
  });

  it('review C2: đơn 0đ gửi COD kèm quotedZeroTotal (BE từ chối nếu lúc đặt không còn 0đ); đơn có tiền không gửi cờ', async () => {
    const paid = await mount();
    click(btn(paid.container, 'Đặt hàng')!);
    await flush(6);
    expect(state.placedBodies).toHaveLength(1);
    expect(state.placedBodies[0]).not.toHaveProperty('quotedZeroTotal');

    state.zeroQuote = true;
    state.placedBodies = [];
    const free = await mount();
    expect(free.container.textContent).toContain('Đơn đã được trả đủ bằng Điểm Xanh');
    click(btn(free.container, 'Đặt hàng')!);
    await flush(6);
    expect(state.placedBodies[0]).toMatchObject({ paymentMethod: 'COD', quotedZeroTotal: true });
  });

  it('truy cập: một h1, mọi điều khiển có tên, vùng chạm 44px', async () => {
    const { container } = await mount();
    expect(headingProblems(container)).toEqual([]);
    expect(unnamedControls(container)).toEqual([]);
    expect(smallTouchTargets(container)).toEqual([]);
  });
});

describe('/thanh-toan — tự áp mã giảm nhiều nhất', () => {
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 450)); });
  beforeEach(() => {
    state.previewData = [{ code: 'WELCOME30', eligible: true, discount: 90000 }];
  });

  it('toàn giỏ → tự áp mã, hiện "Đã tự áp" và nút Gỡ', async () => {
    const { container } = await mount();
    await settle();
    await flush(6);
    expect(state.applied).toEqual(['WELCOME30']);
    expect(container.querySelector('[data-testid="coupon-auto-label"]')?.textContent).toBe('Mã tốt nhất, tiết kiệm 90.000đ');
    expect(sessionStorage.getItem('tubu.autocoupon.applied:u')).toBe('WELCOME30');
    click(container.querySelector('[data-testid="coupon-auto-remove"]'));
    await flush(8);
    expect(state.removed).toBe(1);
    expect(container.querySelector('[data-testid="coupon-auto-label"]')).toBeNull();
  });

  it('báo giá có mã đang tính lại → dòng chỉ ghi "mã tốt nhất", về xong ghi số của báo giá (không phải số lúc xem trước)', async () => {
    let release!: () => void;
    state.quoteGate = new Promise<void>((r) => (release = r));
    state.quoteDiscount = 40000;
    const { container } = await mount();
    await settle();
    await flush(6);
    expect(state.applied).toEqual(['WELCOME30']);
    expect(container.querySelector('[data-testid="coupon-auto-label"]')?.textContent).toBe('Tubu đã tự áp mã tốt nhất');
    release();
    await flush(8);
    expect(container.querySelector('[data-testid="coupon-auto-label"]')?.textContent).toBe('Mã tốt nhất, tiết kiệm 40.000đ');
  });

  it('"Mua ngay" khi giỏ chỉ có đúng món đó (có itemIds) → không tự áp mã', async () => {
    sessionStorage.setItem('tubu_checkout_selection', JSON.stringify({ itemIds: ['i1'] }));
    await mount();
    await settle();
    await flush(6);
    expect(state.applied).toEqual([]);
  });
});
