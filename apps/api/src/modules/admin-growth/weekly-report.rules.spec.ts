import { FUNNEL_UNKNOWN_KEY, type PurchaseFunnelSourceRowDTO, type PurchaseFunnelStep } from '@tubutree/shared-types';
import { changePct, closedWeeks, sumFunnel, topSources, weeklyMetrics, worstDrop } from './weekly-report.rules';

const steps = (pv: number, ab: number, cs: number, poc: number, op: number): Record<PurchaseFunnelStep, number> => ({
  product_viewed: pv,
  add_or_buy: ab,
  checkout_started: cs,
  place_order_click: poc,
  order_placed: op,
});
const row = (key: string, sessions: number, s = steps(0, 0, 0, 0, 0)): PurchaseFunnelSourceRowDTO => ({ key, sessions, steps: s });

describe('closedWeeks', () => {
  it('giữa tuần: tuần đã đóng là thứ Hai tới Chủ nhật trước đó, tuần trước nằm liền trước', () => {
    const w = closedWeeks(new Date('2026-12-23T05:00:00Z'));
    expect(w.week).toEqual({ from: '2026-12-14', to: '2026-12-20' });
    expect(w.previousWeek).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(w.start.toISOString()).toBe('2026-12-13T17:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-12-20T17:00:00.000Z');
    expect(w.previousStart.toISOString()).toBe('2026-12-06T17:00:00.000Z');
  });

  it('tuần vắt qua năm mới', () => {
    const w = closedWeeks(new Date('2027-01-05T03:00:00Z'));
    expect(w.week).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(w.previousWeek).toEqual({ from: '2026-12-21', to: '2026-12-27' });
  });

  it('Chủ nhật 23:59 giờ VN vẫn là tuần đang chạy; thứ Hai chỉ chốt từ 03:00, khi các phiên qua nửa đêm đã đủ bước', () => {
    expect(closedWeeks(new Date('2026-12-20T16:59:00Z')).week.from).toBe('2026-12-07');
    expect(closedWeeks(new Date('2026-12-20T19:59:59Z')).week.from).toBe('2026-12-07');
    expect(closedWeeks(new Date('2026-12-20T20:00:00Z')).week.from).toBe('2026-12-14');
  });
});

describe('changePct', () => {
  it('chỉ có phần trăm khi cả hai tuần đủ 30 phiên và tuần trước khác 0', () => {
    expect(changePct(45, 30, 30, 30)).toBe(50);
    expect(changePct(20, 30, 100, 100)).toBe(-33.3);
    expect(changePct(45, 30, 29, 100)).toBeNull();
    expect(changePct(45, 30, 100, 29)).toBeNull();
    expect(changePct(5, 0, 100, 100)).toBeNull();
  });
});

describe('weeklyMetrics', () => {
  const current = { sessions: 100, steps: steps(80, 45, 3, 2, 1) };
  const previous = { sessions: 100, steps: steps(40, 30, 1, 1, 1) };
  const orders = { orders: 12, previousOrders: 10, repeatOrders: 3, previousRepeatOrders: 2, pendingOrders: 0 };
  const change = (o = orders) => Object.fromEntries(weeklyMetrics(current, previous, o).map((m) => [m.key, m.changePct]));

  it('bước tuần trước có dưới 30 phiên thì không có phần trăm, dù cả tuần đủ phiên', () => {
    expect(change()).toMatchObject({ sessions: 0, product_viewed: 100, add_or_buy: 50, checkout_started: null });
  });

  it('còn đơn chưa thu tiền thì hai số đơn không có phần trăm; thu đủ rồi mới so', () => {
    expect(change()).toMatchObject({ orders: 20, repeat_orders: 50 });
    expect(change({ ...orders, pendingOrders: 1 })).toMatchObject({ orders: null, repeat_orders: null, product_viewed: 100 });
  });
});

describe('topSources', () => {
  it('5 nguồn có tên nhiều phiên nhất, "(không rõ)" tách riêng, nguồn dưới 30 phiên không có tỉ lệ, nguồn mới có tuần trước bằng 0', () => {
    const now = [
      row(FUNNEL_UNKNOWN_KEY, 500),
      row('google', 100, steps(80, 20, 10, 6, 5)),
      row('zalo', 29, steps(20, 9, 5, 4, 3)),
      ...['a', 'b', 'c', 'd'].map((k, i) => row(k, 20 - i)),
    ];
    const out = topSources(now, [row('google', 40)]);
    expect(out.sources.map((s) => s.key)).toEqual(['google', 'zalo', 'a', 'b', 'c']);
    expect(out.sources[0]).toEqual({ key: 'google', sessions: 100, previousSessions: 40, orderSessions: 5, orderRatePct: 5 });
    expect(out.sources[1]).toEqual({ key: 'zalo', sessions: 29, previousSessions: 0, orderSessions: 3, orderRatePct: null });
    expect(out.unknownSourceSessions).toBe(500);
  });
});

describe('worstDrop', () => {
  const total = (sessions: number, s: Record<PurchaseFunnelStep, number>) => sumFunnel([row('a', sessions, s)]);

  it('bước mất tỉ lệ phiên cao nhất, kèm số tuyệt đối', () => {
    expect(worstDrop(total(1000, steps(500, 40, 35, 30, 28)))).toEqual({ from: 'product_viewed', to: 'add_or_buy', entered: 500, lost: 460, lostPct: 92 });
  });

  it('bỏ qua bước có dưới 30 phiên đi vào, dù tỉ lệ mất cao hơn', () => {
    expect(worstDrop(total(100, steps(60, 29, 1, 0, 0)))).toEqual({ from: 'product_viewed', to: 'add_or_buy', entered: 60, lost: 31, lostPct: 51.7 });
  });

  it('không đủ phiên hoặc không bước nào mất phiên thì null (bước sau có thể nhiều hơn bước trước vì khách bỏ qua trang sản phẩm)', () => {
    expect(worstDrop(total(29, steps(10, 0, 0, 0, 0)))).toBeNull();
    expect(worstDrop(total(0, steps(0, 0, 0, 0, 0)))).toBeNull();
    expect(worstDrop(total(40, steps(40, 45, 45, 45, 45)))).toBeNull();
  });
});
