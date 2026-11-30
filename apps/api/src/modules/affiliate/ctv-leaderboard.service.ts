import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation';
import { PrismaService } from '../../prisma/prisma.service';
import { affiliateAccess } from './affiliate-access';
import {
  buildLeaderboard,
  countPurchases,
  deliveredCommissionWhere,
  monthOf,
  optInOf,
  withOptIn,
  type CtvLeaderboardPeriod,
  type CtvLeaderboardView,
  type RankUser,
} from './ctv-leaderboard';

const NO_ACCESS = 'Bảng xếp hạng chỉ dành cho Cộng tác viên.';
const REVOKED = 'Tài khoản đã bị thu hồi quyền CTV. Liên hệ CSKH nếu cần mở lại.';

const USER_SELECT = { id: true, role: true, isBlocked: true, affiliateRevokedAt: true, metadata: true, fullName: true } as const;

/** Bảng xếp hạng CTV theo tháng: chỉ đọc, trừ công tắc hiện tên. Luật đếm và xếp ở ctv-leaderboard.ts. */
@Injectable()
export class CtvLeaderboardService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly env?: ConfigService<Env, true>,
  ) {}

  private async viewer(userId: string): Promise<RankUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: USER_SELECT });
    if (!user) throw new ForbiddenException(NO_ACCESS);
    if (user.affiliateRevokedAt) throw new ForbiddenException(REVOKED);
    if (!(await affiliateAccess(this.prisma, user)).hasAccess) throw new ForbiddenException(NO_ACCESS);
    return user;
  }

  /**
   * Một lượt đọc hoa hồng giao trong tháng (chỉ mục [status, lockedAt]; vài nghìn dòng mỗi tháng) rồi một lượt đọc người dùng của các CTV đó.
   * Gộp lần mua và xếp trong bộ nhớ (countPurchases); không cache để công tắc hiện tên và đơn vừa giao thấy ngay.
   */
  async get(userId: string, period: CtvLeaderboardPeriod, now: Date = new Date()): Promise<CtvLeaderboardView> {
    const viewer = await this.viewer(userId);
    const month = monthOf(period, now);
    const commissions = await this.prisma.commission.findMany({
      where: deliveredCommissionWhere(month),
      select: { affiliateUserId: true, orderId: true, lockedAt: true, commissionableTotal: true, order: { select: { checkoutGroup: true } } },
    });
    const candidates = countPurchases(
      commissions.map((c) => ({
        affiliateUserId: c.affiliateUserId,
        orderId: c.orderId,
        checkoutGroup: c.order.checkoutGroup,
        lockedAt: c.lockedAt,
        commissionableTotal: c.commissionableTotal,
      })),
    );
    const users = candidates.length
      ? await this.prisma.user.findMany({ where: { id: { in: candidates.map((c) => c.userId) } }, select: USER_SELECT })
      : [];
    return buildLeaderboard({
      period,
      month,
      candidates,
      users: new Map(users.map((u) => [u.id, u])),
      viewer,
      anonSecret: this.env?.get('JWT_ACCESS_SECRET', { infer: true }),
    });
  }

  /** Bật/tắt hiện tên. Khoá dòng users rồi gộp metadata: duyệt đại lý, hoá đơn đại lý cũng ghi vào cột này. */
  async setOptIn(userId: string, optIn: boolean, now: Date = new Date()): Promise<{ optIn: boolean }> {
    await this.viewer(userId);
    return this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ metadata: unknown }[]>`
        SELECT "metadata" FROM "users" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
      if (!row) throw new ForbiddenException(NO_ACCESS);
      if (optInOf(row.metadata) === optIn) return { optIn };
      await tx.user.update({ where: { id: userId }, data: { metadata: withOptIn(row.metadata, optIn, now) } });
      return { optIn };
    });
  }
}
