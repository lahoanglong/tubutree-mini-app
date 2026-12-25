import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { WeeklyGrowthDTO } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { GMV_ORDER_SQL, NOT_PILOT_CLEANED_SQL, REVENUE_ORDER_SQL } from '../admin/admin-revenue';
import { NOT_INTERNAL_ACCOUNT_SQL } from '../admin/admin-source-report';
import { countFunnelBySource } from '../analytics/purchase-funnel-source';
import { findZeroResultTerms } from '../catalog/search-synonyms-zero-results.service';
import { ContentEventsService } from '../clips/content-events.service';
import {
  closedWeeks,
  sumFunnel,
  topSources,
  WEEKLY_MIN_SESSIONS,
  weeklyMetrics,
  worstDrop,
  type ClosedWeeks,
  type WeeklyOrderCounts,
} from './weekly-report.rules';

const CACHE_TTL_MS = 60_000;
const TOP_ARTICLES = 5;
const TOP_ZERO_RESULTS = 10;

/** Đơn Tubu còn chờ thu tiền. COD của đơn gian hàng tự giao do đối tác thu nên không bao giờ thành doanh thu Tubu: không phải đơn chờ. */
const AWAITING_PAYMENT_SQL = Prisma.sql`(
  ${GMV_ORDER_SQL} AND o."paymentStatus" = 'UNPAID' AND NOT (o."paymentMethod" = 'COD' AND o.fulfiller = 'MERCHANT')
)`;

/**
 * Báo cáo tuần đã đóng so với tuần trước. Không có định nghĩa riêng cho phiên, bước, lượt bấm hay cụm tìm: mọi số lấy từ hàm đếm của màn gốc
 * (phễu theo kênh vào, Hiệu quả nội dung, Từ khoá tìm kiếm) với cùng khoảng ngày.
 */
@Injectable()
export class WeeklyReportService {
  private cache: { at: number; week: string; value: Promise<WeeklyGrowthDTO> } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly content: ContentEventsService,
  ) {}

  weekly(now: Date = new Date()): Promise<WeeklyGrowthDTO> {
    const weeks = closedWeeks(now);
    const age = this.cache ? now.getTime() - this.cache.at : -1;
    if (this.cache && this.cache.week === weeks.week.from && age >= 0 && age < CACHE_TTL_MS) return this.cache.value;
    const value = this.compute(weeks, now);
    const entry = { at: now.getTime(), week: weeks.week.from, value };
    this.cache = entry;
    value.catch(() => {
      if (this.cache === entry) this.cache = null;
    });
    return value;
  }

  /** Tuần tự: mỗi lần hết đệm chỉ chiếm một kết nối, giống Phễu mua. */
  private async compute(weeks: ClosedWeeks, now: Date): Promise<WeeklyGrowthDTO> {
    const { week, previousWeek, previousStart, start, end } = weeks;
    const funnel = (since: Date, until: Date) =>
      countFunnelBySource(this.prisma, since, until, 'source', Number.MAX_SAFE_INTEGER).then((r) => r.rows);
    const currentRows = await funnel(start, end);
    const previousRows = await funnel(previousStart, start);
    const orders = await this.orders(weeks);
    const articles = await this.content.topArticlesByProductTaps(week.from, week.to, TOP_ARTICLES);
    const zeroResults = await findZeroResultTerms(this.prisma, start, new Date(end.getTime() - 1), TOP_ZERO_RESULTS);

    const current = sumFunnel(currentRows);
    const previous = sumFunnel(previousRows);
    return {
      generatedAt: now.toISOString(),
      week,
      previousWeek,
      minSessions: WEEKLY_MIN_SESSIONS,
      metrics: weeklyMetrics(current, previous, orders),
      pendingOrders: orders.pendingOrders,
      ...topSources(currentRows, previousRows),
      worstDrop: worstDrop(current),
      articles: articles.map((a) => ({ id: a.contentId, title: a.title, productTaps: a.productTaps, orders: a.orders })),
      zeroResults: zeroResults.map((z) => ({ term: z.term, count: z.count, people: z.people })),
      cancelReasons: await this.cancelReasons(start, end),
    };
  }

  /**
   * Đơn bị huỷ trong tuần theo lý do, tính theo lúc huỷ chứ không theo ngày đặt. Cùng cách đếm với "Đơn": bỏ tài khoản nội bộ và đơn thử Giờ G
   * đã dọn, các đơn cùng `checkoutGroup` là một lần mua (lấy lý do của lần huỷ sau cùng). Dòng CANCELLED → CANCELLED chỉ là ghi chú.
   */
  private cancelReasons(start: Date, end: Date): Promise<WeeklyGrowthDTO['cancelReasons']> {
    return this.prisma.$queryRaw<WeeklyGrowthDTO['cancelReasons']>(Prisma.sql`
      WITH cancelled AS (
        SELECT DISTINCT ON (o."userId", COALESCE(o."checkoutGroup", o.code))
               COALESCE(h."reasonCode", 'UNKNOWN') AS key
          FROM order_status_history h
          JOIN orders o ON o.id = h."orderId"
          JOIN users u ON u.id = o."userId"
         WHERE h."toStatus" = 'CANCELLED' AND h."fromStatus" <> 'CANCELLED'
           AND h."createdAt" >= ${start.toISOString()}::timestamp AND h."createdAt" < ${end.toISOString()}::timestamp
           AND o.status = 'CANCELLED'
           AND ${NOT_INTERNAL_ACCOUNT_SQL}
           AND ${NOT_PILOT_CLEANED_SQL}
         ORDER BY o."userId", COALESCE(o."checkoutGroup", o.code), h."createdAt" DESC, h.id DESC
      )
      SELECT key, count(*)::int AS orders FROM cancelled GROUP BY key ORDER BY orders DESC, key`);
  }

  /**
   * Đơn theo luật Doanh thu của admin, bỏ tài khoản nội bộ; các đơn cùng `checkoutGroup` là một lần mua. Không dùng cả NEW_CUSTOMER_SQL: luật đó còn
   * bỏ khách vãng lai, mà đơn của khách vãng lai là đơn thật. "Mua lại" là lần mua lẻ tự đặt mà trước đó cùng tài khoản đã có một lần mua lẻ tự đặt
   * cũng qua luật Doanh thu.
   */
  private async orders({ previousStart, start, end }: ClosedWeeks): Promise<WeeklyOrderCounts> {
    const ts = (d: Date) => Prisma.sql`${d.toISOString()}::timestamp`;
    const rows = await this.prisma.$queryRaw<WeeklyOrderCounts[]>(Prisma.sql`
      WITH purchase AS (
        SELECT o."userId" AS user_id,
               COALESCE(o."checkoutGroup", o.code) AS grp,
               min(o."createdAt") AS at,
               bool_or(${REVENUE_ORDER_SQL}) AS paid,
               bool_or(o.type = 'RETAIL' AND o."placedForCustomer" = false) AS own
          FROM orders o
          JOIN users u ON u.id = o."userId"
         WHERE o."createdAt" >= ${ts(previousStart)} AND o."createdAt" < ${ts(end)}
           AND ${NOT_INTERNAL_ACCOUNT_SQL}
           AND (${REVENUE_ORDER_SQL} OR ${AWAITING_PAYMENT_SQL})
         GROUP BY 1, 2
      ),
      marked AS (
        SELECT p.at >= ${ts(start)} AS is_current,
               p.paid,
               p.paid AND p.own AND EXISTS (
                 SELECT 1 FROM orders o
                  WHERE o."userId" = p.user_id
                    AND o."createdAt" < p.at
                    AND COALESCE(o."checkoutGroup", o.code) <> p.grp
                    AND o.type = 'RETAIL' AND o."placedForCustomer" = false
                    AND ${REVENUE_ORDER_SQL}
               ) AS again
          FROM purchase p
      )
      SELECT (count(*) FILTER (WHERE is_current AND paid))::int AS "orders",
             (count(*) FILTER (WHERE NOT is_current AND paid))::int AS "previousOrders",
             (count(*) FILTER (WHERE is_current AND again))::int AS "repeatOrders",
             (count(*) FILTER (WHERE NOT is_current AND again))::int AS "previousRepeatOrders",
             (count(*) FILTER (WHERE is_current AND NOT paid))::int AS "pendingOrders"
        FROM marked`);
    return rows[0]!;
  }
}
