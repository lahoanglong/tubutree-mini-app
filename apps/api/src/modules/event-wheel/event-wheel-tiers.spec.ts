import {
  DEFAULT_TIER_RULES,
  pacedAllowance,
  parseTierRules,
  parseTierWeights,
  tierOf,
  weightFor,
} from './event-wheel-tiers';

describe('Hạng khách (tính ở máy chủ từ đơn đã giao)', () => {
  const r = DEFAULT_TIER_RULES;
  it('chưa có đơn đã giao: Mới', () => {
    expect(tierOf({ deliveredAll: 0, deliveredInWindow: 0, spendInWindow: 0 }, r)).toBe('new');
  });
  it('1–2 đơn đã giao: Đã mua', () => {
    expect(tierOf({ deliveredAll: 1, deliveredInWindow: 1, spendInWindow: 300_000 }, r)).toBe('buyer');
    expect(tierOf({ deliveredAll: 2, deliveredInWindow: 0, spendInWindow: 0 }, r)).toBe('buyer');
  });
  it('≥ 3 đơn đã giao trong 180 ngày, hoặc tổng ≥ 1.000.000đ trong 180 ngày: Thân thiết', () => {
    expect(tierOf({ deliveredAll: 3, deliveredInWindow: 3, spendInWindow: 400_000 }, r)).toBe('loyal');
    expect(tierOf({ deliveredAll: 1, deliveredInWindow: 1, spendInWindow: 1_000_000 }, r)).toBe('loyal');
  });
  it('3 đơn nhưng đã cũ quá 180 ngày và chi dưới ngưỡng: chỉ Đã mua', () => {
    expect(tierOf({ deliveredAll: 5, deliveredInWindow: 2, spendInWindow: 500_000 }, r)).toBe('buyer');
  });
  it('ngưỡng hạng đọc từ cấu hình; giá trị hỏng thì về mặc định', () => {
    expect(parseTierRules({ loyalOrders: 5, loyalWindowDays: 90, loyalSpendVnd: 2_000_000 })).toEqual({ loyalOrders: 5, loyalWindowDays: 90, loyalSpendVnd: 2_000_000 });
    expect(parseTierRules({ loyalOrders: -1, loyalWindowDays: 'x' })).toEqual(DEFAULT_TIER_RULES);
    expect(parseTierRules(undefined)).toEqual(DEFAULT_TIER_RULES);
  });
});

describe('Trọng số theo hạng', () => {
  it('giải có trọng số từng hạng: lấy đúng hạng', () => {
    const p = { weight: 4, tierWeights: { new: 1, buyer: 4, loyal: 9 } };
    expect(weightFor(p, 'new')).toBe(1);
    expect(weightFor(p, 'buyer')).toBe(4);
    expect(weightFor(p, 'loyal')).toBe(9);
  });
  it('giải chưa đặt trọng số theo hạng (sự kiện cũ): mọi hạng dùng trọng số chung', () => {
    expect(weightFor({ weight: 7, tierWeights: null }, 'new')).toBe(7);
    expect(weightFor({ weight: 7, tierWeights: { new: 'x' } }, 'loyal')).toBe(7);
  });
  it('đọc trọng số theo hạng: thiếu hạng nào thì hỏng cả bộ (null), không đoán', () => {
    expect(parseTierWeights({ new: 0, buyer: 2, loyal: 3 })).toEqual({ new: 0, buyer: 2, loyal: 3 });
    expect(parseTierWeights({ new: 1, buyer: 2 })).toBeNull();
    expect(parseTierWeights({ new: -1, buyer: 2, loyal: 3 })).toBeNull();
  });
});

describe('Chia suất theo ngày, mở dần theo giờ', () => {
  const start = new Date('2026-12-22T00:00:00+07:00');
  const end = new Date('2026-12-28T00:00:00+07:00'); // 6 ngày = 144 giờ
  const at = (h: number) => new Date(start.getTime() + h * 3_600_000);
  it('giờ đầu chỉ mở phần của giờ đầu, không để người quay sớm lấy hết', () => {
    expect(pacedAllowance(144, start, end, at(0))).toBe(1);
    expect(pacedAllowance(100, start, end, at(0.5))).toBe(1);
  });
  it('hết ngày đầu mở đúng 1/6 tổng', () => {
    expect(pacedAllowance(120, start, end, at(23.9))).toBe(20);
  });
  it('phần chưa phát cộng dồn: mốc là tổng mở tới giờ này, không phải phần riêng của giờ', () => {
    expect(pacedAllowance(120, start, end, at(47.5))).toBe(40);
  });
  it('trước giờ mở thì 0, giờ cuối và sau khi hết thì mở đủ', () => {
    expect(pacedAllowance(120, start, end, at(-1))).toBe(0);
    expect(pacedAllowance(120, start, end, at(143.5))).toBe(120);
    expect(pacedAllowance(120, start, end, at(200))).toBe(120);
  });
});
