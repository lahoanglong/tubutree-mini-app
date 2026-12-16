import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { CRON_TZ } from '../../common/cron-tz';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { SIGNED_IN_ACTIVE_USER_SQL, isRealUser } from '../../common/real-user';
import { safeErrorText } from '../../common/prisma-log-safe';
import { PrismaService } from '../../prisma/prisma.service';
import { loadRefillPairTable } from '../catalog/refill/refill-pair-table';
import { SystemConfigService } from '../system-config/system-config.service';
import { applyPointsDelta } from './points-ledger';
import { pointsExpiryFrom } from './points-expiry-date';
import { loadPointExpiryTxns, lotRecoverable, refillSwapLotKey } from './loyalty-expiry.service';
import {
  REFILL_SWAP_BATCH,
  REFILL_SWAP_POINTS_ENABLED_KEY,
  REFILL_SWAP_POINTS_KEY,
  REFILL_SWAP_REASON,
  REFILL_SWAP_REF_TYPE,
  REFILL_SWAP_REVERSED_REASON,
  REFILL_SWAP_REVERSED_REF_TYPE,
  REFILL_SWAP_STALE_READ_MARGIN_SECONDS,
  decideRefillSwap,
  type RefillSwapDecision,
  refillSwapPoints,
  refillSwapWindow,
} from './refill-swap-reward.rules';

export type RefillSwapRun = { skipped: 'OFF' | 'LOCKED' | 'RUNNING' | 'ERROR' } | { rewarded: number; skipped_orders: number; failed: number; revoked: number };

/**
 * Yêu cầu trả nào được tính: `statuses` và (tuỳ chọn) chỉ những yêu cầu tạo trước `createdBefore`. `orderReturnedBy`: đơn đã chuyển RETURNED (ghi ở
 * order_status_history) tới mốc này coi như trả hết mọi dòng dù không có yêu cầu trả (Pancake "Đã hoàn", admin đổi trạng thái tay); bỏ trống thì không tính.
 */
interface ReturnFilter {
  statuses: readonly ('REQUESTED' | 'APPROVED')[];
  createdBefore?: Date;
  orderReturnedBy?: Date;
}
/** Lúc xét thưởng: yêu cầu trả đang chờ cũng chặn thưởng (chưa biết kết quả). */
const REWARD_RETURNS: ReturnFilter = { statuses: ['REQUESTED', 'APPROVED'] };
/** Lúc thu hồi: chỉ yêu cầu đã DUYỆT mới lấy lại điểm; yêu cầu mới gửi có thể bị từ chối. */
const REVOKE_RETURNS: ReturnFilter = { statuses: ['APPROVED'], orderReturnedBy: new Date('9999-12-31T00:00:00Z') };
const REVOKE_ORDER_STATUSES = ['DELIVERED', 'RETURNED'] as const;
const NO_LIMIT = new Date('9999-12-31T00:00:00Z');
const NEVER = new Date(0);

interface RewardRow {
  userId: string;
  delta: number;
  orderId: string;
  code: string;
  createdAt: Date;
  rewardedAt: Date;
}

interface Candidate {
  id: string;
  userId: string;
  createdAt: Date;
}

/**
 * Thưởng Điểm Xanh cho khách châm lại bằng gói Refill (cờ `loyalty.refill_swap_points_enabled`, mặc định TẮT; số điểm ở `loyalty.refill_swap_points`).
 * Mỗi sáng 10:15: đơn bán lẻ ĐÃ GIAO đủ hạn đổi/trả (tối thiểu 3 ngày) và không quá 11 ngày sau mốc đó có gói Refill (không phải quà 0đ), mà khách đã nhận chai ghép cặp với gói đó ở đơn trước, chưa trả hàng,
 * chưa có dòng thưởng. Mỗi đơn đúng một dòng điểm (partial unique index `points_transactions_refill_swap_key` chặn trùng kể cả hai instance chạy cùng lúc);
 * mỗi khách tối đa 3 lần trong 30 ngày. Điểm thường (lô STANDARD) có hạn như mọi điểm thưởng; không tính vào xét hạng (không thuộc whitelist `ORDER_DELIVERED`).
 * Không gửi tin nào: khách thấy dòng "Châm lại bằng gói Refill" ở lịch sử điểm.
 */
@Injectable()
export class RefillSwapRewardService {
  private static readonly LOCK_KEY = 'cron:loyalty.refill_swap';
  private readonly logger = new Logger(RefillSwapRewardService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: SystemConfigService,
  ) {}

  @Cron('15 10 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async rewardDue(now: Date = new Date()): Promise<RefillSwapRun> {
    if (this.running) {
      markCronSkipped('RUNNING');
      return { skipped: 'RUNNING' };
    }
    this.running = true;
    try {
      if ((await this.config?.get<unknown>(REFILL_SWAP_POINTS_ENABLED_KEY, false)) !== true) {
        markCronSkipped('NOT_CONFIGURED');
        return { skipped: 'OFF' };
      }
      const points = refillSwapPoints(await this.config?.get<unknown>(REFILL_SWAP_POINTS_KEY, null));
      if (points <= 0) {
        markCronSkipped('NOT_CONFIGURED');
        return { skipped: 'OFF' };
      }
      const run = await runExclusive(this.prisma, RefillSwapRewardService.LOCK_KEY, () => this.runOnce(now, points));
      if (!run.acquired) {
        markCronSkipped('LOCKED');
        return { skipped: 'LOCKED' };
      }
      return run.value;
    } catch (err) {
      this.logger.error(`Thưởng đổi sang Refill lỗi: ${safeErrorText(err)}`);
      return { skipped: 'ERROR' };
    } finally {
      this.running = false;
    }
  }

  private async runOnce(now: Date, points: number): Promise<{ rewarded: number; skipped_orders: number; failed: number; revoked: number }> {
    const stats = { rewarded: 0, skipped_orders: 0, failed: 0, revoked: 0 };
    const pairs = await loadRefillPairTable(this.prisma, this.config);
    if (pairs.size > 0) await this.rewardCandidates(now, points, pairs, stats);
    const swept = await this.revokeReturned(now, pairs).catch((err: unknown) => {
      this.logger.error(`Quét thu hồi thưởng Refill lỗi: ${safeErrorText(err)}`);
      return { revoked: 0, failed: 1 };
    });
    stats.revoked = swept.revoked;
    stats.failed += swept.failed;
    if (stats.rewarded + stats.skipped_orders + stats.failed > 0 || swept.revoked > 0) this.logger.log(`Thưởng Refill: ${JSON.stringify(stats)}.`);
    return stats;
  }

  private async rewardCandidates(now: Date, points: number, pairs: ReadonlyMap<string, string>, stats: { rewarded: number; skipped_orders: number; failed: number }): Promise<void> {
    const returnDays = Number(await this.config?.get<number>('returns.window_days', 7));
    const w = refillSwapWindow(now, Number.isFinite(returnDays) && returnDays >= 0 ? returnDays : 7);
    const bottleIds = Prisma.join([...pairs.keys()]);
    const refillIds = Prisma.join([...new Set(pairs.values())]);
    // Truy vấn đã loại đơn có dòng thưởng và đơn không có chai ghép cặp ở đơn trước: đơn không đủ điều kiện còn lại rất ít, không chiếm lô.
    const orders = await this.prisma.$queryRaw<Candidate[]>`
      SELECT o.id, o."userId", o."createdAt"
        FROM orders o
       WHERE o.status::text = 'DELIVERED'
         AND o.type::text = 'RETAIL'
         AND o."placedForCustomer" = false
         AND o."deliveredAt" IS NOT NULL AND o."deliveredAt" <= ${w.deliveredBefore} AND o."deliveredAt" > ${w.deliveredAfter}
         AND EXISTS (SELECT 1 FROM users u WHERE u.id = o."userId" AND ${SIGNED_IN_ACTIVE_USER_SQL})
         AND NOT EXISTS (SELECT 1 FROM points_transactions pt WHERE pt."refType" = ${REFILL_SWAP_REF_TYPE} AND pt."refId" = o.id)
         AND EXISTS (
           SELECT 1 FROM order_items oi JOIN variations v ON v.id = oi."variationId"
            WHERE oi."orderId" = o.id AND oi."isGift" = false AND v."productId" IN (${refillIds}))
         AND EXISTS (
           SELECT 1 FROM orders o0 JOIN order_items oi0 ON oi0."orderId" = o0.id JOIN variations v0 ON v0.id = oi0."variationId"
            WHERE o0."userId" = o."userId" AND o0.status::text = 'DELIVERED' AND o0."createdAt" < o."createdAt"
              AND oi0."isGift" = false AND v0."productId" IN (${bottleIds})
              AND oi0.quantity > COALESCE((SELECT SUM(rri.quantity) FROM return_request_items rri JOIN return_requests rr ON rr.id = rri."returnRequestId"
                               WHERE rri."orderItemId" = oi0.id AND rr.status::text <> 'REJECTED'), 0))
       ORDER BY o."deliveredAt" ASC, o.id ASC
       LIMIT ${REFILL_SWAP_BATCH}`;
    for (const o of orders) {
      const outcome = await this.rewardOne(o, pairs, points, now).catch((err: unknown) => {
        this.logger.error(`Thưởng Refill lỗi (order=${o.id}): ${safeErrorText(err)}`);
        return 'FAILED' as const;
      });
      if (outcome === 'REWARDED') stats.rewarded++;
      else if (outcome === 'FAILED') stats.failed++;
      else stats.skipped_orders++;
    }
  }

  private async refillLinesOf(orderId: string, refillSet: ReadonlySet<string>, ret: ReturnFilter = REWARD_RETURNS): Promise<{ lines: { id: string; productId: string; quantity: number }[]; returnedQty: Map<string, number>; orderReturned: boolean }> {
    const items = await this.prisma.$queryRaw<{ id: string; productId: string; quantity: number; orderReturned?: boolean }[]>`
      SELECT oi.id, v."productId", oi.quantity,
             EXISTS (SELECT 1 FROM order_status_history h WHERE h."orderId" = oi."orderId" AND h."toStatus" = 'RETURNED' AND h."createdAt" <= ${ret.orderReturnedBy ?? NEVER}) AS "orderReturned"
        FROM order_items oi JOIN variations v ON v.id = oi."variationId"
       WHERE oi."orderId" = ${orderId} AND oi."isGift" = false`;
    const lines = items.filter((i) => refillSet.has(i.productId));
    const returned = lines.length
      ? await this.prisma.returnRequestItem.findMany({
          where: { orderItemId: { in: lines.map((i) => i.id) }, returnRequest: { status: { in: [...ret.statuses] }, ...(ret.createdBefore ? { createdAt: { lte: ret.createdBefore } } : {}) } },
          select: { orderItemId: true, quantity: true },
        })
      : [];
    const returnedQty = new Map<string, number>();
    for (const r of returned) returnedQty.set(r.orderItemId, (returnedQty.get(r.orderItemId) ?? 0) + r.quantity);
    return { lines, returnedQty, orderReturned: lines.some((l) => l.orderReturned === true) };
  }

  /**
   * Id chai khách đã nhận ở đơn trước `before` và còn giữ: dòng mua nhiều chai chỉ mất khi số lượng đã trả đạt số lượng của dòng.
   * `ret` chọn yêu cầu trả nào tính (trạng thái, và chỉ những yêu cầu tạo trước một mốc); `orderStatuses` là trạng thái đơn chai được tính
   * (đơn trả cả đơn chuyển sang RETURNED nên lúc dựng lại điều kiện lúc thưởng phải nhận cả RETURNED).
   */
  private async ownedBottles(userId: string, before: Date, pairs: ReadonlyMap<string, string>, ret: ReturnFilter, orderStatuses: readonly string[] = ['DELIVERED']): Promise<Set<string>> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT v."productId" AS id
        FROM order_items oi
        JOIN orders o0 ON o0.id = oi."orderId"
        JOIN variations v ON v.id = oi."variationId"
       WHERE o0."userId" = ${userId} AND o0.status::text = ANY(${[...orderStatuses]}) AND o0."createdAt" < ${before}
         AND oi."isGift" = false AND v."productId" IN (${Prisma.join([...pairs.keys()])})
         AND NOT EXISTS (SELECT 1 FROM order_status_history h WHERE h."orderId" = o0.id AND h."toStatus" = 'RETURNED' AND h."createdAt" <= ${ret.orderReturnedBy ?? NEVER})
         AND oi.quantity > COALESCE((SELECT SUM(rri.quantity) FROM return_request_items rri JOIN return_requests rr ON rr.id = rri."returnRequestId"
                          WHERE rri."orderItemId" = oi.id AND rr.status::text = ANY(${[...ret.statuses]}) AND rr."createdAt" <= ${ret.createdBefore ?? NO_LIMIT}), 0)`;
    return new Set(rows.map((r) => r.id));
  }

  /**
   * Các dòng đơn chai làm căn cứ của một lần thưởng: chai đã nhận ở đơn trước `before`, còn giữ (cùng luật `ownedBottles` lúc thưởng), và ghép cặp với một gói Refill trong đơn được thưởng.
   * Đọc bằng chính transaction ghi điểm để căn cứ khớp với trạng thái lúc thưởng.
   */
  private async basisBottles(
    db: Prisma.TransactionClient,
    userId: string,
    before: Date,
    pairs: ReadonlyMap<string, string>,
    keptRefillProducts: ReadonlySet<string>,
  ): Promise<{ orderId: string; orderItemId: string; productId: string; refillProductId: string }[]> {
    const bottleIds = [...pairs.entries()].filter(([, refill]) => keptRefillProducts.has(refill)).map(([bottle]) => bottle);
    if (bottleIds.length === 0) return [];
    const rows = await db.$queryRaw<{ orderId: string; orderItemId: string; productId: string }[]>`
      SELECT o0.id AS "orderId", oi.id AS "orderItemId", v."productId"
        FROM order_items oi
        JOIN orders o0 ON o0.id = oi."orderId"
        JOIN variations v ON v.id = oi."variationId"
       WHERE o0."userId" = ${userId} AND o0.status::text = 'DELIVERED' AND o0."createdAt" < ${before}
         AND oi."isGift" = false AND v."productId" IN (${Prisma.join(bottleIds)})
         AND NOT EXISTS (SELECT 1 FROM order_status_history h WHERE h."orderId" = o0.id AND h."toStatus" = 'RETURNED')
         AND oi.quantity > COALESCE((SELECT SUM(rri.quantity) FROM return_request_items rri JOIN return_requests rr ON rr.id = rri."returnRequestId"
                          WHERE rri."orderItemId" = oi.id AND rr.status::text IN ('REQUESTED', 'APPROVED')), 0)`;
    return rows.map((r) => ({ ...r, refillProductId: pairs.get(r.productId)! }));
  }

  private async rewardOne(o: Candidate, pairs: ReadonlyMap<string, string>, points: number, now: Date): Promise<'REWARDED' | 'SKIPPED' | 'FAILED'> {
    const { lines: refillLines, returnedQty } = await this.refillLinesOf(o.id, new Set(pairs.values()));
    const keptLines = refillLines.filter((i) => (returnedQty.get(i.id) ?? 0) < i.quantity);
    // Chai đã trả hoặc đang xin trả (yêu cầu không bị từ chối) không còn là "chai khách đang có": châm lại vào chai đó không được thưởng.
    const owned = await this.ownedBottles(o.userId, o.createdAt, pairs, REWARD_RETURNS);
    const user = await this.prisma.user.findUnique({ where: { id: o.userId }, select: { phone: true, zaloId: true, phoneVerifiedAt: true, isBlocked: true } });
    if (!user || user.isBlocked || !isRealUser(user)) return 'SKIPPED';
    const expiresAt = pointsExpiryFrom(now, await this.config?.get<unknown>('loyalty.point_expire_months', null));
    const capSince = refillSwapWindow(now).capSince;

    return this.prisma.$transaction(async (tx) => {
      // Trần theo khách và việc ghi điểm cùng một khoá: hai lượt (hai instance) không cùng thấy "còn dưới trần".
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`refill-swap:user:${o.userId}`}))`;
      const inCap = await tx.pointsTransaction.count({ where: { userId: o.userId, refType: REFILL_SWAP_REF_TYPE, createdAt: { gte: capSince } } });
      const decision = decideRefillSwap({
        refillProductIds: keptLines.map((i) => i.productId),
        bottlesOwnedBefore: owned,
        pairs,
        hasActiveReturn: refillLines.length > 0 && keptLines.length === 0,
        rewardsInCapWindow: inCap,
      });
      if (decision !== 'REWARD') return 'SKIPPED' as const;
      const basis = await this.basisBottles(tx, o.userId, o.createdAt, pairs, new Set(keptLines.map((i) => i.productId)));
      if (basis.length === 0) return 'SKIPPED' as const;
      const res = await applyPointsDelta(tx, { userId: o.userId, delta: points, lot: 'STANDARD', reason: REFILL_SWAP_REASON, refType: REFILL_SWAP_REF_TYPE, refId: o.id, expiresAt, skipDuplicates: true });
      if (!res.applied || !res.entryId) return 'SKIPPED' as const;
      await tx.refillSwapBasis.createMany({
        data: basis.map((b) => ({ pointsTransactionId: res.entryId!, refillOrderId: o.id, refillProductId: b.refillProductId, bottleOrderId: b.orderId, bottleOrderItemId: b.orderItemId, bottleProductId: b.productId })),
      });
      return 'REWARDED' as const;
    });
  }

  /**
   * Thu hồi thưởng đã phát khi sau đó khách trả chai (hoặc gói Refill) làm đơn không còn đủ điều kiện. Chỉ xét thưởng trong cửa sổ trần 30 ngày chưa có dòng thu hồi (khách có yêu cầu trả đã duyệt, hoặc đơn của khách chuyển RETURNED, sau dòng thưởng),
   * và chỉ thu hồi khi điều kiện lúc thưởng (chỉ tính yêu cầu trả tạo trước dòng thưởng, đơn chai DELIVERED hoặc RETURNED) vẫn đúng còn điều kiện hiện tại (chỉ tính yêu cầu trả đã DUYỆT) thì sai: đổi bảng ghép cặp, hay yêu cầu trả mới gửi chưa duyệt, không gây thu hồi.
   * Thu tối đa bằng phần lô thưởng còn thu hồi được và số dư hiện có; số dư bằng 0 lúc quét thì chưa ghi gì (không để số dư âm) và thưởng đó được xét lại mỗi ngày trong cửa sổ 30 ngày, nên điểm khách có sau đó có thể bị thu.
   */
  private async revokeReturned(now: Date, pairs: ReadonlyMap<string, string>): Promise<{ revoked: number; failed: number }> {
    const out = { revoked: 0, failed: 0 };
    const capSince = refillSwapWindow(now).capSince;
    const rewards = await this.prisma.$queryRaw<RewardRow[]>`
      SELECT pt."userId", pt.delta, pt."refId" AS "orderId", o.code, o."createdAt", pt."createdAt" AS "rewardedAt"
        FROM points_transactions pt
        JOIN orders o ON o.id = pt."refId"
       WHERE pt."refType" = ${REFILL_SWAP_REF_TYPE} AND pt.delta > 0 AND pt."createdAt" >= ${capSince}
         AND NOT EXISTS (SELECT 1 FROM points_transactions rv WHERE rv."userId" = pt."userId" AND rv."refType" = ${REFILL_SWAP_REVERSED_REF_TYPE} AND rv."refId" = pt."refId")
         AND (
           EXISTS (
             SELECT 1 FROM return_request_items rri
             JOIN return_requests rr ON rr.id = rri."returnRequestId" AND rr.status::text = 'APPROVED' AND rr."createdAt" > pt."createdAt" - ${REFILL_SWAP_STALE_READ_MARGIN_SECONDS}::int * interval '1 second'
             JOIN order_items oi2 ON oi2.id = rri."orderItemId"
             JOIN orders o2 ON o2.id = oi2."orderId"
            WHERE o2."userId" = pt."userId" AND o2."createdAt" <= o."createdAt")
           OR EXISTS (
             SELECT 1 FROM order_status_history h2
               JOIN orders o3 ON o3.id = h2."orderId"
              WHERE o3."userId" = pt."userId" AND o3."createdAt" <= o."createdAt" AND h2."toStatus" = 'RETURNED' AND h2."fromStatus" <> 'RETURNED' AND h2."createdAt" > pt."createdAt" - ${REFILL_SWAP_STALE_READ_MARGIN_SECONDS}::int * interval '1 second'))
       ORDER BY pt."createdAt" ASC
       LIMIT ${REFILL_SWAP_BATCH}`;
    for (const r of rewards) {
      try {
        if ((await this.revokeOne(r, pairs)) === 'REVOKED') out.revoked++;
      } catch (err) {
        out.failed++;
        this.logger.error(`Thu hồi thưởng Refill lỗi (order=${r.orderId}): ${safeErrorText(err)}`);
      }
    }
    return out;
  }

  private async decisionAt(r: RewardRow, pairs: ReadonlyMap<string, string>, ret: ReturnFilter, orderStatuses: readonly string[]): Promise<RefillSwapDecision> {
    const { lines, returnedQty, orderReturned } = await this.refillLinesOf(r.orderId, new Set(pairs.values()), ret);
    const keptLines = orderReturned ? [] : lines.filter((i) => (returnedQty.get(i.id) ?? 0) < i.quantity);
    const owned = await this.ownedBottles(r.userId, r.createdAt, pairs, ret, orderStatuses);
    return decideRefillSwap({
      refillProductIds: keptLines.map((i) => i.productId),
      bottlesOwnedBefore: owned,
      pairs,
      hasActiveReturn: lines.length > 0 && keptLines.length === 0,
      rewardsInCapWindow: 0,
    });
  }

  /**
   * Thưởng có căn cứ ghi lúc thưởng. Giữ thưởng khi còn ít nhất một CẶP (gói Refill chưa trả hết, chai căn cứ ghép với gói đó chưa trả); không còn cặp nào thì thu.
   * Đơn Refill RETURNED thì không còn gói Refill nào. Chai trả = yêu cầu đã duyệt phủ số lượng dòng, hoặc đơn chai RETURNED có dòng lịch sử.
   * Không đọc bảng ghép cặp hiện tại nên ẩn/đổi ghép cặp không làm thu nhầm hay bỏ sót. Dòng đơn chai bị xoá cứng coi là chưa trả; đơn Refill không còn dòng nào thì giữ (không đủ dữ liệu để kết luận).
   */
  private async basisDecision(r: RewardRow, basis: { refillProductId: string; bottleOrderItemId: string }[]): Promise<'REVOKE' | 'KEEP'> {
    const refill = await this.refillLinesOf(r.orderId, new Set(basis.map((b) => b.refillProductId)), REVOKE_RETURNS);
    if (refill.lines.length === 0) return 'KEEP';
    const keptRefill = new Set<string>();
    if (!refill.orderReturned) {
      for (const l of refill.lines) if ((refill.returnedQty.get(l.id) ?? 0) < l.quantity) keptRefill.add(l.productId);
    }
    const ids = [...new Set(basis.map((b) => b.bottleOrderItemId))];
    const items = await this.prisma.$queryRaw<{ id: string; quantity: number; returned: number; orderReturned: boolean }[]>`
      SELECT oi.id, oi.quantity,
             COALESCE((SELECT SUM(rri.quantity) FROM return_request_items rri JOIN return_requests rr ON rr.id = rri."returnRequestId"
                        WHERE rri."orderItemId" = oi.id AND rr.status::text = 'APPROVED'), 0)::int AS returned,
             EXISTS (SELECT 1 FROM order_status_history h WHERE h."orderId" = oi."orderId" AND h."toStatus" = 'RETURNED') AS "orderReturned"
        FROM order_items oi
       WHERE oi.id IN (${Prisma.join(ids)})`;
    const byId = new Map(items.map((i) => [i.id, i]));
    const bottleReturned = (id: string) => {
      const i = byId.get(id);
      return i !== undefined && (i.orderReturned === true || Number(i.returned) >= i.quantity);
    };
    return basis.some((b) => keptRefill.has(b.refillProductId) && !bottleReturned(b.bottleOrderItemId)) ? 'KEEP' : 'REVOKE';
  }

  private async revokeOne(r: RewardRow, pairs: ReadonlyMap<string, string>): Promise<'REVOKED' | 'KEPT'> {
    const basis = await this.prisma.refillSwapBasis.findMany({ where: { refillOrderId: r.orderId }, select: { refillProductId: true, bottleOrderItemId: true } });
    if (basis.length > 0) {
      if ((await this.basisDecision(r, basis)) === 'KEEP') return 'KEPT';
      // Căn cứ chỉ ghi chai khách giữ lúc thưởng: chai khác vẫn còn và ghép với gói Refill (yêu cầu trả bị từ chối, đơn chai giao sau lúc thưởng) thì khách vẫn đủ điều kiện, giữ thưởng như bản trước căn cứ.
      // Bảng ghép cặp rỗng (admin ẩn hết sản phẩm ghép cặp): không còn chai nào để giữ thưởng, `ownedBottles` cũng không truy vấn được với danh sách rỗng; vẫn thu theo căn cứ.
      if (pairs.size > 0 && (await this.decisionAt(r, pairs, REVOKE_RETURNS, REVOKE_ORDER_STATUSES)) === 'REWARD') return 'KEPT';
      return this.revokeReward(r);
    }
    if (pairs.size === 0) return 'KEPT';
    const seenByReward = new Date(r.rewardedAt.getTime() - REFILL_SWAP_STALE_READ_MARGIN_SECONDS * 1000);
    // Điều kiện lúc thưởng: chỉ yêu cầu trả tạo trước dòng thưởng (lùi theo đệm lệch commit) (đổi bảng ghép cặp hay yêu cầu trả đến sau không làm "lúc thưởng" sai đi).
    const then = await this.decisionAt(r, pairs, { statuses: ['REQUESTED', 'APPROVED'], createdBefore: seenByReward, orderReturnedBy: seenByReward }, REVOKE_ORDER_STATUSES);
    if (then !== 'REWARD') return 'KEPT';
    if ((await this.decisionAt(r, pairs, REVOKE_RETURNS, REVOKE_ORDER_STATUSES)) === 'REWARD') return 'KEPT';
    this.logger.warn(`Thu hồi thưởng Refill không có căn cứ ghi sẵn, dùng bảng ghép cặp hiện tại (order=${r.orderId})`);
    return this.revokeReward(r);
  }

  private async revokeReward(r: RewardRow): Promise<'REVOKED' | 'KEPT'> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`refill-swap:user:${r.userId}`}))`;
      if ((await tx.pointsTransaction.count({ where: { userId: r.userId, refType: REFILL_SWAP_REVERSED_REF_TYPE, refId: r.orderId } })) > 0) return 'KEPT' as const;
      const [u] = await tx.$queryRaw<{ pointsBalance: number }[]>`SELECT "pointsBalance" FROM "users" WHERE "id" = ${r.userId} FOR NO KEY UPDATE`;
      const recoverable = lotRecoverable(await loadPointExpiryTxns(tx, r.userId), refillSwapLotKey(r.orderId));
      const take = Math.min(r.delta, recoverable ?? r.delta, Math.max(0, u?.pointsBalance ?? 0));
      if (take <= 0) return 'KEPT' as const;
      const res = await applyPointsDelta(tx, { userId: r.userId, delta: -take, lot: 'STANDARD', reason: `${REFILL_SWAP_REVERSED_REASON}:${r.code}`, refType: REFILL_SWAP_REVERSED_REF_TYPE, refId: r.orderId });
      return res.applied ? ('REVOKED' as const) : ('KEPT' as const);
    });
  }
}
