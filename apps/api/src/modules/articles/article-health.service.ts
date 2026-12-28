import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { startOfVnDay, vnDaysBetween } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import { REVENUE_ORDER_SQL } from '../admin/admin-revenue';
import { SystemConfigService } from '../system-config/system-config.service';
import { AUTO_DRAFT_KEY, DEFAULT_HEALTH_THRESHOLDS, HEALTH_CONFIG_KEYS, HEALTH_MILESTONES, judgeArticles, milestoneOf, MIN_DAYS, type HealthMilestone, type HealthResult, type HealthThresholds } from './article-health.rules';
import { ArticleSearchStats, type SearchWindow } from './article-search-stats';
import { publicArticleWhere } from './public-article';

const DAY_MS = 86_400_000;

export interface ArticleHealthRow extends HealthResult {
  id: string;
  slug: string;
  title: string;
  ageDays: number;
  unchangedDays: number;
  /** Mốc đã đạt; null khi chưa đủ 28 ngày từ lần đăng hoặc sửa gần nhất. */
  milestone: HealthMilestone | null;
  /** Các số dưới đây đếm trong chừng này ngày gần nhất. */
  windowDays: number;
  views: number;
  productTaps: number;
  addToCarts: number;
  orders: number;
  revenue: number;
  google: { impressions: number; clicks: number } | null;
}

export interface ArticleHealthBoard {
  /** false: chưa có kỳ Google nào dùng được, mọi đề xuất chỉ dựa trên số của web và Mini App. */
  google: boolean;
  /** Cờ tự soạn đang bật: màn Sức khoẻ có nút gợi ý tiêu đề. */
  titleHelp: boolean;
  thresholds: HealthThresholds;
  items: ArticleHealthRow[];
}

const latest = (...dates: (Date | null)[]): Date => new Date(Math.max(...dates.map((d) => d?.getTime() ?? 0)));

/** Bảng sức khoẻ bài Cẩm nang: số liệu trong kỳ của từng bài và một đề xuất. Chỉ đọc. */
@Injectable()
export class ArticleHealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly search: ArticleSearchStats,
  ) {}

  async board(now = new Date()): Promise<ArticleHealthBoard> {
    const [articles, thresholds, titleHelp, windows] = await Promise.all([
      this.prisma.article.findMany({
        where: publicArticleWhere(now),
        select: { id: true, slug: true, title: true, focusKeyword: true, productIds: true, publishedAt: true, createdAt: true, contentUpdatedAt: true, reviewedAt: true },
      }),
      this.thresholds(),
      this.config.get<boolean>(AUTO_DRAFT_KEY, false).then((v) => v === true),
      Promise.all(HEALTH_MILESTONES.map(async (days): Promise<[number, SearchWindow | null]> => [days, await this.search.window(days, now)])),
    ]);
    const google = new Map(windows);

    const today = startOfVnDay(now);
    const since = (days: number): Date => new Date(today.getTime() - (days - 1) * DAY_MS);
    const aged = articles.map((a) => {
      // Bài nhập từ blog giữ ngày đăng gốc (có thể nhiều năm trước), nhưng chỉ có mặt ở đây từ `createdAt`.
      const liveAt = latest(a.publishedAt, a.createdAt);
      const unchangedDays = vnDaysBetween(latest(liveAt, a.contentUpdatedAt, a.reviewedAt), now);
      const milestone = milestoneOf(unchangedDays);
      return { a, ageDays: vnDaysBetween(liveAt, now), unchangedDays, milestone, windowDays: milestone ?? MIN_DAYS };
    });
    const counts = await this.counts(aged.map((x) => ({ id: x.a.id, from: since(x.windowDays) })), since(MIN_DAYS), since(HEALTH_MILESTONES[2]), now);

    const pageOf = (days: number, slug: string) => {
      const w = google.get(days);
      if (!w) return null;
      const n = w.pages.get(slug) ?? { impressions: 0, clicks: 0 };
      // Tệp thiếu dòng chỉ cho biết mức tối thiểu: chưa qua các ngưỡng thì là chưa biết, không phải ít.
      return w.partial && (n.impressions < thresholds.minImpressions || n.impressions <= thresholds.nearZeroImpressions) ? null : n;
    };
    const rows = aged.map((x) => {
      const n = counts.get(x.a.id);
      return {
        id: x.a.id,
        slug: x.a.slug,
        title: x.a.title,
        focusKeyword: x.a.focusKeyword,
        productCount: x.a.productIds.length,
        ageDays: x.ageDays,
        unchangedDays: x.unchangedDays,
        milestone: x.milestone,
        windowDays: x.windowDays,
        views: n?.views ?? 0,
        productTaps: n?.taps ?? 0,
        addToCarts: n?.carts ?? 0,
        orders: n?.orders ?? 0,
        revenue: n?.revenue ?? 0,
        google: pageOf(x.windowDays, x.a.slug),
        measuredViews: n?.measured ?? 0,
        longOrders: n?.longOrders ?? 0,
        recentViews: n?.recent ?? 0,
        recentClicks: pageOf(MIN_DAYS, x.a.slug)?.clicks ?? null,
      };
    });
    const results = judgeArticles(rows, thresholds, { suggestTitle: titleHelp });
    const items = rows
      .map(({ focusKeyword: _k, productCount: _p, measuredViews: _m, longOrders: _o, recentViews: _v, recentClicks: _c, ...row }): ArticleHealthRow => ({ ...row, ...results.get(row.id)! }))
      .sort((x, y) => y.views - x.views || x.id.localeCompare(y.id));
    return { google: windows.some(([, w]) => w !== null), titleHelp, thresholds, items };
  }

  private async thresholds(): Promise<HealthThresholds> {
    const names = Object.keys(HEALTH_CONFIG_KEYS) as (keyof HealthThresholds)[];
    const values = await Promise.all(names.map((n) => this.config.get<number>(HEALTH_CONFIG_KEYS[n], DEFAULT_HEALTH_THRESHOLDS[n])));
    return Object.fromEntries(names.map((n, i) => [n, values[i]])) as unknown as HealthThresholds;
  }

  /**
   * Mỗi bài một mốc bắt đầu riêng, vẫn chỉ hai truy vấn. Luật đơn và doanh thu giống `ContentEventsService.stats`.
   * `measured`: lượt xem ở nơi đã ghi được lượt bấm sản phẩm từ trước kỳ. Bản web và Mini App cũ không gửi lượt bấm của bài, nên lượt xem từ đó không có nghĩa là không ai bấm.
   */
  private async counts(windows: { id: string; from: Date }[], recentFrom: Date, longFrom: Date, now: Date) {
    type Counts = { views: number; measured: number; taps: number; carts: number; recent: number; orders: number; longOrders: number; revenue: number };
    const out = new Map<string, Counts>();
    if (windows.length === 0) return out;
    const w = Prisma.sql`unnest(${windows.map((x) => x.id)}::text[], ${windows.map((x) => x.from.toISOString())}::timestamp[]) AS w(id, since)`;
    const [events, orders] = await Promise.all([
      this.prisma.$queryRaw<{ id: string; views: number; measured: number; taps: number; carts: number; recent: number }[]>(Prisma.sql`
        WITH tracked AS (
          SELECT platform, MIN("createdAt") AS since FROM content_events
          WHERE "contentType" = 'ARTICLE' AND kind IN ('PRODUCT_TAP', 'ADD_TO_CART')
          GROUP BY platform
        )
        SELECT w.id,
               COUNT(*) FILTER (WHERE e.kind = 'ARTICLE_VIEW')::int AS views,
               COUNT(*) FILTER (WHERE e.kind = 'ARTICLE_VIEW' AND tracked.since <= w.since)::int AS measured,
               COUNT(*) FILTER (WHERE e.kind = 'PRODUCT_TAP')::int AS taps,
               COUNT(*) FILTER (WHERE e.kind = 'ADD_TO_CART')::int AS carts,
               COUNT(*) FILTER (WHERE e.kind = 'ARTICLE_VIEW' AND e."createdAt" >= ${recentFrom})::int AS recent
        FROM ${w}
        JOIN content_events e ON e."contentType" = 'ARTICLE' AND e."contentId" = w.id AND e."createdAt" >= w.since AND e."createdAt" <= ${now}
        LEFT JOIN tracked ON tracked.platform = e.platform
        GROUP BY w.id`),
      this.prisma.$queryRaw<{ id: string; orders: number; longOrders: number; revenue: bigint }[]>(Prisma.sql`
        SELECT w.id,
               COUNT(DISTINCT COALESCE(o."checkoutGroup", o.code)) FILTER (WHERE o."createdAt" >= w.since)::int AS orders,
               COUNT(DISTINCT COALESCE(o."checkoutGroup", o.code))::int AS "longOrders",
               COALESCE(SUM(o.total - COALESCE(pr.refund, 0)) FILTER (WHERE o."createdAt" >= w.since), 0)::bigint AS revenue
        FROM ${w}
        JOIN orders o ON o."contentSourceType" = 'ARTICLE' AND o."contentSourceId" = w.id AND o."createdAt" >= ${longFrom} AND o."createdAt" <= ${now}
        LEFT JOIN LATERAL (
          SELECT SUM(r."refundAmount" + r."shippingRefund") AS refund
          FROM return_requests r
          WHERE r."orderId" = o.id AND r.status = 'APPROVED'
        ) pr ON true
        WHERE ${REVENUE_ORDER_SQL}
        GROUP BY w.id`),
    ]);
    for (const { id, ...e } of events) out.set(id, { ...e, orders: 0, longOrders: 0, revenue: 0 });
    for (const o of orders)
      out.set(o.id, { ...(out.get(o.id) ?? { views: 0, measured: 0, taps: 0, carts: 0, recent: 0 }), orders: o.orders, longOrders: o.longOrders, revenue: Number(o.revenue) });
    return out;
  }
}
