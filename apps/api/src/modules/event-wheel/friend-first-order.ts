import type { Prisma } from '@prisma/client';
import { liveReferrerGrants } from '../referral/referrer-grants';
import { readViralRules, type ConfigReader } from '../referral/viral-config';
import { EVENT_WHEEL_ENABLED_KEY, FRIEND_FIRST_ORDER } from './event-wheel.rules';
import { MISSION_REVOKED, missionBook } from './event-wheel-tickets';

type Tx = Prisma.TransactionClient;
type CountDb = Pick<Tx, 'pointsTransaction' | 'order' | 'returnRequest' | 'orderItem'>;

interface EventWindow {
  id: string;
  startsAt: Date;
  endsAt: Date;
}

/**
 * Lời hứa lượt quay chỉ đưa ra khi sự kiện còn ít nhất chừng này: bạn cần đặt, đơn cần giao xong (thưởng đơn đầu ghi lúc DELIVERED) và
 * người mời cần bấm nhận ở Vòng quay trước khi sự kiện đóng.
 */
export const FRIEND_OFFER_MIN_LEFT_MS = 5 * 86_400_000;

/**
 * Số bạn của `userId` đem về thưởng đơn đầu trong thời gian sự kiện mà đơn đầu của bạn VẪN còn đủ điều kiện: còn DELIVERED (trả cả đơn thì
 * thành RETURNED) và tiền hàng sau các lần trả một phần đã duyệt vẫn đạt `minOrder`. Thưởng Điểm Xanh 100đ không thu lại khi trả, còn lượt
 * quay (trúng được quà, voucher) thì có, như nhiệm vụ đơn 199k. Dòng bị thu hồi khi gộp phiên khách tự mời không tính.
 * Thưởng đơn đầu chỉ ghi khi cặp qua luật chặn tự mời (cùng SĐT, Zalo, địa chỉ, IP), người mời không phải CTV và còn trong trần tháng,
 * nên nhiệm vụ không cần luật chống gian lận riêng. Tối đa năm truy vấn theo khoá chính/chỉ mục, không phụ thuộc số bạn.
 */
export async function friendFirstOrderCompletions(db: CountDb, userId: string, event: EventWindow, minOrder: number): Promise<number> {
  const grants = await liveReferrerGrants(db, userId, event.startsAt, event.endsAt);
  const orderIds = [...new Set(grants.map((g) => g.refId).filter((id): id is string => !!id))];
  if (orderIds.length === 0) return 0;
  const [orders, returns] = await Promise.all([
    db.order.findMany({ where: { id: { in: orderIds }, status: 'DELIVERED' }, select: { id: true, subtotal: true } }),
    db.returnRequest.findMany({
      where: { orderId: { in: orderIds }, status: 'APPROVED' },
      select: { orderId: true, items: { select: { orderItemId: true, quantity: true } } },
    }),
  ]);
  const lineIds = [...new Set(returns.flatMap((r) => r.items.map((i) => i.orderItemId)))];
  const prices = lineIds.length
    ? new Map((await db.orderItem.findMany({ where: { id: { in: lineIds } }, select: { id: true, unitPrice: true } })).map((l) => [l.id, l.unitPrice]))
    : new Map<string, number>();
  const returned = new Map<string, number>();
  for (const r of returns) {
    for (const it of r.items) returned.set(r.orderId, (returned.get(r.orderId) ?? 0) + it.quantity * (prices.get(it.orderItemId) ?? 0));
  }
  // Đơn không trả gì giữ nguyên lần đạt mốc lúc cấp thưởng (Admin nâng mốc giữa mùa không lấy lại lượt); chỉ đơn có trả mới xét lại.
  const live = new Set(
    orders.filter((o) => !returned.has(o.id) || o.subtotal - (returned.get(o.id) ?? 0) >= minOrder).map((o) => o.id),
  );
  return grants.filter((g) => g.refId && live.has(g.refId)).length;
}

/**
 * Lấy lại lượt CHƯA QUAY của những lần nhận không còn căn cứ: đơn đầu của bạn bị trả, hay cặp bị thu hồi khi gộp phiên khách tự mời, nên số
 * bạn tụt dưới số lần đã nhận. Gọi trong transaction riêng đang giữ khoá `event-wheel:user:<userId>`, không trong transaction trả đơn hay gộp
 * tài khoản (khoá theo thứ tự ngược sẽ kẹt nhau): lượt chỉ có giá trị khi đem quay, và lệnh quay chạy hàm này (đã commit) trước khi đọc số
 * dư. Admin hạ trần nhiệm vụ không lấy lại lần đã nhận hợp lệ. Lượt đã quay giữ nguyên (số dư không âm). Chưa có dòng nhận nào thì chỉ một
 * truy vấn. Trả số lượt đã lấy lại.
 */
export async function reconcileFriendFirstOrderTickets(tx: Tx, event: EventWindow, userId: string, minOrder: number): Promise<number> {
  const revoked = MISSION_REVOKED(FRIEND_FIRST_ORDER);
  const rows = await tx.seasonalEventTicketLedger.findMany({
    where: { eventId: event.id, userId, reason: { in: [`M:${FRIEND_FIRST_ORDER}`, revoked] } },
    select: { reason: true, delta: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const book = missionBook(rows, FRIEND_FIRST_ORDER);
  if (book.held === 0) return 0;
  const drop = book.held - (await friendFirstOrderCompletions(tx, userId, event, minOrder));
  if (drop <= 0) return 0;
  let balance = (await tx.seasonalEventTicketLedger.aggregate({ where: { eventId: event.id, userId }, _sum: { delta: true } }))._sum.delta ?? 0;
  const revokedBefore = rows.filter((r) => r.reason === revoked).length;
  const grants = [...book.heldGrants];
  const data: Prisma.SeasonalEventTicketLedgerCreateManyInput[] = [];
  let taken = 0;
  for (let i = 0; i < drop; i++) {
    // Mỗi bạn mất lấy lại đúng một lần nhận (lần ghi sau cùng còn hiệu lực), như trả đơn ở nhiệm vụ đơn.
    const take = Math.min(grants.pop() ?? 0, Math.max(0, balance));
    balance -= take;
    taken += take;
    data.push({
      eventId: event.id,
      userId,
      delta: -take,
      reason: revoked,
      idempotencyKey: `rev:${event.id}:${userId}:${FRIEND_FIRST_ORDER}:${revokedBefore + i + 1}`,
    });
  }
  await tx.seasonalEventTicketLedger.createMany({ data, skipDuplicates: true });
  return taken;
}

/**
 * Lượt quay hứa với người mời cho MỖI bạn đặt đơn đầu, cho lời mời ở màn Đặt hàng thành công (`GET /me/green-card`). null khi không hứa được:
 * vòng quay hay vòng giới thiệu tắt, không có sự kiện đang mở còn ít nhất FRIEND_OFFER_MIN_LEFT_MS có nhiệm vụ này, hoặc khách đã đủ số lần.
 * Chọn sự kiện như lối vào /quay-qua (bắt đầu muộn nhất) để lượt hứa là lượt của đúng vòng quay khách mở.
 */
export async function friendFirstOrderSpinOffer(
  db: Pick<Tx, 'seasonalEvent'> & CountDb,
  config: ConfigReader,
  userId: string,
  now: Date,
): Promise<number | null> {
  const [wheelOn, viral] = await Promise.all([config.get<unknown>(EVENT_WHEEL_ENABLED_KEY, false), readViralRules(config)]);
  if (wheelOn !== true || !viral.enabled || viral.points <= 0) return null;
  // Cùng điều kiện và thứ tự với EventWheelService.active (lối vào /quay-qua).
  const event = await db.seasonalEvent.findFirst({
    where: { isActive: true, startsAt: { lte: now }, endsAt: { gt: now } },
    orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      missions: { where: { code: FRIEND_FIRST_ORDER, isActive: true }, select: { ticketsReward: true, maxCompletions: true }, take: 1 },
    },
  });
  const mission = event?.missions[0];
  if (!event || !mission || mission.ticketsReward <= 0 || mission.maxCompletions <= 0) return null;
  if (event.endsAt.getTime() - now.getTime() < FRIEND_OFFER_MIN_LEFT_MS) return null;
  const done = await friendFirstOrderCompletions(db, userId, event, viral.minOrder);
  return done < mission.maxCompletions ? mission.ticketsReward : null;
}
