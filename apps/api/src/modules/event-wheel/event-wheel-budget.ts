import type { Prisma, SeasonalEventPrize } from '@prisma/client';
import { hasPointsBudget, parseEventConfig } from './event-wheel.rules';

type Db = Pick<Prisma.TransactionClient, 'seasonalEventSpin'>;

/** Điểm Xanh sự kiện đã phát (vòng quay và rương), cả sự kiện hoặc riêng một khách. Nguồn sự thật là bảng lượt quay. */
export async function pointsGranted(db: Db, eventId: string, userId?: string): Promise<number> {
  const agg = await db.seasonalEventSpin.aggregate({
    where: { eventId, prizeType: 'POINTS', ...(userId ? { userId } : {}) },
    _sum: { pointsAmount: true },
  });
  return agg._sum.pointsAmount ?? 0;
}

export interface PointsBudgetView {
  totalCap: number | null;
  perUserCap: number | null;
  usedTotal: number;
  remainingTotal: number | null;
  /** Khách đã nhận nhiều nhất, để quản trị thấy ai sắp chạm trần mỗi khách. */
  topUserUsed: number;
}

export async function pointsBudgetView(
  db: Pick<Prisma.TransactionClient, 'seasonalEventSpin'>,
  eventId: string,
  configJson: unknown,
): Promise<PointsBudgetView> {
  const cfg = parseEventConfig(configJson);
  const [usedTotal, perUser] = await Promise.all([
    pointsGranted(db, eventId),
    db.seasonalEventSpin.groupBy({
      by: ['userId'],
      where: { eventId, prizeType: 'POINTS' },
      _sum: { pointsAmount: true },
      orderBy: { _sum: { pointsAmount: 'desc' } },
      take: 1,
    }),
  ]);
  return {
    totalCap: cfg.pointsTotalCap,
    perUserCap: cfg.pointsPerUserCap,
    usedTotal,
    remainingTotal: cfg.pointsTotalCap === null ? null : Math.max(0, cfg.pointsTotalCap - usedTotal),
    topUserUsed: perUser[0]?._sum.pointsAmount ?? 0,
  };
}

/**
 * Bỏ các ô Điểm Xanh vượt phần còn lại của hai trần (tổng sự kiện và mỗi khách); trọng số của ô còn lại tự chia lại vì `pickWeighted` chia theo tổng.
 * Ô điểm nhỏ vẫn vừa phần còn lại thì giữ, nên không bao giờ phát quá trần. Chạm trần mà vòng chỉ còn "Thêm 1 lượt" thì coi như hết quà:
 * nếu không, khách quay mãi một vòng không tốn lượt nào.
 * Gọi trong transaction đã giữ khoá người dùng; khoá ngân sách sự kiện lấy ở đây (sau khoá người dùng, đúng thứ tự mọi đường khác).
 */
export async function capPointsPool(
  tx: Prisma.TransactionClient,
  lock: (key: string) => Promise<void>,
  event: { id: string; configJson: unknown },
  userId: string,
  pool: SeasonalEventPrize[],
): Promise<SeasonalEventPrize[]> {
  if (!pool.some((p) => p.type === 'POINTS')) return pool;
  const cfg = parseEventConfig(event.configJson);
  if (!hasPointsBudget(cfg)) return pool.filter((p) => p.type !== 'POINTS' && p.type !== 'EXTRA_SPIN');
  await lock(`event-wheel:points-budget:${event.id}`);
  const [usedTotal, usedUser] = await Promise.all([
    pointsGranted(tx, event.id),
    pointsGranted(tx, event.id, userId),
  ]);
  const room = Math.max(0, Math.min(cfg.pointsTotalCap! - usedTotal, cfg.pointsPerUserCap! - usedUser));
  const kept = pool.filter((p) => p.type !== 'POINTS' || (p.pointsAmount ?? 0) <= room);
  if (kept.length === pool.length) return pool;
  return kept.every((p) => p.type === 'EXTRA_SPIN') ? [] : kept;
}
