import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { SessionStateService } from '../../auth/session-state.service';
import { recordUserAdminEvent } from '../../../common/user-admin-events';
import { hasRealZaloId, isEmailLoginAccount } from '../../auth/zalo-link';
import { REFERRAL_ORDER2_PREFIX, REFERRAL_ORDER2_REVOKE_PREFIX, isAnonymized, resolveMergedUserId } from '../../wallet/referral-reward';
import { findPointsLotDrift } from '../../loyalty/points-reconcile';
import { computePointExpiry, loadPointExpiryTxns, type PointExpiryTxn } from '../../loyalty/loyalty-expiry.service';
import { EXPIRING_POINTS_LOTS } from '../../loyalty/points-lot-columns';
import { SystemConfigService } from '../../system-config/system-config.service';
import { VouchersService } from '../../vouchers/vouchers.service';
import { maskPhoneOrNull } from '../../../common/mask-pii';
import { formatPoints } from '../../../common/format-points';
import { vnDateKey } from '../../../common/vn-time';
import { loadClaimConfig } from '../../external-points/external-claim.config';
import { lockScanClaimsForMerge, moveScanClaimsForMerge } from '../../external-points/external-scan-merge';
import {
  MERGE_BUSY_MESSAGE,
  MERGE_LOCK_TIMEOUT,
  MERGE_STATEMENT_TIMEOUT,
  isMergeBusy,
  lockMergeRows,
  lockSourceBalances,
  moveAccountRows,
  moveBalances,
  retireSource,
  rewireReferrals,
} from '../../auth/account-merge-core';
import {
  KEPT_TABLES,
  diffSnapshots,
  keptCountSql,
  planHash,
  snapshotSql,
  type AccountBalances,
  type SnapshotRow,
  type TableDiff,
} from './account-merge.registry';

/**
 * Hạn tx gộp của admin. Khoá dòng vẫn theo MERGE_LOCK_TIMEOUT/MERGE_STATEMENT_TIMEOUT của lõi (khách đang đặt đơn không bị
 * chặn lâu), nhưng tổng thời gian dài hơn lần gộp lúc đăng nhập vì có thêm hai lần chụp dữ liệu và bước kiểm.
 */
const ADMIN_MERGE_TX_OPTIONS = { maxWait: 5_000, timeout: 20_000 } as const;

/** Số ca mỗi lần tải danh sách (ca xung đột hiếm; mỗi ca đọc vài câu cho hai tài khoản). */
const MAX_CASES = 30;

export const MERGE_CONFIRM_WORD = 'GOP';

export interface MergeBlocker {
  code: string;
  message: string;
}

export interface AccountSide {
  id: string;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  login: 'EMAIL' | 'ZALO' | 'OTHER';
  role: string;
  ctvRevoked: boolean;
  isBlocked: boolean;
  deleted: boolean;
  mergedIntoId: string | null;
  createdAt: string;
  orders: { count: number; lastAt: string | null };
  points: { standard: number; converted: number; marketplace: number; activeLots: number; nextExpiry: string | null };
  walletBalance: number;
  vouchers: { usable: number; total: number };
  addresses: number;
  ctv: { commissions: number; commissionPending: number; affiliateLinks: number; storefront: boolean };
}

export interface ZaloConflictCase {
  sourceId: string;
  targetId: string;
  firstAt: string;
  lastAt: string;
  attempts: number;
  source: AccountSide;
  target: AccountSide;
}

export interface MergeBalances {
  source: AccountBalances;
  target: AccountBalances;
}

export interface MergePreview {
  status: 'READY' | 'BLOCKED' | 'ALREADY_MERGED';
  sourceId: string;
  targetId: string;
  blockers: MergeBlocker[];
  planHash: string | null;
  tables: TableDiff[];
  kept: { table: string; label: string; count: number | null }[];
  balances: { before: MergeBalances; after: MergeBalances } | null;
  /** Cột hồ sơ của đích được điền từ nguồn (đích đang để trống). */
  profileFilled: string[];
  /** Cột của nguồn bị bỏ mà không sang đích (SĐT khi đích đã có SĐT khác): dòng đã gộp không được còn tra ra theo SĐT. */
  sourceCleared: string[];
  /** Mã tích điểm đơn sàn bị chốt xuống vì tổng hai tài khoản vượt trần điểm tháng, và số điểm bị bớt. */
  scanPointsCut: { claims: number; points: number };
}

export interface MergeResult {
  status: 'MERGED' | 'ALREADY_MERGED';
  sourceId: string;
  targetId: string;
  planHash: string | null;
  moved: number;
}

/** Ném trong tx xem trước để Prisma ROLLBACK mọi thay đổi, mang kết quả ra ngoài. */
class DryRunRollback extends Error {
  constructor(readonly preview: MergePreview) {
    super('account-merge dry run');
  }
}

type Tx = Prisma.TransactionClient;

interface RunContext {
  returnWindowDays: number;
  /** Trần điểm tháng của mã quét đơn sàn. */
  scanMonthlyCap: number;
  /** SĐT của nguồn bị bỏ (đích đã có SĐT khác): ghi dạng che vào sổ admin. */
  clearedPhone?: string;
}

const SILENT_LOGGER = { warn: () => undefined };

/**
 * Lô có hạn nào của đích sẽ hết hạn sớm hơn sau gộp. Cron hết hạn replay CẢ sổ của một người theo createdAt (FIFO từ lô cũ nhất):
 * trộn hai sổ thì lượt tiêu cũ của bên này có thể ăn vào lô cũ hơn của bên kia, lô của nó trông "còn" và bị trừ khi tới hạn. Tổng
 * điểm không đổi nên findPointsLotDrift không thấy. So hàm "điểm hết hạn tới ngày D" sau gộp với tổng hai bên trước gộp ở mọi mốc hạn.
 */
async function expiryShift(
  tx: Tx,
  targetId: string,
  before: { lot: (typeof EXPIRING_POINTS_LOTS)[number]; source: PointExpiryTxn[]; target: PointExpiryTxn[] }[],
  now: Date,
): Promise<{ lot: string; amount: number; by: Date } | null> {
  const expiringBy = (txns: PointExpiryTxn[], d: number) => {
    const r = computePointExpiry(txns, now, d - now.getTime());
    return r.expiredNow + r.expiringSoon.amount;
  };
  for (const b of before) {
    const after = await loadPointExpiryTxns(tx, targetId, b.lot);
    const marks = [
      ...new Set([now.getTime(), ...after.filter((t) => t.delta > 0 && t.expiresAt && t.expiresAt > now).map((t) => t.expiresAt!.getTime())]),
    ].sort((x, y) => x - y);
    for (const d of marks) {
      const amount = expiringBy(after, d) - expiringBy(b.source, d) - expiringBy(b.target, d);
      if (amount > 0) return { lot: b.lot, amount, by: new Date(d) };
    }
  }
  return null;
}

const BALANCE_SELECT = {
  pointsBalance: true,
  pointsConvertedBalance: true,
  pointsMarketplaceBalance: true,
  walletBalance: true,
  cashbackPending: true,
  coinsBalance: true,
} as const;

const PROFILE_FIELDS = ['fullName', 'avatarUrl', 'email', 'dob'] as const;

/**
 * W81-04: admin gộp tài khoản Email vào tài khoản Zalo khi khách gắn một Zalo đã thuộc tài khoản kia (ca ZALO_LINK_CONFLICT;
 * W75-01 không tự gộp). Chỉ nút admin gọi, không đường nào tự gộp. Không gửi tin cho khách.
 *
 *  - Gộp dùng đúng lõi chuyển dữ liệu của lần gộp phiên khách (account-merge-core) cộng các bước riêng: voucher riêng và yêu cầu
 *    tích điểm đơn sàn đi theo khách, dòng đã gộp vào tài khoản Email (khách, bí danh) quy thẳng về đích, SĐT/hồ sơ điền vào
 *    đích khi đích để trống. Dòng nguồn giữ khoá đăng nhập Email và mang mergedIntoId = đích, nên mã email vào thẳng tài khoản Zalo.
 *  - Xem trước chạy ĐÚNG các bước đó trong một transaction rồi ROLLBACK: danh sách dòng và số dư sau gộp là kết quả thật của
 *    câu lệnh, không phải ước lượng. Gộp tính lại trong transaction của nó và chỉ commit khi mã xem trước khớp.
 *  - Điểm: sổ điểm chuyển nguyên dòng (giữ lô, giữ hạn), số dư từng lô cộng đúng phần của nguồn. Lệch sổ trước gộp thì chặn,
 *    sau gộp còn lệch thì huỷ cả lần gộp.
 */
@Injectable()
export class AccountMergeService {
  private readonly logger = new Logger(AccountMergeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionStateService,
    private readonly config: SystemConfigService,
  ) {}

  /** Ca ZALO_LINK_CONFLICT còn mở: tài khoản Email chưa gộp, tài khoản Zalo còn dùng được. Mới nhất trước. */
  async listCases(): Promise<ZaloConflictCase[]> {
    const events = await this.prisma.userAdminEvent.findMany({
      where: { kind: 'ZALO_LINK_CONFLICT', toValue: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 2000,
      select: { userId: true, toValue: true, createdAt: true },
    });
    const ids = [...new Set(events.flatMap((e) => [e.userId, e.toValue!]))];
    const users = new Map((await this.prisma.user.findMany({ where: { id: { in: ids } } })).map((u) => [u.id, u]));
    const cases = new Map<string, { source: User; target: User; firstAt: Date; lastAt: Date; attempts: number }>();
    for (const e of events) {
      const a = users.get(e.userId);
      const b = users.get(e.toValue!);
      if (!a || !b) continue;
      const [source, target] = isEmailLoginAccount(a.zaloId) ? [a, b] : [b, a];
      if (!isEmailLoginAccount(source.zaloId) || !hasRealZaloId(target.zaloId)) continue;
      if (source.mergedIntoId || target.mergedIntoId || isAnonymized(source.metadata) || isAnonymized(target.metadata)) continue;
      const key = `${source.id}:${target.id}`;
      const c = cases.get(key) ?? { source, target, firstAt: e.createdAt, lastAt: e.createdAt, attempts: 0 };
      if (e.createdAt < c.firstAt) c.firstAt = e.createdAt;
      if (e.createdAt > c.lastAt) c.lastAt = e.createdAt;
      // Mỗi lượt bị từ chối ghi hai dòng, một ở mỗi tài khoản: đếm dòng ở tài khoản Email ra số lượt.
      if (e.userId === source.id) c.attempts += 1;
      cases.set(key, c);
    }
    const open = [...cases.values()].sort((x, y) => y.lastAt.getTime() - x.lastAt.getTime()).slice(0, MAX_CASES);
    const out: ZaloConflictCase[] = [];
    for (const c of open) {
      const [source, target] = await Promise.all([this.side(c.source), this.side(c.target)]);
      out.push({
        sourceId: c.source.id,
        targetId: c.target.id,
        firstAt: c.firstAt.toISOString(),
        lastAt: c.lastAt.toISOString(),
        attempts: Math.max(1, c.attempts),
        source,
        target,
      });
    }
    return out;
  }

  /** "Xem trước gộp": chạy lần gộp thật trong transaction rồi huỷ. Không ghi gì. */
  async preview(sourceId: string, targetId: string): Promise<MergePreview> {
    const limits = await this.limits();
    try {
      await this.prisma.$transaction(async (tx) => {
        throw new DryRunRollback(await this.run(tx, sourceId, targetId, { ...limits }));
      }, ADMIN_MERGE_TX_OPTIONS);
    } catch (err) {
      if (err instanceof DryRunRollback) return err.preview;
      throw this.mapBusy(err, sourceId, targetId);
    }
    throw new Error('account-merge: tx xem trước không được commit');
  }

  /** "Gộp": chỉ admin, kèm chữ xác nhận và mã xem trước. Bấm lại sau khi đã gộp thì không làm gì. */
  async merge(adminId: string, input: { sourceId: string; targetId: string; planHash: string; confirm: string }): Promise<MergeResult> {
    if (normalizeConfirm(input.confirm) !== MERGE_CONFIRM_WORD) {
      throw new BadRequestException(`Gõ "${MERGE_CONFIRM_WORD}" để xác nhận gộp.`);
    }
    const { sourceId, targetId } = input;
    const limits = await this.limits();
    let result: MergeResult;
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const ctx: RunContext = { ...limits };
        const run = await this.run(tx, sourceId, targetId, ctx);
        if (run.status === 'ALREADY_MERGED') {
          return { status: 'ALREADY_MERGED' as const, sourceId, targetId, planHash: null, moved: 0 };
        }
        if (run.status === 'BLOCKED') {
          // Ném để ROLLBACK: chặn REFERRAL_CUT chỉ biết được sau khi đã chạy các bước gộp trong tx này.
          throw new ConflictException({ code: 'ACCOUNT_MERGE_BLOCKED', message: run.blockers.map((b) => b.message).join(' '), blockers: run.blockers });
        }
        if (run.planHash !== input.planHash) {
          throw new ConflictException({
            code: 'ACCOUNT_MERGE_PLAN_CHANGED',
            message: 'Dữ liệu của hai tài khoản đã đổi từ lúc xem trước. Bấm "Xem trước gộp" lại rồi gộp.',
          });
        }
        const counts = summarizeCounts(run);
        const cut = run.scanPointsCut;
        const cutText = cut.claims > 0 ? ` ${cut.claims} mã tích điểm đơn sàn bớt ${cut.points} điểm vì vượt trần tháng, chuyển chờ duyệt.` : '';
        await recordUserAdminEvent(tx, {
          userId: sourceId,
          kind: 'ACCOUNT_MERGED',
          from: JSON.stringify(counts.source.before),
          to: JSON.stringify(counts.source.after),
          reason:
            `Gộp tài khoản Email này vào tài khoản Zalo ${targetId} (ca Zalo đã thuộc tài khoản khác). Mã xem trước ${run.planHash}. ${counts.movedText}` +
            (ctx.clearedPhone ? ` Bỏ SĐT ${maskPhoneOrNull(ctx.clearedPhone)} của tài khoản này vì tài khoản Zalo đã có SĐT khác.` : ''),
          actorId: adminId,
        });
        await recordUserAdminEvent(tx, {
          userId: targetId,
          kind: 'ACCOUNT_MERGED',
          from: JSON.stringify(counts.target.before),
          to: JSON.stringify(counts.target.after),
          reason: `Nhận dữ liệu từ tài khoản Email ${sourceId} (ca Zalo đã thuộc tài khoản khác). Mã xem trước ${run.planHash}. ${counts.movedText}${cutText}`,
          actorId: adminId,
        });
        return { status: 'MERGED' as const, sourceId, targetId, planHash: run.planHash, moved: counts.moved };
      }, ADMIN_MERGE_TX_OPTIONS);
    } catch (err) {
      throw this.mapBusy(err, sourceId, targetId);
    }
    if (result.status === 'MERGED') {
      // Dòng nguồn mang mergedIntoId từ lúc commit: bỏ cache để JwtStrategy chặn access token cũ của tài khoản Email ngay.
      this.sessions.invalidate(sourceId);
      this.logger.warn(`Admin ${adminId} gộp tài khoản Email ${sourceId} vào ${targetId}: ${result.moved} dòng, mã ${result.planHash}`);
    }
    return result;
  }

  /**
   * Thân chung của xem trước và gộp, chạy trong tx của người gọi: khoá như lần gộp khách, kiểm điều kiện, chụp, gộp, chụp lại.
   * Tx gộp commit kết quả này; tx xem trước ném DryRunRollback để huỷ.
   */
  private async run(tx: Tx, sourceId: string, targetId: string, ctx: RunContext): Promise<MergePreview> {
    const bare = (status: MergePreview['status'], blockers: MergeBlocker[] = []): MergePreview => ({
      status,
      sourceId,
      targetId,
      blockers,
      planHash: null,
      tables: [],
      kept: [],
      balances: null,
      profileFilled: [],
      sourceCleared: [],
      scanPointsCut: { claims: 0, points: 0 },
    });
    if (sourceId === targetId) return bare('BLOCKED', [{ code: 'SAME_ACCOUNT', message: 'Hai bên là cùng một tài khoản.' }]);

    // Khoá của mã tích điểm lấy trước mọi khoá của lõi gộp, nên hạn chờ khoá phải đặt từ đây (lõi đặt lại cùng giá trị).
    await tx.$queryRaw`SELECT set_config('lock_timeout', ${MERGE_LOCK_TIMEOUT}, true), set_config('statement_timeout', ${MERGE_STATEMENT_TIMEOUT}, true)`;
    await lockScanClaimsForMerge(tx, sourceId, targetId);
    await lockMergeRows(tx, sourceId, targetId);
    const src = await lockSourceBalances(tx, sourceId);
    const source = await tx.user.findUnique({ where: { id: sourceId } });
    const target = await tx.user.findUnique({ where: { id: targetId } });
    if (!src || !source || !target) throw new NotFoundException('Không tìm thấy một trong hai tài khoản.');
    if (source.mergedIntoId === targetId) return bare('ALREADY_MERGED');

    const blockers = await this.blockers(tx, source, target, src.walletBalance, ctx.returnWindowDays);
    if (blockers.length > 0) return bare('BLOCKED', blockers);

    const before = await this.balances(tx, sourceId, targetId);
    const snapBefore = await tx.$queryRaw<SnapshotRow[]>(snapshotSql(sourceId, targetId));
    const keptRows = await tx.$queryRaw<{ t: string; n: number }[]>(keptCountSql(sourceId));
    const ledgersBefore: { lot: (typeof EXPIRING_POINTS_LOTS)[number]; source: PointExpiryTxn[]; target: PointExpiryTxn[] }[] = [];
    for (const lot of EXPIRING_POINTS_LOTS) {
      ledgersBefore.push({ lot, source: await loadPointExpiryTxns(tx, sourceId, lot), target: await loadPointExpiryTxns(tx, targetId, lot) });
    }
    const sourceHasCart = (await tx.cart.count({ where: { userId: sourceId } })) > 0;

    const profile: Record<string, unknown> = {};
    const profileFilled: string[] = [];
    for (const f of PROFILE_FIELDS) {
      const value = source[f];
      if (value !== null && value !== '' && (target[f] === null || target[f] === '')) {
        profile[f] = value;
        profileFilled.push(f);
      }
    }

    await moveAccountRows(tx, sourceId, targetId);
    if (sourceHasCart) {
      // Giỏ nhận hàng từ nguồn mang updatedAt mới: không đánh dấu "đã nhắc" thì vài giờ sau cron nhắc giỏ bỏ quên nhắn khách.
      const stamp = new Date();
      await tx.cart.updateMany({ where: { userId: targetId }, data: { abandonRemindedAt: stamp, updatedAt: stamp } });
    }
    // Đích còn trong 24 giờ đầu thì cron chào mừng vẫn cấp voucher chào mừng của riêng nó: giữ voucher chào mừng của nguồn lại.
    await this.moveVouchers(tx, sourceId, targetId, target.createdAt.getTime() > Date.now() - VouchersService.WELCOME_WINDOW_MS);
    // Điểm của yêu cầu đã duyệt đã theo sổ điểm sang đích; yêu cầu đi theo để lần duyệt/đảo sau này ghi vào đúng tài khoản.
    const cuts = await moveScanClaimsForMerge(tx, { sourceId, targetId, cap: ctx.scanMonthlyCap });
    await moveBalances(tx, src, sourceId, targetId, {
      lockedTarget: { firstTouchSource: target.firstTouchSource },
      walletReason: { out: 'Admin gộp tài khoản Email vào tài khoản Zalo', in: 'Nhận số dư từ tài khoản Email (admin gộp)' },
      targetProfile: profile as Prisma.UserUpdateInput,
    });
    // Khoá đăng nhập Email ở lại dòng nguồn: userForVerifiedEmail đi theo mergedIntoId vào tài khoản Zalo.
    await retireSource(tx, sourceId, targetId, {});
    // Dòng đã gộp không giữ SĐT: tích điểm tại quầy và hoàn tiền đơn CTV tra khách theo SĐT và sẽ ghi vào dòng chết. SĐT là
    // unique nên nhả ở nguồn trước rồi mới gắn cho đích (đích để trống), trong cùng transaction.
    const sourceCleared: string[] = [];
    if (source.phone) {
      await tx.user.update({ where: { id: sourceId }, data: { phone: null, phoneVerifiedAt: null } });
      if (!target.phone) {
        await tx.user.update({ where: { id: targetId }, data: { phone: source.phone, phoneVerifiedAt: source.phoneVerifiedAt } });
        profileFilled.push('phone');
      } else {
        sourceCleared.push('phone');
        ctx.clearedPhone = source.phone;
      }
    }
    // Phiên khách / bí danh đã gộp vào tài khoản Email quy thẳng về đích: chỗ đọc `mergedIntoId ?? id` chỉ đi một bước.
    await tx.user.updateMany({ where: { mergedIntoId: sourceId, id: { not: sourceId } }, data: { mergedIntoId: targetId } });
    // Cắt liên kết luôn bị chặn ngay dưới và cả lần chạy bị huỷ: log "đã thu hồi" của lõi sẽ kể chuyện không bao giờ commit.
    const rewired = await rewireReferrals(tx, sourceId, targetId, SILENT_LOGGER);
    // Cắt liên kết giới thiệu kèm thu thưởng sinh tin báo người mời (cron đối soát gửi bù cả khi đường này không gửi): ngoài
    // phạm vi công cụ, không nhắn khách. Tx gộp ném để huỷ; xem trước báo chặn.
    if (rewired.cut.length > 0 || rewired.notices.length > 0) {
      return bare('BLOCKED', [
        { code: 'REFERRAL_CUT', message: 'Gộp sẽ cắt liên kết giới thiệu giữa hai tài khoản và thu lại thưởng (khách nhận tin báo). Cần xử lý tay.' },
      ]);
    }

    const shift = await expiryShift(tx, targetId, ledgersBefore, new Date());
    if (shift) {
      const lotName = shift.lot === 'MARKETPLACE' ? 'điểm đơn sàn' : 'Điểm Xanh';
      return bare('BLOCKED', [
        {
          code: 'POINTS_EXPIRY_SHIFT',
          message:
            `Gộp làm ${formatPoints(shift.amount)} ${lotName} hết hạn sớm hơn (trước ngày ${vnDateKey(shift.by).split('-').reverse().join('/')}): ` +
            'cron hết hạn tính lại sổ hai tài khoản theo thời gian nên lượt tiêu cũ ăn vào lô khác. Cần xử lý tay.',
        },
      ]);
    }

    const after = await this.balances(tx, sourceId, targetId);
    const snapAfter = await tx.$queryRaw<SnapshotRow[]>(snapshotSql(sourceId, targetId));
    const drift = await findPointsLotDrift(tx, [sourceId, targetId]);
    if (drift.length > 0) {
      // Lõi chuyển sổ và số dư cùng nhau; lệch ở đây là lỗi mã, không phải dữ liệu khách. Huỷ cả lần gộp.
      throw new Error(`account-merge: lệch sổ điểm sau gộp ${sourceId} → ${targetId}: ${JSON.stringify(drift)}`);
    }
    const tables = diffSnapshots(snapBefore, snapAfter, sourceId, targetId);
    const keptCounts = new Map(keptRows.map((r) => [r.t, r.n]));
    return {
      status: 'READY',
      sourceId,
      targetId,
      blockers: [],
      planHash: planHash(tables, after, cuts),
      tables,
      kept: KEPT_TABLES.map((k) => ({ table: k.table, label: k.label, count: k.count ? (keptCounts.get(k.table) ?? 0) : null })).filter(
        (k) => k.count !== 0,
      ),
      balances: { before, after },
      profileFilled,
      sourceCleared,
      scanPointsCut: { claims: cuts.length, points: cuts.reduce((n, c) => n + c.from - c.to, 0) },
    };
  }

  /** Cấu hình lần gộp cần. Đọc ngoài tx: tx đang giữ khoá dòng. */
  private async limits(): Promise<Pick<RunContext, 'returnWindowDays' | 'scanMonthlyCap'>> {
    return { returnWindowDays: await this.returnWindowDays(), scanMonthlyCap: (await loadClaimConfig(this.config)).monthlyPointsCap };
  }

  /**
   * Voucher riêng (USER_GROUP, scopeMeta.userId) đi theo khách. Voucher chào mừng của nguồn ở lại khi đích đã có voucher chào
   * mừng hoặc còn được cron cấp (`keepWelcome`): mỗi người chỉ nhận một lần.
   */
  private async moveVouchers(tx: Tx, sourceId: string, targetId: string, keepWelcome: boolean): Promise<void> {
    await tx.$executeRaw`
      UPDATE "coupons" c SET "scopeMeta" = jsonb_set(c."scopeMeta"::jsonb, '{userId}', to_jsonb(${targetId}::text))
       WHERE c."scope" = 'USER_GROUP' AND (c."scopeMeta" ->> 'userId') = ${sourceId}
         AND NOT (COALESCE(c."scopeMeta" ->> 'reason', '') = 'WELCOME'
                  AND (${keepWelcome}::boolean
                       OR EXISTS (SELECT 1 FROM "coupons" t
                                   WHERE t."scope" = 'USER_GROUP' AND (t."scopeMeta" ->> 'userId') = ${targetId}
                                     AND (t."scopeMeta" ->> 'reason') = 'WELCOME')))`;
  }

  /** returns.window_days, cùng khoá và mặc định với LoyaltyService.returnWindowDays. Đọc ngoài tx: tx đang giữ khoá dòng. */
  private async returnWindowDays(): Promise<number> {
    const v = Number(await this.config.get<number>('returns.window_days', 7));
    return Number.isFinite(v) && v >= 0 ? v : 7;
  }

  private async blockers(tx: Tx, source: User, target: User, sourceWallet: number, returnWindowDays: number): Promise<MergeBlocker[]> {
    const out: MergeBlocker[] = [];
    const add = (code: string, message: string) => {
      if (!out.some((b) => b.code === code)) out.push({ code, message });
    };
    const sid = source.id;
    const tid = target.id;
    const conflict = await tx.userAdminEvent.findFirst({
      where: { kind: 'ZALO_LINK_CONFLICT', OR: [{ userId: sid, toValue: tid }, { userId: tid, toValue: sid }] },
      select: { id: true },
    });
    if (!conflict) add('NO_CONFLICT_CASE', 'Hai tài khoản này không có ca "Zalo đã thuộc tài khoản khác". Công cụ chỉ gộp các ca đó.');
    if (!isEmailLoginAccount(source.zaloId)) add('SOURCE_NOT_EMAIL', 'Tài khoản nguồn không còn là tài khoản Email chưa gắn Zalo.');
    if (!hasRealZaloId(target.zaloId)) add('TARGET_NOT_ZALO', 'Tài khoản đích không phải tài khoản Zalo.');
    if (source.mergedIntoId) add('SOURCE_MERGED', 'Tài khoản Email đã được gộp vào một tài khoản khác.');
    if (target.mergedIntoId) add('TARGET_MERGED', 'Tài khoản Zalo đã được gộp vào một tài khoản khác.');
    if (source.isBlocked || target.isBlocked) add('BLOCKED', 'Một trong hai tài khoản đang bị khoá. Mở khoá trước nếu muốn gộp.');
    if (isAnonymized(source.metadata) || isAnonymized(target.metadata)) add('DELETED', 'Một trong hai tài khoản đã xoá.');
    const sellerMessage = 'Tài khoản Email đang hoặc từng là CTV, đại lý hay nhân viên. Công cụ chỉ gộp tài khoản khách; cần xử lý tay.';
    if (source.role !== 'CUSTOMER' || source.affiliateRevokedAt) add('SOURCE_SELLER', sellerMessage);
    if (sourceWallet < 0) add('SOURCE_WALLET_NEGATIVE', 'Ví của tài khoản Email đang âm. Xử lý số dư ví trước.');

    const commissions = await tx.commission.count({ where: { affiliateUserId: sid } });
    const storefronts = await tx.storefront.count({ where: { ownerUserId: sid } });
    const [seller] = await tx.$queryRaw<{ n: number }[]>`
      SELECT ((SELECT count(*) FROM "affiliate_links" WHERE "userId" = ${sid})
            + (SELECT count(*) FROM "ctv_milestone_claims" WHERE "userId" = ${sid})
            + (SELECT count(*) FROM "dealer_applications" WHERE "userId" = ${sid})
            + (SELECT count(*) FROM "dealer_credit_ledgers" WHERE "userId" = ${sid})
            + (SELECT count(*) FROM "dealer_credit_payment_reports" WHERE "userId" = ${sid})
            + (SELECT count(*) FROM "dealer_order_templates" WHERE "userId" = ${sid})
            + (SELECT count(*) FROM "dealer_reward_claims" WHERE "userId" = ${sid})
            + (SELECT count(*) FROM "staff_profiles" WHERE "userId" = ${sid}))::int AS "n"`;
    if (commissions + storefronts + (seller?.n ?? 0) > 0) add('SOURCE_SELLER', sellerMessage);
    const deletion = await tx.accountDeletionRequest.count({ where: { userId: { in: [sid, tid] }, status: 'PENDING' } });
    if (deletion > 0) add('DELETION_PENDING', 'Một trong hai tài khoản đang có yêu cầu xoá. Xử lý yêu cầu xoá trước.');
    // Đường admin từ chối khi còn nhóm MỞ; đường đăng nhập (account-merge-core) thì chuyển dòng/initiatorId của nhóm MỞ và để yên nhóm đã SUCCESS/FAILED. Nên lõi chung không bao giờ đụng nhóm đã chốt.
    const groupBuys = await tx.groupBuy.count({ where: { status: 'OPEN', OR: [{ initiatorId: sid }, { members: { some: { userId: sid } } }] } });
    if (groupBuys > 0) add('OPEN_GROUP_BUY', 'Tài khoản Email đang trong một nhóm mua chung chưa xong. Chờ nhóm kết thúc rồi gộp.');
    const refunds = await tx.orderCustomerRefund.count({ where: { userId: sid, status: { in: ['PENDING', 'PROCESSING', 'UNVERIFIED'] } } });
    if (refunds > 0) add('PENDING_REFUND', 'Tài khoản Email còn khoản hoàn tiền về ngân hàng chưa xong. Xử lý xong rồi gộp.');
    // Gộp xong, đơn của tài khoản Email thuộc chính CTV đã giới thiệu nó; reverseCommissionsForOrder bỏ qua đơn tự giới thiệu,
    // nên huỷ/trả đơn đó không còn thu hồi hoa hồng (hoa hồng chờ mãi, hoặc đã vào Ví cho đơn bị trả).
    const selfCommissions = await tx.commission.count({ where: { affiliateUserId: tid, status: { not: 'REJECTED' }, order: { userId: sid } } });
    if (selfCommissions > 0) {
      add(
        'TARGET_COMMISSION_ON_SOURCE_ORDER',
        'Tài khoản Zalo là CTV và có hoa hồng trên đơn của tài khoản Email. Gộp xong thì huỷ hay trả đơn đó sẽ không thu hồi được hoa hồng. Cần xử lý tay.',
      );
    }
    const drift = await findPointsLotDrift(tx, [sid, tid]);
    if (drift.length > 0) add('POINTS_DRIFT', 'Số dư Điểm Xanh đang lệch sổ ở một trong hai tài khoản. Đối soát điểm trước khi gộp.');

    // Người mời đi theo mergedIntoId: phiên khách đã gộp vào một bên cũng là bên đó. Sau gộp hai bên là một người, nên một bên được
    // bên kia mời là tự mời: lõi chỉ thấy trường hợp mời trực tiếp, và thu thưởng thì báo khách.
    const srcReferrer = source.referredById ? await resolveMergedUserId(tx, source.referredById) : null;
    const tgtReferrer = target.referredById ? await resolveMergedUserId(tx, target.referredById) : null;
    if (srcReferrer === tid || tgtReferrer === sid) {
      add('REFERRAL_SELF', 'Một tài khoản được tài khoản kia giới thiệu (kể cả qua phiên khách đã gộp). Gộp sẽ thu lại thưởng giới thiệu và báo khách. Cần xử lý tay.');
    }
    // Thưởng đơn thứ 2 của người mời nguồn chỉ thu lại được khi chủ đơn còn là nguồn (findOrderGrants so người được mời với chủ đơn).
    // Gộp xong mà khách trả đơn thì người mời giữ thưởng: chờ các đơn của lần thưởng hết đường đổi/trả/huỷ.
    const grantReason = `${REFERRAL_ORDER2_PREFIX}${sid}`;
    const revokeReason = `${REFERRAL_ORDER2_REVOKE_PREFIX}${sid}`;
    const returnCutoff = new Date(Date.now() - returnWindowDays * 864e5);
    const [openGrant] = await tx.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS "n" FROM (
        SELECT "refId" FROM "points_transactions" WHERE "refType" = 'REFERRAL' AND "reason" = ${grantReason} AND "delta" > 0
        UNION ALL
        SELECT "refId" FROM "coin_transactions" WHERE "refType" = 'REFERRAL' AND "reason" = ${grantReason} AND "delta" > 0
      ) g
      WHERE NOT EXISTS (SELECT 1 FROM "points_transactions" WHERE "refType" = 'REFERRAL' AND "reason" = ${revokeReason})
        AND NOT EXISTS (SELECT 1 FROM "coin_transactions" WHERE "refType" = 'REFERRAL' AND "reason" = ${revokeReason})
        AND EXISTS (
          SELECT 1 FROM "orders" o
           WHERE o."id" = ANY(string_to_array(g."refId", ':'))
             AND (o."status" IN ('PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING')
                  OR (o."status" = 'DELIVERED' AND COALESCE(o."deliveredAt", o."updatedAt") > ${returnCutoff})
                  OR EXISTS (SELECT 1 FROM "return_requests" r WHERE r."orderId" = o."id" AND r."status" = 'REQUESTED')))`;
    if ((openGrant?.n ?? 0) > 0) {
      add(
        'REFERRAL_REWARD_OPEN',
        'Người giới thiệu tài khoản Email đã nhận thưởng đơn thứ 2, mà đơn còn trong hạn đổi/trả. Gộp xong thì trả đơn không thu lại được thưởng. Chờ hết hạn đổi/trả rồi gộp.',
      );
    }
    return out;
  }

  private async balances(tx: Tx, sourceId: string, targetId: string): Promise<MergeBalances> {
    const rows = await tx.user.findMany({ where: { id: { in: [sourceId, targetId] } }, select: { id: true, ...BALANCE_SELECT } });
    const pick = (id: string): AccountBalances => {
      const r = rows.find((x) => x.id === id);
      if (!r) throw new NotFoundException('Không tìm thấy một trong hai tài khoản.');
      return {
        pointsBalance: r.pointsBalance,
        pointsConvertedBalance: r.pointsConvertedBalance,
        pointsMarketplaceBalance: r.pointsMarketplaceBalance,
        walletBalance: r.walletBalance,
        cashbackPending: r.cashbackPending,
        coinsBalance: r.coinsBalance,
      };
    };
    return { source: pick(sourceId), target: pick(targetId) };
  }

  private async side(u: User): Promise<AccountSide> {
    const now = new Date();
    const [orders, lastOrder, lots, vouchers, addresses, commissions, pendingCommission, affiliateLinks, storefronts] = await Promise.all([
      this.prisma.order.count({ where: { userId: u.id } }),
      this.prisma.order.findFirst({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
      this.prisma.pointsTransaction.aggregate({
        where: { userId: u.id, delta: { gt: 0 }, expiresAt: { gt: now } },
        _count: { _all: true },
        _min: { expiresAt: true },
      }),
      this.prisma.$queryRaw<{ usable: number; total: number }[]>`
        SELECT count(*) FILTER (WHERE "isActive" AND "endAt" > ${now} AND ("usageLimit" IS NULL OR "usedCount" < "usageLimit"))::int AS "usable",
               count(*)::int AS "total"
          FROM "coupons" WHERE "scope" = 'USER_GROUP' AND ("scopeMeta" ->> 'userId') = ${u.id}`,
      this.prisma.address.count({ where: { userId: u.id } }),
      this.prisma.commission.count({ where: { affiliateUserId: u.id } }),
      this.prisma.commission.aggregate({
        where: { affiliateUserId: u.id, status: { in: ['PENDING', 'LOCKED', 'APPROVED'] } },
        _sum: { amount: true },
      }),
      this.prisma.affiliateLink.count({ where: { userId: u.id } }),
      this.prisma.storefront.count({ where: { ownerUserId: u.id } }),
    ]);
    return {
      id: u.id,
      fullName: u.fullName,
      phone: u.phone,
      email: u.email,
      login: isEmailLoginAccount(u.zaloId) ? 'EMAIL' : hasRealZaloId(u.zaloId) ? 'ZALO' : 'OTHER',
      role: u.role,
      ctvRevoked: !!u.affiliateRevokedAt,
      isBlocked: u.isBlocked,
      deleted: isAnonymized(u.metadata),
      mergedIntoId: u.mergedIntoId,
      createdAt: u.createdAt.toISOString(),
      orders: { count: orders, lastAt: lastOrder?.createdAt.toISOString() ?? null },
      points: {
        standard: u.pointsBalance,
        converted: u.pointsConvertedBalance,
        marketplace: u.pointsMarketplaceBalance,
        activeLots: lots._count._all,
        nextExpiry: lots._min.expiresAt?.toISOString() ?? null,
      },
      walletBalance: u.walletBalance,
      vouchers: { usable: vouchers[0]?.usable ?? 0, total: vouchers[0]?.total ?? 0 },
      addresses,
      ctv: { commissions, commissionPending: pendingCommission._sum.amount ?? 0, affiliateLinks, storefront: storefronts > 0 },
    };
  }

  private mapBusy(err: unknown, sourceId: string, targetId: string): unknown {
    if (isMergeBusy(err)) {
      this.logger.warn(`Admin gộp ${sourceId} vào ${targetId} thua tranh khoá (đang có lần gộp khác hoặc khách đang đặt đơn).`);
      return new ServiceUnavailableException(MERGE_BUSY_MESSAGE);
    }
    return err;
  }
}

/** "gộp", "GỘP", " Gop " đều thành GOP: bỏ dấu, cắt khoảng trắng, viết hoa. */
export function normalizeConfirm(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').trim().toUpperCase();
}

/** Số dòng mỗi bảng của từng bên trước/sau gộp kèm số dư, ghi vào sổ admin. */
function summarizeCounts(run: MergePreview) {
  const per = (pick: (t: TableDiff) => number) =>
    Object.fromEntries(run.tables.map((t) => [t.table, pick(t)] as const).filter(([, n]) => n !== 0));
  const b = run.balances!;
  const movedTables = run.tables.filter((t) => t.moved.length + t.folded.length > 0);
  const moved = movedTables.reduce((n, t) => n + t.moved.length + t.folded.length, 0);
  const movedText = movedTables.map((t) => `${t.table} ${t.moved.length + t.folded.length}`).join(', ');
  return {
    moved,
    movedText: movedText ? `Đã chuyển: ${movedText}.` : 'Không có dòng nào cần chuyển.',
    source: {
      before: { rows: per((t) => t.moved.length + t.folded.length + t.stayed.length), balances: b.before.source },
      after: { rows: per((t) => t.stayed.length), balances: b.after.source },
    },
    target: {
      before: { balances: b.before.target },
      after: {
        received: per((t) => t.moved.length),
        changed: per((t) => t.targetChanged.length),
        removed: per((t) => t.targetRemoved.length),
        created: per((t) => t.created.length),
        balances: b.after.target,
      },
    },
  };
}
