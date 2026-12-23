import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { WeeklyGrowthDTO, WeeklyGrowthMetricKey } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { GMV_ORDER_SQL, REVENUE_ORDER_SQL } from '../admin/admin-revenue';
import { NOT_INTERNAL_ACCOUNT_SQL } from '../admin/admin-source-report';
import { countFunnelBySource } from '../analytics/purchase-funnel-source';
import { findZeroResultTerms } from '../catalog/search-synonyms-zero-results.service';
import { ContentEventsService } from '../clips/content-events.service';
import { changePct, closedWeeks, sumFunnel, topSources, WEEKLY_MIN_SESSIONS, worstDrop, type ClosedWeeks } from './weekly-report.rules';

const CACHE_TTL_MS = 60_000;
const TOP_ARTICLES = 5;
const TOP_ZERO_RESULTS = 10;

interface OrderCounts {
  orders: number;
  previousOrders: number;
  repeatOrders: number;
  previousRepeatOrders: number;
  pendingOrders: number;
}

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
    const metric = (key: WeeklyGrowthMetricKey, a: number, b: number) => ({
      key,
      current: a,
      previous: b,
      changePct: changePct(a, b, current.sessions, previous.sessions),
    });
    return {
      generatedAt: now.toISOString(),
      week,
      previousWeek,
      minSessions: WEEKLY_MIN_SESSIONS,
      metrics: [
        metric('sessions', current.sessions, previous.sessions),
        metric('product_viewed', current.steps.product_viewed, previous.steps.product_viewed),
        metric('add_or_buy', current.steps.add_or_buy, previous.steps.add_or_buy),
        metric('checkout_started', current.steps.checkout_started, previous.steps.checkout_started),
        metric('orders', orders.orders, orders.previousOrders),
        metric('repeat_orders', orders.repeatOrders, orders.previousRepeatOrders),
      ],
      pendingOrders: orders.pendingOrders,
      ...topSources(currentRows, previousRows),
      worstDrop: worstDrop(current),
      articles: articles.map((a) => ({ id: a.contentId, title: a.title, productTaps: a.productTaps, orders: a.orders })),
      zeroResults: zeroResults.map((z) => ({ term: z.term, count: z.count })),
    };
  }

  /**
   * Đơn theo luật Doanh thu của admin, bỏ tài khoản nội bộ; các đơn cùng `checkoutGroup` là một lần mua. Không dùng cả NEW_CUSTOMER_SQL: luật đó còn
   * bỏ khách vãng lai, mà đơn của khách vãng lai là đơn thật. "Mua lại" là lần mua lẻ tự đặt mà trước đó cùng tài khoản đã có một lần mua lẻ tự đặt
   * cũng qua luật Doanh thu.
   */
  private async orders({ previousStart, start, end }: ClosedWeeks): Promise<OrderCounts> {
    const ts = (d: Date) => Prisma.sql`${d.toISOString()}::timestamp`;
    const rows = await this.prisma.$queryRaw<OrderCounts[]>(Prisma.sql`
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
           AND (${REVENUE_ORDER_SQL} OR ${GMV_ORDER_SQL})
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
