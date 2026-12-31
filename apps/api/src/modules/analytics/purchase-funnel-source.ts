import { Prisma } from '@prisma/client';
import {
  FUNNEL_OTHER_KEY,
  FUNNEL_UNKNOWN_KEY,
  PURCHASE_FUNNEL_STEPS,
  type FunnelSourceDimension,
  type PurchaseFunnelSourceRowDTO,
  type PurchaseFunnelStep,
} from '@tubutree/shared-types';
import type { PrismaService } from '../../prisma/prisma.service';
import { ORDER_MATCH_GRACE_MINUTES, SESSION_LOOKAHEAD_HOURS, SESSION_LOOKBACK_HOURS } from './purchase-funnel.service';
import { VITAL_EVENT_NAMES } from './vitals/vitals-rules';

/**
 * Số kênh hiện riêng; phần còn lại gộp thành một dòng để bảng không dài vô hạn (`campaign` có thể rất nhiều giá trị).
 * Đủ cho 12 nhãn web suy ra từ trang giới thiệu cộng các nguồn có mã (sàn, OA, CTV, thẻ hộp hàng) và "(không rõ)".
 */
export const FUNNEL_SOURCE_LIMIT = 24;

type Count = number | bigint;
interface SourceQueryRow {
  key: string | null;
  sessions: Count;
  product_viewed: Count;
  add_or_buy: Count;
  checkout_started: Count;
  place_order_click: Count;
  order_placed: Count;
}
const num = (v: Count | null | undefined): number => (v == null ? 0 : Number(v));

/** Tên cột chỉ lấy từ danh sách cố định (không bao giờ ghép từ chuỗi của người gọi). */
const COLUMN: Record<FunnelSourceDimension, Prisma.Sql> = {
  source: Prisma.raw('"entrySource"'),
  campaign: Prisma.raw('"campaign"'),
};

const emptySteps = (): Record<PurchaseFunnelStep, number> => ({ product_viewed: 0, add_or_buy: 0, checkout_started: 0, place_order_click: 0, order_placed: 0 });

/**
 * Phễu mua chia theo kênh vào. Cùng định nghĩa PHIÊN và BƯỚC với `countPurchaseFunnel` (phiên thuộc cửa sổ chứa sự kiện đầu của nó, bỏ số đo
 * tốc độ, `order_placed` ghép theo tài khoản + nền tảng trong khoảng phiên cộng ân hạn), chỉ thêm khoá kênh: giá trị KHÔNG rỗng đầu tiên theo
 * thời gian của `entrySource` / `campaign` trong phiên (nguồn chạm đầu). Phiên không có giá trị nào vào nhóm `(không rõ)`.
 * Chỉ trả số đếm, không trả mã phiên, tài khoản hay mã giới thiệu.
 */
export async function countFunnelBySource(
  prisma: Pick<PrismaService, '$queryRaw'>,
  since: Date,
  until: Date,
  dimension: FunnelSourceDimension,
  limit: number = FUNNEL_SOURCE_LIMIT,
): Promise<{ rows: PurchaseFunnelSourceRowDTO[]; other: PurchaseFunnelSourceRowDTO | null }> {
  const col = COLUMN[dimension];
  const ts = (d: Date) => d.toISOString();
  const raw = await prisma.$queryRaw<SourceQueryRow[]>`
    WITH s AS (
      SELECT e."sessionId" AS sid,
             e.platform AS platform,
             (array_agg(e.${col} ORDER BY e."receivedAt") FILTER (WHERE e.${col} IS NOT NULL AND e.${col} <> ''))[1] AS key,
             max(e."userId") AS user_id,
             min(e."receivedAt") AS started_at,
             max(e."receivedAt") AS ended_at,
             bool_or(e."eventName" = 'product_viewed') AS pv,
             bool_or(e."eventName" = 'pdp_action' AND e.props->>'action' IN ('add_to_cart', 'buy_now')) AS ab,
             bool_or(e."eventName" = 'checkout_started') AS cs,
             bool_or(e."eventName" = 'checkout_step' AND e.props->>'step' = 'place_order_click') AS poc
        FROM "analytics_events" e
       WHERE e."receivedAt" >= ${ts(since)}::timestamp - make_interval(hours => ${SESSION_LOOKBACK_HOURS}::int)
         AND e."receivedAt" < ${ts(until)}::timestamp + make_interval(hours => ${SESSION_LOOKAHEAD_HOURS}::int)
         AND e."sessionId" IS NOT NULL
         AND e.platform IN ('web', 'miniapp')
         AND e."eventName" NOT IN (${Prisma.join(VITAL_EVENT_NAMES)})
       GROUP BY e."sessionId", e.platform
      HAVING min(e."receivedAt") >= ${ts(since)}::timestamp
         AND min(e."receivedAt") < ${ts(until)}::timestamp
    )
    SELECT s.key AS key,
           count(*) AS sessions,
           count(*) FILTER (WHERE s.pv) AS product_viewed,
           count(*) FILTER (WHERE s.ab) AS add_or_buy,
           count(*) FILTER (WHERE s.cs) AS checkout_started,
           count(*) FILTER (WHERE s.poc) AS place_order_click,
           count(*) FILTER (
             WHERE s.poc
               AND s.user_id IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM "analytics_events" o
                  WHERE o."eventName" = 'order_placed'
                    AND o."userId" = s.user_id
                    AND NOT EXISTS (SELECT 1 FROM "orders" d WHERE d.id = o.props->>'orderId' AND d."deletedAt" IS NOT NULL)
                    AND o.platform = s.platform
                    AND o."receivedAt" >= s.started_at
                    AND o."receivedAt" <= s.ended_at + make_interval(mins => ${ORDER_MATCH_GRACE_MINUTES}::int)
               )
           ) AS order_placed
      FROM s
     GROUP BY s.key`;
  const rows: PurchaseFunnelSourceRowDTO[] = raw.map((r) => ({
    key: r.key && r.key.trim() !== '' ? r.key : FUNNEL_UNKNOWN_KEY,
    sessions: num(r.sessions),
    steps: Object.fromEntries(PURCHASE_FUNNEL_STEPS.map((step) => [step, num(r[step])])) as Record<PurchaseFunnelStep, number>,
  }));
  // Khoá rỗng và "(không rõ)" có thể đến từ hai dòng SQL (NULL và chuỗi rỗng đã lọc): gộp lại thành một.
  const merged = new Map<string, PurchaseFunnelSourceRowDTO>();
  for (const r of rows) {
    const cur = merged.get(r.key);
    if (!cur) merged.set(r.key, { ...r, steps: { ...r.steps } });
    else {
      cur.sessions += r.sessions;
      for (const step of PURCHASE_FUNNEL_STEPS) cur.steps[step] += r.steps[step];
    }
  }
  const sorted = [...merged.values()].sort((a, b) => b.sessions - a.sessions || a.key.localeCompare(b.key));
  const top = sorted.slice(0, limit);
  const rest = sorted.slice(limit);
  if (rest.length === 0) return { rows: top, other: null };
  const other: PurchaseFunnelSourceRowDTO = { key: FUNNEL_OTHER_KEY, sessions: 0, steps: emptySteps() };
  for (const r of rest) {
    other.sessions += r.sessions;
    for (const step of PURCHASE_FUNNEL_STEPS) other.steps[step] += r.steps[step];
  }
  return { rows: top, other };
}
