import { safeErrorText } from '../../common/prisma-log-safe';
import { Logger } from '@nestjs/common';
import { formatPoints } from '../../common/format-points';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { claimNoticeKey } from './claim-notice-key';
import { recordClaimEvent } from './external-claim-audit';
import { advisoryPhoneLock, type ChatDeps, type LinkableUser } from './external-chat.claim';
import { linkableMemberPhone } from './external-chat.rules';
import { loadClaimConfig } from './external-claim.config';
import { MONTHLY_CAP_REVIEW_REASON } from './external-claim.rules';
import { maskClaimCode } from './external-points-rate';
import { advisoryUserLock, scanMonthPoints } from './external-scan-cap';

const logger = new Logger('ExternalScanLink');
const LINKABLE = ['PENDING', 'REVIEW', 'HELD_NO_MEMBER'] as const;
const SWEEP_BATCH = 50;

/**
 * r49: gắn claim SCAN của khách vãng lai (chưa có chủ, mang SĐT gõ ở `orderPhone`) vào thành viên có SĐT đã xác minh qua Zalo khi họ đăng nhập
 * hoặc cron quét. Cùng khoá SĐT với lúc tạo, cộng và hết hạn nên mỗi claim chỉ có một kết cục. Claim HELD_NO_MEMBER còn hạn quay lại PENDING
 * (hoặc REVIEW nếu còn lý do cần kiểm); claim PENDING/REVIEW giữ trạng thái. Việc kiểm lại SĐT với đơn sàn lúc cộng do `releaseClaim` làm như
 * mọi claim SCAN. Trần tháng kiểm lại từng claim, phần vượt bị chốt xuống và chờ nhân viên. Tài khoản nhân viên/admin không nhận (claim vẫn chờ chủ thật). Không bao giờ ném.
 */
export async function linkScanClaimsByPhone(prisma: PrismaService, deps: ChatDeps, user: LinkableUser & { role?: string }, now: Date = new Date()): Promise<{ linked: number }> {
  const none = { linked: 0 };
  try {
    if (!deps.config) return none;
    const cfg = await loadClaimConfig(deps.config);
    if (!cfg.enabled) return none;
    const phone = linkableMemberPhone(user);
    if (!phone) return none;
    const waiting = await prisma.externalPointsClaim.findFirst({ where: { kind: 'SCAN', userId: null, state: { in: [...LINKABLE] }, orderPhone: phone }, select: { id: true } });
    if (!waiting) return none;

    const out = await prisma.$transaction(
      async (tx) => {
        await advisoryPhoneLock(tx, phone);
        await advisoryUserLock(tx, user.id);
        const member = await tx.user.findUnique({ where: { id: user.id }, select: { id: true, role: true, isBlocked: true, mergedIntoId: true, phone: true, phoneVerifiedAt: true } });
        if (!member || member.role !== 'CUSTOMER' || member.isBlocked || member.mergedIntoId || member.phone !== phone || !member.phoneVerifiedAt) return [];
        const claims = await tx.externalPointsClaim.findMany({
          where: { kind: 'SCAN', userId: null, state: { in: [...LINKABLE] }, orderPhone: phone },
          orderBy: { createdAt: 'asc' },
          take: 100,
          select: { id: true, externalOrderId: true },
        });
        const linked: { id: string; points: number; state: string; maskedCode: string; createdAt: Date; releaseAt: Date | null }[] = [];
        for (const c of claims) {
          await tx.$queryRaw`SELECT "id" FROM "external_orders" WHERE "id" = ${c.externalOrderId} FOR SHARE`;
          await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "id" = ${c.id} FOR UPDATE`;
          const fresh = await tx.externalPointsClaim.findUnique({ where: { id: c.id }, include: { externalOrder: { select: { trackingCode: true } } } });
          if (!fresh || fresh.userId !== null || fresh.kind !== 'SCAN' || !(LINKABLE as readonly string[]).includes(fresh.state)) continue;
          if (fresh.state === 'HELD_NO_MEMBER' && (!fresh.holdUntil || fresh.holdUntil.getTime() <= now.getTime())) continue;
          // Chỉ đếm claim đã thuộc thành viên: claim cùng SĐT chưa tới lượt sẽ tự kiểm khi được nối, nên mã quét trước nhận trước.
          const others = await scanMonthPoints(tx, { owners: [{ userId: member.id }], month: fresh.createdAt, now, excludeId: fresh.id });
          const points = Math.min(fresh.points, Math.max(0, cfg.monthlyPointsCap - others));
          const capped = points < fresh.points;
          const reviewReason = capped ? [...new Set([...(fresh.reviewReason ?? '').split('; ').filter(Boolean), MONTHLY_CAP_REVIEW_REASON])].join('; ') : fresh.reviewReason;
          const state = capped ? 'REVIEW' : fresh.state === 'HELD_NO_MEMBER' ? (reviewReason ? 'REVIEW' : 'PENDING') : fresh.state;
          const res = await tx.externalPointsClaim.updateMany({
            where: { id: fresh.id, userId: null, state: fresh.state },
            data: { userId: member.id, state, holdUntil: null, ...(capped ? { points, reviewReason, decidedById: null } : {}) },
          });
          if (res.count !== 1) continue;
          const note = `Gắn yêu cầu tích điểm không đăng nhập theo SĐT${capped ? `; chốt theo trần tháng: ${points} thay vì ${fresh.points} điểm` : ''}`;
          await recordClaimEvent(tx, { claimId: fresh.id, action: 'LINK_PHONE', fromState: fresh.state, toState: state, userIdBefore: null, userIdAfter: member.id, note });
          linked.push({ id: fresh.id, points, state, maskedCode: maskClaimCode(fresh.externalOrder.trackingCode ?? fresh.claimedCode), createdAt: fresh.createdAt, releaseAt: fresh.releaseAt });
        }
        return linked;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    if (out.length > 0 && deps.notifier) {
      for (const c of out) {
        if (c.state !== 'PENDING' || c.points <= 0) continue;
        await deps.notifier
          .notify(user.id, 'EXTERNAL_POINTS_PENDING', { points: formatPoints(c.points), code: c.maskedCode }, { dedupeKey: claimNoticeKey('ext-pending', c.id, c.createdAt) })
          .catch((e: unknown) => logger.warn(`Gửi EXTERNAL_POINTS_PENDING sau khi gắn SĐT lỗi claim=${c.id}: ${safeErrorText(e)}`));
      }
    }
    return { linked: out.length };
  } catch (err) {
    logger.error(`linkScanClaimsByPhone user=${user.id} lỗi: ${safeErrorText(err)}`);
    return none;
  }
}

/** Cron: SĐT đang có claim vãng lai chờ mà đã có thành viên đủ điều kiện (đăng ký sau khi quét, hoặc đã lỡ lượt đăng nhập): gắn bù. */
export async function linkWaitingScanClaims(prisma: PrismaService, deps: ChatDeps, now: Date = new Date(), limit: number = SWEEP_BATCH): Promise<number> {
  if (!deps.config || !(await loadClaimConfig(deps.config)).enabled) return 0;
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT u."id" FROM "external_points_claims" c
      JOIN "users" u ON u."phone" = c."orderPhone"
     WHERE c."kind" = 'SCAN' AND c."userId" IS NULL AND c."state" IN ('PENDING', 'REVIEW', 'HELD_NO_MEMBER')
       AND NOT (c."state" = 'HELD_NO_MEMBER' AND (c."holdUntil" IS NULL OR c."holdUntil" <= ${now}))
       AND u."role" = 'CUSTOMER' AND u."isBlocked" = false AND u."mergedIntoId" IS NULL AND u."zaloId" IS NOT NULL AND u."zaloId" NOT LIKE 'guest!_%' ESCAPE '!'
       AND u."phoneVerifiedAt" IS NOT NULL
     GROUP BY u."id" ORDER BY MIN(c."createdAt") ASC, u."id" ASC
     LIMIT ${limit}`;
  let linked = 0;
  for (const { id } of rows) {
    const u = await prisma.user.findUnique({ where: { id }, select: { id: true, phone: true, phoneVerifiedAt: true, zaloId: true, isBlocked: true, mergedIntoId: true } });
    if (u) linked += (await linkScanClaimsByPhone(prisma, deps, u, now)).linked;
  }
  return linked;
}

/** Quá hạn giữ mà vẫn chưa có thành viên: HELD_NO_MEMBER của claim SCAN vãng lai sang LAPSED, không ghi sổ điểm, có nhật ký. */
export async function lapseExpiredScanClaims(prisma: PrismaService, config: Pick<SystemConfigService, 'get'>, now: Date = new Date()): Promise<number> {
  if (!(await loadClaimConfig(config)).enabled) return 0;
  const due = await prisma.externalPointsClaim.findMany({
    where: { kind: 'SCAN', state: 'HELD_NO_MEMBER', userId: null, holdUntil: { lt: now } },
    orderBy: { holdUntil: 'asc' },
    take: 200,
    select: { id: true, orderPhone: true },
  });
  let lapsed = 0;
  for (const c of due) {
    try {
      const ok = await prisma.$transaction(async (tx) => {
        if (c.orderPhone) await advisoryPhoneLock(tx, c.orderPhone);
        const head = await tx.externalPointsClaim.findUnique({ where: { id: c.id }, select: { externalOrderId: true } });
        if (!head) return false;
        await tx.$queryRaw`SELECT "id" FROM "external_orders" WHERE "id" = ${head.externalOrderId} FOR SHARE`;
        await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "id" = ${c.id} FOR UPDATE`;
        const res = await tx.externalPointsClaim.updateMany({
          where: { id: c.id, state: 'HELD_NO_MEMBER', userId: null, holdUntil: { lt: now } },
          data: { state: 'LAPSED', voidReason: 'Quá hạn giữ điểm, chưa có thành viên liên kết SĐT' },
        });
        if (res.count !== 1) return false;
        await recordClaimEvent(tx, { claimId: c.id, action: 'LAPSE', fromState: 'HELD_NO_MEMBER', toState: 'LAPSED', note: 'Quá hạn giữ điểm, không ghi sổ' });
        return true;
      });
      if (ok) lapsed++;
    } catch (err) {
      logger.error(`Lapse claim SCAN ${c.id} lỗi: ${safeErrorText(err)}`);
    }
  }
  return lapsed;
}
