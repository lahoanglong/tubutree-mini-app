import { buildWheel, incremental, parseMarginPct, promoRoiSpan, shopPeriod, type OrderGroupRow, type PromoRoiRaw } from './promo-roi-math';

const D = 86_400_000;
// 22/12/2026 00:00 giờ VN
const START = new Date('2026-12-21T17:00:00Z');

const event = (over: Partial<{ startsAt: Date; endsAt: Date; giftClaimExpireDays: number }> = {}) => ({
  startsAt: START,
  endsAt: new Date(START.getTime() + 6 * D),
  giftClaimExpireDays: 7,
  ...over,
});

describe('promoRoiSpan', () => {
  it('đang chạy: cắt ở bây giờ, kỳ trước dài bằng kỳ đo, đếm cả hôm nay chưa trọn', () => {
    const now = new Date(START.getTime() + 2 * D + 3_600_000);
    const s = promoRoiSpan(event(), now);
    expect(s.to).toBe(now.toISOString());
    expect(Date.parse(s.prevTo) - Date.parse(s.prevFrom)).toBe(now.getTime() - START.getTime());
    expect(s.prevTo).toBe(START.toISOString());
    expect(s.dayKeys).toEqual(['2026-12-22', '2026-12-23', '2026-12-24']);
    expect(s.days).toBe(3);
  });

  it('đã xong: kỳ đo kéo thêm hạn mã vòng quay (30 ngày, cộng một ngày vì hết hạn cuối ngày VN) rồi dừng, không chạy tới bây giờ', () => {
    const s = promoRoiSpan(event({ giftClaimExpireDays: 2 }), new Date('2027-06-01T00:00:00Z'));
    expect(s.to).toBe(new Date(START.getTime() + (6 + 31) * D).toISOString());
    expect(s.days).toBe(37);
  });

  it('quà giữ lâu hơn hạn mã: kỳ đo theo hạn quà', () => {
    const s = promoRoiSpan(event({ giftClaimExpireDays: 45 }), new Date('2027-06-01T00:00:00Z'));
    expect(s.to).toBe(new Date(START.getTime() + (6 + 46) * D).toISOString());
  });

  it('chưa bắt đầu: kỳ rỗng, không có ngày', () => {
    const s = promoRoiSpan(event(), new Date(START.getTime() - D));
    expect(s).toMatchObject({ from: START.toISOString(), to: START.toISOString(), days: 0, dayKeys: [] });
  });

  it('số ngày giữ quà âm do dữ liệu lỗi không rút ngắn kỳ đo', () => {
    const s = promoRoiSpan(event({ giftClaimExpireDays: -5 }), new Date('2027-06-01T00:00:00Z'));
    expect(s.to).toBe(new Date(START.getTime() + (6 + 31) * D).toISOString());
  });
});

describe('parseMarginPct', () => {
  it.each([
    ['30', 30],
    [' 0 ', 0],
    ['90', 90],
  ])('%p → %p', (raw, want) => expect(parseMarginPct(raw)).toBe(want));

  it.each([undefined, '', '91', '300', '-5', '12.5', 'abc', 30])('%p → null (không đoán biên lãi)', (raw) => expect(parseMarginPct(raw)).toBeNull());
});

describe('incremental', () => {
  it('trừ phần tăng chung của shop', () => {
    expect(incremental(520_000, 100_000, 150_000, 100_000)).toEqual({ growth: 1.5, value: 370_000 });
  });
  it('kỳ trước chưa có khách không quay: hệ số 1', () => {
    expect(incremental(200_000, 50_000, 10_000, 0)).toEqual({ growth: 1, value: 150_000 });
  });
  it('khách đã quay mua ít hơn mức tăng chung: số âm, không giấu', () => {
    expect(incremental(100_000, 100_000, 200_000, 100_000).value).toBe(-100_000);
  });
});

const row = (over: Partial<OrderGroupRow>): OrderGroupRow => ({
  part: true,
  is_now: true,
  pre_spin: false,
  orders: 0,
  buyers: 0,
  revenue: 0,
  tubu_revenue: 0,
  tubu_orders: 0,
  tubu_buyers: 0,
  tubu_orders_over: 0,
  tubu_buyers_over: 0,
  orders_over: 0,
  buyers_over: 0,
  free_orders: 0,
  freeship: 0,
  coupon: 0,
  combo: 0,
  tier: 0,
  points: 0,
  ...over,
});

describe('buildWheel / shopPeriod', () => {
  const span = promoRoiSpan(event(), new Date(START.getTime() + 2 * D));
  const raw: PromoRoiRaw = {
    players: 10,
    groups: [
      // bigint và chuỗi numeric như Prisma trả về cho count/sum
      // 5 đơn, một là kiện gian hàng (từ ngưỡng): số đếm của vòng quay chỉ lấy kiện Tubu.
      row({
        orders: BigInt(5), buyers: BigInt(3), revenue: '900000', tubu_revenue: '800000', orders_over: BigInt(3), buyers_over: BigInt(3),
        tubu_orders: BigInt(4), tubu_buyers: BigInt(3), tubu_orders_over: BigInt(2), tubu_buyers_over: BigInt(2),
        free_orders: BigInt(2), freeship: '38000', coupon: '20000',
      }),
      // Đơn trước lượt quay đầu: không ghi công cho vòng quay, không phải khách không quay; cả shop vẫn đếm.
      row({ pre_spin: true, orders: 1, buyers: 1, revenue: 300_000, tubu_revenue: 300_000, orders_over: 1, buyers_over: 1 }),
      row({ is_now: false, orders: 2, buyers: 2, revenue: 200_000, tubu_revenue: 200_000, orders_over: 0, buyers_over: 0, tubu_orders: 2, tubu_buyers: 2 }),
      row({ part: false, orders: 5, buyers: 5, revenue: 500_000, tubu_revenue: 500_000, orders_over: 1 }),
      row({ part: false, is_now: false, orders: 5, buyers: 5, revenue: 400_000, tubu_revenue: 400_000, orders_over: 1, combo: 7_000 }),
    ],
    partDays: [
      { day_key: '2026-12-22', revenue: 500_000 },
      { day_key: '2026-12-23', revenue: 300_000 },
      { day_key: '2027-01-15', revenue: 999 },
    ],
    freeshipDays: [
      { day_key: '2026-12-22', orders: 1, freeship: 19_000 },
      { day_key: '2026-12-23', orders: BigInt(1), freeship: '19000' },
    ],
    giftDays: [{ day_key: '2026-12-23', gifts: 2, gift_value: 90_000, orders: 2, orders_over: 1 }],
    voucherDays: [{ day_key: '2026-12-22', discount: 20_000 }],
    pointsDays: [{ day_key: '2026-12-22', points: 1_500 }],
  };
  const a = { shipFeeVnd: 19_000, vndPerPoint: 1, shopFreeThresholdVnd: 299_000, marginPct: 40 };
  const ev = { id: 'e1', title: 'Noel', freeshipThresholdVnd: 199_000 };

  it('cộng đủ bốn phần chi phí, chia ngày theo giờ VN, bỏ ngày ngoài kỳ', () => {
    const w = buildWheel(ev, span, raw, a);
    expect(w.reliable).toBe(true);
    expect(w.orders).toBe(4);
    expect(w.revenue).toBe(800_000);
    expect(w.cost).toEqual({ gifts: 90_000, giftCount: 2, vouchers: 20_000, voucherOrders: 1, points: 1_500, freeship: 38_000, freeshipOrders: 2, total: 149_500 });
    // 800k − 200k × (500k / 400k)
    expect(w.incrementalRevenue).toBe(550_000);
    expect(w.baselineGrowth).toBe(1.25);
    expect(w.revenuePerCost).toBe(3.7);
    expect(w.profit).toBe(Math.round(550_000 * 0.4 - 149_500));
    expect(w.overRatePct).toBe(66.7);
    expect(w.overRatePrevPct).toBe(0);
    expect(w.perDay).toEqual([
      { dayKey: '2026-12-22', revenue: 500_000, cost: 19_000 + 20_000 + 1_500 },
      { dayKey: '2026-12-23', revenue: 300_000, cost: 19_000 + 90_000 },
    ]);
  });

  it('chi phí 0: không chia cho 0', () => {
    const empty = { ...raw, groups: [], partDays: [], freeshipDays: [], giftDays: [], voucherDays: [], pointsDays: [] };
    const w = buildWheel(ev, span, empty, a);
    expect(w.revenuePerCost).toBeNull();
    expect(w.overRatePct).toBeNull();
  });

  it('kỳ đo dưới 2 ngày: số tăng thêm chưa đáng tin, không tính lãi/lỗ và mỗi 1đ chi', () => {
    const short = promoRoiSpan(event(), new Date(START.getTime() + 2 * D - 1));
    expect(buildWheel(ev, short, raw, a)).toMatchObject({ reliable: false, profit: null, revenuePerCost: null, incrementalRevenue: 550_000 });
  });

  it('kỳ trước chưa có khách không quay: chưa đáng tin', () => {
    const groups = raw.groups.filter((r) => r.part || r.is_now);
    expect(buildWheel(ev, span, { ...raw, groups }, a).reliable).toBe(false);
  });

  it('cả shop: cộng mọi nhóm (kể cả đơn trước lượt quay), tỉ lệ đơn từ ngưỡng theo đơn', () => {
    expect(shopPeriod(raw.groups, true)).toMatchObject({ orders: 11, revenue: 1_700_000, ordersOver: 5, overRatePct: 45.5, freeship: 38_000 });
    expect(shopPeriod(raw.groups, false).discounts).toEqual({ coupon: 0, combo: 7_000, tier: 0, points: 0 });
  });
});
