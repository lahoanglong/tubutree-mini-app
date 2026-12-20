import type { Prisma } from '@prisma/client';
import { FIRST_ORDER_REFERRER_PREFIX, FIRST_ORDER_REVOKE_PREFIX } from './first-order-reasons';

/**
 * Đếm lần thưởng đơn đầu phía người mời. Tách khỏi first-order-reward.ts để vòng quay sự kiện (nhiệm vụ "Bạn bè đặt đơn đầu") đếm cùng một
 * cách mà không kéo theo luồng ví, và first-order-reward.ts import lại được mà không thành vòng import.
 */
type Db = Pick<Prisma.TransactionClient, 'pointsTransaction'>;

/**
 * Trong các dòng thưởng phía người mời `grantReasons` (`REFERRAL_FIRST_ORDER_REFERRER:<id bạn>`), số dòng đã bị thu hồi khi gộp phiên khách
 * tự mời (`REFERRAL_FIRST_ORDER_REVOKE:REFERRER:<id bạn>`), dòng thu hồi ghi ở kỳ nào cũng tính. Một nguồn cho trần tháng, số "đã thưởng"
 * của Trung tâm tăng trưởng (firstOrderGuardStats) và nhiệm vụ vòng quay, để các số luôn khớp.
 */
export async function revokedReferrerGrantCount(db: Db, grantReasons: readonly string[]): Promise<number> {
  if (grantReasons.length === 0) return 0;
  return db.pointsTransaction.count({
    where: {
      refType: 'REFERRAL',
      reason: { in: grantReasons.map((r) => `${FIRST_ORDER_REVOKE_PREFIX}REFERRER:${r.slice(FIRST_ORDER_REFERRER_PREFIX.length)}`) },
    },
  });
}

/**
 * Số bạn đã đem về thưởng đơn đầu cho `referrerId` với dòng thưởng ghi trong [from, to), trừ cặp đã bị thu hồi. Mỗi người được mời chỉ có
 * một dòng (reason theo id người được mời, partial unique index), nên số dòng là số bạn. Thưởng chỉ ghi khi cặp qua hết luật chặn tự mời
 * (first-order-guard: cùng SĐT, Zalo, địa chỉ, IP) và còn trong trần tháng.
 */
export async function referrerGrantCount(db: Db, referrerId: string, from: Date, to?: Date): Promise<number> {
  const grants = await db.pointsTransaction.findMany({
    where: {
      userId: referrerId,
      refType: 'REFERRAL',
      reason: { startsWith: FIRST_ORDER_REFERRER_PREFIX },
      createdAt: to ? { gte: from, lt: to } : { gte: from },
    },
    select: { reason: true },
  });
  return grants.length - (await revokedReferrerGrantCount(db, grants.map((g) => g.reason)));
}
