import type { PrismaService } from '../../prisma/prisma.service';
import { COUPON_ABUSE_EVENT } from '../coupons/coupon-abuse.service';

export const COUPON_ABUSE_REPORT_DEFAULT_DAYS = 14;
export const COUPON_ABUSE_REPORT_MAX_DAYS = 60;
const REPORT_EVENT_LIMIT = 1000;
const RECENT_ROWS = 50;

export interface CouponAbuseReportDTO {
  days: number;
  /** Số sự kiện đọc được; `truncated` nếu chạm trần đọc (số liệu thấp hơn thực tế). */
  total: number;
  truncated: boolean;
  blocked: number;
  accounts: number;
  byCoupon: { couponCode: string; flags: number; blocked: number }[];
  byMatch: { phone: number; address: number; both: number };
  recent: { at: string; couponCode: string; matchedOn: string; otherAccounts: number; blocked: boolean; userId: string | null; priorUserIds: string[] }[];
}

interface EventRow { occurredAt: Date; userId: string | null; props: unknown }

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Gộp các sự kiện `coupon_abuse_flag` thành báo cáo cho admin. Hàm thuần: không đọc DB. */
export function buildCouponAbuseReport(rows: EventRow[], days: number, limit = REPORT_EVENT_LIMIT): CouponAbuseReportDTO {
  const byCoupon = new Map<string, { flags: number; blocked: number }>();
  const byMatch = { phone: 0, address: 0, both: 0 };
  const accounts = new Set<string>();
  let blocked = 0;
  const recent: CouponAbuseReportDTO['recent'] = [];
  for (const row of rows) {
    const p = (row.props && typeof row.props === 'object' ? row.props : {}) as Record<string, unknown>;
    const couponCode = str(p.couponCode) || '(không rõ)';
    const matchedOn = str(p.matchedOn);
    const isBlocked = p.blocked === true;
    const agg = byCoupon.get(couponCode) ?? { flags: 0, blocked: 0 };
    agg.flags += 1;
    if (isBlocked) { agg.blocked += 1; blocked += 1; }
    byCoupon.set(couponCode, agg);
    if (matchedOn === 'phone' || matchedOn === 'address' || matchedOn === 'both') byMatch[matchedOn] += 1;
    if (row.userId) accounts.add(row.userId);
    if (recent.length < RECENT_ROWS) {
      recent.push({
        at: row.occurredAt.toISOString(),
        couponCode,
        matchedOn,
        otherAccounts: typeof p.otherAccounts === 'number' ? p.otherAccounts : 0,
        blocked: isBlocked,
        userId: row.userId,
        priorUserIds: Array.isArray(p.priorUserIds) ? p.priorUserIds.filter((x): x is string => typeof x === 'string') : [],
      });
    }
  }
  return {
    days,
    total: rows.length,
    truncated: rows.length >= limit,
    blocked,
    accounts: accounts.size,
    byCoupon: [...byCoupon].map(([couponCode, v]) => ({ couponCode, ...v })).sort((a, b) => b.flags - a.flags),
    byMatch,
    recent,
  };
}

export async function couponAbuseReport(prisma: PrismaService, rawDays: unknown): Promise<CouponAbuseReportDTO> {
  const n = Number(rawDays);
  const days = Math.min(COUPON_ABUSE_REPORT_MAX_DAYS, Math.max(1, Number.isFinite(n) && n > 0 ? Math.floor(n) : COUPON_ABUSE_REPORT_DEFAULT_DAYS));
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await prisma.analyticsEvent.findMany({
    where: { eventName: COUPON_ABUSE_EVENT, occurredAt: { gte: since } },
    orderBy: { occurredAt: 'desc' },
    take: REPORT_EVENT_LIMIT,
    select: { occurredAt: true, userId: true, props: true },
  });
  return buildCouponAbuseReport(rows, days);
}
