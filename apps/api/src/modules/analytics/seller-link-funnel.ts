import { FUNNEL_OTHER_KEY, PURCHASE_FUNNEL_STEPS, type PurchaseFunnelSourceRowDTO, type PurchaseFunnelStep } from '@tubutree/shared-types';
import type { PrismaService } from '../../prisma/prisma.service';
import { REVENUE_ORDER_SQL } from '../admin/admin-revenue';

/** Sau khi mở link ngần này ngày, việc khách làm trên cùng máy vẫn tính cho link đó. Trình duyệt giữ link cùng hạn (apps/web/src/lib/seller-link.ts). */
export const SELLER_LINK_DAYS = 7;
/** Người bán tự đặt tên link nên số dòng không có trần; phần đuôi gộp một dòng. */
export const SELLER_LINK_LIMIT = 100;

type Count = number | bigint;
interface LinkQueryRow {
  key: string;
  sessions: Count;
  product_viewed: Count;
  add_or_buy: Count;
  checkout_started: Count;
  place_order_click: Count;
  order_placed: Count;
  paid: Count;
}

const toRow = (r: LinkQueryRow): PurchaseFunnelSourceRowDTO => ({
  key: r.key,
  sessions: Number(r.sessions),
  steps: Object.fromEntries(PURCHASE_FUNNEL_STEPS.map((s) => [s, Number(r[s])])) as Record<PurchaseFunnelStep, number>,
  paid: Number(r.paid),
});

/**
 * Phễu mua chia theo link người bán gửi tay. Khác hai cách chia `source`/`campaign` ở chỗ dùng link mở GẦN NHẤT trong 7 ngày thay cho chạm đầu:
 * link này gửi cho người đã biết Tubu, chạm đầu của họ có từ trước.
 *
 * - `sessions`: phiên có mở link. Các bước trên trang: phiên của cùng máy, xét link mở gần nhất trước việc đó (giờ máy khách, cùng một đồng hồ).
 * - `add_or_buy` gồm cả gói Refill và phiên vào thanh toán: nút thêm nhanh trên thẻ sản phẩm không phát `pdp_action`. Nút thêm cả bộ không phát sự kiện nào.
 * - `order_placed` và `paid` đếm LẦN MUA (đơn tách kiện là một) theo link ghi trong sự kiện đặt đơn, nên có cả đơn của khách không đăng nhập.
 *   Bỏ đơn chỉ có quà. `paid` theo đúng luật Doanh thu: đã thu tiền, hoặc COD do Tubu giao xong.
 * - Bỏ cả máy từng đăng nhập ADMIN hoặc STAFF: người bán bấm thử link của mình, và sự kiện gửi lúc đóng tab không kèm tài khoản.
 */
export async function countFunnelBySellerLink(
  prisma: Pick<PrismaService, '$queryRaw'>,
  since: Date,
  until: Date,
  limit: number = SELLER_LINK_LIMIT,
): Promise<{ rows: PurchaseFunnelSourceRowDTO[]; other: PurchaseFunnelSourceRowDTO | null }> {
  const from = since.toISOString();
  const to = until.toISOString();
  const raw = await prisma.$queryRaw<LinkQueryRow[]>`
    WITH raw_opens AS MATERIALIZED (
      SELECT e."anonymousId" AS device, e."sessionId" AS sid, e."occurredAt" AS at, e."receivedAt" AS received, e.props->>'link' AS link
        FROM "analytics_events" e
       WHERE e."eventName" = 'seller_link_opened'
         AND e.platform = 'web'
         AND e."receivedAt" >= ${from}::timestamp - make_interval(days => ${SELLER_LINK_DAYS}::int)
         AND e."receivedAt" < ${to}::timestamp
         AND e."anonymousId" IS NOT NULL
         AND e."sessionId" IS NOT NULL
    ),
    staff_devices AS MATERIALIZED (
      SELECT DISTINCT e."anonymousId" AS device
        FROM "analytics_events" e
        JOIN "users" u ON u.id = e."userId"
       WHERE e."anonymousId" IN (SELECT device FROM raw_opens)
         AND u.role IN ('ADMIN', 'STAFF')
    ),
    opens AS MATERIALIZED (
      SELECT * FROM raw_opens r WHERE NOT EXISTS (SELECT 1 FROM staff_devices s WHERE s.device = r.device)
    ),
    visits AS (
      SELECT link, count(DISTINCT sid) AS sessions FROM opens WHERE received >= ${from}::timestamp GROUP BY link
    ),
    credited AS (
      SELECT DISTINCT ON (e.id) o.link, e."sessionId" AS sid, e."eventName" AS name, e.props
        FROM "analytics_events" e
        JOIN opens o ON o.device = e."anonymousId"
                    AND o.at <= e."occurredAt"
                    AND o.at > e."occurredAt" - make_interval(days => ${SELLER_LINK_DAYS}::int)
       WHERE e.platform = 'web'
         AND e."eventName" IN ('product_viewed', 'pdp_action', 'refill_swap_applied', 'checkout_started', 'checkout_step')
         AND e."receivedAt" >= ${from}::timestamp
         AND e."receivedAt" < ${to}::timestamp
       ORDER BY e.id, o.at DESC
    ),
    acts AS (
      SELECT link,
             count(DISTINCT sid) FILTER (WHERE name = 'product_viewed') AS product_viewed,
             count(DISTINCT sid) FILTER (
               WHERE name IN ('checkout_started', 'refill_swap_applied')
                  OR (name = 'pdp_action' AND props->>'action' IN ('add_to_cart', 'buy_now'))
             ) AS add_or_buy,
             count(DISTINCT sid) FILTER (WHERE name = 'checkout_started') AS checkout_started,
             count(DISTINCT sid) FILTER (WHERE name = 'checkout_step' AND props->>'step' = 'place_order_click') AS place_order_click
        FROM credited
       GROUP BY link
    ),
    purchases AS (
      SELECT p.props->>'sellerLink' AS link, COALESCE(o."checkoutGroup", o.id) AS purchase, bool_or(${REVENUE_ORDER_SQL}) AS paid
        FROM "analytics_events" p
        JOIN "orders" o ON o.id = p.props->>'orderId' AND o."deletedAt" IS NULL
        JOIN "users" u ON u.id = o."userId"
       WHERE p."eventName" = 'order_placed'
         AND p."occurredAt" >= ${from}::timestamp
         AND p."occurredAt" < ${to}::timestamp
         AND p.props->>'sellerLink' IS NOT NULL
         AND o.subtotal > 0
         AND u.role NOT IN ('ADMIN', 'STAFF')
       GROUP BY 1, 2
    ),
    bought AS (
      SELECT link, count(*) AS order_placed, count(*) FILTER (WHERE paid) AS paid FROM purchases GROUP BY link
    ),
    links AS (
      SELECT link FROM visits UNION SELECT link FROM acts UNION SELECT link FROM bought
    )
    SELECT l.link AS key,
           COALESCE(v.sessions, 0) AS sessions,
           COALESCE(a.product_viewed, 0) AS product_viewed,
           COALESCE(a.add_or_buy, 0) AS add_or_buy,
           COALESCE(a.checkout_started, 0) AS checkout_started,
           COALESCE(a.place_order_click, 0) AS place_order_click,
           COALESCE(b.order_placed, 0) AS order_placed,
           COALESCE(b.paid, 0) AS paid
      FROM links l
      LEFT JOIN visits v ON v.link = l.link
      LEFT JOIN acts a ON a.link = l.link
      LEFT JOIN bought b ON b.link = l.link
     ORDER BY COALESCE(b.paid, 0) DESC, COALESCE(b.order_placed, 0) DESC, COALESCE(v.sessions, 0) DESC, l.link`;
  const rows = raw.map(toRow);
  if (rows.length <= limit) return { rows, other: null };
  const other = toRow({ key: FUNNEL_OTHER_KEY, sessions: 0, product_viewed: 0, add_or_buy: 0, checkout_started: 0, place_order_click: 0, order_placed: 0, paid: 0 });
  for (const r of rows.slice(limit)) {
    other.sessions += r.sessions;
    other.paid = (other.paid ?? 0) + (r.paid ?? 0);
    for (const s of PURCHASE_FUNNEL_STEPS) other.steps[s] += r.steps[s];
  }
  return { rows: rows.slice(0, limit), other };
}
