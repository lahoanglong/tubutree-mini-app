import type { Prisma } from '@prisma/client';

/**
 * Voucher giới thiệu: cùng lúc thưởng đơn đầu (first-order-reward.ts) bỏ mã CLAIM do admin đặt vào ví của người mời và bạn được mời.
 * Chạy TRONG transaction của thưởng nên cùng có hoặc cùng không; idempotent nhờ unique (couponId, userId) + skipDuplicates (đơn lật trạng thái lại,
 * cron chạy lại không nhận hai lần). Chỉ nhận mã CLAIM còn hạn, đang bật và KHÔNG có tổng lượt: mã có `usageLimit` cần khoá đếm riêng
 * (coupon-claim.service) mà đây không giữ, nên bỏ qua thay vì cấp vượt trần. Không ném lỗi vì cấu hình sai: thưởng điểm vẫn phải cấp.
 */
export type ReferralVoucherOutcome =
  | { status: 'GRANTED'; code: string; claimed: number }
  | { status: 'SKIPPED'; reason: 'NOT_FOUND' | 'NOT_CLAIMABLE' | 'EXPIRED' | 'LIMITED' };

type Db = Pick<Prisma.TransactionClient, 'coupon' | 'couponClaim'>;

export async function grantReferralVoucher(db: Db, code: string, now: Date, userIds: readonly string[]): Promise<ReferralVoucherOutcome> {
  const coupon = await db.coupon.findUnique({
    where: { code },
    select: { id: true, scope: true, isActive: true, startAt: true, endAt: true, usageLimit: true },
  });
  if (!coupon) return { status: 'SKIPPED', reason: 'NOT_FOUND' };
  if (coupon.scope !== 'CLAIM' || !coupon.isActive) return { status: 'SKIPPED', reason: 'NOT_CLAIMABLE' };
  if (coupon.startAt.getTime() > now.getTime() || coupon.endAt.getTime() <= now.getTime()) return { status: 'SKIPPED', reason: 'EXPIRED' };
  if (coupon.usageLimit != null) return { status: 'SKIPPED', reason: 'LIMITED' };
  const unique = [...new Set(userIds)];
  const res = await db.couponClaim.createMany({ data: unique.map((userId) => ({ couponId: coupon.id, userId })), skipDuplicates: true });
  return { status: 'GRANTED', code, claimed: res.count };
}
