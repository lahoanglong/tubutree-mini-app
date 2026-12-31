import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { GMV_ORDER_SQL, NOT_PILOT_CLEANED_SQL, REVENUE_ORDER_SQL, foldRevenueRows, type RevenueRow } from './admin-revenue';
import { orderPlatformLabel, orderSourceLabel } from './order-channel';
import { resolveReportRange } from './report-range';
import { CAMPAIGN_PREFIX, NEW_CUSTOMER_SQL, NO_CAMPAIGN, SOURCE_REPORT_MAX_SOURCES, SOURCE_REPORT_WINDOW_DAYS, foldSourceRows, type SourceRow } from './admin-source-report';
import { vnDateKey } from '../../common/vn-time';
import { SIGNED_IN_ACTIVE_USER_SQL } from '../../common/real-user';
import { REVIEW_FUNNEL_DEFAULT_WEEKS, REVIEW_FUNNEL_MAX_WEEKS, foldReviewFunnel, type FunnelProductRow, type FunnelWeekRow } from './review-funnel';
import { foldVerticalFunnel, type VerticalOrderRow } from './vertical-funnel-report';
import { CART_FUNNEL_EVENTS, REMINDER_CONVERSION_HOURS, foldCartAbandonment } from './cart-abandonment-report';

/** Báo cáo theo ngày × kênh là một nhóm nhỏ mỗi ngày; một năm là đủ cho kế toán và vẫn bị chặn trên. */
export const REVENUE_REPORT_MAX_DAYS = 366;

/** Bảng nguồn × tuần nối khách với đơn của họ, nặng hơn báo cáo doanh thu nên giới hạn hẹp hơn. */
export const SOURCE_REPORT_MAX_DAYS = 180;

/** Phễu giỏ hàng chỉ đọc bảng sự kiện, một năm là trần hợp lý. */
export const CART_ABANDONMENT_MAX_DAYS = 180;

/** Phễu theo mảng đọc từng đơn trong khoảng ngày: giữ trần hẹp như báo cáo nguồn. */
export const VERTICAL_FUNNEL_MAX_DAYS = 90;

const UNKNOWN = 'unknown';

@Injectable()
export class AdminReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Doanh thu theo ngày đặt (giờ VN) × kênh (Order.source) trong khoảng ngày. "Doanh thu" dùng đúng định nghĩa của KPI tổng
   * quan (admin-revenue.ts): đơn huỷ/trả/đã hoàn không tính, COD đối tác không tính, phần đã hoàn một phần được trừ.
   * Tiền ghi về NGÀY ĐẶT của đơn (không phải ngày thanh toán hay ngày hoàn), nên số cùng ngày khớp danh sách đơn lọc theo ngày.
   */
  async revenueReport(q: { from?: string; to?: string }, now = new Date()) {
    const range = resolveReportRange(q.from, q.to, { maxDays: REVENUE_REPORT_MAX_DAYS, now });
    const [rows, newUsers] = await Promise.all([
      this.prisma.$queryRaw<
        {
          day: string;
          channel: string;
          platform: string;
          orders: number;
          cancelled: number;
          paid_orders: number;
          gross: bigint;
          partial_refund: bigint;
          gmv: bigint;
        }[]
      >(Prisma.sql`
        -- createdAt là timestamp không múi giờ lưu UTC; VN cố định UTC+7, không DST (cùng cách với analytics-aggregation).
        SELECT to_char(o."createdAt" + interval '7 hours', 'YYYY-MM-DD') AS day,
               COALESCE(o.source, ${UNKNOWN}) AS channel,
               COALESCE(o.platform, ${UNKNOWN}) AS platform,
               COUNT(*)::int AS orders,
               COUNT(*) FILTER (WHERE o.status IN ('CANCELLED', 'RETURNED'))::int AS cancelled,
               COUNT(*) FILTER (WHERE ${REVENUE_ORDER_SQL})::int AS paid_orders,
               COALESCE(SUM(o.total) FILTER (WHERE ${REVENUE_ORDER_SQL}), 0)::bigint AS gross,
               COALESCE(SUM(pr.refund) FILTER (WHERE ${REVENUE_ORDER_SQL}), 0)::bigint AS partial_refund,
               COALESCE(SUM(o.total) FILTER (WHERE ${GMV_ORDER_SQL}), 0)::bigint AS gmv
        FROM orders o
        LEFT JOIN LATERAL (
          SELECT SUM(r."refundAmount" + r."shippingRefund") AS refund
          FROM return_requests r
          WHERE r."orderId" = o.id AND r.status = 'APPROVED'
        ) pr ON true
        WHERE o."createdAt" >= ${range.start} AND o."createdAt" < ${range.end} AND o."deletedAt" IS NULL
        GROUP BY 1, 2, 3`),
      this.prisma
        .$queryRaw<{ n: number }[]>(
          Prisma.sql`SELECT COUNT(*)::int AS n FROM users u WHERE u."createdAt" >= ${range.start} AND u."createdAt" < ${range.end} AND ${NEW_CUSTOMER_SQL}`,
        )
        .then((r) => r[0]?.n ?? 0),
    ]);
    const folded = foldRevenueRows(
      rows.map(
        (r): RevenueRow => ({
          day: r.day,
          channel: r.channel,
          platform: r.platform,
          orders: r.orders,
          cancelled: r.cancelled,
          paidOrders: r.paid_orders,
          gross: Number(r.gross),
          partialRefund: Number(r.partial_refund),
          gmv: Number(r.gmv),
        }),
      ),
    );
    const channelLabel = (key: string) => orderSourceLabel(key === UNKNOWN ? null : key);
    const platformLabel = (key: string) => orderPlatformLabel(key === UNKNOWN ? null : key);
    return {
      range: { from: range.from, to: range.to, days: range.days },
      basis: 'ngày đặt đơn, giờ Việt Nam',
      totals: { ...folded.totals, newUsers },
      byDay: folded.byDay.map((d) => ({ ...d, label: channelLabel(d.channel) })),
      byChannel: folded.byChannel.map((c) => ({ ...c, label: channelLabel(c.key) })),
      byPlatform: folded.byPlatform.map((p) => ({ ...p, label: platformLabel(p.key) })),
    };
  }

  /**
   * Phễu đánh giá cho admin (chỉ đọc, chỉ số đếm, không dữ liệu cá nhân): đơn mua lẻ giao xong theo TUẦN GIAO (giờ VN, thứ Hai đầu tuần) →
   * tài khoản có kênh nhận tin → đã gửi tin mời → có đánh giá trong app → có ảnh/video; và các món bán nhiều mà ít đơn được đánh giá.
   * Cửa sổ `weeks` tuần (mặc định 8, tối đa 26) gồm cả tuần hiện tại.
   */
  async reviewFunnel(weeksRaw?: number) {
    const weeks = Math.min(REVIEW_FUNNEL_MAX_WEEKS, Math.max(1, Math.floor(Number(weeksRaw) || REVIEW_FUNNEL_DEFAULT_WEEKS)));
    // deliveredAt là timestamp không múi giờ lưu UTC: mốc cắt cũng phải ở dạng timestamp UTC (không so với timestamptz qua TimeZone của phiên).
    const since = Prisma.sql`(((date_trunc('week', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') - ${(weeks - 1) * 7} * interval '1 day') AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'UTC')`;
    const delivered = Prisma.sql`o.status::text = 'DELIVERED' AND o.type::text = 'RETAIL' AND o."placedForCustomer" = false AND o."deliveredAt" >= ${since}`;
    const [weekRows, productRows] = await Promise.all([
      this.prisma.$queryRaw<FunnelWeekRow[]>(Prisma.sql`
        SELECT (date_trunc('week', (o."deliveredAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh'))::date::text AS week,
               COUNT(*)::int AS delivered,
               COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = o."userId" AND ${SIGNED_IN_ACTIVE_USER_SQL}))::int AS eligible,
               COUNT(*) FILTER (WHERE o."reviewInvitedAt" IS NOT NULL)::int AS invited,
               COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM reviews r WHERE r."orderId" = o.id AND r.source::text = 'APP'))::int AS reviewed,
               COUNT(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM reviews r WHERE r."orderId" = o.id AND r.source::text = 'APP' AND (cardinality(r."imageVersions") > 0 OR r."videoUrl" IS NOT NULL)
               ))::int AS "withMedia"
        FROM orders o
        WHERE ${delivered}
        GROUP BY 1
        ORDER BY 1`),
      this.prisma.$queryRaw<FunnelProductRow[]>(Prisma.sql`
        WITH lines AS (
          SELECT DISTINCT o.id AS order_id, v."productId" AS product_id
          FROM orders o
          JOIN order_items oi ON oi."orderId" = o.id AND oi."isGift" = false
          JOIN variations v ON v.id = oi."variationId"
          WHERE ${delivered}
        )
        SELECT p.id AS "productId", p.name,
               COUNT(*)::int AS lines,
               COUNT(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM reviews r WHERE r."orderId" = l.order_id AND r."productId" = l.product_id AND r.source::text = 'APP'
               ))::int AS reviewed
        FROM lines l
        JOIN products p ON p.id = l.product_id
        GROUP BY p.id, p.name`),
    ]);
    return { enabled: true as const, windowWeeks: weeks, ...foldReviewFunnel({ weeks: weekRows, products: productRows }) };
  }

  /**
   * Tỉ lệ bỏ giỏ cho admin (chỉ đọc): phễu thêm giỏ → vào thanh toán → đặt đơn theo người trong khoảng ngày, bước khách bỏ thanh toán, hiệu quả lượt nhắc
   * giỏ bỏ dở, và số giỏ đang nằm trong khung chờ nhắc. Không trả dữ liệu cá nhân (chỉ số đếm).
   */
  async cartAbandonmentReport(
    q: { from?: string; to?: string },
    cfg: { minHours: number; maxHours: number },
    now = new Date(),
  ) {
    const range = resolveReportRange(q.from, q.to, { maxDays: CART_ABANDONMENT_MAX_DAYS, now });
    const events = Prisma.join([...CART_FUNNEL_EVENTS]);
    const [funnel, notOrdered, steps, reminders, open] = await Promise.all([
      this.prisma.$queryRaw<{ eventName: string; actors: number; events: number }[]>(Prisma.sql`
        SELECT "eventName", COUNT(DISTINCT COALESCE("userId", "anonymousId"))::int AS actors, COUNT(*)::int AS events
        FROM analytics_events
        WHERE "eventName" IN (${events}) AND "occurredAt" >= ${range.start} AND "occurredAt" < ${range.end}
          AND NOT EXISTS (
            SELECT 1 FROM orders d
            WHERE "eventName" = 'order_placed' AND d.id = analytics_events.props->>'orderId' AND d."deletedAt" IS NOT NULL
          )
        GROUP BY "eventName"`),
      this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS n FROM (
          SELECT DISTINCT COALESCE("userId", "anonymousId") AS actor FROM analytics_events
          WHERE "eventName" = 'add_to_cart' AND "occurredAt" >= ${range.start} AND "occurredAt" < ${range.end}
            AND COALESCE("userId", "anonymousId") IS NOT NULL
        ) a
        WHERE NOT EXISTS (
          SELECT 1 FROM analytics_events p
          WHERE p."eventName" = 'order_placed' AND p."occurredAt" >= ${range.start} AND p."occurredAt" < ${range.end}
            AND NOT EXISTS (SELECT 1 FROM orders d WHERE d.id = p.props->>'orderId' AND d."deletedAt" IS NOT NULL)
            AND COALESCE(p."userId", p."anonymousId") = a.actor
        )`),
      this.prisma.$queryRaw<{ step: string | null; events: number }[]>(Prisma.sql`
        SELECT props->>'lastStep' AS step, COUNT(*)::int AS events FROM analytics_events
        WHERE "eventName" = 'checkout_abandoned' AND "occurredAt" >= ${range.start} AND "occurredAt" < ${range.end}
        GROUP BY 1`),
      this.prisma.$queryRaw<{ reminded: number; ordered: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS reminded,
               COUNT(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM orders o
                 WHERE o."userId" = c."userId" AND ${GMV_ORDER_SQL}
                   AND o."createdAt" >= c."abandonRemindedAt"
                   AND o."createdAt" < c."abandonRemindedAt" + ${Prisma.raw(`interval '${REMINDER_CONVERSION_HOURS} hours'`)}
               ))::int AS ordered
        FROM carts c
        WHERE c."abandonRemindedAt" >= ${range.start} AND c."abandonRemindedAt" < ${range.end}`),
      this.prisma.cart.count({
        where: {
          updatedAt: { lte: new Date(now.getTime() - cfg.minHours * 3_600_000), gte: new Date(now.getTime() - cfg.maxHours * 3_600_000) },
          items: { some: {} },
        },
      }),
    ]);
    return {
      range: { from: range.from, to: range.to, days: range.days },
      ...foldCartAbandonment({
        funnel,
        addedNotOrderedActors: notOrdered[0]?.n ?? 0,
        abandonedSteps: steps,
        reminded: reminders[0]?.reminded ?? 0,
        orderedAfterReminder: reminders[0]?.ordered ?? 0,
        openCartsInWindow: open,
      }),
    };
  }

  /**
   * Phễu đơn theo ba mảng (Gia dụng / Thực phẩm Chợ Deli / Hoa La Vie Est Belle) cộng nhóm đơn lẫn: đặt → xác nhận → giao xong, huỷ/trả, GMV. Chỉ đọc,
   * chỉ số đếm và tiền, không tên, SĐT hay địa chỉ. Mảng của đơn suy từ hàng trong đơn (SKU Chợ Deli, slug lveb-). Các bước "xem sản phẩm" và "thêm giỏ" chưa có
   * theo mảng vì sự kiện phía khách không mang mảng hàng; cần sửa web và Mini rồi mới tách được.
   */
  async verticalFunnelReport(q: { from?: string; to?: string }, now = new Date()) {
    const range = resolveReportRange(q.from, q.to, { maxDays: VERTICAL_FUNNEL_MAX_DAYS, now });
    const rows = await this.prisma.$queryRaw<VerticalOrderRow[]>(Prisma.sql`
      SELECT o.status::text AS status, o."paymentStatus"::text AS "paymentStatus", o.total::int AS total,
             COALESCE(array_agg(v.sku) FILTER (WHERE oi.id IS NOT NULL), '{}') AS skus,
             COALESCE(array_agg(oi."productSlug") FILTER (WHERE oi.id IS NOT NULL), '{}') AS slugs
      FROM orders o
      LEFT JOIN order_items oi ON oi."orderId" = o.id
      LEFT JOIN variations v ON v.id = oi."variationId"
      WHERE o."createdAt" >= ${range.start} AND o."createdAt" < ${range.end}
        AND o.type = 'RETAIL' AND ${NOT_PILOT_CLEANED_SQL} AND o."deletedAt" IS NULL
      GROUP BY o.id`);
    return { range: { from: range.from, to: range.to, days: range.days }, verticals: foldVerticalFunnel(rows) };
  }

  /**
   * Khách mới theo nguồn chạm đầu (User.firstTouchSource) × tuần tạo tài khoản (thứ Hai đầu tuần, giờ VN): bao nhiêu khách có đơn
   * đầu trong 30 ngày sau khi tạo, bao nhiêu có đơn hai trong 30 ngày sau đơn đầu, và doanh thu 30 ngày đầu của nhóm (cùng định nghĩa
   * doanh thu với KPI: admin-revenue.ts). `by=campaign` nhóm theo chiến dịch chạm đầu (User.firstTouchCampaign, vd card-2611) thay cho nguồn. "Đơn" là đơn còn hiệu lực (đã xác nhận trở đi, không huỷ/trả, không còn chờ thanh toán);
   * các đơn cùng checkoutGroup (một lần thanh toán tách theo nơi giao) tính là một lần mua, còn doanh thu vẫn cộng từng đơn.
   *
   * "Khách mới" theo NEW_CUSTOMER_SQL (không tính tài khoản ADMIN/STAFF, phiên khách vãng lai guest_ chưa đăng nhập kể cả khi đã đặt đơn, dòng khách vãng lai đã gộp, khách cũ được gắn nguồn lúc gộp;
   * xem impl/source.md mục 3), cùng định nghĩa với thẻ "Khách mới" của revenueReport. Khách chưa có nguồn (tài khoản trước khi có cột) vào "Không rõ".
   */
  async sourceReport(q: { from?: string; to?: string; by?: 'source' | 'campaign' }, now = new Date()) {
    const dimension = q.by === 'campaign' ? Prisma.sql`CASE WHEN NULLIF(u."firstTouchCampaign", '') IS NULL THEN ${NO_CAMPAIGN} ELSE ${CAMPAIGN_PREFIX} || u."firstTouchCampaign" END` : Prisma.sql`COALESCE(u."firstTouchSource", ${UNKNOWN})`;
    const range = resolveReportRange(q.from, q.to, { maxDays: SOURCE_REPORT_MAX_DAYS, now });
    const window = Prisma.raw(`interval '${SOURCE_REPORT_WINDOW_DAYS} days'`);
    const window2 = Prisma.raw(`interval '${SOURCE_REPORT_WINDOW_DAYS * 2} days'`);
    const rows = await this.prisma.$queryRaw<
      { week: string; source: string; new_users: number; first_order_users: number; second_order_users: number; revenue: bigint }[]
    >(Prisma.sql`
      WITH cohort AS (
        SELECT u.id,
               u."createdAt" AS created_at,
               ${dimension} AS source,
               to_char(date_trunc('week', u."createdAt" + interval '7 hours'), 'YYYY-MM-DD') AS week
        FROM users u
        WHERE u."createdAt" >= ${range.start} AND u."createdAt" < ${range.end}
          AND ${NEW_CUSTOMER_SQL}
      ),
      purchase AS (
        -- Checkout tách một lần thanh toán thành nhiều đơn (mỗi nơi giao một đơn, cùng checkoutGroup): đó là MỘT lần mua.
        SELECT c.id AS user_id,
               COALESCE(o."checkoutGroup", o.code) AS purchase_key,
               MIN(o."createdAt") AS at
        FROM cohort c
        JOIN orders o ON o."userId" = c.id
        WHERE ${GMV_ORDER_SQL}
          AND o."createdAt" >= c.created_at AND o."createdAt" < c.created_at + ${window2}
        GROUP BY c.id, COALESCE(o."checkoutGroup", o.code)
      ),
      -- Một lần gộp theo khách thay cho các CTE tự join: Postgres không có thống kê cho CTE nên ước 1 dòng, và ở kế hoạch
      -- generic (Prisma tái dùng câu đã prepare từ lần gọi thứ 6) chọn Nested Loop bình phương theo số khách mới.
      by_user AS (
        SELECT p.user_id,
               (array_agg(p.at ORDER BY p.at, p.purchase_key))[1] AS first_at,
               (array_agg(p.at ORDER BY p.at, p.purchase_key))[2] AS second_at
        FROM purchase p
        GROUP BY p.user_id
      ),
      revenue AS (
        SELECT c.id AS user_id, SUM(o.total - COALESCE(pr.refund, 0)) AS amount
        FROM cohort c
        JOIN orders o ON o."userId" = c.id
        LEFT JOIN LATERAL (
          SELECT SUM(r."refundAmount" + r."shippingRefund") AS refund
          FROM return_requests r
          WHERE r."orderId" = o.id AND r.status = 'APPROVED'
        ) pr ON true
        WHERE ${REVENUE_ORDER_SQL}
          AND o."createdAt" >= c.created_at AND o."createdAt" < c.created_at + ${window}
        GROUP BY c.id
      )
      SELECT c.week, c.source,
             COUNT(*)::int AS new_users,
             (COUNT(*) FILTER (WHERE b.first_at < c.created_at + ${window}))::int AS first_order_users,
             (COUNT(*) FILTER (WHERE b.first_at < c.created_at + ${window} AND b.second_at <= b.first_at + ${window}))::int AS second_order_users,
             COALESCE(SUM(r.amount), 0)::bigint AS revenue
      FROM cohort c
      LEFT JOIN by_user b ON b.user_id = c.id
      LEFT JOIN revenue r ON r.user_id = c.id
      GROUP BY c.week, c.source`);
    const folded = foldSourceRows(
      rows.map(
        (r): SourceRow => ({
          week: r.week,
          source: r.source,
          newUsers: r.new_users,
          firstOrderUsers: r.first_order_users,
          secondOrderUsers: r.second_order_users,
          revenue: Number(r.revenue),
        }),
      ),
      { maxSources: SOURCE_REPORT_MAX_SOURCES, today: vnDateKey(now) },
    );
    return {
      range: { from: range.from, to: range.to, days: range.days },
      windowDays: SOURCE_REPORT_WINDOW_DAYS,
      ...folded,
    };
  }
}
