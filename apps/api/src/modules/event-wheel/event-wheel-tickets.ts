import { ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { LOCK_BUSY_MESSAGE } from '../../common/lock-busy';
import { ORDER_199K } from './event-wheel.rules';

type Tx = Prisma.TransactionClient;

/** Số lần gộp nối nhau tối đa mà lockWheelUserOfOwner đuổi theo chủ dòng trong một lần gọi. */
const OWNER_LOCK_HOPS = 4;

/**
 * Khoá vòng quay của chủ HIỆN TẠI của một dòng (đơn, yêu cầu trả), gọi ở đầu tx đảo tiền, trước mọi khoá dòng. Gộp tài khoản lấy khoá vòng
 * quay của nguồn và đích trước khi khoá return_requests/orders của nguồn, nên đường đảo phải khoá cùng chiều. Chủ đọc ngoài tx có thể đã cũ
 * (một lần gộp vừa chuyển dòng sang tài khoản đích): khoá theo chủ cũ là vô dụng, lần đảo sẽ giữ dòng rồi mới chờ khoá của chủ mới trong
 * revokeOrderMissionTickets ⇒ 40P01 với lần gộp tiếp theo của chủ mới. Nên đọc lại chủ sau mỗi lần khoá: đã giữ khoá của chủ X thì không
 * lần gộp nào chuyển được dòng khỏi X tới hết tx, nên đọc lại vẫn ra X là đứng. Khoá của chủ cũ giữ tới hết tx: tài khoản đã gộp không
 * quay nữa, và lockMergeRows không lấy khoá vòng quay của tài khoản đã gộp (lần gộp trùng), nên không ai chờ khoá đó theo chiều ngược.
 */
export async function lockWheelUserOfOwner(tx: Tx, readOwner: () => Promise<string | null | undefined>): Promise<string | null> {
  let locked: string | null = null;
  for (let hop = 0; hop < OWNER_LOCK_HOPS; hop++) {
    const owner = (await readOwner()) ?? null;
    if (owner === null || owner === locked) return owner;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`event-wheel:user:${owner}`}, 0))`;
    locked = owner;
  }
  throw new ServiceUnavailableException(LOCK_BUSY_MESSAGE);
}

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
 * Đọc sổ của một nhiệm vụ theo THỨ TỰ GHI (`rows` phải xếp theo createdAt, id tăng dần). Mỗi dòng nhận là một lần nhận, mỗi dòng lấy lại huỷ một lần
 * nhận và để lại một "suất bù" bằng đúng số lượt đã lấy về (0 khi khách đã quay hết). Dòng nhận ghi sau một dòng lấy lại là dòng bù cho suất đó.
 * Đếm theo dòng nên Admin đổi số lượt thưởng giữa mùa không làm lệch số lần đã nhận. `heldGrants`: số lượt của từng lần nhận còn hiệu lực theo thứ
 * tự ghi (dòng lấy lại bỏ lần nhận ghi sau cùng), để lần trả đơn kế tiếp lấy lại đúng số lượt của lần đó, không phải của một dòng đã bị lấy về.
 */
export function missionBook(
  rows: readonly { reason: string; delta: number }[],
  code: string,
): { held: number; refills: number[]; heldGrants: number[] } {
  const granted = `M:${code}`;
  const revoked = MISSION_REVOKED(code);
  const heldGrants: number[] = [];
  const refills: number[] = [];
  for (const r of rows) {
    if (r.reason === revoked) {
      heldGrants.pop();
      refills.push(Math.max(0, -r.delta));
    } else if (r.reason === granted) {
      heldGrants.push(Math.max(0, r.delta));
      refills.shift();
    }
  }
  return { held: heldGrants.length, refills, heldGrants };
}

/**
 * Khách có quyền nhận `entitled` lần (đã kẹp theo số lần tối đa): `deltas` là các dòng lượt còn phải chèn, `claimable` đúng khi còn lượt thật để
 * cộng. Lần bù 0 lượt (lượt cũ đã quay hết rồi trả đơn) tính là đã xong trong `done` và không hiện nút "Nhận"; lệnh nhận chỉ chèn khi `claimable`,
 * khi đó dòng 0 lượt đi cùng để giữ đúng số lần. Màn hình và lệnh nhận dùng chung hàm này, nên nút hiện đúng khi máy chủ còn cấp.
 *
 * Mọi nhiệm vụ đếm theo DÒNG đã nhận (`missionBook`): người đã nhận đủ không được nhận bù khi Admin nâng số lượt, người chưa đủ không bị thiếu lần
 * khi Admin hạ. Lần nhận mới lấy số lượt hiện hành; lần nhận bù cho lần đã bị lấy lại (đơn trả) chỉ trả đúng số lượt đã lấy về, nên mua, quay,
 * trả, mua lại không cho lượt quay vô hạn.
 */
export function missionGrantPlan(
  rows: readonly { reason: string; delta: number }[],
  mission: { code: string; ticketsReward: number },
  entitled: number,
): { done: number; deltas: number[]; claimable: boolean } {
  const reward = Math.max(0, mission.ticketsReward);
  const { held, refills } = missionBook(rows, mission.code);
  const deltas = Array.from({ length: Math.max(0, entitled - held) }, (_, i) => refills[i] ?? reward);
  return { done: held + deltas.filter((d) => d === 0).length, deltas, claimable: deltas.some((d) => d > 0) };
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
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      countQualifiedOrders(tx, order.userId, event),
    ]);
    // Cùng cách đếm với lệnh nhận (missionGrantPlan): số LẦN đang giữ vượt quyền của các đơn còn đủ điều kiện thì lấy lại một lần.
    const book = missionBook(rows, ORDER_199K);
    if (book.held <= Math.min(qualified, mission.maxCompletions)) continue;
    const balance =
      (
        await tx.seasonalEventTicketLedger.aggregate({
          where: { eventId: event.id, userId: order.userId },
          _sum: { delta: true },
        })
      )._sum.delta ?? 0;
    // Một đơn trả lấy lại đúng một lần nhận: tối đa số lượt của lần nhận còn hiệu lực ghi sau cùng (lần bù chỉ mang phần đã lấy về; dòng đã bị lấy lại
    // không tính; Admin đổi số lượt thưởng giữa mùa không biến một lần trả thành thu hồi dồn). Lượt đã quay giữ nguyên (số dư không âm).
    const take = Math.min(book.heldGrants.at(-1) ?? 0, Math.max(0, balance));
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
