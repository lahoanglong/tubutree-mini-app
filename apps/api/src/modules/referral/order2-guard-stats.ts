import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { FirstOrderBlockReason } from './first-order-guard';

/**
 * Sự kiện chặn của thưởng đơn thứ hai, mỗi người được mời tối đa một dòng. `enforced: false` = cờ còn tắt, cặp vẫn được thưởng, chỉ đếm để
 * chủ xem trước khi bật; `enforced: true` = đã chặn thật, và dòng này là dấu giữ để cặp không được xét lại.
 */
export const ORDER2_BLOCKED_EVENT = 'referral_order2_blocked';

type Db = Pick<Prisma.TransactionClient, 'analyticsEvent'>;

/** Khoá là id người được mời đã băm, không ghi id khách hay id đơn: đọc dòng này không ra người, trừ khi có sẵn bảng users để băm rồi so. */
const eventIdOf = (refereeId: string): string =>
  `${ORDER2_BLOCKED_EVENT}:${createHash('sha256').update(`${ORDER2_BLOCKED_EVENT}:${refereeId}`).digest('hex').slice(0, 32)}`;

/** Ghi một lần chặn; trả false khi người được mời này đã có dòng. */
export async function recordOrder2Blocked(
  db: Db,
  refereeId: string,
  reason: FirstOrderBlockReason,
  enforced: boolean,
  at: Date,
): Promise<boolean> {
  const { count } = await db.analyticsEvent.createMany({
    data: [{ eventId: eventIdOf(refereeId), eventName: ORDER2_BLOCKED_EVENT, platform: 'system', occurredAt: at, props: { reason, enforced } }],
    skipDuplicates: true,
  });
  return count > 0;
}

/**
 * Cặp này đã bị chặn thật trước đó: không xét lại dù sổ địa chỉ, SĐT hay cặp đơn đã đổi. Tính cả phiên khách đã gộp vào người được mời khi
 * phiên đó do cùng người mời giới thiệu (đơn của họ đã sang tài khoản này); phiên của người mời khác thì không làm liên luỵ cặp này.
 */
export async function wasOrder2Blocked(db: Db & Pick<Prisma.TransactionClient, 'user'>, refereeId: string, referrerId: string): Promise<boolean> {
  const guests = await db.user.findMany({
    where: { mergedIntoId: refereeId, referredById: { not: null } },
    select: { id: true, referredById: true },
  });
  // Phiên có thể còn trỏ tới dòng khách đã gộp vào người mời.
  const sameReferrer = new Set([referrerId]);
  const others = guests.flatMap((g) => (g.referredById && g.referredById !== referrerId ? [g.referredById] : []));
  if (others.length > 0) {
    const merged = await db.user.findMany({ where: { id: { in: others }, mergedIntoId: referrerId }, select: { id: true } });
    for (const m of merged) sameReferrer.add(m.id);
  }
  const ids = [refereeId, ...guests.filter((g) => g.referredById && sameReferrer.has(g.referredById)).map((g) => g.id)];
  const rows = await db.analyticsEvent.findMany({
    where: { eventId: { in: ids.map(eventIdOf) } },
    select: { props: true },
  });
  return rows.some((r) => (r.props as { enforced?: unknown } | null)?.enforced === true);
}

/** Dòng dấu chặn thật trong analytics_events. Việc dọn định kỳ phải chừa ra: mất dấu là cặp đã chặn được xét lại. */
export const ORDER2_BLOCK_MARKER_SQL = Prisma.sql`("eventName" = ${ORDER2_BLOCKED_EVENT} AND "props"->>'enforced' = 'true')`;

/** Số cặp từ `since`, đếm riêng cặp bị chặn thật (`enforced`) và cặp chỉ đếm lúc cờ tắt, cho dòng log. */
export async function order2BlockedCount(db: Db, enforced: boolean, since: Date): Promise<number> {
  return db.analyticsEvent.count({
    where: { eventName: ORDER2_BLOCKED_EVENT, occurredAt: { gte: since }, props: { path: ['enforced'], equals: enforced } },
  });
}
