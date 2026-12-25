import { Prisma } from '@prisma/client';
import { VITAL_THRESHOLDS } from '@tubutree/shared-types';
import type { PrismaService } from '../../../prisma/prisma.service';

/** Cảnh báo nhóm nội bộ khi một trang đứng nhiều lượt trên máy khách. Mặc định TẮT trong mã, không có dòng seed. */
export const PAGE_FREEZE_ALERT_ENABLED_KEY = 'ops.page_freeze_alert_enabled';
/** Từ ngần này lượt khoá của một trang trong 24 giờ thì báo. */
export const PAGE_FREEZE_ALERT_MIN = 3;
/** Route do máy khách gửi lên: có trần để số đo giả không thành một loạt tin báo. */
export const PAGE_FREEZE_ALERT_MAX_ROUTES = 5;

/** Lượt xem một trang trên web có luồng chính khoá quá 2 giây (ngưỡng "kém" của `BLOCK`). */
export interface PageFreezeRow {
  route: string;
  /** Số lượt xem có đo lần khoá. */
  samples: number;
  frozen: number;
  /** Trong số `frozen`, bao nhiêu lượt khách đã đăng nhập. */
  frozenSignedIn: number;
  worstMs: number;
}

/** Xếp theo số lượt khoá, nhiều nhất trước. Mốc thời gian là `receivedAt` (giờ máy chủ). */
export async function pageFreezes(
  prisma: Pick<PrismaService, '$queryRaw'>,
  opts: { since: Date; until: Date; min: number; limit: number; customerPagesOnly?: boolean },
): Promise<PageFreezeRow[]> {
  const over = VITAL_THRESHOLDS.BLOCK[1];
  const pages = opts.customerPagesOnly ? Prisma.sql`AND e.props->>'route' !~ '^/(admin|merchant)(/|$)'` : Prisma.empty;
  const rows = await prisma.$queryRaw<PageFreezeRow[]>`
    SELECT b.route,
      count(*)::int AS samples,
      (count(*) FILTER (WHERE b.value > ${over}))::int AS frozen,
      (count(*) FILTER (WHERE b.value > ${over} AND b.auth = 'true'))::int AS "frozenSignedIn",
      max(b.value) AS "worstMs"
    FROM (
      SELECT e.props->>'route' AS route, (e.props->>'value')::float8 AS value, e.props->>'auth' AS auth
      FROM analytics_events e
      WHERE e."eventName" = 'web_vital' AND e."receivedAt" >= ${opts.since} AND e."receivedAt" <= ${opts.until}
        AND e.props->>'name' = 'BLOCK' AND jsonb_typeof(e.props->'value') = 'number' AND e.props->>'route' IS NOT NULL ${pages}
    ) b
    GROUP BY b.route
    HAVING count(*) FILTER (WHERE b.value > ${over}) >= ${opts.min}
    ORDER BY frozen DESC, b.route
    LIMIT ${opts.limit}`;
  return rows.map((r) => ({
    route: r.route,
    samples: Number(r.samples),
    frozen: Number(r.frozen),
    frozenSignedIn: Number(r.frozenSignedIn),
    worstMs: Math.round(Number(r.worstMs)),
  }));
}
