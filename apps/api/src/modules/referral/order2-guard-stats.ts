import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { FirstOrderBlockReason } from './first-order-guard';

/**
 * Sự kiện chặn của thưởng đơn thứ hai, mỗi người được mời tối đa một dòng. `enforced: false` = cờ còn tắt, cặp vẫn được thưởng, chỉ đếm để
 * chủ xem trước khi bật; `enforced: true` = đã chặn thật, và dòng này là dấu giữ để cặp không được xét lại.
 */
export const ORDER2_BLOCKED_EVENT = 'referral_order2_blocked';

type Db = Pick<Prisma.TransactionClient, 'analyticsEvent'>;

/** Ẩn danh: khoá theo người được mời đã băm một chiều (id là cuid ngẫu nhiên nên không dò ngược được), không ghi id khách hay id đơn. */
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

/** Người được mời này đã bị chặn thật trước đó: không xét lại dù sổ địa chỉ, SĐT hay cặp đơn đã đổi. */
export async function wasOrder2Blocked(db: Db, refereeId: string): Promise<boolean> {
  const row = await db.analyticsEvent.findUnique({ where: { eventId: eventIdOf(refereeId) }, select: { props: true } });
  return (row?.props as { enforced?: unknown } | null | undefined)?.enforced === true;
}

/** Số cặp từ `since`, đếm riêng cặp bị chặn thật (`enforced`) và cặp chỉ đếm lúc cờ tắt, cho dòng log. */
export async function order2BlockedCount(db: Db, enforced: boolean, since: Date): Promise<number> {
  return db.analyticsEvent.count({
    where: { eventName: ORDER2_BLOCKED_EVENT, occurredAt: { gte: since }, props: { path: ['enforced'], equals: enforced } },
  });
}
