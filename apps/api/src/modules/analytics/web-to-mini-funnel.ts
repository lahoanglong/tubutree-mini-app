import { WEB_TO_MINI_VIAS, type WebToMiniFunnelRowDTO } from '@tubutree/shared-types';
import type { PrismaService } from '../../prisma/prisma.service';
import { ORDER_MATCH_GRACE_MINUTES, SESSION_LOOKAHEAD_HOURS } from './purchase-funnel.service';

type Count = number | bigint;
interface ClickRow {
  via: string;
  clicked: Count;
}
interface OpenRow {
  via: string;
  opened: Count;
  ordered: Count;
}
const num = (v: Count | null | undefined): number => (v == null ? 0 : Number(v));

/**
 * Khách từ web sang Mini App theo cách mở (`via`), trong [since, until):
 * - `clicked`: phiên web có bấm nút, bấm dải mời, hoặc được tự chuyển. Bấm nhiều lần trong phiên tính một.
 * - `opened`: phiên Mini App có `app_opened` mang `via` đó.
 * - `ordered`: phiên mở được, có tài khoản, và tài khoản đó có `order_placed` trên Mini App từ lúc mở tới hết phiên cộng ân hạn.
 *
 * Phiên web và phiên Mini App không chung mã nên không nối được từng người: ba số là ba tổng đặt cạnh nhau. `order_placed` gồm cả đơn chưa trả tiền.
 * Chỉ trả số đếm, không trả mã phiên hay tài khoản.
 */
export async function countWebToMini(prisma: Pick<PrismaService, '$queryRaw'>, since: Date, until: Date): Promise<WebToMiniFunnelRowDTO[]> {
  const ts = (d: Date) => d.toISOString();
  const clicks = await prisma.$queryRaw<ClickRow[]>`
    SELECT c.via AS via, count(DISTINCT c.sid) AS clicked
      FROM (
        SELECT e."sessionId" AS sid,
               CASE
                 WHEN e."eventName" = 'miniapp_smartbar_click' AND e.props->>'action' = 'open_button' THEN 'button'
                 WHEN e."eventName" = 'miniapp_smartbar_click' AND e.props->>'action' = 'open' THEN 'bar'
                 WHEN e."eventName" = 'miniapp_auto_open' AND e.props->>'result' = 'navigated' THEN 'auto'
               END AS via
          FROM "analytics_events" e
         WHERE e."receivedAt" >= ${ts(since)}::timestamp
           AND e."receivedAt" < ${ts(until)}::timestamp
           AND e."eventName" IN ('miniapp_smartbar_click', 'miniapp_auto_open')
           AND e.platform = 'web'
           AND e."sessionId" IS NOT NULL
      ) c
     WHERE c.via IS NOT NULL
     GROUP BY c.via`;
  const opens = await prisma.$queryRaw<OpenRow[]>`
    WITH o AS (
      SELECT e."sessionId" AS sid, e.props->>'via' AS via, min(e."receivedAt") AS opened_at
        FROM "analytics_events" e
       WHERE e."receivedAt" >= ${ts(since)}::timestamp
         AND e."receivedAt" < ${ts(until)}::timestamp
         AND e."eventName" = 'app_opened'
         AND e.platform = 'miniapp'
         AND e."sessionId" IS NOT NULL
         AND e.props->>'via' IS NOT NULL
       GROUP BY e."sessionId", e.props->>'via'
    ),
    s AS (
      SELECT o.via AS via, o.opened_at AS opened_at, max(e."userId") AS user_id, max(e."receivedAt") AS ended_at
        FROM o
        JOIN "analytics_events" e
          ON e."sessionId" = o.sid
         AND e.platform = 'miniapp'
         AND e."receivedAt" >= o.opened_at
       WHERE e."receivedAt" >= ${ts(since)}::timestamp
         AND e."receivedAt" < ${ts(until)}::timestamp + make_interval(hours => ${SESSION_LOOKAHEAD_HOURS}::int)
       GROUP BY o.sid, o.via, o.opened_at
    )
    SELECT s.via AS via,
           count(*) AS opened,
           count(*) FILTER (
             WHERE s.user_id IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM "analytics_events" p
                  WHERE p."eventName" = 'order_placed'
                    AND p."userId" = s.user_id
                    AND p.platform = 'miniapp'
                    AND p."receivedAt" >= s.opened_at
                    AND p."receivedAt" <= s.ended_at + make_interval(mins => ${ORDER_MATCH_GRACE_MINUTES}::int)
               )
           ) AS ordered
      FROM s
     GROUP BY s.via`;
  const clicked = new Map(clicks.map((r) => [r.via, r.clicked]));
  const opened = new Map(opens.map((r) => [r.via, r]));
  return WEB_TO_MINI_VIAS.map((via) => ({
    via,
    clicked: num(clicked.get(via)),
    opened: num(opened.get(via)?.opened),
    ordered: num(opened.get(via)?.ordered),
  }));
}
