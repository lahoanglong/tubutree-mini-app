// @vitest-environment jsdom
import { act } from 'react';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseGeo, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

/**
 * Khách chung một mạng (quán cà phê, công ty, 4G) chung trần 30 lượt báo giá có địa chỉ mỗi phút. Một khách điền biểu mẫu chỉ được tốn lượt khi thứ
 * quyết định giá đổi (món, SĐT, nơi giao), và gặp 429 thì tự hỏi lại đúng lúc máy chủ cho phép.
 */

const m = vi.hoisted(() => ({ quote: vi.fn(), early: vi.fn(), place: vi.fn() }));
vi.mock('@/lib/meta-track', () => ({ trackMeta: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }],
  getCommunes: async () => [{ code: '84_VN79_001', name: 'Bến Nghé' }, { code: '84_VN79_002', name: 'Bến Thành' }],
}));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: [], now: 0 }) }));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({ useGuestCartLines: () => [{ variationId: 'v1', slug: 'cdl-rau', quantity: 1, addedAt: 1 }] }));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/guest-cart/view', () => ({
  guestCartView: () => ({
    rows: [{ variationId: 'v1', slug: 'cdl-rau', quantity: 1, sku: 'S1', state: 'ok', productName: 'Rau cải', variationName: 'Bó', thumbnail: null, unitPrice: 23_000, compareAt: null, isFlash: false, total: 23_000, stock: 9, maxQty: 9, tubu: false, blockedText: null }],
    subtotal: 23_000, tubuSubtotal: 0, hasMerchant: true, settled: true,
  }),
}));
vi.mock('@/lib/guest-checkout/min-fill', () => ({ waitMinFill: async () => undefined }));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestQuote: (...a: unknown[]) => m.quote(...a),
  guestEarlyQuote: (...a: unknown[]) => m.early(...a),
  guestPlaceOrder: (...a: unknown[]) => m.place(...a),
}));

import { ApiError } from '@/lib/client-api';
import { GuestCheckout } from './guest-checkout';

beforeAll(async () => {
  await import('@/components/address-location-sheet');
});

const QUOTE = {
  flashNotice: false, blockedPaymentMethods: {}, codMax: 500_000, subtotal: 23_000, discount: 0, comboDiscount: 0, shippingFee: 30_000, total: 53_000,
  items: [{ id: 'i1', variationId: 'v1', productName: 'Rau cải', variationName: 'Bó', slug: 'cdl-rau', thumbnail: null, unitPrice: 23_000, quantity: 1, total: 23_000 }],
};
const FAILED = 'Chưa tính được tổng tiền. Bấm Thử lại.';
const throttled = (retryAfterMs: number) => Object.assign(new ApiError('ThrottlerException: Too Many Requests', 429), { retryAfterMs });
let mounted: Rendered[] = [];
const wait = async (ms: number) => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
  await flush(4);
};
/** Quá nhịp chờ 600 ms: khách ngừng tay giữa hai lần gõ. */
const pause = () => wait(700);
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
const mount = async (qc = newClient()) => {
  const r = render(<GuestCheckout welcomeAmount={null} />, qc);
  mounted.push(r);
  await flush(4);
  await wait(50);
  return r;
};
const place = () => document.querySelector<HTMLButtonElement>('[data-testid="guest-place-order"]')!;
const field = (c: HTMLElement, label: string) =>
  document.getElementById(Array.from(c.querySelectorAll('label')).find((x) => x.textContent?.trim() === label)!.htmlFor) as HTMLInputElement;
const retryButton = (c: HTMLElement) => Array.from(c.querySelectorAll('button')).find((b) => b.textContent === 'Thử lại');
const fillAll = async (c: HTMLElement, name = 'An') => {
  typeInto(field(c, 'Họ tên người nhận'), name);
  typeInto(field(c, 'Số điện thoại'), '0901234567');
  chooseGeo(c, 'Tỉnh/Thành phố', '84_VN79');
  await flush(4);
  chooseGeo(c, 'Phường/Xã', '84_VN79_001');
  typeInto(field(c, 'Số nhà, tên đường'), '1 Lê Lợi');
  await pause();
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.early.mockReset().mockResolvedValue({ subtotal: 23_000, comboDiscount: 0, shippingFee: null, total: null, shipTo: null, shippingEstimate: 30_000, totalEstimate: 53_000, blockedPaymentMethods: {} });
  m.quote.mockReset().mockResolvedValue(QUOTE);
  m.place.mockReset().mockResolvedValue({ code: 'TB1', status: 'CONFIRMED', paymentMethod: 'COD', total: 53_000, codes: ['TB1'], keyAccepted: true });
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
  vi.restoreAllMocks();
});

describe('GuestCheckout: khách chung mạng', () => {
  it('gõ số nhà ngắt quãng rồi sửa tên: chỉ một lượt báo giá, đơn gửi tên và số nhà cuối cùng', async () => {
    const { container: c } = await mount();
    await fillAll(c);
    for (const s of ['1 Lê Lợi, hẻm', '1 Lê Lợi, hẻm 2', '1 Lê Lợi, hẻm 2/3']) {
      typeInto(field(c, 'Số nhà, tên đường'), s);
      await pause();
    }
    typeInto(field(c, 'Họ tên người nhận'), 'An Trần');
    await pause();
    expect(m.quote).toHaveBeenCalledTimes(1);
    click(place());
    await flush(4);
    expect(m.place.mock.calls[0]![0]).toMatchObject({ expectedTotal: 53_000, address: { recipient: 'An Trần', street: '1 Lê Lợi, hẻm 2/3' } });
  });

  it('đổi SĐT hay phường (có thể đổi giá): vẫn báo giá lại với đúng nội dung mới', async () => {
    const { container: c } = await mount();
    await fillAll(c);
    typeInto(field(c, 'Số điện thoại'), '0901234568');
    await pause();
    chooseGeo(c, 'Phường/Xã', '84_VN79_002');
    await pause();
    expect(m.quote).toHaveBeenCalledTimes(3);
    expect(m.quote).toHaveBeenLastCalledWith({
      lines: [{ variationId: 'v1', quantity: 1 }],
      address: expect.objectContaining({ phone: '0901234568', wardCode: '84_VN79_002', recipient: 'An', street: '1 Lê Lợi' }),
    });
  });

  it('máy chủ từ chối chữ trong ô tên: sửa tên thì báo giá lại', async () => {
    m.quote.mockImplementation(async (b: { address: { recipient: string } }) => {
      if (b.address.recipient.includes('<')) throw new ApiError('Tên người nhận và địa chỉ không được chứa ký tự < hoặc >.', 400);
      return QUOTE;
    });
    const { container: c } = await mount();
    await fillAll(c, 'An <');
    expect(c.textContent).toContain('không được chứa ký tự');
    typeInto(field(c, 'Họ tên người nhận'), 'An');
    await pause();
    expect(c.textContent).not.toContain('không được chứa ký tự');
    expect(place().disabled).toBe(false);
  });

  it('429 lúc chưa có báo giá: nói rõ kèm nút Thử lại, tự hỏi lại đúng lúc máy chủ báo rồi đặt được', async () => {
    m.quote.mockRejectedValueOnce(throttled(1_500));
    const { container: c } = await mount();
    await fillAll(c);
    expect(m.quote).toHaveBeenCalledTimes(1);
    expect(place().disabled).toBe(true);
    expect(document.body.textContent).toContain(FAILED);
    expect(retryButton(c)).toBeDefined();
    await wait(700);
    expect(m.quote).toHaveBeenCalledTimes(1);
    await wait(1_000);
    expect(m.quote).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).not.toContain(FAILED);
    expect(place().disabled).toBe(false);
  });

  it('đang chờ hỏi lại mà khách bấm Thử lại: hỏi ngay', async () => {
    m.quote.mockRejectedValueOnce(throttled(60_000));
    const { container: c } = await mount();
    await fillAll(c);
    click(retryButton(c)!);
    await wait(50);
    expect(m.quote).toHaveBeenCalledTimes(2);
    expect(place().disabled).toBe(false);
  });

  it('quay lại trang, báo giá cũ hơn 30 giây và máy chủ trả 429: giữ báo giá cũ, nút vẫn đặt được', async () => {
    const qc = newClient();
    const { container: c } = await mount(qc);
    await fillAll(c);
    mounted.pop()!.unmount();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + 60_000);
    m.quote.mockRejectedValue(throttled(60_000));
    const again = await mount(qc);
    await pause();
    expect(m.quote).toHaveBeenCalledTimes(2);
    expect(place().disabled).toBe(false);
    expect(place().textContent).toBe('Đặt hàng · 53.000đ');
    expect(again.container.textContent).not.toContain(FAILED);
  });

  it('báo giá cũ quá 5 phút mà vẫn 429: không đặt theo số cũ, nói rõ', async () => {
    const qc = newClient();
    const { container: c } = await mount(qc);
    await fillAll(c);
    mounted.pop()!.unmount();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + 301_000);
    m.quote.mockRejectedValue(throttled(60_000));
    await mount(qc);
    await pause();
    expect(place().disabled).toBe(true);
    expect(document.body.textContent).toContain(FAILED);
  });

  it('máy chủ vừa báo tổng đã đổi rồi trả 429: không cho đặt lại theo số đã bị từ chối', async () => {
    const { container: c } = await mount();
    await fillAll(c);
    m.place.mockRejectedValueOnce(new ApiError('Tổng tiền đơn vừa thay đổi', 400, 'TOTAL_CHANGED'));
    m.quote.mockRejectedValue(throttled(60_000));
    click(place());
    await flush(8);
    expect(m.quote).toHaveBeenCalledTimes(2);
    expect(place().disabled).toBe(true);
    expect(document.body.textContent).toContain(FAILED);
    expect(c.querySelector('[data-testid="guest-place-error"]')).toBeNull();
  });

  it('tổng của phường này bị từ chối, đổi về phường vừa báo giá trước đó: nút vẫn đặt được', async () => {
    const { container: c } = await mount();
    await fillAll(c);
    chooseGeo(c, 'Phường/Xã', '84_VN79_002');
    await pause();
    m.place.mockRejectedValueOnce(new ApiError('Tổng tiền đơn vừa thay đổi', 400, 'TOTAL_CHANGED'));
    click(place());
    await flush(8);
    chooseGeo(c, 'Phường/Xã', '84_VN79_001');
    await pause();
    expect(place().disabled).toBe(false);
  });

  it('đang chờ hết giờ chặn mà rớt mạng: vẫn nói rõ kèm nút Thử lại, có mạng thì tự hỏi tiếp', async () => {
    m.quote.mockRejectedValueOnce(throttled(1_000));
    const { container: c } = await mount();
    await fillAll(c);
    try {
      act(() => onlineManager.setOnline(false));
      await wait(1_200);
      expect(m.quote).toHaveBeenCalledTimes(1);
      expect(document.body.textContent).toContain(FAILED);
      expect(retryButton(c)).toBeDefined();
    } finally {
      act(() => onlineManager.setOnline(true));
    }
    await wait(50);
    expect(place().disabled).toBe(false);
  });

  it('hỏi lại đúng lúc khách vừa xoá ô số nhà: không gửi tên hay số nhà rỗng', async () => {
    m.quote.mockRejectedValueOnce(throttled(1_000));
    const { container: c } = await mount();
    await fillAll(c);
    await wait(700);
    typeInto(field(c, 'Số nhà, tên đường'), '');
    await wait(500);
    for (const [body] of m.quote.mock.calls as [{ address: { recipient: string; street: string } }][]) {
      expect(body.address).toMatchObject({ recipient: 'An', street: '1 Lê Lợi' });
    }
    expect(m.quote).toHaveBeenCalledTimes(2);
  });
});

describe('GuestCheckout: bấm Đặt hàng lúc đang tính lại tiền', () => {
  /** Đủ biểu mẫu, đã có tổng 53.000đ, rồi đổi phường và bấm Đặt hàng ngay: báo giá mới bị giữ tới khi gọi `reply` hoặc `fail`. */
  const requote = async () => {
    const { container: c } = await mount();
    await fillAll(c);
    let settle!: { ok: (q: unknown) => void; no: (e: unknown) => void };
    m.quote.mockImplementation(() => new Promise((ok, no) => (settle = { ok, no })));
    chooseGeo(c, 'Phường/Xã', '84_VN79_002');
    await flush(2);
    click(place());
    await flush(2);
    const after = async (run: () => void) => {
      run();
      await wait(50);
    };
    return { c, reply: (q: unknown) => after(() => settle.ok(q)), fail: (e: unknown) => after(() => settle.no(e)) };
  };

  it('báo đang đặt ngay; tổng không đổi thì tự đặt đúng một đơn', async () => {
    const t = await requote();
    expect(place().textContent).toBe('Đang đặt hàng…');
    expect(place().getAttribute('aria-busy')).toBe('true');
    await pause();
    expect(m.place).not.toHaveBeenCalled();
    await t.reply(QUOTE);
    expect(m.place).toHaveBeenCalledTimes(1);
    expect(m.place.mock.calls[0]![0]).toMatchObject({ expectedTotal: 53_000, address: { wardCode: '84_VN79_002' } });
  });

  it('tổng đổi: không tự đặt, nói tổng mới và nút mở lại', async () => {
    const t = await requote();
    await pause();
    await t.reply({ ...QUOTE, shippingFee: 40_000, total: 63_000 });
    expect(m.place).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Đã cập nhật giá. Tổng mới 63.000đ.');
    expect(place().textContent).toBe('Đặt hàng · 63.000đ');
    expect(place().disabled).toBe(false);
    click(place());
    await flush(4);
    expect(m.place).toHaveBeenCalledTimes(1);
  });

  const giftOf = (id: string, productName: string) => ({
    base: 23_000, minOrder: 10_000, nextMinOrder: null, shortfall: 0, selectedVariationId: id, declined: false,
    options: [{ variationId: id, productName, variationName: '', slug: 'qua', thumbnail: null, minOrder: 10_000, unlocked: true }],
  });
  const alertText = () => document.querySelector('[data-testid="guest-place-error"]')?.textContent ?? '';

  it('báo giá mới kèm quà 0đ khách chưa thấy: không tự đặt, nói tên quà; bấm lại thì đặt', async () => {
    const t = await requote();
    await pause();
    await t.reply({ ...QUOTE, giftTrial: giftOf('g1', 'Xà phòng bồ hòn') });
    expect(m.place).not.toHaveBeenCalled();
    expect(alertText()).toContain('Quà 0đ: Xà phòng bồ hòn');
    click(place());
    await flush(4);
    expect(m.place).toHaveBeenCalledTimes(1);
  });

  it('báo giá mới khoá COD, tổng không đổi: không tự đặt bằng cách trả khác, nói lý do', async () => {
    const t = await requote();
    await pause();
    await t.reply({ ...QUOTE, blockedPaymentMethods: { COD: 'Đơn này chưa trả tiền mặt được.' } });
    expect(m.place).not.toHaveBeenCalled();
    expect(alertText()).toContain('Đơn này chưa trả tiền mặt được.');
  });

  it('chưa từng có tổng nào trên màn: nút còn tắt, không báo đang đặt rồi thôi', async () => {
    m.early.mockImplementation(() => new Promise(() => {}));
    let reply!: (q: unknown) => void;
    m.quote.mockImplementation(() => new Promise((ok) => (reply = ok)));
    const { container: c } = await mount();
    await fillAll(c);
    expect(place().disabled).toBe(true);
    click(place());
    await flush(2);
    expect(place().textContent).toBe('Đặt hàng');
    reply(QUOTE);
    await wait(50);
    expect(place().disabled).toBe(false);
    expect(m.place).not.toHaveBeenCalled();
  });

  it('lượt hỏi lại của báo giá cũ bị lỗi: không tự đặt theo số cũ', async () => {
    const { container: c } = await mount();
    await fillAll(c);
    chooseGeo(c, 'Phường/Xã', '84_VN79_002');
    await pause();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + 60_000);
    let fail!: (e: unknown) => void;
    m.quote.mockImplementation(() => new Promise((_ok, no) => (fail = no)));
    chooseGeo(c, 'Phường/Xã', '84_VN79_001');
    await pause();
    click(place());
    await flush(2);
    expect(place().textContent).toBe('Đang đặt hàng…');
    fail(new ApiError('Lỗi máy chủ', 500));
    await wait(50);
    expect(m.place).not.toHaveBeenCalled();
  });

  it('lần đặt trước lỗi: lời lỗi cũ không đứng cạnh "Đang đặt hàng…"', async () => {
    const { container: c } = await mount();
    await fillAll(c);
    m.place.mockRejectedValueOnce(new ApiError('Chưa đặt được đơn', 400));
    click(place());
    await flush(8);
    expect(alertText()).toContain('Chưa đặt được đơn');
    m.quote.mockImplementation(() => new Promise(() => {}));
    chooseGeo(c, 'Phường/Xã', '84_VN79_002');
    await flush(2);
    click(place());
    await flush(2);
    expect(place().textContent).toBe('Đang đặt hàng…');
    expect(alertText()).toBe('');
  });

  it('khách sửa ô khác trong lúc chờ: bỏ lượt bấm cũ, không tự đặt', async () => {
    const t = await requote();
    typeInto(field(t.c, 'Số nhà, tên đường'), '1 Lê Lợi, hẻm 2');
    await pause();
    await t.reply(QUOTE);
    expect(m.place).not.toHaveBeenCalled();
    expect(place().textContent).toBe('Đặt hàng · 53.000đ');
    expect(place().disabled).toBe(false);
  });

  it('báo giá lỗi: bỏ lượt bấm, hiện lý do kèm Thử lại; thử lại xong không tự đặt', async () => {
    const t = await requote();
    await pause();
    await t.fail(new ApiError('Lỗi máy chủ', 400));
    expect(document.body.textContent).toContain(FAILED);
    m.quote.mockReset().mockResolvedValue(QUOTE);
    click(retryButton(t.c)!);
    await wait(50);
    expect(place().disabled).toBe(false);
    expect(m.place).not.toHaveBeenCalled();
  });
});
