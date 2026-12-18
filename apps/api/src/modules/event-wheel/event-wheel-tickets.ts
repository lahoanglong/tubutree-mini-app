import type { Prisma } from '@prisma/client';
import { ORDER_199K } from './event-wheel.rules';

type Tx = Prisma.TransactionClient;

/** Dòng sổ lượt ghi khi đơn đã giao bị trả hoặc hoàn: lấy lại lượt của nhiệm vụ đơn mà khách chưa quay. */
export const MISSION_REVOKED = (code: string) => `REV:${code}`;

/**
 * Số LƯỢT của một nhiệm vụ khách còn giữ quyền (đã cấp trừ phần đã lấy lại). Đếm theo lượt chứ không theo dòng: đơn trả sau khi khách đã quay
 * hết thì dòng lấy lại mang 0 lượt và không trả suất nhận nào, nên mua, quay, trả, mua lại không cho lượt quay vô hạn; khách quay một nửa rồi
 * trả thì đơn mới chỉ bù đúng phần đã bị lấy lại.
 */
export function netMissionTickets(rows: readonly { reason: string; delta: number }[], code: string): number {
  const revoked = MISSION_REVOKED(code);
  return Math.max(0, rows.reduce((sum, r) => (r.reason === `M:${code}` || r.reason === revoked ? sum + r.delta : sum), 0));
}

/**
 * Khách có quyền nhận `entitled` lần (đã kẹp theo số lần tối đa): `done` là số lần đã nhận để hiện, `deltas` là các dòng lượt còn phải chèn (rỗng
 * là không còn gì để nhận). Màn hình và lệnh nhận dùng chung hàm này, nên nút "Nhận" hiện đúng khi máy chủ còn cấp.
 *
 * Nhiệm vụ thường đếm theo DÒNG đã nhận: Admin đổi số lượt thưởng giữa mùa thì người đã nhận đủ số lần không được nhận bù, người chưa đủ không bị
 * thiếu lần. Chỉ nhiệm vụ đơn có dòng lấy lại lượt (đơn trả) nên đếm theo LƯỢT còn giữ quyền; phần lẻ bù cho lượt bị lấy lại một phần là một dòng riêng.
 */
export function missionGrantPlan(
  rows: readonly { reason: string; delta: number }[],
  mission: { code: string; ticketsReward: number },
  entitled: number,
): { done: number; deltas: number[] } {
  const reward = mission.ticketsReward;
  if (mission.code !== ORDER_199K || reward <= 0) {
    const held = rows.filter((r) => r.reason === `M:${mission.code}`).length - rows.filter((r) => r.reason === MISSION_REVOKED(mission.code)).length;
    return { done: Math.max(0, held), deltas: Array.from({ length: Math.max(0, entitled - held) }, () => reward) };
  }
  const net = netMissionTickets(rows, mission.code);
  const missing = Math.max(0, entitled * reward - net);
  return {
    done: Math.floor(net / reward),
    deltas: [...Array.from({ length: Math.floor(missing / reward) }, () => reward), ...(missing % reward ? [missing % reward] : [])],
  };
}

/** Cùng điều kiện đếm đơn của nhiệm vụ đơn 199k: chỉ đơn đã giao mới tính. */
export function qualifiedOrderWhere(
  userId: string,
  event: { freeshipThresholdVnd: number; startsAt: Date; endsAt: Date },
): Prisma.OrderWhereInput {
  return {
    userId,
    type: 'RETAIL',
    placedForCustomer: false,
    status: 'DELIVERED',
    subtotal: { gte: event.freeshipThresholdVnd },
    createdAt: { gte: event.startsAt, lt: event.endsAt },
  };
}

type OrderCountDb = Pick<Tx, 'order' | 'returnRequest' | 'orderItem'>;

/**
 * Số đơn còn đủ điều kiện nhiệm vụ đơn. Đơn đã giao được duyệt trả MỘT PHẦN vẫn là DELIVERED và giữ nguyên `subtotal`, nên tiền hàng của các
 * dòng đã duyệt trả phải trừ ra rồi mới so ngưỡng: không thì khách trả gần hết đơn (giữ một món rẻ) mà vẫn giữ trọn lượt quay.
 */
export async function countQualifiedOrders(
  db: OrderCountDb,
  userId: string,
  event: { freeshipThresholdVnd: number; startsAt: Date; endsAt: Date },
): Promise<number> {
  const where = qualifiedOrderWhere(userId, event);
  const total = await db.order.count({ where });
  if (total === 0) return 0;
  const returns = await db.returnRequest.findMany({
    where: { userId, status: 'APPROVED', fullReturn: false },
    select: { orderId: true, items: { select: { orderItemId: true, quantity: true } } },
  });
  if (returns.length === 0) return total;
  const [orders, lines] = await Promise.all([
    db.order.findMany({ where: { ...where, id: { in: [...new Set(returns.map((r) => r.orderId))] } }, select: { id: true, subtotal: true } }),
    db.orderItem.findMany({
      where: { id: { in: [...new Set(returns.flatMap((r) => r.items.map((i) => i.orderItemId)))] } },
      select: { id: true, unitPrice: true },
    }),
  ]);
  const unitPrice = new Map(lines.map((l) => [l.id, l.unitPrice]));
  const returnedGoods = new Map<string, number>();
  for (const r of returns) {
    for (const it of r.items) returnedGoods.set(r.orderId, (returnedGoods.get(r.orderId) ?? 0) + it.quantity * (unitPrice.get(it.orderItemId) ?? 0));
  }
  const dropped = orders.filter((o) => o.subtotal - (returnedGoods.get(o.id) ?? 0) < event.freeshipThresholdVnd).length;
  return total - dropped;
}

/**
 * Trong transaction trả/hoàn đơn đã giao (gọi SAU khi trạng thái đơn đã lật, hoặc sau khi yêu cầu trả một phần đã APPROVED). Nhiệm vụ đơn
 * chỉ cộng lượt cho đơn đã giao, nên đơn sau đó bị trả (cả đơn, hoặc một phần làm tiền hàng còn lại tụt dưới ngưỡng) thì lượt đã cộng phải về: trừ phần lượt CHƯA quay, lượt đã quay giữ nguyên (số dư không âm).
 * Khoá theo số thứ tự dòng trừ nên gọi lại không trừ hai lần.
 */
export async function revokeOrderMissionTickets(
  tx: Tx,
  order: {
    id: string;
    userId: string;
    type: string;
    placedForCustomer: boolean;
    status: string;
    subtotal: number;
    createdAt: Date;
  },
): Promise<void> {
  if (order.status !== 'DELIVERED' || order.type !== 'RETAIL' || order.placedForCustomer) return;
  const events = await tx.seasonalEvent.findMany({
    where: {
      startsAt: { lte: order.createdAt },
      endsAt: { gt: order.createdAt },
      freeshipThresholdVnd: { lte: order.subtotal },
      missions: { some: { code: ORDER_199K } },
    },
    select: {
      id: true,
      freeshipThresholdVnd: true,
      startsAt: true,
      endsAt: true,
      missions: {
        where: { code: ORDER_199K },
        select: { ticketsReward: true, maxCompletions: true },
      },
    },
  });
  if (events.length === 0) return;
  // Cùng khoá với quay và nhận lượt: số dư đọc dưới khoá này.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`event-wheel:user:${order.userId}`}, 0))`;
  for (const event of events) {
    const mission = event.missions[0];
    if (!mission) continue;
    const reasons = [`M:${ORDER_199K}`, MISSION_REVOKED(ORDER_199K)];
    const [rows, qualified] = await Promise.all([
      tx.seasonalEventTicketLedger.findMany({
        where: { eventId: event.id, userId: order.userId, reason: { in: reasons } },
        select: { reason: true, delta: true },
      }),
      countQualifiedOrders(tx, order.userId, event),
    ]);
    // Cùng đơn vị với lệnh nhận (missionGrantPlan): số LƯỢT đang giữ vượt quyền của các đơn còn đủ điều kiện. Đếm theo dòng thì lệch với lệnh nhận:
    // đơn mới không sinh dòng (lượt cũ đã quay rồi trả) vẫn bị tính là chưa có gì để lấy lại.
    const excess = netMissionTickets(rows, ORDER_199K) - Math.min(qualified, mission.maxCompletions) * mission.ticketsReward;
    if (excess <= 0) continue;
    const balance =
      (
        await tx.seasonalEventTicketLedger.aggregate({
          where: { eventId: event.id, userId: order.userId },
          _sum: { delta: true },
        })
      )._sum.delta ?? 0;
    // Một đơn trả lấy lại tối đa một lần thưởng (lần lớn nhất khách từng nhận): Admin hạ số lượt thưởng hay nâng ngưỡng giữa mùa không biến một
    // lần trả đơn thành thu hồi dồn nhiều lần. Lượt đã quay giữ nguyên (số dư không âm).
    const largestGrant = rows.reduce((max, r) => (r.reason === reasons[0] && r.delta > max ? r.delta : max), 0);
    const take = Math.min(excess, largestGrant, Math.max(0, balance));
    await tx.seasonalEventTicketLedger.createMany({
      data: [
        {
          eventId: event.id,
          userId: order.userId,
          delta: -take,
          reason: MISSION_REVOKED(ORDER_199K),
          idempotencyKey: `rev:${event.id}:${order.userId}:${ORDER_199K}:${order.id}:1`,
        },
      ],
      skipDuplicates: true,
    });
  }
}
