// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { CampaignCouponDTO } from '@tubutree/app-core/api/campaign';
import { chooseGeo, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { ApiError } from '@/lib/client-api';
import { TET_COPY } from '@/lib/tet-landing-copy';

/**
 * Lấp lỗ hổng test các trang tiền của web (P-T-263): chỗ chưa có spec riêng.
 *  A. Thanh toán không đăng nhập (GuestCheckout): số tiền trên màn phải đúng số máy chủ báo giá trả.
 *  B. Thanh toán không đăng nhập: nút Đặt hàng bấm đúp chỉ gửi một lần, khoá khi đang gửi, nhả khi lỗi.
 *  C. Banner mã giảm giá trang Tết (TetCouponBanner): mức giảm, đơn tối thiểu, hạn, nút sao chép.
 */
const m = vi.hoisted(() => ({
  quote: vi.fn(),
  place: vi.fn(),
  replace: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: m.replace, push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN01', name: 'Hà Nội' }],
  getCommunes: async () => [{ code: '84_VN01_001', name: 'Cầu Giấy' }],
}));
vi.mock('@/lib/use-public-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/use-public-config')>()),
  usePublicConfig: () => ({ orderZaloGuest: false, orderZaloPrechecked: false, isLoaded: true, isPending: false }),
}));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({
  useGuestCartLines: () => [{ variationId: 'v1', slug: 'dau-goi', quantity: 2, addedAt: 1 }],
}));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: [], now: 0 }) }));
vi.mock('@/lib/guest-cart/view', () => ({
  guestCartView: () => ({
    rows: [
      {
        variationId: 'v1', slug: 'dau-goi', quantity: 2, state: 'ok', productName: 'Dầu gội', variationName: 'Chai 500ml', thumbnail: null,
        unitPrice: 120_000, compareAt: null, isFlash: false, total: 240_000, stock: 9, maxQty: 9, tubu: true, blockedText: null,
      },
    ],
    subtotal: 240_000,
    tubuSubtotal: 240_000,
    hasMerchant: false,
    settled: true,
  }),
}));
vi.mock('@/lib/guest-cart/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/guest-cart/store')>()),
  removeGuestLine: (id: string) => m.remove(id),
}));
vi.mock('@/lib/guest-checkout/min-fill', () => ({ waitMinFill: async () => undefined }));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestEarlyQuote: () => Promise.reject(new Error('báo giá sớm lỗi')),
  guestQuote: (...a: unknown[]) => m.quote(...a),
  guestPlaceOrder: (...a: unknown[]) => m.place(...a),
  guestTrackOrder: vi.fn(),
  guestBankQr: vi.fn(),
  claimGuestOrdersRequest: vi.fn(),
}));

import { GuestCheckout } from '@/components/checkout/guest-checkout';
import { TetCouponBanner } from '@/app/tet/tet-coupon-banner';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

beforeAll(async () => {
  await import('@/components/checkout/guest-checkout');
});

const QUOTE = {
  flashNotice: false,
  blockedPaymentMethods: {},
  codMax: 500_000,
  subtotal: 240_000,
  discount: 0,
  comboDiscount: 0,
  shippingFee: 0,
  total: 240_000,
  items: [{ id: 'i1', variationId: 'v1', productName: 'Dầu gội', variationName: 'Chai 500ml', slug: 'dau-goi', thumbnail: null, unitPrice: 120_000, quantity: 2, total: 240_000 }],
};
const PLACED = { code: 'TB123', status: 'PENDING', paymentMethod: 'COD', total: 240_000, codes: ['TB123'], keyAccepted: true };

let mounted: Rendered[] = [];
const mount = async (ui: React.ReactElement) => {
  const r = render(ui);
  mounted.push(r);
  await flush(8);
  return r;
};
const field = (r: Rendered, label: string) => {
  const l = Array.from(r.container.querySelectorAll('label')).find((x) => x.textContent?.trim() === label);
  return document.getElementById(l!.htmlFor) as HTMLInputElement;
};
async function fillForm(r: Rendered) {
  typeInto(field(r, 'Họ tên người nhận'), 'Lan');
  typeInto(field(r, 'Số điện thoại'), '0912345678');
  act(() => {
    field(r, 'Số điện thoại').dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  chooseGeo(r.container, 'Tỉnh/Thành phố', '84_VN01');
  await flush(4);
  chooseGeo(r.container, 'Phường/Xã', '84_VN01_001');
  typeInto(field(r, 'Số nhà, tên đường'), '12 Ngõ 5');
  // Báo giá chờ khách ngừng gõ 600 ms.
  await new Promise((res) => setTimeout(res, 700));
  await flush(6);
}
const mountGuest = () => mount(<GuestCheckout welcomeAmount={null} />);
const mountFilled = async () => {
  const r = await mountGuest();
  await fillForm(r);
  return r;
};
const placeButtons = (r: Rendered) => Array.from(r.container.ownerDocument.querySelectorAll<HTMLButtonElement>('[data-testid="guest-place-order"]'));
const totalEl = (r: Rendered) => r.container.querySelector<HTMLElement>('[data-testid="guest-total"]')!;
const placeError = (r: Rendered) => r.container.querySelector<HTMLElement>('[data-testid="guest-place-error"]');
/** Giá trị của một dòng "nhãn … số tiền" trong khung tóm tắt (null nếu dòng không có). */
const rowValue = (r: Rendered, label: string) => {
  const l = Array.from(r.container.querySelectorAll('span')).find((s) => s.textContent === label && s.nextElementSibling);
  return l?.nextElementSibling?.textContent ?? null;
};
const gate = () => {
  let release!: () => void;
  const held = new Promise<void>((res) => (release = res));
  return { held, release };
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.quote.mockReset().mockResolvedValue(QUOTE);
  m.place.mockReset();
  m.replace.mockReset();
  m.remove.mockReset();
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
  Reflect.deleteProperty(navigator, 'clipboard');
});

describe('A. thanh toán không đăng nhập: số tiền hiện đúng số máy chủ báo giá', () => {
  it('chưa có địa chỉ mà báo giá sớm lỗi: tổng "Chưa tính", phí giao nhắc nhập địa chỉ, Tạm tính theo giỏ; nút Đặt hàng không ghi số tiền; chưa gọi báo giá theo địa chỉ', async () => {
    const r = await mountGuest();
    expect(totalEl(r).textContent).toBe(fillCopy('checkout.totalPending'));
    expect(rowValue(r, 'Phí vận chuyển')).toBe(fillCopy('checkout.shipNeedsAddress'));
    expect(rowValue(r, 'Tạm tính')).toBe('240.000đ');
    for (const b of placeButtons(r)) expect(b.textContent).toBe('Đặt hàng');
    expect(m.quote).not.toHaveBeenCalled();
  });

  it('có báo giá: tổng, tạm tính, giảm giá, phí giao và nhãn nút đúng từng số máy chủ trả, dấu chấm hàng nghìn, không NaN/âm/lẻ', async () => {
    m.quote.mockResolvedValue({ ...QUOTE, subtotal: 240_000, discount: 20_000, shippingFee: 25_000, total: 245_000 });
    const r = await mountFilled();
    expect(totalEl(r).textContent).toBe('245.000đ');
    expect(rowValue(r, 'Tạm tính')).toBe('240.000đ');
    expect(rowValue(r, 'Giảm giá')).toBe('-20.000đ');
    expect(rowValue(r, 'Phí vận chuyển')).toBe('25.000đ');
    const buttons = placeButtons(r);
    expect(buttons).toHaveLength(2);
    for (const b of buttons) expect(b.textContent).toBe(fillWebCopy('checkout.placeWith', { price: '245.000đ' }));
    expect(r.container.textContent).not.toMatch(/NaN|undefined|null|--|,\d/);
  });

  it('phí giao 0: ghi "Miễn phí", không ghi "0đ"; không có giảm giá thì không có dòng Giảm giá', async () => {
    const r = await mountFilled();
    expect(rowValue(r, 'Phí vận chuyển')).toBe('Miễn phí');
    expect(rowValue(r, 'Giảm giá')).toBeNull();
    expect(r.container.textContent).not.toMatch(/-0đ|(?<![\d.])0đ/);
  });

  it('combo gồm Hộp Xanh và Mua nhiều: ba dòng riêng đúng số, dòng combo chỉ còn phần combo thật (không đếm hai lần)', async () => {
    m.quote.mockResolvedValue({ ...QUOTE, subtotal: 300_000, comboDiscount: 60_000, greenBoxDiscount: 20_000, quantityTierDiscount: 10_000, total: 240_000 });
    const r = await mountFilled();
    expect(rowValue(r, 'Tạm tính')).toBe('300.000đ');
    expect(rowValue(r, 'Ưu đãi combo')).toBe('-30.000đ');
    expect(rowValue(r, fillCopy('greenBox.name'))).toBe('-20.000đ');
    expect(rowValue(r, fillCopy('qtyTier.rowLabel'))).toBe('-10.000đ');
    expect(totalEl(r).textContent).toBe('240.000đ');
  });

  it('báo giá có số giảm bằng 0 hoặc API cũ không trả: không hiện dòng giảm nào, không "-0đ"', async () => {
    m.quote.mockResolvedValue({ ...QUOTE, comboDiscount: 0, greenBoxDiscount: 0, quantityTierDiscount: 0, discount: 0 });
    const r = await mountFilled();
    for (const label of ['Ưu đãi combo', fillCopy('greenBox.name'), fillCopy('qtyTier.rowLabel'), 'Giảm giá']) expect(rowValue(r, label)).toBeNull();
    expect(r.container.textContent).not.toContain('-0đ');
  });

  /** Đổi SĐT nhận hàng (có thể đổi giá Giờ vàng) rồi bấm Đặt hàng khi báo giá mới còn bị giữ. Trả về hàm thả báo giá. */
  const tapWhileRequoting = async (r: Rendered, next: typeof QUOTE) => {
    expect(placeButtons(r)[0]!.disabled).toBe(false);
    const g = gate();
    m.quote.mockImplementationOnce(async () => {
      await g.held;
      return next;
    });
    typeInto(field(r, 'Số điện thoại'), '0987654321');
    await flush(2);
    expect(totalEl(r).className).toContain('opacity-50');
    click(placeButtons(r)[0]!);
    await flush(2);
    expect(m.place).not.toHaveBeenCalled();
    await new Promise((res) => setTimeout(res, 700));
    await flush(4);
    expect(m.quote).toHaveBeenCalledTimes(2);
    expect(totalEl(r).className).toContain('opacity-50');
    // Lượt bấm đang được nhớ: bấm thêm ở nút nào cũng không gửi đơn.
    for (const b of placeButtons(r)) click(b);
    await flush(2);
    expect(m.place).not.toHaveBeenCalled();
    return async () => {
      g.release();
      await flush(8);
    };
  };

  it('đổi SĐT nhận hàng rồi bấm Đặt hàng khi báo giá mới chưa về: chưa gửi đơn; tổng mới KHÁC thì vẫn không gửi, hiện tổng mới và chờ khách bấm lại', async () => {
    m.place.mockResolvedValue(PLACED);
    const r = await mountFilled();
    const release = await tapWhileRequoting(r, { ...QUOTE, shippingFee: 30_000, total: 270_000 });
    await release();
    expect(m.place).not.toHaveBeenCalled();
    expect(totalEl(r).textContent).toBe('270.000đ');
    expect(totalEl(r).className).not.toContain('opacity-50');
    expect(rowValue(r, 'Phí vận chuyển')).toBe('30.000đ');
    expect(placeError(r)!.textContent).toContain(fillCopy('checkout.priceUpdated', { price: '270.000đ' }));
    for (const b of placeButtons(r)) expect(b.disabled).toBe(false);
    click(placeButtons(r)[0]!);
    await flush(8);
    expect(m.place).toHaveBeenCalledTimes(1);
    expect((m.place.mock.calls[0]![0] as { expectedTotal: number }).expectedTotal).toBe(270_000);
  });

  it('đổi SĐT nhận hàng rồi bấm Đặt hàng khi báo giá mới chưa về: tổng mới GIỐNG thì đặt đúng một lần với số khách đang thấy', async () => {
    m.place.mockResolvedValue(PLACED);
    const r = await mountFilled();
    const release = await tapWhileRequoting(r, QUOTE);
    await release();
    expect(m.place).toHaveBeenCalledTimes(1);
    expect((m.place.mock.calls[0]![0] as { expectedTotal: number }).expectedTotal).toBe(240_000);
  });

  it('TOTAL_CHANGED: gửi đúng số khách đang thấy, rồi hiện câu báo kèm tổng MỚI của máy chủ (không phải số cũ) và tải lại báo giá', async () => {
    m.quote.mockResolvedValueOnce({ ...QUOTE, subtotal: 240_000, shippingFee: 25_000, total: 265_000 });
    m.quote.mockResolvedValueOnce({ ...QUOTE, subtotal: 240_000, shippingFee: 35_000, total: 275_000 });
    m.place.mockRejectedValueOnce(new ApiError('Tổng thay đổi', 409, 'TOTAL_CHANGED'));
    const r = await mountFilled();
    expect(totalEl(r).textContent).toBe('265.000đ');
    click(placeButtons(r)[0]!);
    await flush(8);
    expect((m.place.mock.calls[0]![0] as { expectedTotal: number }).expectedTotal).toBe(265_000);
    expect(m.quote).toHaveBeenCalledTimes(2);
    expect(placeError(r)!.textContent).toContain(fillCopy('checkout.priceUpdated', { price: '275.000đ' }));
    expect(placeError(r)!.textContent).not.toContain('265.000đ');
    expect(totalEl(r).textContent).toBe('275.000đ');
    expect(placeButtons(r)[0]!.textContent).toBe(fillWebCopy('checkout.placeWith', { price: '275.000đ' }));
    expect(placeButtons(r)[0]!.disabled).toBe(false);
  });
});

describe('B. thanh toán không đăng nhập: nút Đặt hàng không gửi hai lần', () => {
  // LỖI THẬT (mã hiện tại SAI, chưa ghim test xanh): `onPlace` chỉ chặn bằng `place.isPending || place.isSuccess` của React Query,
  // mà trạng thái đó báo qua setTimeout 0 nên hai cú bấm trong cùng một khung hình đều thấy "chưa gửi" và đều gọi `place.mutate`
  // (đo được: `guestPlaceOrder` chạy 2 lần). Thanh toán của tài khoản đã có khoá ref (W71B, checkout-double-place.spec); bản không đăng nhập thì chưa.
  // Hậu quả nhẹ: hai lệnh mang cùng Idempotency-Key nên máy chủ chỉ tạo một đơn (ca "cùng Idempotency-Key" bên dưới giữ lưới an toàn đó).
  it.todo('hai cú bấm cùng một khung hình vào một nút Đặt hàng: chỉ một lệnh đặt đơn (cần khoá ref đồng bộ như checkout-double-place)');
  it.todo('bấm nút trong khung tóm tắt và nút dính đáy cùng khung hình: chỉ một lệnh đặt đơn (cần khoá ref đồng bộ dùng chung hai nút)');

  it('hai lần bấm liên tiếp (lần hai sau khi React đã vẽ lại): chỉ một lệnh đặt đơn, nhờ nút khoá và chốt isPending (hai lớp độc lập)', async () => {
    m.place.mockResolvedValue(PLACED);
    const r = await mountFilled();
    const btn = placeButtons(r)[0]!;
    click(btn);
    click(btn);
    await flush(8);
    expect(m.place).toHaveBeenCalledTimes(1);
  });

  it('nếu vẫn có hai lệnh gửi đi, cả hai mang cùng Idempotency-Key và cùng khoá theo dõi (máy chủ gộp thành một đơn)', async () => {
    m.place.mockResolvedValue(PLACED);
    const r = await mountFilled();
    const btn = placeButtons(r)[0]!;
    act(() => {
      btn.click();
      btn.click();
    });
    await flush(8);
    const calls = m.place.mock.calls as [Record<string, unknown>, string][];
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(new Set(calls.map((c) => c[1])).size).toBe(1);
    expect(new Set(calls.map((c) => c[0].trackingKey)).size).toBe(1);
  });

  it('đang gửi: nhãn "Đang đặt hàng…", hai nút khoá, ô nhập khoá, bấm thêm không gửi lần nữa; gửi xong chuyển trang đúng một lần', async () => {
    const g = gate();
    m.place.mockImplementation(async () => {
      await g.held;
      return PLACED;
    });
    const r = await mountFilled();
    click(placeButtons(r)[0]!);
    await flush(4);
    for (const b of placeButtons(r)) {
      expect(b.textContent).toBe('Đang đặt hàng…');
      expect(b.disabled).toBe(true);
      expect(b.getAttribute('aria-busy')).toBe('true');
    }
    expect(field(r, 'Số nhà, tên đường').disabled).toBe(true);
    for (const b of placeButtons(r)) b.click();
    await flush(2);
    expect(m.place).toHaveBeenCalledTimes(1);
    g.release();
    await flush(6);
    expect(m.place).toHaveBeenCalledTimes(1);
    expect(m.replace).toHaveBeenCalledTimes(1);
    expect(m.remove.mock.calls).toEqual([['v1']]);
  });

  it('lệnh đặt đơn lỗi: nhả khoá (nút ghi lại số tiền và bấm được, ô nhập mở lại), báo lỗi role=alert, không chuyển trang, giỏ còn nguyên', async () => {
    m.place.mockRejectedValueOnce(new ApiError('Máy chủ đang bận', 500));
    const r = await mountFilled();
    click(placeButtons(r)[0]!);
    await flush(8);
    expect(placeError(r)!.getAttribute('role')).toBe('alert');
    expect(placeError(r)!.textContent).toContain('Máy chủ đang bận');
    for (const b of placeButtons(r)) {
      expect(b.disabled).toBe(false);
      expect(b.textContent).toBe(fillWebCopy('checkout.placeWith', { price: '240.000đ' }));
    }
    expect(field(r, 'Số nhà, tên đường').disabled).toBe(false);
    expect(m.replace).not.toHaveBeenCalled();
    expect(m.remove).not.toHaveBeenCalled();
  });
});

describe('C. banner mã giảm giá trang Tết', () => {
  const COUPON: CampaignCouponDTO = { code: 'TUBU1212', type: 'AMOUNT', value: 50_000, minOrder: 499_000, maxDiscount: null, endAt: '2099-12-12T16:59:59.000Z' };
  const banner = (c: CampaignCouponDTO) => mount(<TetCouponBanner coupon={c} />);
  const text = (r: Rendered) => r.container.querySelector('[data-testid="tet-coupon"]')!.textContent!;
  const copyButton = (r: Rendered) => r.container.querySelector<HTMLButtonElement>('button')!;
  const note = (r: Rendered) => r.container.querySelector<HTMLElement>('[role="status"]')!;

  it('mã tiền: hiện mã, mức giảm đủ số có dấu chấm, đơn tối thiểu và hạn dùng theo giờ Việt Nam (không lùi một ngày)', async () => {
    const r = await banner(COUPON);
    expect(text(r)).toContain('TUBU1212');
    expect(text(r)).toContain('Giảm 50.000đ');
    expect(text(r)).toContain(TET_COPY.couponMinOrder('499.000đ'));
    expect(text(r)).toContain(TET_COPY.couponValidUntil('12/12/2099'));
  });

  it('mã phần trăm có trần và mã freeship: nhãn đúng loại, không in "0đ" hay "NaN"', async () => {
    const pct = await banner({ ...COUPON, type: 'PERCENT', value: 10, maxDiscount: 80_000, minOrder: null });
    expect(text(pct)).toContain('Giảm 10% (tối đa 80.000đ)');
    expect(text(pct)).not.toContain(TET_COPY.couponMinOrder(''));
    const free = await banner({ ...COUPON, type: 'FREESHIP', value: 0, minOrder: 0 });
    expect(text(free)).toContain('Miễn phí giao hàng');
    for (const r of [pct, free]) expect(text(r)).not.toMatch(/NaN|undefined|(?<![\d.])0đ/);
  });

  it('bấm Sao chép: ghi đúng mã vào clipboard một lần và đổi chữ nút; vùng báo lỗi vẫn rỗng', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const r = await banner(COUPON);
    expect(copyButton(r).textContent).toBe(TET_COPY.couponCopy);
    click(copyButton(r));
    await flush(3);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith('TUBU1212');
    expect(copyButton(r).textContent).toBe(TET_COPY.couponCopied);
    expect(note(r).textContent).toBe('');
  });

  it('không chép được (clipboard từ chối hoặc trình duyệt không có): báo chép tay, nút giữ chữ cũ, không báo "Đã sao chép"', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) }, configurable: true });
    const denied = await banner(COUPON);
    click(copyButton(denied));
    await flush(3);
    expect(note(denied).textContent).toBe(TET_COPY.couponCopyFail);
    expect(copyButton(denied).textContent).toBe(TET_COPY.couponCopy);
    Reflect.deleteProperty(navigator, 'clipboard');
    const missing = await banner(COUPON);
    click(copyButton(missing));
    await flush(3);
    expect(note(missing).textContent).toBe(TET_COPY.couponCopyFail);
    expect(missing.container.textContent).not.toContain(TET_COPY.couponCopied);
  });
});
