import type { Prisma, SeasonalEventPrize } from '@prisma/client';
import { hasPointsBudget, parseEventConfig } from './event-wheel.rules';
import { pacedAllowance } from './event-wheel-tiers';

type Db = Pick<Prisma.TransactionClient, 'seasonalEventSpin'>;

/**
 * Số lần ghi điểm chạy cùng lúc mà ta chấp nhận khi KHÔNG giữ khoá ngân sách. Hồ kết nối mỗi tiến trình API là 20 nên con số này
 * dư rất nhiều; còn phần trần cách xa hơn MARGIN lần giải điểm lớn nhất thì không thể bị vượt dù mọi lần ghi cùng chen vào.
 */
export const CONCURRENT_GRANTS_MARGIN = 200;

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

/** Phần điểm còn phát được cho một khách: nhỏ hơn của (trần tổng − đã phát) và (trần khách − khách đã nhận). null = chưa đặt đủ trần. */
export async function pointsRoom(
  db: Db & Partial<Pick<Prisma.TransactionClient, 'seasonalEvent'>>,
  event: { id: string; configJson: unknown; startsAt?: Date; endsAt?: Date },
  userId: string,
  fresh = false,
  /** Màn hình khách truyền bản tổng đã lưu vài giây; lượt quay không truyền, luôn cộng số mới trong transaction. */
  usedTotalOf?: () => Promise<number>,
): Promise<{ room: number; roomTotal: number; roomHard: number } | null> {
  let configJson = event.configJson;
  if (fresh && db.seasonalEvent) {
    const row = await db.seasonalEvent.findUnique({ where: { id: event.id }, select: { configJson: true } });
    if (row) configJson = row.configJson;
  }
  const cfg = parseEventConfig(configJson);
  if (!hasPointsBudget(cfg)) return null;
  const [usedTotal, usedUser] = await Promise.all([
    usedTotalOf ? usedTotalOf() : pointsGranted(db, event.id),
    pointsGranted(db, event.id, userId),
  ]);
  // Chia theo ngày: trần tổng mở dần theo giờ, phần chưa phát cộng dồn (cùng cách chia suất giải).
  const totalCap =
    cfg.dailyPacing && event.startsAt && event.endsAt
      ? pacedAllowance(cfg.pointsTotalCap!, event.startsAt, event.endsAt, new Date())
      : cfg.pointsTotalCap!;
  const roomTotal = Math.max(0, totalCap - usedTotal);
  /** Phần còn tới trần cứng (không chia giờ): chỉ phần này mới cần khoá để không bao giờ vượt. */
  const roomHard = Math.max(0, cfg.pointsTotalCap! - usedTotal);
  return { room: Math.max(0, Math.min(roomTotal, cfg.pointsPerUserCap! - usedUser)), roomTotal, roomHard };
}

/**
 * Bỏ các ô Điểm Xanh vượt phần còn lại của hai trần (tổng sự kiện và mỗi khách); trọng số của ô còn lại tự chia lại vì `pickWeighted` chia theo tổng.
 * Ô điểm nhỏ vẫn vừa phần còn lại thì giữ, nên không bao giờ phát quá trần. Chạm trần mà vòng chỉ còn "Thêm 1 lượt" thì coi như hết quà:
 * nếu không, khách quay mãi một vòng không tốn lượt nào. Sự kiện chưa đặt đủ trần thì không phát điểm và không phát "Thêm 1 lượt".
 *
 * Gọi trong transaction đã giữ khoá người dùng (trần mỗi khách được khoá theo đó). Trần tổng cần khoá ngân sách sự kiện, lấy sau khoá người
 * dùng và trước mọi khoá dòng giải (thứ tự chung của mọi đường): chỉ lấy khi phần trần còn lại sát tới mức vài lần ghi chen nhau có thể vượt;
 * còn rộng thì bỏ qua để mọi lượt quay không xếp hàng trên một khoá. Trần đọc lại từ DB ngay sau khoá, không dùng bản sự kiện đã nạp trước transaction.
 */
export async function capPointsPool(
  tx: Prisma.TransactionClient,
  lock: (key: string) => Promise<void>,
  event: { id: string; configJson: unknown; startsAt?: Date; endsAt?: Date },
  userId: string,
  pool: SeasonalEventPrize[],
): Promise<SeasonalEventPrize[]> {
  if (!hasPointsBudget(parseEventConfig(event.configJson))) {
    return pool.filter((p) => p.type !== 'POINTS' && p.type !== 'EXTRA_SPIN');
  }
  if (!pool.some((p) => p.type === 'POINTS')) return pool;
  const biggest = Math.max(...pool.filter((p) => p.type === 'POINTS').map((p) => p.pointsAmount ?? 0));
  let r = await pointsRoom(tx, event, userId, true);
  if (!r) return pool.filter((p) => p.type !== 'POINTS' && p.type !== 'EXTRA_SPIN');
  // So với trần cứng: mốc mở theo giờ là mốc mềm, vài lần ghi chen nhau vượt chút ít không sao; khoá theo mốc mềm thì mọi lượt xếp hàng.
  if (r.roomHard < CONCURRENT_GRANTS_MARGIN * biggest) {
    await lock(`event-wheel:points-budget:${event.id}`);
    r = await pointsRoom(tx, event, userId, true);
    if (!r) return pool.filter((p) => p.type !== 'POINTS' && p.type !== 'EXTRA_SPIN');
  }
  const room = r.room;
  const kept = pool.filter((p) => p.type !== 'POINTS' || (p.pointsAmount ?? 0) <= room);
  if (kept.length === pool.length) return pool;
  return kept.every((p) => p.type === 'EXTRA_SPIN') ? [] : kept;
}
