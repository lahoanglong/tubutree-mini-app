// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { PromoRoiDTO } from '@tubutree/shared-types';
import { deltaText, parseMargin, PromoRoiBoard, rangeText, signedVnd } from './promo-roi-board';
import { flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import { unlabeledFields, unnamedControls } from '@/test-utils/a11y';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const shop = (orders: number, revenue: number, over: number, rate: number | null) => ({
  orders,
  revenue,
  ordersOver: over,
  overRatePct: rate,
  discounts: { coupon: 20_000, combo: 0, tier: 0, points: 0 },
  freeship: 38_000,
  freeshipOrders: 2,
});

const DATA: PromoRoiDTO = {
  generatedAt: '2026-12-24T03:05:00.000Z',
  events: [
    { id: 'evnoel000001', title: 'Noel 2026', startsAt: '2026-12-21T17:00:00.000Z', endsAt: '2026-12-27T17:00:00.000Z', isActive: true },
    { id: 'evtet0000001', title: 'Tết 2027', startsAt: '2027-01-30T17:00:00.000Z', endsAt: '2027-02-10T17:00:00.000Z', isActive: false },
  ],
  window: { from: '2026-12-21T17:00:00.000Z', to: '2026-12-24T03:05:00.000Z', prevFrom: '2026-12-19T06:55:00.000Z', prevTo: '2026-12-21T17:00:00.000Z', days: 3 },
  assumptions: { shipFeeVnd: 19_000, vndPerPoint: 1, shopFreeThresholdVnd: 299_000, marginPct: null },
  wheel: {
    eventId: 'evnoel000001',
    title: 'Noel 2026',
    freeshipThresholdVnd: 199_000,
    players: 120,
    buyers: 30,
    buyersOver: 18,
    overRatePct: 60,
    overRatePrevPct: 35,
    orders: 34,
    ordersOver: 20,
    giftOrders: 12,
    giftOrdersOver: 9,
    revenue: 6_500_000,
    revenuePrev: 3_000_000,
    baselineGrowth: 1.2,
    incrementalRevenue: 2_900_000,
    reliable: true,
    cost: { gifts: 600_000, giftCount: 12, vouchers: 150_000, voucherOrders: 6, points: 50_000, freeship: 400_000, freeshipOrders: 21, total: 1_200_000 },
    revenuePerCost: 2.4,
    profit: null,
    perDay: [
      { dayKey: '2026-12-22', revenue: 2_000_000, cost: 300_000 },
      { dayKey: '2026-12-23', revenue: 4_500_000, cost: 900_000 },
    ],
  },
  shop: { thresholdVnd: 199_000, current: shop(80, 15_000_000, 40, 50), previous: shop(60, 10_000_000, 24, 40) },
};

const mount = async (body: unknown = DATA, status = 200) => {
  const api = mockFetch({ '/admin/analytics/promo-roi': { status, body } });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<PromoRoiBoard eventId="evnoel000001" />);
  mounted.push(r);
  await flush();
  return { container: r.container, calls: api.calls };
};

describe('định dạng', () => {
  it('biên lãi chỉ nhận số nguyên 0–90', () => {
    expect(parseMargin('30')).toBe(30);
    expect(parseMargin('')).toBeNull();
    expect(parseMargin('95')).toBeNull();
    expect(parseMargin('3a')).toBeNull();
  });
  it('tiền có dấu, chênh lệch kỳ trước, khoảng ngày giờ VN', () => {
    expect(signedVnd(-150_000)).toBe('−150.000đ');
    expect(signedVnd(2_000)).toBe('+2.000đ');
    expect(deltaText(50, 40, 'pct')).toBe('+10 điểm %');
    expect(deltaText(5, 5, 'n')).toBe('như kỳ trước');
    expect(deltaText(null, 5, 'n')).toBe('');
    expect(rangeText('2026-12-21T17:00:00.000Z', '2026-12-27T17:00:00.000Z')).toBe('22/12 – 27/12');
  });
});

describe('PromoRoiBoard', () => {
  it('bốn số chính, chi phí bốn phần, phễu khách quay, theo ngày, cả shop; ô nhập có nhãn', async () => {
    const { container } = await mount();
    const text = container.textContent ?? '';
    expect(text).toContain('1.200.000đ');
    expect(text).toContain('+2.900.000đ');
    expect(text).toContain('2,4đ');
    expect(text).toContain('Nhập biên lãi để xem lãi/lỗ');
    expect(text).toContain('Trước sự kiện: 35%');
    expect(text).toContain('Quà hiện vật · 12 món');
    expect(text).toContain('Miễn phí giao · 21 kiện');
    expect(text).toContain('9/12');
    expect(text).toContain('22/12 – 24/12 · 3 ngày');
    expect(container.querySelectorAll('section[aria-label="Theo ngày"] li')).toHaveLength(2);
    expect(text).toContain('+5.000.000đ');
    expect(unlabeledFields(container)).toEqual([]);
    expect(unnamedControls(container)).toEqual([]);
  });

  it('gọi đúng sự kiện của trang; nhập biên lãi: gọi lại kèm margin, nhớ giá trị', async () => {
    const { container, calls } = await mount();
    expect(calls.at(-1)!.url).toContain('eventId=evnoel000001');
    typeInto(container.querySelector('input[inputmode="numeric"]'), '30');
    await flush();
    expect(calls.at(-1)!.url).toContain('margin=30');
    expect(window.localStorage.getItem('tubu.admin.promoRoi.margin')).toBe('30');
  });

  it('chưa đủ dữ liệu so sánh: không hiện số tăng thêm, không mời nhập biên lãi', async () => {
    const { container } = await mount({ ...DATA, wheel: { ...DATA.wheel!, reliable: false, revenuePerCost: null } });
    const text = container.textContent ?? '';
    expect(text).toContain('Chưa đủ dữ liệu so sánh');
    expect(text).not.toContain('+2.900.000đ');
    expect(text).not.toContain('Nhập biên lãi để xem lãi/lỗ');
  });

  it('biên lãi có: hiện lãi/lỗ thay cho "mỗi 1đ chi"', async () => {
    const { container } = await mount({ ...DATA, assumptions: { ...DATA.assumptions, marginPct: 30 }, wheel: { ...DATA.wheel!, profit: -330_000 } });
    typeInto(container.querySelector('input[inputmode="numeric"]'), '30');
    await flush();
    expect(container.textContent).toContain('Lãi/lỗ ước tính');
    expect(container.textContent).toContain('−330.000đ');
  });

  it.each([
    ['máy chủ trả số của sự kiện khác', { ...DATA, wheel: { ...DATA.wheel!, eventId: 'evtet0000001' } }],
    ['máy chủ không thấy sự kiện nào', { ...DATA, events: [], window: null, wheel: null, shop: null }],
  ])('%s: báo lỗi, không hiện số dưới tên sự kiện đang chọn', async (_, body) => {
    const { container } = await mount(body);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Chưa tải được số liệu của sự kiện này.');
    expect(container.textContent).not.toContain('1.200.000đ');
  });

  it('API lỗi: báo lỗi có nút Thử lại', async () => {
    const { container } = await mount({ message: 'x' }, 500);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Thử lại');
  });
});
