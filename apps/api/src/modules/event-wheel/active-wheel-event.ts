import type { Prisma } from '@prisma/client';
import type { ConfigReader } from '../referral/viral-config';
import { EVENT_WHEEL_ENABLED_KEY } from './event-wheel.rules';

/**
 * Sự kiện mà trang /quay-qua mở: đang bật, trong giờ, bắt đầu muộn nhất. Một nguồn cho lối vào `/event-wheel/active`, lời hứa lượt quay ở màn
 * Đặt hàng thành công và banner trỏ trang quay quà, để không nơi nào mời khách vào một trang rỗng hay một sự kiện khác.
 */
export const activeWheelEventQuery = (now: Date) =>
  ({
    where: { isActive: true, startsAt: { lte: now }, endsAt: { gt: now } },
    orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
  }) satisfies Prisma.SeasonalEventFindFirstArgs;

/** null khi cờ `event_wheel.enabled` tắt hoặc không có sự kiện nào đang mở. */
export async function findActiveWheelEvent(
  db: Pick<Prisma.TransactionClient, 'seasonalEvent'>,
  config: ConfigReader,
  now: Date,
): Promise<{ slug: string; endsAt: Date } | null> {
  if ((await config.get<unknown>(EVENT_WHEEL_ENABLED_KEY, false)) !== true) return null;
  return db.seasonalEvent.findFirst({ ...activeWheelEventQuery(now), select: { slug: true, endsAt: true } });
}
