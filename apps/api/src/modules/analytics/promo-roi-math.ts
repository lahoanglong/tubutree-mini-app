import type {
  PromoRoiAssumptions,
  PromoRoiCost,
  PromoRoiDay,
  PromoRoiShopPeriod,
  PromoRoiWheel,
  PromoRoiWindow,
} from '@tubutree/shared-types';
import { vnDateKey } from '../../common/vn-time';
import { VOUCHER_VALID_DAYS } from '../event-wheel/event-wheel.rules';
import { dayKeysBetween, pct, round1 } from './noel-metrics-window';

const DAY_MS = 86_400_000;
/** Dưới mức này kỳ trước chỉ là vài giờ (thường là ban đêm): hệ số tăng tự nhiên nhiễu, số tăng thêm chưa đáng tin. */
export const PROMO_ROI_MIN_RELIABLE_MS = 2 * DAY_MS;
/** Biên lãi nhập tay: trên mức này gần như chắc là gõ nhầm (vd 300 thay cho 30). */
export const PROMO_ROI_MAX_MARGIN_PCT = 90;

type Count = number | bigint | string | null | undefined;
/** `count`/`sum` của Postgres về dạng bigint hoặc numeric (chuỗi) qua Prisma: đổi về số đồng. */
export const num = (v: Count): number => (v == null ? 0 : Number(v));

export interface PromoRoiSpan extends PromoRoiWindow {
  dayKeys: string[];
}

/**
 * Kỳ đo của một sự kiện: từ lúc bắt đầu tới lúc kết thúc cộng hạn dài nhất của thứ đã trúng (quà giữ `giftClaimExpireDays` ngày, mã
 * `VOUCHER_VALID_DAYS` ngày, hết hạn cuối ngày VN nên cộng thêm một ngày), cắt ở `now`: đơn dùng quà, mã tới muộn vẫn thuộc sự kiện.
 * Kỳ trước dài bằng kỳ đo, nằm ngay trước. Sự kiện chưa bắt đầu: kỳ rỗng (`to = from`), mọi số về 0 thay vì quét bảng đơn.
 */
export function promoRoiSpan(event: { startsAt: Date; endsAt: Date; giftClaimExpireDays: number }, now: Date): PromoRoiSpan {
  const from = event.startsAt.getTime();
  const tail = (Math.max(0, event.giftClaimExpireDays, VOUCHER_VALID_DAYS) + 1) * DAY_MS;
  const to = Math.max(from, Math.min(event.endsAt.getTime() + tail, now.getTime()));
  const len = to - from;
  const dayKeys = len > 0 ? dayKeysBetween(vnDateKey(new Date(from)), vnDateKey(new Date(to - 1))) : [];
  return {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    prevFrom: new Date(from - len).toISOString(),
    prevTo: new Date(from).toISOString(),
    days: dayKeys.length,
    dayKeys,
  };
}

/** `?margin=` nhận số nguyên 0–90 (%); trống hay lạ là chưa nhập, không đoán biên lãi thay chủ. */
export function parseMarginPct(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d{1,2}$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return n <= PROMO_ROI_MAX_MARGIN_PCT ? n : null;
}

/** Một nhóm đơn: (khách đã quay hay không) × (kỳ đo hay kỳ trước) × (đặt trước lượt quay đầu của khách đó). */
export interface OrderGroupRow {
  part: boolean;
  is_now: boolean;
  pre_spin: boolean;
  orders: Count;
  buyers: Count;
  revenue: Count;
  tubu_revenue: Count;
  tubu_orders: Count;
  tubu_buyers: Count;
  tubu_orders_over: Count;
  tubu_buyers_over: Count;
  orders_over: Count;
  buyers_over: Count;
  free_orders: Count;
  freeship: Count;
  coupon: Count;
  combo: Count;
  tier: Count;
  points: Count;
}

export interface PartDayRow { day_key: string; revenue: Count }
export interface FreeshipDayRow { day_key: string; orders: Count; freeship: Count }
export interface GiftDayRow { day_key: string; gifts: Count; gift_value: Count; orders: Count; orders_over: Count }
/** Một lần đặt dùng mã vòng quay (mọi kiện gộp), ngày theo kiện đặt sớm nhất. */
export interface VoucherDayRow { day_key: string; discount: Count }
export interface PointsDayRow { day_key: string; points: Count }

export interface PromoRoiRaw {
  players: number;
  groups: readonly OrderGroupRow[];
  partDays: readonly PartDayRow[];
  freeshipDays: readonly FreeshipDayRow[];
  giftDays: readonly GiftDayRow[];
  voucherDays: readonly VoucherDayRow[];
  pointsDays: readonly PointsDayRow[];
}

const sumBy = <T>(rows: readonly T[], f: (r: T) => Count): number => rows.reduce((s, r) => s + num(f(r)), 0);

/**
 * `part` null = cả shop (mọi đơn, kể cả đơn trước lượt quay). Với `part` true/false, đơn đặt trước lượt quay đầu của khách bị bỏ: không
 * ghi công cho vòng quay, cũng không phải khách không quay.
 */
function group(rows: readonly OrderGroupRow[], part: boolean | null, isNow: boolean) {
  const pick = rows.filter((r) => r.is_now === isNow && (part === null || (r.part === part && !r.pre_spin)));
  return {
    orders: sumBy(pick, (r) => r.orders),
    // Các nhóm (đã quay / không quay) rời nhau theo khách, nên cộng số khách không đếm trùng. Cả shop: khách có cả đơn trước và sau lượt
    // quay đầu nằm ở hai dòng, nên số khách cả shop không dùng (chỉ dùng số đơn).
    buyers: sumBy(pick, (r) => r.buyers),
    revenue: sumBy(pick, (r) => r.revenue),
    tubuRevenue: sumBy(pick, (r) => r.tubu_revenue),
    // Vòng quay đếm theo kiện Tubu (cùng phạm vi với giá trị hàng); kiện gian hàng là hàng của đối tác.
    tubu: {
      orders: sumBy(pick, (r) => r.tubu_orders),
      buyers: sumBy(pick, (r) => r.tubu_buyers),
      ordersOver: sumBy(pick, (r) => r.tubu_orders_over),
      buyersOver: sumBy(pick, (r) => r.tubu_buyers_over),
    },
    ordersOver: sumBy(pick, (r) => r.orders_over),
    buyersOver: sumBy(pick, (r) => r.buyers_over),
    freeOrders: sumBy(pick, (r) => r.free_orders),
    freeship: sumBy(pick, (r) => r.freeship),
    discounts: {
      coupon: sumBy(pick, (r) => r.coupon),
      combo: sumBy(pick, (r) => r.combo),
      tier: sumBy(pick, (r) => r.tier),
      points: sumBy(pick, (r) => r.points),
    },
  };
}

export function shopPeriod(rows: readonly OrderGroupRow[], isNow: boolean): PromoRoiShopPeriod {
  const g = group(rows, null, isNow);
  return {
    orders: g.orders,
    revenue: g.revenue,
    ordersOver: g.ordersOver,
    overRatePct: pct(g.ordersOver, g.orders),
    discounts: g.discounts,
    freeship: g.freeship,
    freeshipOrders: g.freeOrders,
  };
}

/**
 * Doanh thu tăng thêm kiểu "chênh lệch kép": giá trị hàng Tubu của khách đã quay kỳ này (sau lượt quay đầu) trừ của chính họ kỳ trước nhân
 * mức tăng tự nhiên (khách không quay kỳ này / kỳ trước). Mùa lễ cả shop đều tăng; phần tăng chung không được tính công cho vòng quay.
 * Khách quay muộn chỉ được đếm phần sau lượt quay nhưng kỳ trước đếm đủ: số này nghiêng thấp, không nghiêng cao.
 */
export function incremental(partNow: number, partPrev: number, otherNow: number, otherPrev: number): { growth: number; value: number } {
  const growth = otherPrev > 0 ? otherNow / otherPrev : 1;
  return { growth: Math.round(growth * 1000) / 1000, value: Math.round(partNow - partPrev * growth) };
}

export function buildWheel(
  event: { id: string; title: string; freeshipThresholdVnd: number },
  span: PromoRoiSpan,
  raw: PromoRoiRaw,
  a: PromoRoiAssumptions,
): PromoRoiWheel {
  const now = group(raw.groups, true, true);
  const prev = group(raw.groups, true, false);
  const otherNow = group(raw.groups, false, true);
  const otherPrev = group(raw.groups, false, false);
  const inc = incremental(now.tubuRevenue, prev.tubuRevenue, otherNow.tubuRevenue, otherPrev.tubuRevenue);
  const spanMs = Date.parse(span.to) - Date.parse(span.from);
  const reliable = spanMs >= PROMO_ROI_MIN_RELIABLE_MS && otherPrev.tubuRevenue > 0;

  const cost: PromoRoiCost = {
    gifts: sumBy(raw.giftDays, (r) => r.gift_value),
    giftCount: sumBy(raw.giftDays, (r) => r.gifts),
    vouchers: sumBy(raw.voucherDays, (r) => r.discount),
    voucherOrders: raw.voucherDays.length,
    points: Math.round(sumBy(raw.pointsDays, (r) => r.points) * a.vndPerPoint),
    freeship: sumBy(raw.freeshipDays, (r) => r.freeship),
    freeshipOrders: sumBy(raw.freeshipDays, (r) => r.orders),
    total: 0,
  };
  cost.total = cost.gifts + cost.vouchers + cost.points + cost.freeship;

  const byDay = new Map<string, PromoRoiDay>(span.dayKeys.map((dayKey) => [dayKey, { dayKey, cost: 0, revenue: 0 }]));
  const add = (dayKey: string, c: number, r = 0) => {
    const d = byDay.get(dayKey);
    if (!d) return;
    d.cost += c;
    d.revenue += r;
  };
  for (const r of raw.partDays) add(r.day_key, 0, num(r.revenue));
  for (const r of raw.freeshipDays) add(r.day_key, num(r.freeship));
  for (const r of raw.giftDays) add(r.day_key, num(r.gift_value));
  for (const r of raw.voucherDays) add(r.day_key, num(r.discount));
  for (const r of raw.pointsDays) add(r.day_key, Math.round(num(r.points) * a.vndPerPoint));

  return {
    eventId: event.id,
    title: event.title,
    freeshipThresholdVnd: event.freeshipThresholdVnd,
    players: raw.players,
    buyers: now.tubu.buyers,
    buyersOver: now.tubu.buyersOver,
    overRatePct: pct(now.tubu.buyersOver, now.tubu.buyers),
    overRatePrevPct: pct(prev.tubu.buyersOver, prev.tubu.buyers),
    orders: now.tubu.orders,
    ordersOver: now.tubu.ordersOver,
    giftOrders: sumBy(raw.giftDays, (r) => r.orders),
    giftOrdersOver: sumBy(raw.giftDays, (r) => r.orders_over),
    revenue: now.tubuRevenue,
    revenuePrev: prev.tubuRevenue,
    baselineGrowth: inc.growth,
    incrementalRevenue: inc.value,
    reliable,
    cost,
    revenuePerCost: reliable && cost.total > 0 ? round1(inc.value / cost.total) : null,
    profit: !reliable || a.marginPct === null ? null : Math.round((inc.value * a.marginPct) / 100 - cost.total),
    perDay: [...byDay.values()],
  };
}
