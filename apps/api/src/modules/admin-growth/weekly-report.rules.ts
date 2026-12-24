import {
  FUNNEL_UNKNOWN_KEY,
  PURCHASE_FUNNEL_STEPS,
  type PurchaseFunnelSourceRowDTO,
  type PurchaseFunnelStep,
  type WeeklyGrowthDrop,
  type WeeklyGrowthMetric,
  type WeeklyGrowthRange,
  type WeeklyGrowthSource,
} from '@tubutree/shared-types';
import { startOfVnWeek, vnDateKey } from '../../common/vn-time';

/** Dưới ngần này phiên thì một hai khách đã làm phần trăm nhảy mạnh: chỉ hiện số đếm. */
export const WEEKLY_MIN_SESSIONS = 30;
export const WEEKLY_TOP_SOURCES = 5;

const HOUR_MS = 3_600_000;
const WEEK_MS = 7 * 24 * HOUR_MS;
/**
 * Tuần vừa hết chỉ chốt từ 03:00 thứ Hai, cùng giờ với snapshot ngày: phiên bắt đầu trước nửa đêm còn được tính thêm bước tới 2 giờ 30 sau đó
 * (`SESSION_LOOKAHEAD_HOURS` + `ORDER_MATCH_GRACE_MINUTES`), đọc sớm hơn thì số còn đổi.
 */
const SETTLE_MS = 3 * HOUR_MS;

export interface ClosedWeeks {
  week: WeeklyGrowthRange;
  previousWeek: WeeklyGrowthRange;
  /** Tuần trước là [previousStart, start), tuần báo cáo là [start, end). */
  previousStart: Date;
  start: Date;
  end: Date;
}

export function closedWeeks(now: Date): ClosedWeeks {
  const end = startOfVnWeek(new Date(now.getTime() - SETTLE_MS));
  const start = new Date(end.getTime() - WEEK_MS);
  const previousStart = new Date(start.getTime() - WEEK_MS);
  const range = (a: Date, b: Date): WeeklyGrowthRange => ({ from: vnDateKey(a), to: vnDateKey(new Date(b.getTime() - 1)) });
  return { week: range(start, end), previousWeek: range(previousStart, start), previousStart, start, end };
}

const pct = (part: number, whole: number): number => Math.round((1000 * part) / whole) / 10;

export function changePct(current: number, previous: number, sessions: number, previousSessions: number): number | null {
  if (Math.min(sessions, previousSessions) < WEEKLY_MIN_SESSIONS || previous === 0) return null;
  return pct(current - previous, previous);
}

export type FunnelTotals = Pick<PurchaseFunnelSourceRowDTO, 'sessions' | 'steps'>;

export interface WeeklyOrderCounts {
  orders: number;
  previousOrders: number;
  repeatOrders: number;
  previousRepeatOrders: number;
  pendingOrders: number;
}

/**
 * Sáu số chính. Bước phễu lấy chính số phiên của bước ở tuần trước làm mẫu. Hai số đơn chỉ so phần trăm khi tuần báo cáo không còn đơn chờ
 * thu tiền: đơn COD của tuần trước đã giao gần hết, so sớm thì tuần nào cũng ra giảm.
 */
export function weeklyMetrics(current: FunnelTotals, previous: FunnelTotals, o: WeeklyOrderCounts): WeeklyGrowthMetric[] {
  const step = (key: 'product_viewed' | 'add_or_buy' | 'checkout_started'): WeeklyGrowthMetric => {
    const [a, b] = [current.steps[key], previous.steps[key]];
    return { key, current: a, previous: b, changePct: changePct(a, b, current.sessions, b) };
  };
  const order = (key: 'orders' | 'repeat_orders', a: number, b: number): WeeklyGrowthMetric => ({
    key,
    current: a,
    previous: b,
    changePct: o.pendingOrders > 0 ? null : changePct(a, b, current.sessions, previous.sessions),
  });
  return [
    {
      key: 'sessions',
      current: current.sessions,
      previous: previous.sessions,
      changePct: changePct(current.sessions, previous.sessions, current.sessions, previous.sessions),
    },
    step('product_viewed'),
    step('add_or_buy'),
    step('checkout_started'),
    order('orders', o.orders, o.previousOrders),
    order('repeat_orders', o.repeatOrders, o.previousRepeatOrders),
  ];
}

/** Tổng các nguồn bằng đúng phễu chính cùng khoảng: mỗi phiên thuộc đúng một nguồn. */
export function sumFunnel(rows: readonly FunnelTotals[]): FunnelTotals {
  const sum = (of: (r: FunnelTotals) => number) => rows.reduce((t, r) => t + of(r), 0);
  return {
    sessions: sum((r) => r.sessions),
    steps: Object.fromEntries(PURCHASE_FUNNEL_STEPS.map((s) => [s, sum((r) => r.steps[s])])) as Record<PurchaseFunnelStep, number>,
  };
}

export function topSources(
  current: readonly PurchaseFunnelSourceRowDTO[],
  previous: readonly PurchaseFunnelSourceRowDTO[],
): { sources: WeeklyGrowthSource[]; unknownSourceSessions: number } {
  const before = new Map(previous.map((r) => [r.key, r.sessions]));
  const sources = current
    .filter((r) => r.key !== FUNNEL_UNKNOWN_KEY)
    .sort((a, b) => b.sessions - a.sessions || a.key.localeCompare(b.key))
    .slice(0, WEEKLY_TOP_SOURCES)
    .map((r) => ({
      key: r.key,
      sessions: r.sessions,
      previousSessions: before.get(r.key) ?? 0,
      orderSessions: r.steps.order_placed,
      orderRatePct: r.sessions >= WEEKLY_MIN_SESSIONS ? pct(r.steps.order_placed, r.sessions) : null,
    }));
  return { sources, unknownSourceSessions: current.find((r) => r.key === FUNNEL_UNKNOWN_KEY)?.sessions ?? 0 };
}

/**
 * Bước rơi nhiều nhất xét theo TỈ LỆ: xét theo số tuyệt đối thì bước đầu phễu luôn thắng vì đông phiên nhất. Chỉ xét bước có đủ
 * `WEEKLY_MIN_SESSIONS` phiên đi vào.
 */
export function worstDrop(t: FunnelTotals): WeeklyGrowthDrop | null {
  let worst: WeeklyGrowthDrop | null = null;
  let from: WeeklyGrowthDrop['from'] = 'sessions';
  let entered = t.sessions;
  for (const to of PURCHASE_FUNNEL_STEPS) {
    const lost = entered - t.steps[to];
    if (entered >= WEEKLY_MIN_SESSIONS && lost > 0 && (!worst || lost / entered > worst.lost / worst.entered)) {
      worst = { from, to, entered, lost, lostPct: pct(lost, entered) };
    }
    from = to;
    entered = t.steps[to];
  }
  return worst;
}
