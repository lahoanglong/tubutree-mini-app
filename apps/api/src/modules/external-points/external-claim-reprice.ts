import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ClaimConfig } from './external-claim.config';
import { recordClaimEvent } from './external-claim-audit';
import { confirmedByRecipientPhone } from './external-claim-release';
import { evaluateReprice, GOODS_NOT_POSITIVE_REVIEW_REASON, GOODS_PENDING_REVIEW_REASON } from './external-claim.rules';
import { goodsNotPositive } from './external-order.mapper';
import type { CreatedClaim } from './external-claim.service';
import { lockOrderThenClaim } from './external-claim-status';
import { maskClaimCode } from './external-points-rate';
import { guestCapOwners, lockScanMember, lockScanPhone, memberCapOwners, scanMonthPoints } from './external-scan-cap';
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
 * Claim đang ghi "chưa tính được tiền hàng" mà sàn đã gửi 0 hoặc âm: đổi sang lý do nói đúng việc để nhân viên xử lý. Chỉ đổi lý do, không đổi trạng thái
 * hay điểm, không báo khách.
 */
export async function flagNotPositiveGoods(prisma: PrismaService, claimId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    if (!(await lockOrderThenClaim(tx, claimId))) return false;
    await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "id" = ${claimId} FOR UPDATE`;
    const claim = await tx.externalPointsClaim.findUniqueOrThrow({
      where: { id: claimId },
      select: { kind: true, state: true, decidedById: true, userId: true, reviewReason: true, externalOrder: { select: { status: true, goodsValue: true, lastPayload: true } } },
    });
    const order = claim.externalOrder;
    if (claim.kind !== 'SCAN' || claim.state !== 'REVIEW' || claim.decidedById !== null || CLOSED.includes(order.status)) return false;
    if (order.goodsValue !== null || !goodsNotPositive(order.lastPayload)) return false;
    const parts = (claim.reviewReason ?? '').split('; ');
    if (!parts.includes(GOODS_PENDING_REVIEW_REASON)) return false;
    const reviewReason = parts.map((p) => (p === GOODS_PENDING_REVIEW_REASON ? GOODS_NOT_POSITIVE_REVIEW_REASON : p)).join('; ');
    const moved = await tx.externalPointsClaim.updateMany({ where: { id: claimId, state: 'REVIEW', decidedById: null }, data: { reviewReason } });
    if (moved.count !== 1) return false;
    await recordClaimEvent(tx, {
      claimId,
      action: 'TO_REVIEW',
      fromState: 'REVIEW',
      toState: 'REVIEW',
      userIdBefore: claim.userId,
      userIdAfter: claim.userId,
      note: reviewReason,
      orderStatus: order.status,
    });
    return true;
  });
}

/**
 * Xét lại MỘT claim REVIEW vì thiếu tiền hàng, sau khi đơn đã có tiền hàng. Cùng thứ tự khoá với duyệt và cộng điểm (khách hoặc SĐT, đơn, claim), đọc lại
 * claim sau khoá rồi đổi trạng thái có điều kiện: hai lượt song song, hay nhân viên vừa xử lý, thì chỉ một bên ghi được. Không chạm sổ điểm.
 */
export async function repriceClaim(prisma: PrismaService, claimId: string, cfg: ClaimConfig, deps: RepriceDeps): Promise<RepricedClaim | null> {
  return prisma.$transaction(
    async (tx) => {
      const head = await tx.externalPointsClaim.findUnique({ where: { id: claimId }, select: { userId: true, orderPhone: true } });
      if (!head) return null;
      let memberId: string | null = null;
      if (head.userId) await lockScanMember(tx, head.userId);
      else if (head.orderPhone) memberId = await lockScanPhone(tx, head.orderPhone, deps.guestOwnerId);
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
      const owners = claim.userId ? memberCapOwners(claim.userId, phone) : guestCapOwners(guestPhone!, memberId);
      const otherMonthPoints = await scanMonthPoints(tx, { owners, month: claim.createdAt, now: new Date(), excludeId: claimId });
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
        otherMonthPoints,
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
