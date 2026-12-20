import type { Prisma } from '@prisma/client';
import { referrerGrantCount } from '../referral/referrer-grants';
import { readViralRules, type ConfigReader } from '../referral/viral-config';
import { EVENT_WHEEL_ENABLED_KEY, FRIEND_FIRST_ORDER } from './event-wheel.rules';
import { MISSION_REVOKED, missionBook } from './event-wheel-tickets';

type Tx = Prisma.TransactionClient;

interface EventWindow {
  id: string;
  startsAt: Date;
  endsAt: Date;
}

/**
 * Số bạn của `userId` đã đem về thưởng đơn đầu (dòng thưởng ghi trong thời gian sự kiện, trừ cặp bị thu hồi khi gộp phiên khách tự mời).
 * Thưởng đơn đầu chỉ ghi khi cặp qua luật chặn tự mời (cùng SĐT, Zalo, địa chỉ, IP), người mời không phải CTV và còn trong trần tháng,
 * nên nhiệm vụ không cần luật chống gian lận riêng.
 */
export function friendFirstOrderCompletions(db: Pick<Tx, 'pointsTransaction'>, userId: string, event: EventWindow): Promise<number> {
  return referrerGrantCount(db, userId, event.startsAt, event.endsAt);
}

/**
 * Lấy lại lượt CHƯA QUAY của những lần nhận không còn căn cứ: cặp đã thưởng bị thu hồi khi gộp phiên khách tự mời, nên số bạn tụt dưới số lần
 * đã nhận. Gọi trong transaction đang giữ khoá `event-wheel:user:<userId>` (quay, nhận lượt), không chạy trong transaction gộp tài khoản (khoá
 * theo thứ tự ngược sẽ kẹt nhau): lượt chỉ có giá trị khi đem quay, và mọi lần quay đi qua đây trước. Admin hạ trần nhiệm vụ không lấy lại lần
 * đã nhận hợp lệ. Lượt đã quay giữ nguyên (số dư không âm). Chưa có dòng nhận nào thì chỉ một truy vấn. Trả số lượt đã lấy lại.
 */
export async function reconcileFriendFirstOrderTickets(tx: Tx, event: EventWindow, userId: string): Promise<number> {
  const revoked = MISSION_REVOKED(FRIEND_FIRST_ORDER);
  const rows = await tx.seasonalEventTicketLedger.findMany({
    where: { eventId: event.id, userId, reason: { in: [`M:${FRIEND_FIRST_ORDER}`, revoked] } },
    select: { reason: true, delta: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const book = missionBook(rows, FRIEND_FIRST_ORDER);
  if (book.held === 0) return 0;
  const drop = book.held - (await friendFirstOrderCompletions(tx, userId, event));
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
 * vòng quay hay vòng giới thiệu tắt, không có sự kiện đang mở có nhiệm vụ này, hoặc khách đã đủ số lần của nhiệm vụ.
 * Cờ đọc từ bộ nhớ đệm cấu hình; hai truy vấn có chỉ mục (`seasonal_events(isActive, startsAt, endsAt)`, sổ điểm theo người dùng).
 */
export async function friendFirstOrderSpinOffer(
  db: Pick<Tx, 'seasonalEvent' | 'pointsTransaction'>,
  config: ConfigReader,
  userId: string,
  now: Date,
): Promise<number | null> {
  const [wheelOn, viral] = await Promise.all([config.get<unknown>(EVENT_WHEEL_ENABLED_KEY, false), readViralRules(config)]);
  if (wheelOn !== true || !viral.enabled || viral.points <= 0) return null;
  const event = await db.seasonalEvent.findFirst({
    where: {
      isActive: true,
      startsAt: { lte: now },
      endsAt: { gt: now },
      missions: { some: { code: FRIEND_FIRST_ORDER, isActive: true, ticketsReward: { gt: 0 }, maxCompletions: { gt: 0 } } },
    },
    orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      missions: { where: { code: FRIEND_FIRST_ORDER, isActive: true }, select: { ticketsReward: true, maxCompletions: true }, take: 1 },
    },
  });
  const mission = event?.missions[0];
  if (!event || !mission) return null;
  const done = await friendFirstOrderCompletions(db, userId, event);
  return done < mission.maxCompletions ? mission.ticketsReward : null;
}
