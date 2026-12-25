import type { PrismaClient } from '@prisma/client';
import { GUEST_ORDER_BLOCK_REASONS, type GuestOrderBlockReason, type GuestOrderStatsDTO } from '@tubutree/shared-types';

/**
 * Mỗi lần khách không đăng nhập bấm Đặt hàng mà bị từ chối vì trần. `props` chỉ có `reason`: không SĐT, IP, mã máy hay tài khoản, kể cả
 * dạng băm. Đếm theo lượt bấm, nên một khách thử lại ba lần là ba lượt.
 */
export const GUEST_ORDER_BLOCKED_EVENT = 'guest_order_blocked';
export const GUEST_ORDER_PLACED_EVENT = 'guest_order_placed';

/** Số lần đặt được và số lượt bị chặn theo loại trần của khách không đăng nhập, trong [since, until]. */
export async function guestOrderBlockStats(db: Pick<PrismaClient, '$queryRaw'>, since: Date, until: Date): Promise<GuestOrderStatsDTO> {
  const rows = await db.$queryRaw<Array<{ event: string; reason: string | null; n: number | bigint }>>`
    SELECT e."eventName" AS event, e.props->>'reason' AS reason, count(*) AS n
      FROM "analytics_events" e
     WHERE e."eventName" IN (${GUEST_ORDER_PLACED_EVENT}, ${GUEST_ORDER_BLOCKED_EVENT})
       AND e."occurredAt" >= ${since.toISOString()}::timestamp
       AND e."occurredAt" <= ${until.toISOString()}::timestamp
     GROUP BY 1, 2`;
  const blocked = Object.fromEntries(GUEST_ORDER_BLOCK_REASONS.map((r) => [r, 0])) as GuestOrderStatsDTO['blocked'];
  let placed = 0;
  for (const row of rows) {
    if (row.event === GUEST_ORDER_PLACED_EVENT) placed += Number(row.n);
    else if (row.reason && (GUEST_ORDER_BLOCK_REASONS as readonly string[]).includes(row.reason)) blocked[row.reason as GuestOrderBlockReason] += Number(row.n);
  }
  return { placed, blocked };
}
