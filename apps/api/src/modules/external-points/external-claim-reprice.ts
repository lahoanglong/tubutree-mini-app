import type { Prisma } from '@prisma/client';
import { startOfNextVnMonth, startOfVnMonth } from '../../common/vn-time';
import type { PrismaService } from '../../prisma/prisma.service';
import { advisoryPhoneLock } from './external-chat.claim';
import type { ClaimConfig } from './external-claim.config';
import { recordClaimEvent } from './external-claim-audit';
import { confirmedByRecipientPhone } from './external-claim-release';
import { evaluateReprice } from './external-claim.rules';
import { advisoryUserLock, type CreatedClaim } from './external-claim.service';
import { lockOrderThenClaim } from './external-claim-status';
import { maskClaimCode } from './external-points-rate';
import { orderPhoneMatch, orderPhoneVisibleDigits } from './order-phone-match';

type Tx = Prisma.TransactionClient;

export interface RepriceDeps {
  guestOwnerId: (tx: Tx, phone: string) => Promise<string | null>;
  guestPhoneIsStaff: (tx: Tx, phone: string) => Promise<boolean>;
}

export interface RepricedClaim {
  created: CreatedClaim;
  userId: string | null;
  /** SĐT khách vãng lai gõ lúc quét; null khi claim đã có chủ. */
  guestPhone: string | null;
}

const CLOSED = ['CANCELLED', 'RETURNED', 'DELETED'];

/**
 * Xét lại MỘT claim REVIEW vì thiếu tiền hàng, sau khi đơn đã có tiền hàng. Cùng thứ tự khoá với duyệt và cộng điểm (khách hoặc SĐT, đơn, claim), đọc lại
 * claim sau khoá rồi đổi trạng thái có điều kiện: hai lượt song song, hay nhân viên vừa xử lý, thì chỉ một bên ghi được. Không chạm sổ điểm.
 */
export async function repriceClaim(prisma: PrismaService, claimId: string, cfg: ClaimConfig, deps: RepriceDeps): Promise<RepricedClaim | null> {
  return prisma.$transaction(
    async (tx) => {
      const head = await tx.externalPointsClaim.findUnique({ where: { id: claimId }, select: { userId: true, orderPhone: true } });
      if (!head) return null;
      if (head.userId) await advisoryUserLock(tx, head.userId);
      else if (head.orderPhone) await advisoryPhoneLock(tx, head.orderPhone);
      else return null;
      if (!(await lockOrderThenClaim(tx, claimId))) return null;
      await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "id" = ${claimId} FOR UPDATE`;
      const claim = await tx.externalPointsClaim.findUniqueOrThrow({ where: { id: claimId }, include: { externalOrder: true } });
      // Chủ claim đổi giữa lúc đọc và lúc khoá (khách vừa đăng nhập nhận lại) thì khoá đang giữ không đúng người: để lượt sau.
      if (claim.kind !== 'SCAN' || claim.state !== 'REVIEW' || claim.decidedById !== null || claim.userId !== head.userId || claim.orderPhone !== head.orderPhone) return null;
      const order = claim.externalOrder;
      if (CLOSED.includes(order.status)) return null;

      const user = claim.userId ? await tx.user.findUnique({ where: { id: claim.userId }, select: { phone: true, role: true } }) : null;
      const guestPhone = claim.userId ? null : claim.orderPhone;
      const phone = claim.userId ? (user?.phone ?? null) : guestPhone;
      const memberId = claim.userId ?? (guestPhone ? await deps.guestOwnerId(tx, guestPhone) : null);
      const owners: Prisma.ExternalPointsClaimWhereInput[] = [
        ...(memberId ? [{ userId: memberId }] : []),
        ...(phone ? [claim.userId ? { userId: null, orderPhone: phone } : { orderPhone: phone }] : []),
      ];
      const month = await tx.externalPointsClaim.aggregate({
        where: {
          OR: owners,
          kind: 'SCAN',
          id: { not: claimId },
          createdAt: { gte: startOfVnMonth(claim.createdAt), lt: startOfNextVnMonth(claim.createdAt) },
          state: { in: ['PENDING', 'REVIEW', 'CREDITED'] },
        },
        _sum: { points: true },
      });
      const phoneMatch = orderPhoneMatch(phone, order);
      const next = evaluateReprice({
        reviewReason: claim.reviewReason,
        goodsValue: order.goodsValue,
        ratePct: Number(claim.ratePct),
        orderStatus: order.status,
        phoneMatch,
        phoneVisibleDigits: orderPhoneVisibleDigits(order),
        phoneConfirmed: phoneMatch === 'MISMATCH' && (await confirmedByRecipientPhone(tx, claim)),
        // Nhân viên mở lại mã rồi gắn tay chỉ để lại VOID_REOPEN và ATTACH, không có REOPEN_CLAIM.
        reopened: (await tx.externalClaimEvent.count({ where: { claimId, action: { in: ['VOID_REOPEN', 'REOPEN_CLAIM'] } } })) > 0,
        userIsStaff: guestPhone ? await deps.guestPhoneIsStaff(tx, guestPhone) : user?.role === 'STAFF' || user?.role === 'ADMIN',
        otherMonthPoints: month._sum.points ?? 0,
        cfg,
      });
      if (!next) return null;
      const releaseAt = order.status === 'DELIVERED' && order.deliveredAt ? new Date(order.deliveredAt.getTime() + cfg.pendingDays * 864e5) : claim.releaseAt;
      const moved = await tx.externalPointsClaim.updateMany({
        where: { id: claimId, state: 'REVIEW', decidedById: null },
        data: { state: next.state, points: next.points, reviewReason: next.reviewReason, releaseAt },
      });
      if (moved.count !== 1) return null;
      await recordClaimEvent(tx, {
        claimId,
        action: 'REPRICE',
        fromState: 'REVIEW',
        toState: next.state,
        userIdBefore: claim.userId,
        userIdAfter: claim.userId,
        note: [`Đơn đã có tiền hàng, tính ra ${next.points} điểm`, next.reviewReason].filter(Boolean).join('; '),
        orderStatus: order.status,
      });
      return {
        created: {
          claimId,
          state: next.state,
          points: next.points,
          channel: order.channel,
          maskedCode: maskClaimCode(claim.claimedCode ?? order.trackingCode),
          expectedCreditAt: releaseAt,
          cycleAt: claim.createdAt,
        },
        userId: claim.userId,
        guestPhone,
      };
    },
    { timeout: 15_000, maxWait: 10_000 },
  );
}
