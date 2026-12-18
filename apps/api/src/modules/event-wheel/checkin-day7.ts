import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Quà Ngày 7 của chuỗi điểm danh 7 ngày (chủ chốt 18/12): cộng THÊM 200 Điểm Xanh vào ô Ngày 7 của bảng `loyalty.checkin_points`
 * và 1 lượt quay cho mỗi Vòng quay sự kiện đang mở. Khách vãng lai không nhận cả hai, cùng luật với Điểm Xanh điểm danh.
 */
export const CHECKIN_DAY7_GIFT = Object.freeze({ points: 200, wheelSpins: 1 });

export const CHECKIN_DAY7_REASON = 'CHECKIN_DAY7';

/**
 * Ghi lượt quay Ngày 7 vào sổ lượt của mọi sự kiện đang mở, trong transaction điểm danh (sau khi dòng chốt trùng ngày đã chèn).
 * Khoá idempotency theo sự kiện + khách + ngày VN: gọi lại hay hai yêu cầu song song chỉ ghi một dòng. Chỉ chèn dòng cộng nên
 * không cần khoá số dư như lúc quay. Trả số lượt đã cộng ở lần gọi này (0 khi không có sự kiện mở hoặc đã ghi từ trước).
 */
export async function grantCheckInDay7Spins(tx: Tx, userId: string, dayKey: string, now: Date): Promise<number> {
  const events = await tx.seasonalEvent.findMany({
    where: { isActive: true, startsAt: { lte: now }, endsAt: { gt: now } },
    select: { id: true },
  });
  if (events.length === 0) return 0;
  const { count } = await tx.seasonalEventTicketLedger.createMany({
    data: events.map((e) => ({
      eventId: e.id,
      userId,
      delta: CHECKIN_DAY7_GIFT.wheelSpins,
      reason: CHECKIN_DAY7_REASON,
      idempotencyKey: `checkin7:${e.id}:${userId}:${dayKey}`,
    })),
    skipDuplicates: true,
  });
  return count > 0 ? CHECKIN_DAY7_GIFT.wheelSpins : 0;
}
