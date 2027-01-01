import { safeErrorText } from '../../common/prisma-log-safe';
import { publicPointsRow } from './points-reason-public';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { MembershipTier, PosPointCredit, Prisma } from '@prisma/client';
import type { GiftRedemptionDTO, LoyaltyPreviewDTO, RedeemRewardResultDTO, RewardCatalogDTO, RewardItemDTO, WasteOpeningHours, WasteVoucherSpec } from '@tubutree/shared-types';
import type { CouponType, User, WasteGift, WasteGiftRedemption } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NO_PARTIAL_RETURNS, partialReturnTotals } from '../orders/return-ledger';
import { remainingPointsBack } from '../orders/refund-allocation';
import { OWN_RETAIL_SPEND_WHERE } from '../orders/own-retail-spend';
import { parseVnPhoneStrict } from '../../common/phone';
import { VN_OFFSET_MS, endOfVnDayAfterDays, vnDateKey, vnDateParts } from '../../common/vn-time';
import { SystemConfigService } from '../system-config/system-config.service';
import { isCouponEligible, requiresRealUser } from '../coupons/coupon-scope';
import { hasPriorOrder } from '../../common/first-order';
import { couponProductIds } from '../coupons/coupons.service';
import { isRealUser, isSignedInUser, pointsBlockedFor, REAL_USER_REQUIRED_MSG } from '../../common/real-user';
import { voucherCode } from '../vouchers/voucher-code';
import { ORDERING_PAUSED_MESSAGE, orderingPaused } from '../checkout/ordering-pause';
import { projectCheckIn, streakCycleDay } from '../game/checkin-streak';
import { CHECKIN_DAY7_GIFT, grantCheckInDay7Spins } from '../event-wheel/checkin-day7';
import { EVENT_WHEEL_ENABLED_KEY } from '../event-wheel/event-wheel.rules';
import { decideTier } from './tier-policy';
import { DEFAULT_POINT_EXPIRE_MONTHS, normalizePointExpireMonths, pointsExpiryFrom } from './points-expiry-date';
import { POS_ORDER_TOTAL_HARD_MAX } from './dto/loyalty-staff.dto';
import { pointsForGoods } from '../pricing/points-earn';
import { freeShipThreshold } from '../pricing/pricing.service';
import { DEFAULT_EARN_PCT, EARN_PCT_KEY } from './earn-rates';
import { AnalyticsEventsService } from '../analytics/analytics-events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { VouchersService } from '../vouchers/vouchers.service';
import { maskPhoneOrNull } from '../../common/mask-pii';
import { formatPoints } from '../../common/format-points';
import { assertActiveStaff } from '../../common/staff-access';
import { generateWasteCode } from '../waste-exchange/waste-codes';
import { customerGiftCancelReason } from '../waste-exchange/catalog/gift-cancel-text';
import { loadPointExpiryTxns, lotRecoverable, nextPointExpiry, orderLotKey } from './loyalty-expiry.service';
import { resolveMergedUserId } from '../wallet/referral-reward';
import { withMarketplaceNote } from './marketplace-points-note';

/** Số dòng tối đa mỗi lần đọc lịch sử điểm (cũng là số dòng khi client cũ không gửi limit). */
const POINTS_HISTORY_MAX_PAGE = 100;
const COUPON_HISTORY_DAYS = 90;
const COUPON_HISTORY_LIMIT = 50;

/** Lượt tính lại hạng 03:15 giờ VN đầu tiên không sớm hơn `t` (cùng giờ với `@Cron('0 15 3 * * *')` ở loyalty.cron.ts). */
function firstTierRecalcAtOrAfter(t: Date): Date {
  const { year, month, day } = vnDateParts(t);
  const sameDay = new Date(Date.UTC(year, month - 1, day, 3, 15) - VN_OFFSET_MS);
  return sameDay.getTime() >= t.getTime() ? sameDay : new Date(sameDay.getTime() + 86_400_000);
}

type PointExpiry = { amount: number; expiresAt: Date };

/** Điểm sắp hết hạn của một lô không quá số dư của lô đó (sổ có thể đi trước số dư trong lúc đảo). */
function capExpiry(e: PointExpiry | null, balance: number): PointExpiry | null {
  return e ? { amount: Math.min(e.amount, balance), expiresAt: e.expiresAt } : null;
}

/** Ngày hết hạn sớm nhất qua các lô có hạn; các lô cùng ngày VN đó thì cộng số điểm. */
function earliestExpiry(items: (PointExpiry | null)[]): PointExpiry | null {
  const live = items.filter((e): e is PointExpiry => e !== null && e.amount > 0);
  if (live.length === 0) return null;
  const first = live.reduce((min, e) => (e.expiresAt.getTime() < min.expiresAt.getTime() ? e : min));
  const day = vnDateKey(first.expiresAt);
  return { amount: live.filter((e) => vnDateKey(e.expiresAt) === day).reduce((s, e) => s + e.amount, 0), expiresAt: first.expiresAt };
}

/**
 * Loyalty core (Build Spec §6.6). Phase 1 dùng cho vòng đời đơn:
 *  - creditOrderPoints khi DELIVERED
 *  - reverseOrderPoints khi CANCELLED/RETURNED
 *  - recalcTier theo điểm hoặc chi tiêu 12 tháng
 * Redemption/voucher endpoints mở rộng ở Phase 2.
 * CNV Loyalty Parity (2026-09): đổi quà lấy voucher, điểm danh 7 ngày (bảng loyalty_check_ins
 * RIÊNG, không dùng GameProfile), thẻ thành viên số, tích điểm hoá đơn tại quầy (POS, mặc định tắt).
 */
@Injectable()
export class LoyaltyService {
  private static readonly RECALC_PAGE = 500;
  /** 500 × 2.000 = 1 triệu thành viên mỗi đêm; cũng là chốt chặn vòng lặp vô tận. */
  private static readonly RECALC_MAX_PAGES = 2_000;

  private readonly logger = new Logger(LoyaltyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    // Optional: loyalty-features.spec.ts dựng LoyaltyService 2 tham số (không wiring analytics) ở
    // rất nhiều test không liên quan tới dailyCheckIn — @Optional() + guard `?.` ở call site để
    // không phải sửa hàng loạt test đó (ngoài phạm vi Task 9).
    @Optional() private readonly analytics?: AnalyticsEventsService,
    @Optional() private readonly notifications?: NotificationsService,
    // Quà lên hạng và trạng thái quà sinh nhật (cờ loyalty.vip_perks_enabled). Optional như hai dịch vụ trên.
    @Optional() private readonly vouchers?: VouchersService,
  ) {}

  /**
   * Cộng điểm tích cho đơn đã giao (idempotent theo reason). true = lần gọi này vừa cộng.
   *
   * RACE: 2 webhook DELIVERED song song/retry trước đây cùng findFirst NGOÀI tx → cùng thấy
   * chưa cộng → cùng create + increment → DOUBLE credit. Fix: pre-check để giảm ops vô ích,
   * nhưng GUARD CỨNG là partial unique index (reason, refId) where reason LIKE 'ORDER_DELIVERED:%'
   * (migration 20260623010000_loyalty_credit_unique). Caller thua race ăn P2002 → bail idempotent.
   * Đối xứng với reverseOrderPoints.
   *
   * Lần cộng có thể tới muộn (DeliveredEffectsResyncCron chạy lại khi đường chính lỗi sau commit), nên trong tx khoá dòng đơn
   * TRƯỚC rồi mới đọc trạng thái, chủ đơn và số điểm: đơn đã trả/huỷ thì lần đảo đã chạy mà không có gì để thu hồi — cộng lúc
   * này là cho khách giữ điểm của đơn đã trả; gộp phiên khách commit sau lần đọc ngoài tx thì đơn đã sang tài khoản thật, cộng
   * cho dòng khách là mất hẳn (unique (reason, refId) chặn cộng lại). Phần đã duyệt trả một phần lúc chưa cộng (lần trả đó không
   * thu hồi được gì) cũng trừ ra.
   *
   * Thứ tự khoá: dòng đơn rồi mới tới dòng users (FK của dòng sổ + cộng số dư). Mọi tx vừa ghi đơn vừa ghi users của cùng
   * khách phải khoá theo chiều đó — duyệt trả, lật trạng thái, gộp phiên khách, xoá tài khoản (khoá đơn trước users); đường nào
   * khoá users rồi mới ghi đơn của chính khách đó sẽ deadlock với lần cộng này.
   */
  async creditOrderPoints(orderId: string): Promise<boolean> {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    if (order.pointsEarned <= 0) {
      // 0 điểm vẫn phải recalc: đơn DELIVERED đầu tiên (dù 0 điểm) là đường chính để user được gán hạng lần đầu;
      // job đêm recalcAllTiers chỉ là lưới đỡ cho user còn tierId null nhưng đã có đơn DELIVERED (nạp hạng muộn).
      // Bail sớm mà không recalc làm user chờ tới lần quét đêm — xem candidate 2 trong audit loyalty.
      await this.recalcTier(order.userId);
      return false;
    }

    // Theo đúng khoá của unique index (reason, refId), không theo userId: dòng sổ đi theo đơn khi gộp phiên khách.
    const creditedRow = (code: string) =>
      this.prisma.pointsTransaction.findFirst({ where: { reason: `ORDER_DELIVERED:${code}`, refType: 'ORDER', refId: order.id }, select: { userId: true } });
    const existed = await creditedRow(order.code);
    if (existed) {
      // Đã cộng điểm ở lần gọi trước nhưng có thể đã crash TRƯỚC KHI recalcTier (dòng cuối
      // hàm này) kịp chạy — recalc lại ở đây để không kẹt vĩnh viễn không có tier.
      await this.recalcTier(existed.userId);
      return false;
    }

    const expiresAt = await this.pointsExpiresAt(new Date());

    let owner = order.userId;
    let credited: boolean;
    try {
      credited = await this.prisma.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<{ status: string; userId: string; code: string; pointsEarned: number; guestPhone: string | null }[]>`
          SELECT "status"::text AS "status", "userId", "code", "pointsEarned", "guestPhone" FROM "orders" WHERE "id" = ${order.id} FOR SHARE`;
        if (!locked || locked.status !== 'DELIVERED') return false;
        // Đơn đặt không đăng nhập (web, checkout/guest) không tích điểm, kể cả sau khi đã gộp về tài khoản Zalo.
        if (locked.guestPhone) return false;
        owner = locked.userId;
        const delta = locked.pointsEarned - (await partialReturnTotals(tx, order.id)).pointsEarnedBack;
        if (delta <= 0) return false;
        await tx.pointsTransaction.create({
          data: {
            userId: locked.userId,
            delta,
            reason: `ORDER_DELIVERED:${locked.code}`,
            refType: 'ORDER',
            refId: order.id,
            expiresAt,
          },
        });
        await tx.user.update({
          where: { id: locked.userId },
          data: { pointsBalance: { increment: delta } },
        });
        return true;
      });
    } catch (err) {
      // Partial unique (reason, refId) chặn double-credit — caller thua race ăn P2002 → no-op.
      // CHỈ coi idempotent skip nếu P2002 ĐÚNG là index credit này: re-query thấy bản ghi reason
      // đã tồn tại (kẻ thắng race đã commit). P2002 từ constraint KHÁC (vd unique mới thêm sau này
      // trên cùng tx) → bản ghi reason vẫn chưa có → re-throw, KHÔNG nuốt lỗi thật làm mất điểm âm thầm.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const already = await creditedRow(order.code);
        if (already) {
          this.logger.debug(`creditOrderPoints idempotent skip order=${order.code}`);
          // Kẻ thắng race đã commit điểm nhưng có thể chưa/không kịp recalcTier — recalc ở
          // đây để bail idempotent không kéo theo mất tier vĩnh viễn.
          await this.recalcTier(already.userId);
          return false;
        }
        this.logger.error(
          `creditOrderPoints P2002 KHÔNG khớp idempotency (reason=ORDER_DELIVERED:${order.code}) order=${order.code} — re-throw`,
        );
      }
      throw err;
    }
    await this.recalcTier(owner);
    return credited;
  }

  /**
   * Hoàn ngược khi hủy/trả: thu hồi điểm đã tích (tối đa phần lô chưa mất), hoàn lại điểm đã tiêu (lô STANDARD; lô CONVERTED xem OrderReversalService).
   *
   * RACE: 2 caller song song (orders.cancel + webhook RETURNED) trước đây cùng
   * findFirst NGOÀI tx → cùng thấy chưa reverse → cùng cộng/trừ → DOUBLE.
   * Fix: di chuyển ALL check + write VÀO 1 transaction; relies on
   * unique partial index (reason, refId) để insert thứ 2 P2002 → bail idempotent.
   * Migration 20260623000000_loyalty_reverse_unique tạo unique index.
   *
   * Khoá dòng user (FOR UPDATE) là việc đầu tiên trong tx, cùng quy ước redeemReward/checkout/cron hết hạn: cron khoá
   * dòng này rồi tính lại sổ trong tx, nên đọc sổ khi chưa có khoá thì cron commit giữa chừng, trừ lô đơn (POINTS_EXPIRED)
   * rồi ta trừ lần hai (ORDER_REVERSED). Hai caller song song nay xếp hàng ở khoá, kẻ sau thấy dòng của kẻ trước.
   *
   * Điểm đơn thu hồi tối đa phần lô ORDER_DELIVERED chưa mất theo sổ lô (lotRecoverable) và không quá số dư: lô đã hết
   * hạn và cron đã trừ thì phần đó không trừ lần hai (admin đặt loyalty.point_expire_months ngắn hơn cửa sổ trả hàng),
   * và số dư không bao giờ âm. Chi tiêu của khách KHÔNG làm lô đơn "đã tiêu" (lotRecoverable giải thích vì sao).
   *
   * Số dư chỉ là lưới an toàn cuối, không phải bảo đảm "luôn đủ để thu hồi". Bốn đường khách tiêu Điểm Xanh thường
   * (checkout, redeemReward, góp quỹ cây, vòng quay) đều chỉ tiêu phần số dư vượt lockedOrderPoints, nên không đường chi
   * tiêu nào tiêu thẳng được điểm đơn còn trong cửa sổ đổi/trả. Điểm đơn vẫn có thể thiếu lúc thu hồi: các đường KHÔNG
   * phải chi tiêu (cron hết hạn, thu hồi điểm đánh giá, thu hồi thưởng giới thiệu cấp bằng điểm của người mời) không bị
   * chặn bởi lockedOrderPoints, và hai đường thu hồi sau chặn theo SỐ DƯ chứ không theo phần dùng được, nên ăn được vào
   * phần điểm đơn đang khoá khi khách đã tiêu điểm của chính lô bị thu hồi. Ví dụ: đơn giao +20 (khoá), đánh giá +15,
   * quay tốn 10 (dùng được 15 nên qua), xoá đánh giá thu hồi đủ 15 (số dư 25 đủ) còn 10; trả đơn chỉ thu hồi 10 thay vì
   * 20. Phần hụt hiện ở dòng ORDER_REVERSED và khách giữ giá trị đó (một lượt quay) theo chính sách "điểm đã tiêu không
   * đòi lại" (PF-3). Thu hồi lấy ít hơn pointsEarned thay vì làm số dư âm.
   *
   * Dòng ORDER_REVERSED được ghi khi điểm tích của đơn đã được cộng (wasCredited), delta 0 nếu không còn gì để thu hồi: nó là dấu
   * "đã xử lý" của idempotency và của lockedOrderPoints. Đơn chưa giao không có điểm tích nên không có dòng này; phần hoàn điểm đã dùng
   * có dấu riêng là ORDER_REFUND_POINTS (refundBooked).
   */
  /**
   * Trả số Điểm Xanh thường (lô STANDARD) vừa hoàn lại cho khách ở lần gọi này — 0 khi không có hoặc đã đảo trước đó.
   *
   * Điểm thường đã dùng có thể đã hoàn sẵn trong tx huỷ (OrderReversalService.refundStandardPoints ghi ORDER_REFUND_POINTS): khi đó
   * lần này chỉ còn thu hồi điểm tích và trả 0 (số điểm hoàn đã nằm trong kết quả của reverseFinancials). Gọi lại sau lỗi an toàn:
   * mỗi nửa việc có dòng sổ đánh dấu riêng và unique (reason, refId) chặn ghi hai lần.
   */
  async reverseOrderPoints(orderId: string): Promise<number> {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    // D3: đơn trả một phần trước đó đã trả lại điểm đã dùng và thu hồi điểm tích theo phần — lần đảo cả đơn chỉ làm
    // phần còn lại. Chỉ đơn đã giao (giờ RETURNED) mới có thể có lần trả một phần.
    const prior = order.status === 'RETURNED' ? await partialReturnTotals(this.prisma, order.id) : NO_PARTIAL_RETURNS;
    // PD-3 (spec 2.5): chỉ phần STANDARD (đơn trước PD-3 có pointsUsedConverted = 0 → hoàn hết như cũ). Phần
    // CONVERTED là tiền trả trước, hoàn trong tx huỷ ở OrderReversalService.refundConvertedPoints (review B1); hai phần
    // cùng tính bởi remainingPointsBack nên cộng lại đúng bằng số điểm đã dùng chưa trả.
    const usedStandard = remainingPointsBack(order, prior).standard;
    const earnedLeft = Math.max(0, order.pointsEarned - prior.pointsEarnedBack);
    // Không có điểm tích để thu hồi và dòng hoàn điểm (hoặc dấu ORDER_REVERSED) đã có: không còn việc gì, bỏ qua khoá dòng user và
    // đọc cấu hình. Webhook CANCELLED/RETURNED lặp lại đi qua đây mỗi lần; tx bên dưới vẫn re-check sau khoá cho ca chạy song song.
    if (earnedLeft === 0 && usedStandard > 0) {
      const done = await this.prisma.pointsTransaction.findFirst({
        where: { userId: order.userId, refId: order.id, reason: { in: [`ORDER_REVERSED:${order.code}`, `ORDER_REFUND_POINTS:${order.code}`] } },
        select: { id: true },
      });
      if (done) return 0;
    }
    // Điểm hoàn là điểm thường nên có hạn như mọi điểm thưởng khác (OQ-15). Đọc cấu hình NGOÀI tx: không giữ
    // kết nối tx trong lúc chờ SystemConfigService.
    const refundExpiresAt = usedStandard > 0 ? await this.pointsExpiresAt(new Date()) : null;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const lockedUser =
          earnedLeft > 0 || usedStandard > 0
            ? await tx.$queryRaw<{ pointsBalance: number }[]>`SELECT "pointsBalance" FROM "users" WHERE "id" = ${order.userId} FOR UPDATE`
            : [];
        // Re-check trong tx (sau khoá) để giảm xác suất chạy ops vô ích; unique index là guard cứng.
        const reversed = await tx.pointsTransaction.findFirst({
          where: {
            userId: order.userId,
            refId: order.id,
            // Không gồm ORDER_REFUND_CONVERTED: dòng đó do tx huỷ (OrderReversalService) ghi TRƯỚC khi hàm này
            // chạy, nên liệt kê nó sẽ làm bỏ qua hoàn STANDARD và đảo pointsEarned.
            reason: { in: [`ORDER_REVERSED:${order.code}`, `ORDER_REFUND_POINTS:${order.code}`] },
          },
          // 'ORDER_REVERSED' đứng sau 'ORDER_REFUND_POINTS' theo thứ tự chữ: có cả hai dòng thì thấy dòng ORDER_REVERSED trước.
          orderBy: { reason: 'desc' },
          select: { id: true, reason: true },
        });
        // Chỉ có dòng hoàn điểm đã dùng (tx huỷ hoặc lần chạy trước không có điểm tích): phần hoàn đã xong, phần thu hồi còn lại.
        const refundBooked = Boolean(reversed?.reason?.startsWith('ORDER_REFUND_POINTS:'));
        if (reversed && !refundBooked) return 0;
        const refundNow = refundBooked ? 0 : usedStandard;

        // pointsEarned CHỈ được cộng khi đơn DELIVERED (xem creditOrderPoints).
        // Nếu user hủy đơn CONFIRMED (chưa giao), điểm chưa cộng → KHÔNG trừ.
        const wasCredited = order.pointsEarned > 0
          ? Boolean(
              await tx.pointsTransaction.findFirst({
                where: { userId: order.userId, reason: `ORDER_DELIVERED:${order.code}` },
                select: { id: true },
              }),
            )
          : false;

        // Hoàn điểm đã dùng TRƯỚC khi thu hồi điểm tích: cả hai nằm trong tx này nên số dư dùng làm trần thu hồi phải gồm
        // phần hoàn, nếu không khách còn ít điểm sẽ được hoàn đủ mà điểm tích của đơn bị cắt, trái với "như chưa có đơn".
        if (refundNow > 0) {
          await tx.pointsTransaction.create({
            data: {
              userId: order.userId,
              delta: refundNow,
              lot: 'STANDARD',
              reason: `ORDER_REFUND_POINTS:${order.code}`,
              refType: 'ORDER',
              refId: order.id,
              expiresAt: refundExpiresAt,
            },
          });
          await tx.user.update({
            where: { id: order.userId },
            data: { pointsBalance: { increment: refundNow } },
          });
        }

        if (wasCredited) {
          const balance = Math.max(0, (lockedUser[0]?.pointsBalance ?? 0) + refundNow);
          const recoverable = lotRecoverable(await loadPointExpiryTxns(tx, order.userId), orderLotKey(order.id));
          const take = Math.min(earnedLeft, recoverable ?? earnedLeft, balance);
          // create() trước user.updateMany — nếu duplicate caller chạy đồng thời, P2002
          // bay ra TRƯỚC khi balance bị decrement lần 2 (xem catch ngoài tx).
          await tx.pointsTransaction.create({
            data: {
              userId: order.userId,
              delta: take > 0 ? -take : 0,
              reason: `ORDER_REVERSED:${order.code}`,
              refType: 'ORDER',
              refId: order.id,
            },
          });
          if (take > 0) {
            // Số dư (kể cả phần vừa hoàn) đã đọc sau FOR UPDATE nên không thể thiếu; ném để rollback thay vì để sổ lệch.
            const dec = await tx.user.updateMany({
              where: { id: order.userId, pointsBalance: { gte: take } },
              data: { pointsBalance: { decrement: take } },
            });
            if (dec.count !== 1) throw new Error(`reverseOrderPoints ${order.code}: số dư đổi giữa chừng`);
          }
          if (take < earnedLeft) {
            this.logger.log(`reverseOrderPoints order=${order.code}: thu hồi ${take}/${earnedLeft} điểm, phần còn lại của lô đã hết hạn hoặc vượt số dư`);
          }
        }
        return refundNow;
      });
    } catch (err) {
      // Unique partial index (reason, refId) trên points_transactions chặn double-reverse —
      // 2 caller song song: 1 thắng commit, 1 bị P2002 → coi như idempotent no-op.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        this.logger.debug(`reverseOrderPoints idempotent skip order=${order.code}`);
        return 0;
      }
      throw err;
    }
  }

  /**
   * Tính lại hạng theo điểm tích lũy HOẶC chi tiêu 12 tháng (chọn hạng cao nhất đạt).
   *
   * `preloadedTiers` cho phép caller chạy batch (vd recalcAllTiers) truyền sẵn danh sách hạng
   * đã load 1 lần thay vì để mỗi lần gọi tự findMany lại — tránh N+1 query khi quét N user.
   * Bỏ trống thì tự load (giữ hành vi cũ cho caller đơn lẻ như creditOrderPoints).
   */
  async recalcTier(userId: string, preloadedTiers?: MembershipTier[], attempt = 0): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const tiers =
      preloadedTiers ?? (await this.prisma.membershipTier.findMany({ orderBy: { sortOrder: 'asc' } }));

    const since = new Date();
    since.setMonth(since.getMonth() - 12);
    const { spent12m, partialReturns } = await this.spending12m(userId, since);

    // Hạng xét theo TIỀN MUA 12 tháng (minSpending). Điểm tích chỉ còn là thước đo cho hạng không có mốc chi tiêu:
    // sau khi 1 điểm = 1đ và tích 2%, mốc điểm cũ (minPoints) không còn tương ứng với số tiền mua, nên không được
    // dùng để lên hạng có mốc chi tiêu. Điểm xét hạng là điểm ĐÃ TÍCH từ đơn giao, không phải số dư (xem tierPoints).
    const earned12m = await this.tierPoints(userId, since, partialReturns);

    let qualified = tiers[0];
    for (const t of tiers) {
      const byPoints = t.minSpending == null && earned12m >= t.minPoints;
      const bySpending = t.minSpending != null && spent12m >= t.minSpending;
      if (byPoints || bySpending) qualified = t;
    }
    if (!qualified) return;

    // Lên hạng áp ngay; RỚT hạng có ân hạn (config loyalty.tier_grace_days) để không
    // tụt hạng đột ngột khi điểm/chi tiêu 12 tháng vừa rớt mốc.
    const graceDays = await this.config.get<number>('loyalty.tier_grace_days', 30);
    const decision = decideTier({
      currentTierId: user.tierId,
      tiers: tiers.map((t) => ({ id: t.id, sortOrder: t.sortOrder })),
      qualifiedId: qualified.id,
      graceUntil: user.tierGraceUntil,
      now: new Date(),
      graceDays,
    });
    const graceChanged = (decision.graceUntil?.getTime() ?? null) !== (user.tierGraceUntil?.getTime() ?? null);
    if (decision.tierId !== user.tierId) {
      // So-và-ghi theo hạng và ân hạn đã đọc: hai lượt tính song song chỉ một bên ghi được nên chỉ một bên báo lên hạng, và lượt hạ hạng đọc cũ không đè lượt vừa xoá ân hạn.
      const moved = await this.prisma.user.updateMany({
        where: { id: userId, tierId: user.tierId, tierGraceUntil: user.tierGraceUntil },
        data: { tierId: decision.tierId, tierGraceUntil: decision.graceUntil },
      });
      if (moved.count === 1) await this.notifyTierUpgrade(userId, user.tierId, decision.tierId, tiers);
      // Thua so-và-ghi: lượt khác đã ghi bằng dữ liệu có thể cũ hơn của ta (vd đơn giao gần như cùng lúc). Tính lại đúng một
      // lần trên dữ liệu mới để khách không nằm ở hạng thấp tới lượt cron đêm.
      else if (attempt < 1) await this.recalcTier(userId, preloadedTiers, attempt + 1);
    } else if (graceChanged) {
      // Chỉ đổi ân hạn và chỉ khi hạng + hạn vẫn như đã đọc: không được kéo hạng vừa lên ở lượt song song về hạng cũ.
      const moved = await this.prisma.user.updateMany({
        where: { id: userId, tierId: user.tierId, tierGraceUntil: user.tierGraceUntil },
        data: { tierGraceUntil: decision.graceUntil },
      });
      if (moved.count === 0 && attempt < 1) await this.recalcTier(userId, preloadedTiers, attempt + 1);
    }
  }

  /**
   * Báo trong app khi khách lên hạng cao hơn. Không báo khi hạ hạng (đã có tin nhắc trước) hay khi lần đầu được gán đúng hạng đầu.
   * Khoá chống trùng gồm ngày lịch VN: lên-xuống-lên lại cùng hạng cách nhau ít nhất một kỳ ân hạn nên vẫn được báo lại.
   */
  private async notifyTierUpgrade(userId: string, fromId: string | null, toId: string | null, tiers: MembershipTier[]): Promise<void> {
    if (!this.notifications || !toId) return;
    // Khách chưa có hạng được màn hạng coi như đang ở hạng đầu: đơn đầu đưa thẳng lên hạng cao hơn thì vẫn là lên hạng.
    const from = fromId ? tiers.find((t) => t.id === fromId) : tiers.reduce<MembershipTier | undefined>((m, t) => (!m || t.sortOrder < m.sortOrder ? t : m), undefined);
    const to = tiers.find((t) => t.id === toId);
    if (!from || !to || to.sortOrder <= from.sortOrder) return;
    // Có quà lên hạng thì tin quà đã chúc mừng kèm mã: không gửi thêm tin TIER_UPGRADED (một tin cho một lần lên hạng).
    // Lỗi cấp quà không chặn tin chúc mừng: mã tất định nên lần lên hạng này mất quà nhưng không cấp trùng về sau.
    const gifted = await this.vouchers?.grantTierUpgradeGift(userId, { id: to.id, name: to.name }).catch((e: unknown) => {
      this.logger.error(`grantTierUpgradeGift lỗi user=${userId}: ${safeErrorText(e)}`);
      return false;
    });
    if (gifted) return;
    const { year, month, day } = vnDateParts(new Date());
    await this.notifications.notifySafe(
      userId,
      'TIER_UPGRADED',
      { tier: to.name },
      { dedupeKey: `tier-up:${to.id}:${year}-${month}-${day}` },
      `tier=${to.id}`,
    );
  }

  /**
   * Tiền mua 12 tháng của khách: tổng đơn mua lẻ tự đặt đã giao (không gồm đơn đại lý, đơn CTV lên hộ: OWN_RETAIL_SPEND_WHERE)
   * trừ phần đã hoàn của đơn trả một phần. Dùng chung cho xét hạng
   * (recalcTier) và tiến độ lên hạng (getOverview) để hai nơi không lệch nhau.
   */
  private async spending12m(userId: string, since: Date): Promise<{ spent12m: number; partialReturns: Map<string, PartialReturnSum> }> {
    // Đơn XU cũ (tạo trước khi xu gộp vào Điểm Xanh, trả bằng tín dụng tự-fund) KHÔNG tính vào chi tiêu lên hạng
    // (mặc định) — nhất quán với việc đơn XU không sinh điểm. Đơn mới không còn đường XU: điểm quy đổi từ xu
    // đã trừ vào orders.total nên phần đó tự không tính hạng (spec PD-3 2.6). Lật config
    // loyalty.earn_points_on_xu=true thì đơn XU cũ lại được tính vào hạng.
    const earnOnXu = (await this.config.get<boolean>('loyalty.earn_points_on_xu', false)) === true;
    const spendWhere: Prisma.OrderWhereInput = {
      userId,
      status: 'DELIVERED',
      createdAt: { gte: since },
      ...OWN_RETAIL_SPEND_WHERE,
      ...(earnOnXu ? {} : { paymentMethod: { not: 'XU' } }),
    };
    const spentAgg = await this.prisma.order.aggregate({ where: spendWhere, _sum: { total: true } });
    // Đơn đã giao chỉ trả một phần vẫn DELIVERED với nguyên tổng tiền: trừ phần đã hoàn. Đơn sau đó trả nốt thành RETURNED nên
    // không còn trong spendWhere, và các lần trả trước của nó không bị trừ khỏi đơn khác.
    const partialReturns = await this.partialReturnsByOrder(userId, since);
    let spent12m = (spentAgg._sum.total ?? 0) + (await this.chatSpending12m(userId, since));
    if (partialReturns.size > 0) {
      const partiallyReturned: { id: string; total: number }[] = [];
      for (const ids of inChunks([...partialReturns.keys()])) {
        partiallyReturned.push(
          ...(await this.prisma.order.findMany({ where: { ...spendWhere, id: { in: ids } }, select: { id: true, total: true } })),
        );
      }
      for (const o of partiallyReturned) spent12m -= Math.min(o.total, partialReturns.get(o.id)?.refunded ?? 0);
      spent12m = Math.max(0, spent12m);
    }
    return { spent12m, partialReturns };
  }

  /**
   * Tiền hàng của đơn chat/điện thoại đã cộng điểm (claim PHONE CREDITED, tính vào xét hạng) trong 12 tháng. Claim bị đảo (REVERSED) hay
   * chưa cộng thì không tính: hạng chỉ lên khi điểm thật đã vào sổ và xuống khi điểm bị thu hồi. Dùng tiền hàng CHỐT LÚC CỘNG
   * (`creditedGoodsValue`), không phải tiền hàng hiện tại của đơn: nhân viên sửa đơn về sau không được làm hạng nhảy.
   */
  private async chatSpending12m(userId: string, since: Date): Promise<number> {
    const claims = await this.prisma.externalPointsClaim.findMany({
      where: { userId, kind: 'PHONE', state: 'CREDITED', countsForTier: true, creditedAt: { gte: since } },
      select: { creditedGoodsValue: true },
    });
    return claims.reduce((sum, c) => sum + (c.creditedGoodsValue ?? 0), 0);
  }

  /**
   * Cron nightly: tính lại hạng cho mọi user ĐÃ có hạng — nơi DUY NHẤT thực sự áp rớt hạng
   * sau khi hết ân hạn (sự kiện đơn hàng chỉ chạy lẻ tẻ). User chưa có hạng được gán hạng ở đơn DELIVERED đầu tiên,
   * trừ khi lúc đó bảng hạng còn trống (nạp hạng sau khi đã có đơn giao): recalcTier thoát sớm và khách kẹt tierId
   * null đến đơn giao kế tiếp. Vì vậy quét thêm khách chưa có hạng nhưng đã có đơn DELIVERED; khách chưa mua bỏ qua.
   * Lỗi 1 user không chặn người khác.
   */
  async recalcAllTiers(): Promise<number> {
    // Load tiers 1 LẦN cho cả batch — trước đây mỗi recalcTier tự findMany lại → N+1 query
    // thật sự khi quét hàng nghìn user/đêm. Danh sách hạng gần như tĩnh, không cần fresh mỗi user.
    const tiers = await this.prisma.membershipTier.findMany({ orderBy: { sortOrder: 'asc' } });
    // Phân trang bằng cursor: `findMany` không giới hạn nạp TOÀN BỘ thành viên có hạng vào RAM
    // ngay dòng đầu. Với vài trăm nghìn thành viên, job bắt đầu 03:15 có thể chạy sang tận sáng
    // và chồng lên lần chạy đêm sau (@Cron không tự chặn overlap).
    let processed = 0;
    let cursor: string | undefined;
    for (let page = 0; page < LoyaltyService.RECALC_MAX_PAGES; page++) {
      const users = await this.prisma.user.findMany({
        where: { OR: [{ tierId: { not: null } }, { tierId: null, orders: { some: { status: 'DELIVERED' } } }] },
        orderBy: { id: 'asc' },
        take: LoyaltyService.RECALC_PAGE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true },
      });
      if (users.length === 0) break;
      cursor = users[users.length - 1]!.id;
      for (const u of users) {
        await this.recalcTier(u.id, tiers).catch((e) => this.logger.error(`recalcTier lỗi user=${u.id}: ${safeErrorText(e)}`));
        processed++;
      }
      if (users.length < LoyaltyService.RECALC_PAGE) break;
    }
    return processed;
  }

  /**
   * "Điểm xét hạng" 12 tháng — WHITELIST: chỉ điểm tích từ đơn online ĐÃ GIAO (dòng
   * `ORDER_DELIVERED:<code>`, creditOrderPoints) có trong cửa sổ, LOẠI các đơn đã có dòng `ORDER_REVERSED:<code>`
   * (reverseOrderPoints — cùng refId = order.id) khi đơn bị trả/huỷ.
   *
   * Hạng xét theo CHI TIÊU (spending12m); hàm này chỉ còn quyết định hạng không có mốc chi tiêu và số điểm
   * hiển thị ở tổng quan (seed đặt minPoints = minSpending / 50 cho màn cũ). Bản blacklist trước đây (loại DAILY_CHECKIN/POS_OFFLINE_ORDER/ORDER_REFUND_POINTS)
   * vẫn đếm mọi nguồn mới thêm sau: GAME_SPIN_WIN (quay vòng quay = đổi số dư thành điểm hạng),
   * REVIEW, SEASONPASS…, và bỏ qua ORDER_REVERSED nên mua → giao → trả hàng vẫn giữ nguyên điểm hạng.
   *
   * THAY ĐỔI HÀNH VI (2026-09-27): điểm game, đánh giá, season pass, điểm danh, POS KHÔNG còn tính
   * vào xét hạng — vẫn là Điểm Xanh tiêu được bình thường. Nguồn mới muốn tính hạng phải được thêm
   * vào đây một cách có chủ đích.
   *
   * Chỉ khớp ORDER_REVERSED theo đơn có dòng giao TRONG cửa sổ: đơn giao trước cửa sổ (điểm giao
   * không còn được tính) bị trả trong cửa sổ không trừ lần nữa.
   *
   * Đơn chỉ trả MỘT PHẦN (D3) vẫn DELIVERED với nguyên dòng ORDER_DELIVERED: trừ phần điểm tích đã thu hồi theo các lần trả
   * (ReturnRequest.pointsReversed, không phải delta của dòng RETURN_REVERSED: dòng đó bị chặn bởi số dư nên khách đã tiêu hết
   * điểm thì không có dòng nào, mà phần hàng đã trả vẫn không thuộc hạng). Đơn đã có ORDER_REVERSED bị bỏ nguyên, nên các lần
   * trả trước của nó không bị trừ thêm lần nữa.
   */
  private async tierPoints(userId: string, since: Date, partialReturns?: Map<string, PartialReturnSum>): Promise<number> {
    const delivered = await this.prisma.pointsTransaction.findMany({
      where: {
        userId,
        reason: { startsWith: TIER_DELIVERED_PREFIX },
        delta: { gt: 0 },
        createdAt: { gte: since },
      },
      select: { refId: true, delta: true },
    });
    const reversed: { refId: string | null }[] = [];
    for (const ids of inChunks([...new Set(delivered.map((r) => r.refId).filter((id): id is string => !!id))])) {
      reversed.push(
        ...(await this.prisma.pointsTransaction.findMany({
          where: { userId, reason: { startsWith: TIER_REVERSED_PREFIX }, refId: { in: ids } },
          select: { refId: true },
        })),
      );
    }
    // Điểm đơn chat/điện thoại (refId = id claim) vào cùng whitelist, đảo theo dòng PANCAKE_CHAT_ORDER_REVERSED hoặc trạng thái claim.
    const chatRows = await this.prisma.pointsTransaction.findMany({
      where: { userId, reason: { startsWith: TIER_CHAT_PREFIX }, delta: { gt: 0 }, createdAt: { gte: since } },
      select: { refId: true, delta: true },
    });
    for (const ids of inChunks([...new Set(chatRows.map((r) => r.refId).filter((id): id is string => !!id))])) {
      reversed.push(
        ...(await this.prisma.pointsTransaction.findMany({
          where: { userId, reason: { startsWith: TIER_CHAT_REVERSED_PREFIX }, refId: { in: ids } },
          select: { refId: true },
        })),
        // Claim chat bị đảo mà không thu hồi được điểm nào (khách đã tiêu hết) không có dòng sổ đảo: lấy trạng thái claim làm căn cứ.
        ...(await this.prisma.externalPointsClaim.findMany({ where: { id: { in: ids }, userId, kind: 'PHONE', state: 'REVERSED' }, select: { id: true } })).map((c) => ({ refId: c.id })),
      );
    }
    delivered.push(...chatRows);
    if (delivered.length === 0) return 0;
    // Đơn đã có dòng ORDER_REVERSED thì bỏ NGUYÊN điểm giao của nó, không trừ theo delta của dòng thu hồi: reverseOrderPoints
    // chỉ thu hồi phần còn lại của lô (điểm đã hết hạn hay đã tiêu thì delta nhỏ hơn, có khi 0) nhưng đơn đã trả thì
    // chi tiêu của nó không còn thuộc hạng.
    const reversedOrders = new Set(reversed.map((r) => r.refId));
    let kept = 0;
    const keptByOrder = new Map<string, number>();
    for (const r of delivered) {
      if (!r.refId) kept += r.delta;
      else if (!reversedOrders.has(r.refId)) keptByOrder.set(r.refId, (keptByOrder.get(r.refId) ?? 0) + r.delta);
    }
    if (keptByOrder.size === 0) return kept;
    const returned = partialReturns ?? (await this.partialReturnsByOrder(userId, since));
    for (const [orderId, points] of keptByOrder) kept += Math.max(0, points - (returned.get(orderId)?.pointsReversed ?? 0));
    return kept;
  }

  /**
   * Phần đã hoàn của các lần trả MỘT PHẦN đã duyệt (D3), cộng theo đơn: tiền hàng + phí ship, và Điểm Xanh tích đã thu hồi.
   * Yêu cầu fullReturn không tính (đơn đó đã RETURNED và tự loại khỏi hạng); cùng bộ lọc với partialReturnTotals. Người gửi
   * yêu cầu luôn là chủ đơn (OrderReturnsService.request).
   */
  private async partialReturnsByOrder(userId: string, since: Date): Promise<Map<string, PartialReturnSum>> {
    const rows = await this.prisma.returnRequest.findMany({
      where: { userId, status: 'APPROVED', fullReturn: false, createdAt: { gte: since } },
      select: { orderId: true, refundAmount: true, shippingRefund: true, pointsReversed: true },
    });
    const byOrder = new Map<string, PartialReturnSum>();
    for (const r of rows) {
      const sum = byOrder.get(r.orderId) ?? { refunded: 0, pointsReversed: 0 };
      sum.refunded += (r.refundAmount ?? 0) + r.shippingRefund;
      sum.pointsReversed += r.pointsReversed;
      byOrder.set(r.orderId, sum);
    }
    return byOrder;
  }

  /**
   * Điểm Xanh CHƯA được đổi quà vì còn có thể bị đảo: điểm `ORDER_DELIVERED` của đơn
   *  - còn trong cửa sổ đổi/trả (`returns.window_days`, tính từ deliveredAt — cùng mốc
   *    OrdersService.requestReturn; đơn cũ thiếu deliveredAt dùng thời điểm cộng điểm), hoặc
   *  - đang có yêu cầu đổi/trả chờ duyệt (REQUESTED), hoặc
   *  - đã chuyển CANCELLED/RETURNED nhưng reverseOrderPoints chưa kịp trừ điểm,
   * và chưa có dòng ORDER_REVERSED. Lạm dụng mà hàm này chặn: nhận điểm đơn vừa giao → đổi ngay
   * voucher → trả hàng (điểm bị trừ lại, số dư có thể âm) nhưng voucher vẫn giữ.
   *
   * Khoá của mỗi đơn = min(delta, pointsEarned − điểm đã thu hồi theo các lần trả MỘT PHẦN đã duyệt) (ReturnRequest.pointsReversed,
   * cùng bộ lọc partialReturnsByOrder), tối thiểu 0: phần đó đã bị thu hồi nên không còn gì để đảo. Lấy từ pointsEarned chứ
   * không từ delta vì creditOrderPoints cộng muộn (trả một phần được duyệt trước lúc cộng) đã ghi delta ròng sẵn; trừ lần
   * nữa thì phần còn trong hạn trả bị mở khoá sớm. Đơn về 0 không góp vào locked/lockedReturn và không kéo lockedUntil.
   *
   * `db` = tx của redeemReward / CheckoutService.placeOrder / GameService.spin / GameService.buyTree khi dùng làm guard
   * (đọc SAU khi đã khoá dòng user), mặc định this.prisma cho màn hình tổng quan / báo giá checkout. Câu SQL thật được
   * kiểm ở test/integration-race. Public vì checkout và game tiêu điểm theo CÙNG luật (không tự viết lại SQL).
   *
   * `windowDays`: caller đang ở trong tx PHẢI đọc `returnWindowDays()` NGOÀI tx rồi truyền vào, và overload thứ hai
   * bắt buộc điều đó bằng kiểu: truyền `db` thì phải có `windowDays`. Bỏ cả hai (overload đầu) thì hàm tự đọc cấu hình
   * và đọc bằng this.prisma; lần trượt cache của lệnh đọc đó xin THÊM một kết nối pool, an toàn khi không có tx nào đang
   * giữ kết nối nhưng trong tx thì nhiều request cùng chạm lúc cache hết hạn có thể cạn pool (P2024).
   */
  lockedOrderPoints(userId: string, now: Date): Promise<LockedPoints>;
  lockedOrderPoints(userId: string, now: Date, db: LockedPointsDb, windowDays: number): Promise<LockedPoints>;
  async lockedOrderPoints(
    userId: string,
    now: Date,
    db: LockedPointsDb = this.prisma,
    windowDays?: number,
  ): Promise<LockedPoints> {
    windowDays ??= await this.returnWindowDays();
    const cutoff = new Date(now.getTime() - windowDays * DAY_MS);
    const rows = await db.$queryRaw<{ delta: number; deliveredAt: Date; pendingReturn: boolean }[]>`
      SELECT GREATEST(LEAST(pt."delta", o."pointsEarned" - COALESCE((
               SELECT SUM(rr."pointsReversed") FROM "return_requests" rr
               WHERE rr."orderId" = o."id" AND rr."status" = 'APPROVED' AND rr."fullReturn" = false
             ), 0)), 0) AS "delta",
             COALESCE(o."deliveredAt", pt."createdAt") AS "deliveredAt",
             (o."status" <> 'DELIVERED' OR EXISTS (
               SELECT 1 FROM "return_requests" rr WHERE rr."orderId" = o."id" AND rr."status" = 'REQUESTED'
             )) AS "pendingReturn"
      FROM "points_transactions" pt
      JOIN "orders" o ON o."id" = pt."refId"
      WHERE pt."userId" = ${userId}
        AND pt."reason" LIKE 'ORDER_DELIVERED:%'
        AND pt."delta" > 0
        AND NOT EXISTS (
          SELECT 1 FROM "points_transactions" r
          WHERE r."userId" = pt."userId" AND r."refId" = pt."refId" AND r."reason" LIKE 'ORDER_REVERSED:%'
        )
        AND (
          COALESCE(o."deliveredAt", pt."createdAt") > ${cutoff}
          OR o."status" <> 'DELIVERED'
          OR EXISTS (SELECT 1 FROM "return_requests" rr WHERE rr."orderId" = o."id" AND rr."status" = 'REQUESTED')
        )`;
    let locked = 0;
    let lockedReturn = 0;
    let lockedUntil: Date | null = null;
    for (const r of rows) {
      const delta = Number(r.delta);
      if (delta <= 0) continue;
      locked += delta;
      if (r.pendingReturn) {
        lockedReturn += delta;
        continue;
      }
      const unlockAt = new Date(new Date(r.deliveredAt).getTime() + windowDays * DAY_MS);
      if (!lockedUntil || unlockAt > lockedUntil) lockedUntil = unlockAt;
    }
    return { locked, lockedReturn, lockedUntil };
  }

  /**
   * returns.window_days (mặc định 7, cùng key/mặc định với OrdersService.requestReturn); sai kiểu → 7. Public để caller
   * có tx đọc TRƯỚC khi mở tx rồi truyền cho `lockedOrderPoints` (xem ghi chú ở đó).
   */
  async returnWindowDays(): Promise<number> {
    const v = Number(await this.config.get<number>('returns.window_days', 7));
    return Number.isFinite(v) && v >= 0 ? v : 7;
  }

  /** Câu giải thích vì sao 1 phần Điểm Xanh chưa dùng được (lỗi redeemReward + checkout tiêu điểm). */
  lockedPointsMessage(lock: LockedPoints): string {
    const parts: string[] = [];
    const inWindow = lock.locked - lock.lockedReturn;
    if (inWindow > 0 && lock.lockedUntil) {
      parts.push(
        `${formatPoints(inWindow)} điểm từ đơn mới giao sẽ dùng được sau ngày ${vnDateLabel(lock.lockedUntil)} (hết hạn đổi/trả hàng)`,
      );
    }
    if (lock.lockedReturn > 0) {
      parts.push(`${formatPoints(lock.lockedReturn)} điểm từ đơn đang chờ xử lý đổi/trả sẽ dùng được khi yêu cầu được xử lý xong`);
    }
    return parts.join('; ');
  }

  /**
   * Còn thiếu bao nhiêu để GIỮ hạng `tier`: tiền đơn giao thành công với hạng xét theo chi tiêu, điểm tích với hạng xét theo
   * điểm. Hạng chỉ bị hạ ở lượt tính lại hạng 03:15 giờ VN (loyalty.cron.ts) đầu tiên không sớm hơn `until` (ngày hết hạn giữ
   * hạng), và lượt đó nhìn lại 12 tháng tính từ chính giờ chạy. Khung ở đây lấy đúng mốc ấy: đơn hôm nay còn trong khung trượt
   * nhưng sẽ rơi ra trước lượt đó thì không được tính, nếu không khách mua đúng số báo vẫn bị hạ.
   * Hạn do cron đặt thường lệch vài giây sau 03:15 nên lượt hạ hạng thật có thể chạy cùng đêm hoặc đêm sau tuỳ thứ tự xử lý;
   * ở đây chọn lượt muộn hơn: khung ngắn lại, "còn thiếu" chỉ có thể báo dư (an toàn), không bao giờ báo thiếu.
   */
  async tierKeepGap(
    userId: string,
    tier: { minSpending: number | null; minPoints: number },
    until: Date,
  ): Promise<{ spendingToKeep: number | null; pointsToKeep: number }> {
    const since = firstTierRecalcAtOrAfter(until);
    since.setMonth(since.getMonth() - 12);
    const { spent12m, partialReturns } = await this.spending12m(userId, since);
    const tierPts = await this.tierPoints(userId, since, partialReturns);
    return {
      spendingToKeep: tier.minSpending != null ? Math.max(0, tier.minSpending - spent12m) : null,
      pointsToKeep: Math.max(0, tier.minPoints - tierPts),
    };
  }

  /** Multiplier điểm của hạng hiện tại (1 nếu chưa có hạng). */
  async getTierMultiplier(tierId?: string | null): Promise<number> {
    if (!tierId) return 1;
    const tier = await this.prisma.membershipTier.findUnique({ where: { id: tierId } });
    return tier ? Number(tier.pointMultiplier) : 1;
  }

  /** Tổng quan loyalty: hạng hiện tại, multiplier, tiến độ lên hạng kế tiếp. */
  async getOverview(userId: string) {
    // "Còn X điểm để lên hạng" phải tính theo ĐÚNG điểm mà recalcTier xét (điểm tích từ mua hàng
    // 12 tháng), không theo số dư: số dư có cả điểm danh/POS — hiển thị theo số dư sẽ hứa lên hạng
    // mà backend không bao giờ cho.
    const since = new Date();
    since.setMonth(since.getMonth() - 12);
    // Các lượt đọc không phụ thuộc nhau chạy cùng lúc, tối đa 4 lượt một lúc: khách, bảng hạng, điểm xét hạng và tiền mua 12 tháng
    // bắt đầu ngay; khách và bảng hạng xong trước thì phần khoá điểm và hạn điểm nối vào chỗ trống. Trang Điểm Xanh chờ DB khoảng
    // 3 vòng thay vì 9 (loyalty-overview-rounds.spec.ts).
    const head = Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { tier: true } }),
      this.prisma.membershipTier.findMany({ orderBy: { sortOrder: 'asc' } }),
    ]);
    const tail = head.then(([u]) =>
      Promise.all([
        this.lockedOrderPoints(userId, new Date()),
        this.positiveConfig(EARN_PCT_KEY, DEFAULT_EARN_PCT),
        this.positiveConfig('loyalty.vnd_per_point_redeem', 1),
        this.fractionConfig('loyalty.max_redeem_pct', 0.2),
        this.pointExpireMonths(),
        // Lô điểm sàn đọc sau lô thường (không song song) để không vượt 4 lượt đọc một lúc.
        loadPointExpiryTxns(this.prisma, userId).then(async (standard) => ({
          standard,
          marketplace: (u.pointsMarketplaceBalance ?? 0) > 0 ? await loadPointExpiryTxns(this.prisma, userId, 'MARKETPLACE') : [],
        })),
        // Quà sinh nhật (cờ tắt thì null, không đọc DB). Lỗi đọc chỉ ẩn dòng quà, không làm hỏng cả trang Điểm Xanh.
        this.vouchers
          ? this.vouchers.birthdayGiftStatus(u, u.tier?.birthdayVoucherAmount ?? null).catch((e: unknown) => {
              this.logger.error(`birthdayGiftStatus lỗi user=${userId}: ${safeErrorText(e)}`);
              return null;
            })
          : Promise.resolve(null),
      ]),
    );
    const [[user, tiers], tierPoints, { spent12m }, [lock, earnPct, vndPerPointRedeem, maxRedeemPct, pointExpireMonths, expiryLots, birthdayGift]] = await Promise.all([
      head,
      this.tierPoints(userId, since),
      this.spending12m(userId, since),
      tail,
    ]);
    const { standard: expiryTxns, marketplace: marketplaceExpiryTxns } = expiryLots;
    // Mọi user mặc định ở hạng thấp nhất (Mầm Xanh, minPoints 0) — tierId chỉ được gán khi có
    // đơn DELIVERED đầu tiên, nên user mới chưa có tier. Hiển thị hạng nền để trang loyalty đúng.
    const current = user.tier ?? tiers[0] ?? null;
    const currentSort = current?.sortOrder ?? -1;
    const next = tiers.find((t) => t.sortOrder > currentSort);
    const redeemablePoints = Math.max(0, user.pointsBalance - lock.locked);
    const marketplaceBalance = user.pointsMarketplaceBalance ?? 0;
    // Cùng cách tính với tin nhắc sắp hết hạn (remindUser): mỗi lô có hạn replay riêng, lấy ngày sớm nhất, cùng ngày VN thì cộng.
    const now = new Date();
    const expiring = earliestExpiry([
      user.pointsBalance > 0 ? capExpiry(nextPointExpiry(expiryTxns, now), user.pointsBalance) : null,
      marketplaceBalance > 0 ? capExpiry(nextPointExpiry(marketplaceExpiryTxns, now), marketplaceBalance) : null,
    ]);
    // Đang trong hạn giữ hạng (đã đủ điều kiện rớt hạng nhưng chưa bị hạ): cho khách biết phải mua thêm bao nhiêu để giữ.
    const graceUntil = user.tierGraceUntil && user.tier && user.tierGraceUntil.getTime() > Date.now() ? user.tierGraceUntil : null;
    const keepGap = graceUntil && user.tier ? await this.tierKeepGap(userId, user.tier, graceUntil) : null;
    const tierGrace = graceUntil && keepGap ? { until: graceUntil.toISOString(), ...keepGap } : null;

    return {
      /** Quy tắc tích/đổi để màn Điểm Xanh giải thích đúng theo cấu hình thay vì FE tự ghi con số. */
      rates: { earnPct, vndPerPoint: Math.round(100 / earnPct), vndPerPointRedeem, maxRedeemPct },
      /** Lô STANDARD (có hạn, trần % khi tiêu). */
      pointsBalance: user.pointsBalance,
      /** Điểm có hạn (lô thường và lô điểm sàn) sắp hết hạn gần nhất, cộng các lô cùng ngày hết hạn, để khách dùng trước; null nếu không có. */
      expiringPoints: expiring ? { amount: expiring.amount, expiresAt: expiring.expiresAt.toISOString() } : null,
      /** Số tháng điểm thường hết hạn kể từ ngày tích (SystemConfig loyalty.point_expire_months). Điểm quy đổi không hết hạn. */
      pointExpireMonths,
      /** PD-3: lô quy đổi từ xu (không hết hạn, tiêu tới 100% giá trị hàng, chỉ ở checkout/góp quỹ). */
      pointsConvertedBalance: user.pointsConvertedBalance,
      /** Hạn giữ hạng (loyalty.tier_grace_days): có khi khách sắp bị hạ hạng; null khi hạng đang ổn. */
      tierGrace,
      /** Quà sinh nhật (VouchersService.birthdayGiftStatus); null khi cờ loyalty.vip_perks_enabled tắt. */
      birthdayGift,
      /** W42: lô điểm tích từ đơn sàn (có hạn, chỉ dùng khi mua hàng, chung trần % với lô STANDARD). */
      pointsMarketplaceBalance: user.pointsMarketplaceBalance,
      /** Số Điểm Xanh khách nhìn thấy = tổng ba lô. */
      pointsTotal: user.pointsBalance + user.pointsConvertedBalance + user.pointsMarketplaceBalance,
      tierPoints,
      /** Tiền mua 12 tháng: thước đo thật của hạng, `nextTier.spendingToGo` tính theo số này. */
      spent12m,
      // Phần Điểm Xanh chưa đổi quà được vì đơn còn có thể bị trả hàng (xem lockedOrderPoints).
      lockedPoints: lock.locked,
      /** Phần khoá thuộc đơn đang có yêu cầu đổi/trả (mở khoá khi yêu cầu được xử lý, không theo ngày). */
      lockedReturnPoints: lock.lockedReturn,
      /** Mốc muộn nhất phần khoá theo cửa sổ đổi/trả được mở (null nếu không có). */
      lockedUntil: lock.lockedUntil?.toISOString() ?? null,
      redeemablePoints,
      // Số góp quỹ/đổi quà được: không gồm lô MARKETPLACE (điểm sàn chỉ tiêu khi mua hàng).
      redeemableTotal: redeemablePoints + user.pointsConvertedBalance,
      /** Hệ số server sẽ nhân khi tích điểm: 1 khi chưa có hạng, dù `tier` bên dưới hiển thị hạng thấp nhất (xem getTierMultiplier). */
      earnMultiplier: user.tier ? Number(user.tier.pointMultiplier) : 1,
      tier: current
        ? {
            id: current.id,
            name: current.name,
            multiplier: Number(current.pointMultiplier),
            perks: current.perks,
          }
        : null,
      nextTier: next
        ? {
            id: next.id,
            name: next.name,
            minPoints: next.minPoints,
            minSpending: next.minSpending ?? null,
            pointsToGo: Math.max(0, next.minPoints - tierPoints),
            spendingToGo: next.minSpending != null ? Math.max(0, next.minSpending - spent12m) : null,
            /** Quyền lợi của hạng kế (đọc từ bảng hạng, không đổi mức quyền lợi): khách thấy lên hạng được gì. */
            perks: next.perks,
          }
        : null,
      tiers: tiers.map((t) => ({
        id: t.id,
        name: t.name,
        minPoints: t.minPoints,
        minSpending: t.minSpending ?? null,
        multiplier: Number(t.pointMultiplier),
        perks: t.perks,
      })),
    };
  }

  /**
   * Lịch sử điểm của khách, mới nhất trước. Không tham số thì trả tối đa 100 dòng mới nhất (client chưa phân trang vẫn chạy); `before` + `beforeId` (createdAt và id
   * của dòng cuối trang trước) lấy trang kế theo đúng thứ tự (createdAt, id) giảm dần nên nhiều dòng cùng mili giây không bị
   * trùng hay sót.
   */
  async getPointsTransactions(userId: string, page: { before?: Date; beforeId?: string; limit?: number } = {}) {
    const take = Math.min(Math.max(Math.trunc(page.limit ?? POINTS_HISTORY_MAX_PAGE), 1), POINTS_HISTORY_MAX_PAGE);
    const after: Prisma.PointsTransactionWhereInput = !page.before
      ? {}
      : page.beforeId
        ? { OR: [{ createdAt: { lt: page.before } }, { createdAt: page.before, id: { lt: page.beforeId } }] }
        : { createdAt: { lt: page.before } };
    const rows = await this.prisma.pointsTransaction.findMany({
      // ORDER_REVERSED delta 0 chỉ là dấu "đã xử lý" của reverseOrderPoints (khi không còn gì để thu hồi), không phải
      // biến động điểm: hiện nó thành dòng "Hoàn ngược điểm 0" trong lịch sử khách.
      where: { userId, NOT: { delta: 0, reason: { startsWith: 'ORDER_REVERSED:' } }, ...after },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      // Không trả refId: quà thiện chí lưu `<id admin>:<khoá>` ở đó, và client không dùng nó (chỉ refType).
      select: { id: true, delta: true, reason: true, refType: true, lot: true, expiresAt: true, createdAt: true },
    });
    return rows.map(publicPointsRow);
  }

  /**
   * Khối "Quà khách mới" ở Trang chủ: chỉ cho khách thật (cùng isRealUser với voucher chào mừng và freeship đơn đầu, nếu không
   * khách deviceId sẽ được hứa quà server không cho) chưa có đơn theo đúng định nghĩa đơn đầu (common/first-order.ts), kèm
   * voucher chào mừng nếu còn dùng được. Voucher lấy qua getAvailableCoupons nên hiện thì áp được, đúng như ví voucher.
   */
  async getNewCustomerOffer(userId: string, known: { hasPriorOrder?: boolean } = {}) {
    // Đọc khách một lần đủ cột cho cả bước kiểm khách thật lẫn getAvailableCoupons.
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!isRealUser(user) || (known.hasPriorOrder ?? (await hasPriorOrder(this.prisma, userId)))) return { isNewCustomer: false as const, welcomeVoucher: null };
    const code = voucherCode('WELCOME', userId);
    // Tới đây chắc chắn chưa có đơn: getAvailableCoupons khỏi đọc lại đơn cho mã chỉ-khách-mới.
    const voucher = (await this.getAvailableCoupons(userId, { user, hasPriorOrder: false })).find((c) => c.code === code);
    return {
      isNewCustomer: true as const,
      welcomeVoucher: voucher ? { code: voucher.code, type: voucher.type, value: voucher.value, minOrder: voucher.minOrder, endAt: voucher.endAt } : null,
    };
  }

  /**
   * Coupon khả dụng cho user: PUBLIC + đúng hạng + mã CLAIM đã nhận, còn hạn, chưa hết lượt cá nhân, chưa hết tổng lượt của mã.
   * `includeExhausted`: không lọc tổng lượt (chỉ dùng cho couponPreviews; previewMany/validateAndCompute/redeemInTx vẫn chặn).
   */
  async getAvailableCoupons(userId: string, known: { user?: User; hasPriorOrder?: boolean; includeExhausted?: boolean } = {}) {
    const user = known.user ?? (await this.prisma.user.findUniqueOrThrow({ where: { id: userId } }));
    const now = new Date();
    // Lọc scope + hạn NGAY trong SQL: trước đây nạp mọi coupon còn hạn của mọi khách (hàng chục
    // nghìn coupon cá nhân) rồi lọc bằng JS (A3-001). Hai nhánh UNION ALL khớp 2 partial index
    // (coupons_scope_shared_endAt_idx, coupons_user_group_userId_idx) để mỗi nhánh là index scan.
    const tierId = user.tierId ?? null;
    const idRows = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM coupons
      WHERE scope IN ('PUBLIC', 'TIER')
        AND "startAt" <= ${now} AND "endAt" >= ${now}
        AND (scope = 'PUBLIC' OR (${tierId}::text IS NOT NULL AND "scopeMeta" ->> 'tierId' = ${tierId}::text))
      UNION ALL
      SELECT id FROM coupons
      WHERE scope = 'USER_GROUP'
        AND "scopeMeta" ->> 'userId' = ${userId}
        AND "startAt" <= ${now} AND "endAt" >= ${now}
      UNION ALL
      SELECT c.id FROM coupon_claims cc
      JOIN coupons c ON c.id = cc."couponId"
      WHERE cc."userId" = ${userId}
        AND c.scope = 'CLAIM'
        AND c."startAt" <= ${now} AND c."endAt" >= ${now}
    `);
    const coupons = idRows.length
      ? await this.prisma.coupon.findMany({
          where: { id: { in: idRows.map((r) => r.id) } },
          orderBy: { id: 'asc' },
        })
      : [];

    // Pre-filter theo scope, rồi 1 groupBy duy nhất đếm used count cho mọi coupon (không count() từng mã).
    // groupBy chạy cùng lúc với lượt đọc mã đã nhận, theo mọi mã ứng viên thay vì chờ lọc xong: số lượt dùng tra theo id nên mã bị lọc
    // bỏ không ảnh hưởng, mà ví bớt một vòng chờ DB.
    // Điều kiện scope dùng CHUNG isCouponEligible với CouponsService.assertScopeOwnership
    // (validate/redeem) để list & apply KHÔNG lệch (coupon hiện mà redeem fail).
    // Mã đã tắt và mã công khai giới hạn theo người (với tài khoản khách) cũng bị validateAndCompute từ chối.
    // Mã chỉ khách mới bị từ chối khi khách đã có đơn chưa huỷ: ẩn luôn khỏi ví.
    const claimIds = coupons.filter((c) => c.scope === 'CLAIM').map((c) => c.id);
    // Mã đặt trần tổng lượt: đếm lượt dùng của MỌI khách trên couponRedemption, đúng nguồn CouponsService.previewMany.
    const limitedIds = known.includeExhausted ? [] : coupons.filter((c) => c.usageLimit != null).map((c) => c.id);
    const [claims, priorOrder, grouped, groupedAll] = await Promise.all([
      claimIds.length
        ? this.prisma.couponClaim.findMany({ where: { userId, couponId: { in: claimIds } }, select: { couponId: true } })
        : [],
      coupons.some((c) => c.newCustomerOnly) ? (known.hasPriorOrder ?? hasPriorOrder(this.prisma, userId)) : false,
      coupons.length
        ? this.prisma.couponRedemption.groupBy({ by: ['couponId'], where: { userId, couponId: { in: coupons.map((c) => c.id) } }, _count: { _all: true } })
        : [],
      limitedIds.length
        ? this.prisma.couponRedemption.groupBy({ by: ['couponId'], where: { couponId: { in: limitedIds } }, _count: { _all: true } })
        : [],
    ]);
    const eligibleUser = { ...user, claimedCouponIds: new Set(claims.map((c) => c.couponId)) };
    const realUser = isRealUser(user);
    const filtered = coupons.filter(
      (c) =>
        c.isActive !== false &&
        isCouponEligible(c, eligibleUser) &&
        (realUser || !requiresRealUser(c)) &&
        !(c.newCustomerOnly && priorOrder),
    );

    const usedMap = new Map(grouped.map((g) => [g.couponId, g._count._all]));
    const totalUsedMap = new Map(groupedAll.map((g) => [g.couponId, g._count._all]));
    // Mã chỉ áp cho vài sản phẩm (mã mua chung): trả kèm sản phẩm áp dụng để trang sản phẩm/giỏ chỉ mời dùng đúng chỗ.
    const scopedIds = [...new Set(filtered.flatMap((c) => couponProductIds(c.applyTo) ?? []))];
    const productNames = scopedIds.length
      ? new Map(
          (await this.prisma.product.findMany({ where: { id: { in: scopedIds } }, select: { id: true, name: true } })).map((p) => [
            p.id,
            p.name,
          ]),
        )
      : new Map<string, string>();

    const result = [];
    for (const c of filtered) {
      const used = usedMap.get(c.id) ?? 0;
      // perUserLimit <= 0 = không giới hạn (nhất quán với coupons.service.ts validateAndCompute
      // và redeem()) — thiếu guard này trước đây ẩn vĩnh viễn coupon perUserLimit=0 khỏi danh sách.
      if (c.perUserLimit > 0 && used >= c.perUserLimit) continue;
      // Cùng luật với coupons.service (assertUsageLimit): chỉ null là không trần; usageLimit 0 = hết lượt ngay, validate/previewMany từ chối nên ẩn khỏi ví.
      const cap = c.usageLimit;
      if (!known.includeExhausted && cap != null && (totalUsedMap.get(c.id) ?? 0) >= cap) continue;
      result.push({
        code: c.code,
        type: c.type,
        value: c.value,
        minOrder: c.minOrder,
        maxDiscount: c.maxDiscount,
        endAt: c.endAt,
        title: c.title,
        products: couponProductIds(c.applyTo)?.map((id) => ({ id, name: productNames.get(id) ?? 'Sản phẩm của chương trình' })) ?? null,
      });
    }
    return result;
  }

  /**
   * Mã khách không còn dùng được nữa, để tab "Đã dùng–hết hạn": mã đã dùng hết lượt của khách (kể cả còn hạn) và mã đã nhận (CLAIM) hoặc
   * cấp riêng (USER_GROUP) mà hết hạn trong 90 ngày. Mã công khai hết hạn khách chưa dùng không vào đây (cả sàn mã cũ là nhiễu). Mã còn dùng được
   * thì nằm ở `getAvailableCoupons`, không lặp. Chỉ đọc, không đụng luật áp mã.
   */
  async getCouponHistory(userId: string, now: Date = new Date()) {
    const since = new Date(now.getTime() - COUPON_HISTORY_DAYS * 86_400_000);
    const used = await this.prisma.couponRedemption.groupBy({
      by: ['couponId'],
      where: { userId },
      _count: { _all: true },
      _max: { redeemedAt: true },
      orderBy: { _max: { redeemedAt: 'desc' } },
      take: COUPON_HISTORY_LIMIT,
    });
    const usage = new Map(used.map((u) => [u.couponId, { n: u._count._all, at: u._max.redeemedAt }]));
    // Ba nhánh tra riêng để mỗi nhánh đi bằng index: OR + EXISTS + `scopeMeta #> path` trong một câu khiến planner chỉ còn
    // BitmapOr trên khoảng endAt rồi lọc lại hàng chục nghìn dòng. Nhánh mã riêng dùng `->>` đúng biểu thức của partial index.
    const range = { endAt: { lt: now, gte: since } };
    const [claims, personal] = await Promise.all([
      this.prisma.couponClaim.findMany({ where: { userId }, select: { couponId: true } }),
      this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM coupons
        WHERE scope = 'USER_GROUP' AND "scopeMeta" ->> 'userId' = ${userId}
          AND COALESCE("scopeMeta" ->> 'reason', '') <> 'WELCOME_DUPLICATE'
          AND "endAt" < ${now} AND "endAt" >= ${since}`,
    ]);
    const byId = (ids: string[], extra: Prisma.CouponWhereInput = {}) =>
      ids.length > 0 ? this.prisma.coupon.findMany({ where: { id: { in: ids }, ...extra } }) : Promise.resolve([]);
    const found = await Promise.all([
      byId(used.map((u) => u.couponId)),
      byId(claims.map((c) => c.couponId), { scope: 'CLAIM', ...range }),
      byId(personal.map((r) => r.id)),
    ]);
    const coupons = [...new Map(found.flat().map((c) => [c.id, c])).values()];
    const items = coupons.flatMap((c) => {
      const u = usage.get(c.id);
      // perUserLimit <= 0 = không giới hạn (như getAvailableCoupons): dùng bao nhiêu lần cũng không "hết lượt".
      const exhausted = c.perUserLimit > 0 && (u?.n ?? 0) >= c.perUserLimit;
      const state = exhausted ? ('used' as const) : c.endAt < now ? ('expired' as const) : null;
      if (!state) return [];
      return [
        {
          code: c.code,
          title: c.title,
          type: c.type,
          value: c.value,
          minOrder: c.minOrder,
          maxDiscount: c.maxDiscount,
          endAt: c.endAt,
          state,
          usedAt: exhausted ? (u?.at ?? null) : null,
        },
      ];
    });
    const at = (i: (typeof items)[number]) => (i.usedAt ?? i.endAt).getTime();
    return items.sort((a, b) => at(b) - at(a)).slice(0, COUPON_HISTORY_LIMIT);
  }

  /** Danh mục quà đọc từ waste_gifts; route này không bị waste.enabled chặn (§8). */
  async getRewardCatalog(userId: string): Promise<RewardCatalogDTO> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { pointsBalance: true, pointsConvertedBalance: true, phoneVerifiedAt: true, tierId: true, tier: { select: { name: true } } },
    });
    const phoneVerified = user.phoneVerifiedAt != null;
    // canRedeem theo điểm DÙNG ĐƯỢC (cùng quy tắc guard của redeemReward), không theo số dư —
    // không thì nút "Đổi ngay" sáng mà bấm vào bị từ chối. Quà vật lý còn đòi hỏi số điện thoại đã xác minh Zalo (W179-C G1).
    const lock = await this.lockedOrderPoints(userId, new Date());
    const treePrice = Number(await this.config.get<number>('game.tree_points_price', 50_000));
    const giftClaimDays = Number(await this.config.get<number>('waste.gift_claim_days', 60));
    const gifts = await this.prisma.wasteGift.findMany({
      where: { status: 'ACTIVE' },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    const claimPoint = await this.claimPointOf(this.prisma);
    const redeemable = Math.max(0, user.pointsBalance - lock.locked);
    const rewards = gifts.map((row) =>
      this.rewardItemOf(row, treePrice, (soldOut, isTree) => {
        if (soldOut) return false;
        if (isTree) return Number.isSafeInteger(treePrice) && treePrice > 0 && redeemable + user.pointsConvertedBalance >= treePrice;
        const physical = row.kind === 'SEED_PACK' || row.kind === 'GIFT';
        if (physical && !phoneVerified) return false;
        return redeemable >= row.pointsCost;
      }),
    );
    return {
      pointsBalance: user.pointsBalance,
      pointsConvertedBalance: user.pointsConvertedBalance,
      lockedPoints: lock.locked,
      redeemablePoints: redeemable,
      giftClaimDays,
      claimPoint,
      rewards,
      phoneVerified,
      tierFreeShip: user.tierId
        ? { tierName: user.tier?.name ?? user.tierId, freeFrom: await freeShipThreshold(this.config, user.tierId) }
        : null,
    };
  }

  private rewardItemOf(row: WasteGift, treePrice: number, canRedeemOf: (soldOut: boolean, isTree: boolean) => boolean): RewardItemDTO {
    const soldOut = row.stock !== null && row.stock < 1;
    const isTree = row.kind === 'TREE';
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      description: row.description,
      label: row.label,
      pointsCost: isTree ? treePrice : row.pointsCost,
      imageUrl: row.imageUrl,
      stockRemaining: row.stock,
      soldOut,
      canRedeem: canRedeemOf(soldOut, isTree),
      claimInstructions: row.claimInstructions,
      voucher: row.kind === 'VOUCHER' ? voucherSpecOf(row) : null,
      sortOrder: row.sortOrder,
    };
  }

  /**
   * Xem trước kho quà và bảng hạng cho khách CHƯA đăng nhập: chỉ dữ liệu danh mục (không số dư, không hạng, không trường riêng
   * của khách); mọi quà `canRedeem: false` vì chưa có tài khoản để đổi.
   */
  async getPublicPreview(): Promise<LoyaltyPreviewDTO> {
    const treePrice = Number(await this.config.get<number>('game.tree_points_price', 50_000));
    const giftClaimDays = Number(await this.config.get<number>('waste.gift_claim_days', 60));
    const [gifts, tiers, claimPoint, earnPct, vndPerPointRedeem, maxRedeemPct, pointExpireMonths] = await Promise.all([
      this.prisma.wasteGift.findMany({ where: { status: 'ACTIVE' }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
      this.prisma.membershipTier.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.claimPointOf(this.prisma),
      this.positiveConfig(EARN_PCT_KEY, DEFAULT_EARN_PCT),
      this.positiveConfig('loyalty.vnd_per_point_redeem', 1),
      this.fractionConfig('loyalty.max_redeem_pct', 0.2),
      this.pointExpireMonths(),
    ]);
    return {
      rewards: gifts.map((row) => this.rewardItemOf(row, treePrice, () => false)),
      giftClaimDays,
      claimPoint,
      tiers: tiers.map((t) => ({
        id: t.id,
        name: t.name,
        minPoints: t.minPoints,
        minSpending: t.minSpending ?? null,
        multiplier: Number(t.pointMultiplier),
        perks: Array.isArray(t.perks) ? t.perks.filter((p): p is string => typeof p === 'string') : [],
      })),
      rates: { earnPct, vndPerPoint: Math.round(100 / earnPct), vndPerPointRedeem, maxRedeemPct },
      pointExpireMonths,
    };
  }

  /** Các lượt đổi quà của khách (mã QG- của lượt còn chờ nhận). */
  async getMyRedemptions(userId: string): Promise<GiftRedemptionDTO[]> {
    const rows = await this.prisma.wasteGiftRedemption.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const couponIds = rows.flatMap((r) => (r.couponId ? [r.couponId] : []));
    // Một truy vấn mã và một truy vấn lượt dùng cho cả danh sách (không đọc từng lượt đổi một).
    const [coupons, redeemed] = couponIds.length
      ? await Promise.all([
          this.prisma.coupon.findMany({ where: { id: { in: couponIds } }, select: { id: true, code: true, endAt: true, perUserLimit: true } }),
          this.prisma.couponRedemption.groupBy({ by: ['couponId'], where: { userId, couponId: { in: couponIds } }, _count: { _all: true } }),
        ])
      : [[], []];
    const couponById = new Map(coupons.map((c) => [c.id, c]));
    const redeemedById = new Map(redeemed.map((g) => [g.couponId, g._count._all]));
    const claimPoint = await this.claimPointOf(this.prisma);
    return rows.map((r) => {
      const c = r.couponId ? couponById.get(r.couponId) : undefined;
      // Cùng luật "đã dùng hết lượt" với getAvailableCoupons: perUserLimit <= 0 là không giới hạn nên không bao giờ coi là đã dùng.
      const used = c ? c.perUserLimit > 0 && (redeemedById.get(c.id) ?? 0) >= c.perUserLimit : false;
      return toGiftRedemptionDTO(r, { claimPoint, couponCode: c?.code ?? null, couponEndAt: c?.endAt ?? null, couponUsed: used });
    });
  }

  private async claimPointOf(db: Pick<PrismaService, 'wastePoint'>): Promise<RewardCatalogDTO['claimPoint']> {
    const wh = await db.wastePoint.findFirst({
      where: { kind: 'WAREHOUSE', status: 'ACTIVE' },
      select: { name: true, addressLine: true, communeName: true, provinceName: true, openingHours: true },
    });
    return wh ? { ...wh, openingHours: wh.openingHours as WasteOpeningHours } : null;
  }

  /**
   * Đổi Điểm Xanh lấy quà trong kho quà (waste_gifts): mã giảm giá (VOUCHER) hoặc quà vật lý nhận tại kho (SEED_PACK, GIFT).
   *
   * Thứ tự khoá trong tx (registry 4.12 mục 11): users FOR UPDATE → kiểm lặp (userId, Idempotency-Key) → lockedOrderPoints →
   * UPDATE tồn kho waste_gifts có điều kiện → updateMany điểm có guard → coupon → dòng đổi quà → sổ điểm; kiểm lặp trong tx
   * ngay sau khoá users (§8).
   *
   * RACE: bản WIP đọc số dư trong tx (READ COMMITTED, không khoá) rồi decrement vô điều kiện →
   * 5 request song song với 100 điểm cùng đọc 100, cùng trừ → số dư -400. Fix: GIÀNH điểm bằng 1 câu updateMany có guard
   * `pointsBalance >= giá` (atomic, cùng mẫu checkout.service.ts / game creditPoints) — count=0 là không đủ điểm, không ghi
   * gì thêm. Dòng đổi quà, coupon và sổ điểm chỉ tạo SAU khi đã giành được tồn kho và điểm, trong cùng transaction.
   *
   * CHỈ điểm không còn bị đảo được mới đổi được (lockedOrderPoints): đổi quà bằng điểm đơn vừa
   * giao rồi trả hàng là giữ quà miễn phí. Phần khoá tính TRONG tx rồi đưa thẳng vào guard
   * (`pointsBalance >= giá + khoá`). Khoá dòng user (FOR UPDATE) TRƯỚC khi tính: creditOrderPoints/
   * reverseOrderPoints đều ghi dòng ledger + cập nhật số dư của CHÍNH dòng user này, nên sau khoá,
   * phần khoá và số dư được đọc nhất quán (không lọt điểm của đơn vừa giao commit chen giữa 2 câu).
   */
  async redeemReward(userId: string, rewardId: string, idempotencyKey: string): Promise<RedeemRewardResultDTO> {
    const gift = await this.prisma.wasteGift.findUnique({ where: { id: rewardId } });
    if (!gift) {
      throw new NotFoundException(`Phần thưởng "${rewardId}" không tồn tại.`);
    }
    if (gift.kind === 'TREE') {
      throw new BadRequestException('Quà góp quỹ trồng cây đổi bằng nút Góp cây ở Vườn Xanh.');
    }
    const physical = gift.kind === 'SEED_PACK' || gift.kind === 'GIFT';
    if (physical) {
      // Đổi điểm đã tích từ đơn (không phải quà khuyến mãi): tài khoản Email chưa có SĐT vẫn đổi được như trước PO A3.
      const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true, zaloId: true } });
      if (!isSignedInUser(u)) throw new ForbiddenException(REAL_USER_REQUIRED_MSG);
    }

    // NGOÀI tx: xem lockedOrderPoints (lần trượt cache cấu hình trong tx xin kết nối pool thứ hai khi đang khoá dòng user).
    const windowDays = await this.returnWindowDays();
    const claimDays = Number(await this.config.get<number>('waste.gift_claim_days', 60));
    const claimPoint = physical ? await this.claimPointOf(this.prisma) : null;

    const paused = gift.kind === 'VOUCHER' && (await orderingPaused(this.config));

    try {
      return await this.runRedeem(userId, gift, idempotencyKey, windowDays, claimDays, claimPoint, paused);
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const target = String((e as { meta?: { target?: unknown } }).meta?.target ?? '');
      if (target.includes('idempotencyKey')) {
        const row = await this.prisma.wasteGiftRedemption.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey } } });
        if (!row) throw e;
        return this.replayOrConflict(this.prisma, row, gift.id);
      }
      if (target.includes('code')) {
        return this.runRedeem(userId, gift, idempotencyKey, windowDays, claimDays, claimPoint, paused);
      }
      throw e;
    }
  }

  private async runRedeem(
    userId: string,
    gift: WasteGift,
    idempotencyKey: string,
    windowDays: number,
    claimDays: number,
    claimPoint: RewardCatalogDTO['claimPoint'],
    paused: boolean,
  ): Promise<RedeemRewardResultDTO> {
    const isVoucher = gift.kind === 'VOUCHER';
    const physical = gift.kind === 'SEED_PACK' || gift.kind === 'GIFT';
    return this.prisma.$transaction(async (tx) => {
      const lockedUsers = await tx.$queryRaw<{ id: string; phoneVerifiedAt?: Date | null }[]>`SELECT "id", "phoneVerifiedAt" FROM "users" WHERE "id" = ${userId} FOR UPDATE`;
      const prior = await tx.wasteGiftRedemption.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey } } });
      if (prior) return this.replayOrConflict(tx, prior, gift.id);

      // Sau phần phát lại (mã đã đổi vẫn lấy lại được) và trước mọi lần ghi.
      if (paused) {
        throw new ConflictException({ statusCode: 409, error: 'Conflict', code: 'ORDERING_PAUSED', message: ORDERING_PAUSED_MESSAGE });
      }

      if (physical && lockedUsers[0]?.phoneVerifiedAt == null) {
        throw new ForbiddenException({
          statusCode: 403,
          error: 'Forbidden',
          code: 'PHONE_NOT_VERIFIED',
          message: 'Xác minh số điện thoại qua Zalo để đổi quà hiện vật.',
        });
      }

      const now = new Date();
      const lock = await this.lockedOrderPoints(userId, now, tx, windowDays);

      const stock = await tx.$executeRaw`UPDATE "waste_gifts" SET "stock" = CASE WHEN "stock" IS NULL THEN NULL ELSE "stock" - 1 END WHERE "id" = ${gift.id} AND "status" = 'ACTIVE' AND ("stock" IS NULL OR "stock" >= 1)`;
      if (stock !== 1) throw new BadRequestException('Quà này đã hết hoặc đã ngừng đổi');

      const dec = await tx.user.updateMany({
        where: { id: userId, pointsBalance: { gte: gift.pointsCost + lock.locked } },
        data: { pointsBalance: { decrement: gift.pointsCost } },
      });
      if (dec.count === 0) {
        // Đọc dưới khoá dòng user ở đầu tx: số dư và lô điểm sàn cùng một thời điểm.
        const cur = await tx.user.findUnique({ where: { id: userId }, select: { pointsBalance: true, pointsMarketplaceBalance: true } });
        const balance = cur?.pointsBalance ?? 0;
        if (lock.locked > 0 && balance >= gift.pointsCost) {
          const usable = Math.max(0, balance - lock.locked);
          throw new BadRequestException(
            `Bạn cần ${formatPoints(gift.pointsCost)} Điểm Xanh dùng được để đổi ưu đãi này — hiện dùng được ${formatPoints(usable)}/${formatPoints(balance)} điểm: ${this.lockedPointsMessage(lock)}.`,
          );
        }
        throw new BadRequestException(
          withMarketplaceNote(
            `Bạn cần ${formatPoints(gift.pointsCost)} Điểm Xanh để đổi ưu đãi này (hiện có ${formatPoints(balance)} điểm).`,
            cur?.pointsMarketplaceBalance,
          ),
        );
      }

      let coupon: Awaited<ReturnType<typeof tx.coupon.create>> | null = null;
      if (isVoucher) {
        const v = voucherSpecOf(gift);
        const endAt = endOfVnDayAfterDays(now, v.validDays);
        coupon = await tx.coupon.create({
          data: {
            code: rewardCouponCode(gift),
            type: v.type,
            value: v.value,
            minOrder: v.minOrder,
            maxDiscount: v.maxDiscount,
            startAt: now,
            endAt,
            usageLimit: 1,
            perUserLimit: 1,
            scope: 'USER_GROUP',
            scopeMeta: { userId },
          },
        });
      }

      let code: string | null = null;
      if (!isVoucher) {
        code = generateWasteCode('QG');
        for (let tries = 1; tries < 5 && (await tx.wasteGiftRedemption.findUnique({ where: { code } })); tries++) {
          code = generateWasteCode('QG');
        }
      }

      const redemption = await tx.wasteGiftRedemption.create({
        data: {
          userId,
          giftId: gift.id,
          giftKind: gift.kind,
          giftName: gift.name,
          pointsCost: gift.pointsCost,
          status: isVoucher ? 'FULFILLED' : 'READY',
          code,
          couponId: coupon?.id ?? null,
          idempotencyKey,
          claimExpiresAt: isVoucher ? null : new Date(now.getTime() + claimDays * DAY_MS),
          fulfilledAt: isVoucher ? now : null,
        },
      });

      await tx.pointsTransaction.create({
        data: {
          userId,
          delta: -gift.pointsCost,
          reason: coupon ? `LOYALTY_REDEEM_VOUCHER:${gift.id}` : `GIFT_REDEEM:${gift.id}`,
          refType: coupon ? 'REWARD' : 'GIFT',
          refId: coupon ? coupon.id : redemption.id,
        },
      });

      // Đọc lại số dư THẬT sau khi trừ (request khác có thể vừa cộng/trừ song song).
      const after = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { pointsBalance: true } });

      return {
        success: true,
        message: `Đổi thành công ${gift.name}!`,
        pointsSpent: gift.pointsCost,
        remainingPoints: after.pointsBalance,
        redemption: toGiftRedemptionDTO(redemption, { claimPoint, couponCode: coupon?.code ?? null, couponEndAt: coupon?.endAt ?? null }),
        coupon: coupon
          ? {
              code: coupon.code,
              type: coupon.type,
              value: coupon.value,
              minOrder: coupon.minOrder,
              maxDiscount: coupon.maxDiscount,
              endAt: coupon.endAt.toISOString(),
            }
          : null,
      };
    });
  }

  private replayOrConflict(db: RedeemReplayDb, row: WasteGiftRedemption, giftId: string): Promise<RedeemRewardResultDTO> {
    if (row.giftId !== giftId) {
      throw new ConflictException('Idempotency-Key này đã dùng cho một lượt đổi quà khác, hãy tạo khoá khác.');
    }
    return this.replayResult(db, row);
  }

  private async replayResult(db: RedeemReplayDb, row: WasteGiftRedemption): Promise<RedeemRewardResultDTO> {
    const cur = await db.user.findUniqueOrThrow({ where: { id: row.userId }, select: { pointsBalance: true } });
    const coupon = row.couponId ? await db.coupon.findUnique({ where: { id: row.couponId } }) : null;
    const claimPoint = row.status === 'READY' ? await this.claimPointOf(db) : null;
    return {
      success: true,
      message: `Đổi thành công ${row.giftName}!`,
      pointsSpent: row.pointsCost,
      remainingPoints: cur.pointsBalance,
      redemption: toGiftRedemptionDTO(row, { claimPoint, couponCode: coupon?.code ?? null, couponEndAt: coupon?.endAt ?? null }),
      coupon: coupon
        ? {
            code: coupon.code,
            type: coupon.type,
            value: coupon.value,
            minOrder: coupon.minOrder,
            maxDiscount: coupon.maxDiscount,
            endAt: coupon.endAt.toISOString(),
          }
        : null,
    };
  }

  // ───────────────────────── Điểm danh hằng ngày ─────────────────────────

  /**
   * Hạn dùng cho điểm Xanh thường mới cộng (lô STANDARD): `from` + loyalty.point_expire_months tháng (cấu hình
   * hỏng → 12). Nguồn tính hạn duy nhất của điểm danh, POS, điểm hoàn khi huỷ đơn, thưởng vòng quay/nhiệm vụ
   * và điểm đánh giá. Đọc cấu hình bằng kết nối pool riêng nên caller gọi NGOÀI transaction của mình.
   */
  async pointsExpiresAt(from: Date): Promise<Date> {
    return pointsExpiryFrom(from, await this.config.get<number>('loyalty.point_expire_months', DEFAULT_POINT_EXPIRE_MONTHS));
  }

  private async pointExpireMonths(): Promise<number> {
    return normalizePointExpireMonths(await this.config.get<number>('loyalty.point_expire_months', DEFAULT_POINT_EXPIRE_MONTHS));
  }

  /** Số dương từ SystemConfig; sai kiểu/≤0 (admin gõ nhầm) → mặc định an toàn + cảnh báo. */
  private async positiveConfig(key: string, fallback: number): Promise<number> {
    const v = await this.config.get<number>(key, fallback);
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      this.logger.warn(`SystemConfig ${key}=${JSON.stringify(v)} không hợp lệ → dùng mặc định ${fallback}`);
      return fallback;
    }
    return v;
  }

  /** Phân số 0..1 từ SystemConfig (0 hợp lệ = tắt); sai kiểu/ngoài khoảng → mặc định + cảnh báo. */
  private async fractionConfig(key: string, fallback: number): Promise<number> {
    const v = await this.config.get<number>(key, fallback);
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
      this.logger.warn(`SystemConfig ${key}=${JSON.stringify(v)} không hợp lệ → dùng mặc định ${fallback}`);
      return fallback;
    }
    return v;
  }

  /**
   * Bảng điểm 7 ngày (SystemConfig `loyalty.checkin_points`, mặc định DEFAULT_CHECKIN_POINTS).
   * Chỉ nhận đúng 7 số nguyên 0..CHECKIN_MAX_POINTS_PER_DAY — gõ nhầm "1000000" không biến nút
   * điểm danh thành máy in tiền; sai định dạng thì quay về bảng mặc định.
   */
  private async getCheckInPointsTable(): Promise<number[]> {
    const raw = await this.config.get<unknown>('loyalty.checkin_points', DEFAULT_CHECKIN_POINTS);
    const valid =
      Array.isArray(raw) &&
      raw.length === 7 &&
      raw.every((v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= CHECKIN_MAX_POINTS_PER_DAY);
    if (!valid) {
      this.logger.warn(`SystemConfig loyalty.checkin_points=${JSON.stringify(raw)} không hợp lệ → dùng mặc định`);
      return [...DEFAULT_CHECKIN_POINTS];
    }
    return raw as number[];
  }

  /**
   * Ngày 1..7 của Điểm Xanh = ngày của chuỗi điểm danh chung (hồ sơ Vườn: lastCheckInAt/streakDays/streakFreezes). Dùng chung
   * cho status và dailyCheckIn để ô "hôm nay" luôn đúng là ô sẽ được trả thưởng, dù Điểm Xanh hay giọt nước bấm trước.
   */
  private async sharedStreak(userId: string, now: Date) {
    const profile = await this.prisma.gameProfile.findUnique({
      where: { userId },
      select: { lastCheckInAt: true, streakDays: true, streakFreezes: true },
    });
    const proj = projectCheckIn(profile, vnDateKey(now));
    return { ...proj, cycleDay: streakCycleDay(proj.streakDays) };
  }

  private todayCheckIn(userId: string, today: string) {
    return this.prisma.loyaltyCheckIn.findFirst({ where: { userId, dayKey: today } });
  }

  /** Trạng thái điểm danh chuỗi 7 ngày (chỉ ĐỌC). `streakDay` = ngày 1..7 của chuỗi chung. */
  async getDailyCheckInStatus(userId: string, now: Date = new Date()) {
    const today = vnDateKey(now);
    const [table, doneRow, streak, owner] = await Promise.all([
      this.getCheckInPointsTable(),
      this.todayCheckIn(userId, today),
      this.sharedStreak(userId, now),
      this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true, phoneVerifiedAt: true, zaloId: true, isBlocked: true } }),
    ]);
    const pointsBlocked = pointsBlockedFor(owner);
    const checkedInToday = !!doneRow;
    const day7WheelSpins = await this.day7WheelSpinsFor(table, pointsBlocked, owner, now);
    // Điểm danh Điểm Xanh hôm nay đã xong nhưng nước chưa: ngày hôm nay vẫn là ngày của chuỗi nước kế tiếp.
    const currentCycleDay = streak.cycleDay;

    return {
      checkedInToday,
      streakDays: streak.aliveStreak,
      currentCycleDay,
      streakDay: currentCycleDay,
      /** Điểm của ô hôm nay: đã nhận (nếu đã điểm danh) hoặc sẽ nhận khi bấm. Khách vãng lai không nhận điểm nên luôn 0. */
      todayPoints: pointsBlocked ? 0 : checkInDayPoints(table, currentCycleDay),
      ...(pointsBlocked ? { pointsBlocked } : {}),
      rewards: table.map((_, idx) => ({
        day: idx + 1,
        points: checkInDayPoints(table, idx + 1),
        claimed: checkedInToday ? idx + 1 <= currentCycleDay : idx + 1 < currentCycleDay,
        isToday: idx + 1 === currentCycleDay,
      })),
      day7WheelSpins,
    };
  }

  /**
   * Lượt quay mà Ngày 7 sẽ cộng nếu điểm danh lúc này: cùng điều kiện `giveSpin` của dailyCheckIn, cộng thêm phải có sự kiện đang mở
   * (grantCheckInDay7Spins không cộng gì khi không có). Màn hình chỉ hứa lượt quay khi số này > 0.
   */
  private async day7WheelSpinsFor(
    table: readonly number[],
    pointsBlocked: 'GUEST' | undefined,
    owner: { phone: string | null; isBlocked: boolean } | null,
    now: Date,
  ): Promise<number> {
    if (pointsBlocked || (table[6] ?? 0) <= 0 || !owner?.phone || owner.isBlocked) return 0;
    if ((await this.config.get<unknown>(EVENT_WHEEL_ENABLED_KEY, false)) !== true) return 0;
    const open = await this.prisma.seasonalEvent.count({ where: { isActive: true, startsAt: { lte: now }, endsAt: { gt: now } } });
    return open > 0 ? CHECKIN_DAY7_GIFT.wheelSpins : 0;
  }

  /**
   * Điểm danh nhận Điểm Xanh — tối đa 1 lần/user/ngày giờ VN.
   *
   * Ngày thưởng đọc từ chuỗi chung của hồ sơ Vườn (sharedStreak), còn chốt chặn trùng ngày nằm ở bảng RIÊNG
   * loyalty_check_ins (xem doc model LoyaltyCheckIn); chuỗi chỉ được cập nhật khi giọt nước điểm danh. Thứ tự trong transaction là chốt chặn race: INSERT dòng điểm danh
   * (unique userId+dayKey) TRƯỚC, rồi mới ghi ledger + cộng số dư. 10 request song song → 1 cái
   * insert được, 9 cái ăn P2002 và bị rollback trước khi cộng điểm. Dòng ledger còn có partial
   * unique (userId, refId=dayKey) WHERE refType='CHECKIN' làm lớp phòng thủ thứ hai.
   *
   * Điểm điểm danh có hạn (loyalty.point_expire_months) và KHÔNG tính vào xét hạng.
   *
   * Khách vãng lai (chưa là user thật) vẫn điểm danh và giữ chuỗi nhưng dòng điểm danh ghi 0 điểm, không có dòng ledger:
   * deviceId mới tạo được vô hạn tài khoản guest, điểm danh được điểm rồi gộp vào tài khoản thật sẽ thành máy in điểm.
   * Điểm của những ngày đã điểm danh khi còn là khách không được cộng bù sau khi đăng nhập Zalo.
   */
  async dailyCheckIn(userId: string, now: Date = new Date()) {
    const today = vnDateKey(now);
    if (await this.todayCheckIn(userId, today)) {
      throw new BadRequestException(CHECKIN_ALREADY_MESSAGE);
    }

    const streak = await this.sharedStreak(userId, now);
    const { cycleDay, streakDays } = streak;
    const table = await this.getCheckInPointsTable();
    const owner = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true, phoneVerifiedAt: true, zaloId: true, isBlocked: true } });
    const pointsBlocked = pointsBlockedFor(owner);
    const points = pointsBlocked ? 0 : checkInDayPoints(table, cycleDay);
    const expiresAt = await this.pointsExpiresAt(now);
    // Lượt quay Ngày 7: chỉ khi ô Ngày 7 còn trả điểm, Vòng quay đang bật và khách quay được (cùng điều kiện có SĐT, không bị khoá
    // với EventWheelService.participant); thiếu điều kiện nào thì không hứa lượt.
    const giveSpin =
      cycleDay === 7 &&
      !pointsBlocked &&
      (table[6] ?? 0) > 0 &&
      !!owner?.phone &&
      !owner.isBlocked &&
      (await this.config.get<unknown>(EVENT_WHEEL_ENABLED_KEY, false)) === true;

    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.loyaltyCheckIn.create({ data: { userId, dayKey: today, cycleDay, streakDays, points } });

        let totalPoints: number;
        if (points > 0) {
          await tx.pointsTransaction.create({
            data: {
              userId,
              delta: points,
              reason: `DAILY_CHECKIN:DAY_${cycleDay}`,
              refType: 'CHECKIN',
              refId: today,
              expiresAt,
            },
          });
          const u = await tx.user.update({
            where: { id: userId },
            data: { pointsBalance: { increment: points } },
            select: { pointsBalance: true },
          });
          totalPoints = u.pointsBalance;
        } else {
          const u = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { pointsBalance: true } });
          totalPoints = u.pointsBalance;
        }

        const wheelSpins = giveSpin ? await grantCheckInDay7Spins(tx, userId, today, now) : 0;

        // Task 9: điểm danh xong → engagement_action, atomic CÙNG tx (analytics optional — xem
        // ghi chú constructor).
        await this.analytics?.record(tx, {
          eventName: 'engagement_action',
          userId,
          platform: 'miniapp',
          props: { action: 'loyalty_checkin', cycleDay, streakDays, pointsEarned: points },
        });

        return {
          success: true,
          cycleDay,
          streakDays,
          pointsEarned: points,
          totalPoints,
          ...(wheelSpins > 0 ? { wheelSpins } : {}),
          message: checkInMessage(cycleDay, points, wheelSpins),
          ...(pointsBlocked ? { pointsBlocked } : {}),
        };
      });
    } catch (err) {
      // P2002 = request song song khác đã điểm danh hôm nay (unique loyalty_check_ins hoặc
      // partial unique CHECKIN trên ledger) — transaction này đã rollback, không cộng gì.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BadRequestException(CHECKIN_ALREADY_MESSAGE);
      }
      throw err;
    }
  }

  // ───────────────────────── Thẻ thành viên & POS ─────────────────────────

  /**
   * Thông tin Thẻ thành viên số (Digital Member Card).
   *
   * memberCode = "TUBU" + referralCode — referralCode là mã DUY NHẤT (unique), sinh ngẫu nhiên,
   * có sẵn cho mọi user, nên tra ngược CHÍNH XÁC được về đúng 1 người. Bản WIP dùng 6 số cuối
   * SĐT (trùng nhau giữa khách) + mã vạch "893…" giả mà endpoint quét không hề nhận; QR payload
   * chứa SĐT đầy đủ + userId. Giờ: FE vẽ QR của đúng chuỗi memberCode, endpoint quét nhận đúng
   * chuỗi đó — một payload chuẩn duy nhất.
   */
  async getMemberCard(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { tier: true },
    });
    const posCreditEnabled = (await this.config.get<boolean>('loyalty.pos_credit_enabled', false)) === true;

    return {
      memberCode: memberCodeOf(user.referralCode),
      name: user.fullName ?? 'Thành viên Tubu',
      phone: maskPhoneOrNull(user.phone),
      tierName: user.tier?.name ?? 'Mầm Xanh',
      tierMultiplier: user.tier ? Number(user.tier.pointMultiplier) : 1,
      pointsBalance: user.pointsBalance,
      /** false → FE KHÔNG hứa "tích điểm tại quầy" (tính năng đang tắt ở backend). */
      posCreditEnabled,
    };
  }

  /**
   * Tra CHÍNH XÁC thành viên từ chuỗi quét/gõ tại quầy: "TUBU"+mã, mã giới thiệu trần, hoặc SĐT
   * đầy đủ (84…/+84… chuẩn hoá về 0…). KHÔNG endsWith, KHÔNG theo id. Chuỗi rỗng/quá ngắn bị từ
   * chối trước khi chạm DB; khớp > 1 người → 409 (không chọn bừa người nhận điểm).
   */
  private async resolveMember(raw: string) {
    const { phone, codes } = parseMemberCode(raw);
    const or: Prisma.UserWhereInput[] = [];
    if (phone) or.push({ phone, phoneVerifiedAt: { not: null } });
    if (codes.length > 0) or.push({ referralCode: { in: codes } });

    const rows = await this.prisma.user.findMany({ where: { OR: or }, take: 4, include: { tier: true } });
    // Dòng đã gộp (phiên khách, tài khoản Email admin gộp vào tài khoản Zalo) giữ mã giới thiệu cũ in trên thẻ: điểm tại quầy
    // phải về tài khoản đang dùng, và mã cũ + SĐT mới của cùng một người không phải hai thành viên.
    const members = new Map<string, (typeof rows)[number]>();
    for (const u of rows) {
      if (!u.mergedIntoId) {
        members.set(u.id, u);
        continue;
      }
      const rootId = await resolveMergedUserId(this.prisma, u.id);
      const root = rootId ? await this.prisma.user.findUnique({ where: { id: rootId }, include: { tier: true } }) : null;
      if (root && !root.mergedIntoId) members.set(root.id, root);
    }
    const found = [...members.values()];
    if (found.length === 0) {
      throw new NotFoundException('Không tìm thấy thành viên với mã này.');
    }
    if (found.length > 1) {
      throw new ConflictException(
        'Mã này khớp nhiều hơn 1 thành viên — hãy quét mã QR trên thẻ hoặc nhập SĐT đầy đủ của khách.',
      );
    }
    return found[0]!;
  }

  private memberSummary(
    member: {
      id: string;
      referralCode: string;
      fullName: string | null;
      phone: string | null;
      pointsBalance: number;
      pointsConvertedBalance?: number;
      pointsMarketplaceBalance?: number;
      tier?: { name: string } | null;
    },
    pointsBalance = member.pointsBalance,
  ) {
    const pointsConvertedBalance = member.pointsConvertedBalance ?? 0;
    const pointsMarketplaceBalance = member.pointsMarketplaceBalance ?? 0;
    return {
      id: member.id,
      memberCode: memberCodeOf(member.referralCode),
      name: member.fullName ?? 'Thành viên Tubu',
      phone: maskPhoneOrNull(member.phone),
      tier: member.tier?.name ?? 'Mầm Xanh',
      pointsBalance,
      pointsConvertedBalance,
      pointsMarketplaceBalance,
      pointsTotal: pointsBalance + pointsConvertedBalance + pointsMarketplaceBalance,
    };
  }

  /** Nhân viên / Quầy tra cứu thành viên (CHỈ tra cứu — cộng điểm đi creditPosPoints). */
  async lookupMemberByStaff(staffUserId: string, memberCode: string) {
    await assertActiveStaff(this.prisma, staffUserId, 'Chỉ nhân viên hoặc quản trị viên mới có quyền quét thẻ thành viên.');
    const member = await this.resolveMember(memberCode);
    return { member: this.memberSummary(member) };
  }

  /**
   * Nhân viên tích điểm cho hoá đơn tại quầy (POS).
   *
   * Bản WIP: không trần, không idempotency, không ghi ai cộng, nhân viên tự cộng cho mình được,
   * tỷ lệ hard-code 10.000đ. Giờ:
   *  - Mặc định TẮT (`loyalty.pos_credit_enabled`=false) cho tới khi có màn thu ngân + nghiệp vụ duyệt.
   *  - Role STAFF/ADMIN theo DB, không bị khoá; KHÔNG tự tích cho chính mình.
   *  - receiptId = khoá idempotency (unique pos_point_credits.receiptId): gửi lại cùng hoá đơn →
   *    trả kết quả cũ; cùng mã mà khác thành viên/số tiền → 409.
   *  - Trần: mỗi hoá đơn `loyalty.pos_max_order_total`; mỗi ngày theo nhân viên
   *    `loyalty.pos_staff_daily_points_cap` và theo thành viên `loyalty.pos_member_daily_points_cap`.
   *    Cộng dồn + ghi chạy dưới pg_advisory_xact_lock để 2 hoá đơn song song không cùng đọc tổng cũ.
   *  - Tỷ lệ theo loyalty.earn_pct × hệ số hạng (như đơn online); điểm có hạn
   *    loyalty.point_expire_months; KHÔNG tính vào xét hạng (xem tierPointsWhere).
   *  - Sổ audit: pos_point_credits (staffUserId, memberId, receiptId, orderTotal, points, note).
   */
  async creditPosPoints(
    staffUserId: string,
    dto: { memberCode: string; orderTotal: number; receiptId: string; note?: string },
  ) {
    const staff = await assertActiveStaff(this.prisma, staffUserId, 'Chỉ nhân viên hoặc quản trị viên mới có quyền quét thẻ thành viên.');
    const enabled = (await this.config.get<boolean>('loyalty.pos_credit_enabled', false)) === true;
    if (!enabled) {
      throw new ForbiddenException('Tính năng tích điểm tại quầy (POS) đang tắt. Liên hệ quản trị viên.');
    }

    const receiptId = (dto.receiptId ?? '').trim();
    if (!receiptId) throw new BadRequestException('Thiếu mã hoá đơn POS.');
    // Chốt lại ở service (không chỉ dựa DTO) vì service có thể được gọi trực tiếp.
    if (!Number.isInteger(dto.orderTotal) || dto.orderTotal < 1000 || dto.orderTotal > POS_ORDER_TOTAL_HARD_MAX) {
      throw new BadRequestException('Tổng tiền hoá đơn không hợp lệ.');
    }

    const member = await this.resolveMember(dto.memberCode);
    if (member.id === staff.id) {
      throw new ForbiddenException('Nhân viên không được tự tích điểm cho chính mình.');
    }
    if (member.isBlocked) {
      throw new BadRequestException('Tài khoản thành viên đang bị khoá, không thể tích điểm.');
    }

    const [maxOrderTotal, staffCap, memberCap, earnPct] = await Promise.all([
      this.positiveConfig('loyalty.pos_max_order_total', POS_DEFAULTS.maxOrderTotal),
      this.positiveConfig('loyalty.pos_staff_daily_points_cap', POS_DEFAULTS.staffDailyPoints),
      this.positiveConfig('loyalty.pos_member_daily_points_cap', POS_DEFAULTS.memberDailyPoints),
      this.positiveConfig(EARN_PCT_KEY, DEFAULT_EARN_PCT),
    ]);
    if (dto.orderTotal > maxOrderTotal) {
      throw new BadRequestException(
        `Hoá đơn vượt trần ${maxOrderTotal.toLocaleString('vi-VN')}đ cho mỗi lần tích điểm tại quầy — liên hệ quản trị viên.`,
      );
    }

    const multiplier = member.tier ? Number(member.tier.pointMultiplier) : 1;
    const points = pointsForGoods(dto.orderTotal, earnPct, multiplier);
    if (!(points > 0)) {
      throw new BadRequestException('Hoá đơn chưa đủ giá trị để tích điểm.');
    }

    const now = new Date();
    const dayKey = vnDateKey(now);
    const expiresAt = await this.pointsExpiresAt(now);
    const note = dto.note?.trim() || null;

    type Outcome = { replay: PosPointCredit } | { credit: PosPointCredit; balance: number };
    let outcome: Outcome;
    try {
      outcome = await this.prisma.$transaction(async (tx): Promise<Outcome> => {
        // Tuần tự hoá MỌI lần tích POS (khối lượng thấp): "cộng dồn hôm nay rồi mới ghi" chỉ đúng
        // khi không có request nào khác chen giữa. Postgres tự nhả khoá khi transaction kết thúc.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('loyalty.pos_credit'))`;

        const existing = await tx.posPointCredit.findUnique({ where: { receiptId } });
        if (existing) return { replay: existing };

        const staffAgg = await tx.posPointCredit.aggregate({
          where: { staffUserId: staff.id, dayKey },
          _sum: { points: true },
        });
        const staffToday = staffAgg._sum.points ?? 0;
        if (staffToday + points > staffCap) {
          throw new BadRequestException(
            `Vượt trần tích điểm tại quầy trong ngày của nhân viên (đã ${formatPoints(staffToday)}/${formatPoints(staffCap)} điểm). Liên hệ quản trị viên.`,
          );
        }
        const memberAgg = await tx.posPointCredit.aggregate({
          where: { memberId: member.id, dayKey },
          _sum: { points: true },
        });
        const memberToday = memberAgg._sum.points ?? 0;
        if (memberToday + points > memberCap) {
          throw new BadRequestException(
            `Thành viên đã được tích ${formatPoints(memberToday)}/${formatPoints(memberCap)} điểm tại quầy hôm nay — vượt trần ngày. Liên hệ quản trị viên.`,
          );
        }

        const credit = await tx.posPointCredit.create({
          data: {
            receiptId,
            memberId: member.id,
            staffUserId: staff.id,
            orderTotal: dto.orderTotal,
            points,
            multiplier,
            note,
            dayKey,
          },
        });
        await tx.pointsTransaction.create({
          data: {
            userId: member.id,
            delta: points,
            reason: `POS_OFFLINE_ORDER:${receiptId}`,
            refType: 'POS',
            refId: credit.id,
            expiresAt,
          },
        });
        const u = await tx.user.update({
          where: { id: member.id },
          data: { pointsBalance: { increment: points } },
          select: { pointsBalance: true },
        });
        return { credit, balance: u.pointsBalance };
      });
    } catch (err) {
      // Lưới an toàn nếu khoá advisory không có tác dụng (vd pgbouncer transaction pooling):
      // unique receiptId vẫn chặn cộng đôi — request thua đọc lại bản ghi của request thắng.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.posPointCredit.findUnique({ where: { receiptId } });
        if (!existing) throw err;
        outcome = { replay: existing };
      } else {
        throw err;
      }
    }

    if ('replay' in outcome) {
      const prev = outcome.replay;
      if (prev.memberId !== member.id || prev.orderTotal !== dto.orderTotal) {
        throw new ConflictException(
          `Hoá đơn ${receiptId} đã được tích điểm trước đó cho thành viên/số tiền khác.`,
        );
      }
      const cur = await this.prisma.user.findUniqueOrThrow({
        where: { id: member.id },
        select: { pointsBalance: true },
      });
      return this.posResult(member, cur.pointsBalance, prev, true);
    }

    this.logger.log(
      `POS credit receipt=${receiptId} staff=${staff.id} member=${member.id} total=${dto.orderTotal} points=${points}`,
    );
    return this.posResult(member, outcome.balance, outcome.credit, false);
  }

  /**
   * Sổ audit tích điểm tại quầy cho admin: ai cộng, cho ai, hoá đơn nào, bao nhiêu. Mới nhất trước,
   * tối đa POS_AUDIT_PAGE dòng; SĐT luôn che. Lọc theo ngày VN / nhân viên / thành viên.
   */
  async listPosCredits(q: { day?: string; staffUserId?: string; memberId?: string }) {
    const where: Prisma.PosPointCreditWhereInput = {};
    if (q.day) where.dayKey = q.day;
    if (q.staffUserId) where.staffUserId = q.staffUserId;
    if (q.memberId) where.memberId = q.memberId;
    const rows = await this.prisma.posPointCredit.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: POS_AUDIT_PAGE,
      include: {
        staff: { select: { id: true, fullName: true, phone: true } },
        member: { select: { id: true, fullName: true, phone: true, referralCode: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      receiptId: r.receiptId,
      orderTotal: r.orderTotal,
      points: r.points,
      multiplier: Number(r.multiplier),
      note: r.note,
      dayKey: r.dayKey,
      createdAt: r.createdAt,
      staff: { id: r.staff.id, name: r.staff.fullName, phone: maskPhoneOrNull(r.staff.phone) },
      member: {
        id: r.member.id,
        name: r.member.fullName,
        phone: maskPhoneOrNull(r.member.phone),
        memberCode: memberCodeOf(r.member.referralCode),
      },
    }));
  }

  private posResult(
    member: Parameters<LoyaltyService['memberSummary']>[0],
    pointsBalance: number,
    credit: PosPointCredit,
    replayed: boolean,
  ) {
    return {
      replayed,
      member: this.memberSummary(member, pointsBalance),
      posTransaction: {
        receiptId: credit.receiptId,
        orderTotal: credit.orderTotal,
        pointsEarned: credit.points,
        creditedAt: credit.createdAt,
      },
    };
  }
}

// ───────────────────────── Hằng số & helper thuần ─────────────────────────

/** Tổng phần đã hoàn của các lần trả một phần của một đơn (xem LoyaltyService.partialReturnsByOrder). */
interface PartialReturnSum {
  refunded: number;
  pointsReversed: number;
}

const DAY_MS = 864e5;

/** Phần của Prisma client mà kết quả phát lại của redeemReward đọc: this.prisma hoặc tx của caller. */
type RedeemReplayDb = Pick<Prisma.TransactionClient, 'user' | 'coupon' | 'wastePoint'>;

function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: unknown })?.code === 'P2002';
}

/**
 * Postgres nhận tối đa 32.767 tham số bind mỗi câu, và Prisma không tự tách khi `where` có bộ lọc phủ định (vd paymentMethod
 * not XU): khách có hàng chục nghìn đơn thì danh sách id phải đi theo từng phần.
 */
const IN_CHUNK = 10_000;
function inChunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += IN_CHUNK) out.push(items.slice(i, i + IN_CHUNK));
  return out;
}

/**
 * Bảng điểm danh 7 ngày MẶC ĐỊNH (ghi đè bằng SystemConfig `loyalty.checkin_points`).
 * Tổng 8.000 điểm/tuần ≈ 8.000đ/tuần (≈ 34.000đ/tháng) ở loyalty.vnd_per_point_redeem = 1đ —
 * tương đương điểm của 400.000đ mua hàng/tuần ở mức tích 2%. Bản WIP trả 10/15/20/25/30/40/50 nghìn = 190.000 điểm/tuần
 * ≈ 190.000đ/tuần (~9,9 triệu/năm) chỉ để bấm nút, gấp nhiều lần điểm từ mua hàng thật.
 * Điểm chỉ tiêu được khi mua (tối đa loyalty.max_redeem_pct giá trị đơn, voucher có minOrder).
 */
export const DEFAULT_CHECKIN_POINTS: readonly number[] = Object.freeze([1000, 1000, 1000, 1000, 1000, 1000, 2000]);
/** Điểm của ngày `day` (1..7): ô Ngày 7 khác 0 thì cộng thêm quà Ngày 7, vẫn dưới trần cứng một ô. */
function checkInDayPoints(table: readonly number[], day: number): number {
  const base = table[day - 1] ?? 0;
  return day === 7 && base > 0 ? Math.min(base + CHECKIN_DAY7_GIFT.points, CHECKIN_MAX_POINTS_PER_DAY) : base;
}

function checkInMessage(cycleDay: number, points: number, wheelSpins: number): string {
  const gifts = [points > 0 ? `+${formatPoints(points)} Điểm Xanh` : '', wheelSpins > 0 ? `${wheelSpins} lượt quay Vòng quay sự kiện` : ''].filter(Boolean);
  return gifts.length > 0 ? `Điểm danh Ngày ${cycleDay} thành công! Nhận ${gifts.join(' và ')}.` : `Điểm danh Ngày ${cycleDay} thành công!`;
}

/** Trần cứng cho 1 ô điểm danh dù admin cấu hình gì. */
const CHECKIN_MAX_POINTS_PER_DAY = 100_000;
const CHECKIN_ALREADY_MESSAGE = 'Hôm nay bạn đã điểm danh nhận điểm rồi 🌿';

/**
 * Điểm xét hạng = WHITELIST (xem LoyaltyService.tierPoints): dòng cộng điểm đơn đã giao
 * (creditOrderPoints) trừ dòng đảo điểm của chính đơn đó (reverseOrderPoints).
 */
const TIER_DELIVERED_PREFIX = 'ORDER_DELIVERED:';
const TIER_REVERSED_PREFIX = 'ORDER_REVERSED:';
/** Điểm đơn chat/điện thoại (external-points, claim PHONE) tính vào xét hạng; refId của cả dòng cộng lẫn dòng đảo là id claim. */
const TIER_CHAT_PREFIX = 'PANCAKE_CHAT_ORDER:';
const TIER_CHAT_REVERSED_PREFIX = 'PANCAKE_CHAT_ORDER_REVERSED:';

/** Phần của Prisma client mà câu SQL đọc điểm đang khoá cần: this.prisma hoặc tx của caller. */
type LockedPointsDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

/** Điểm Xanh chưa đổi quà được (xem LoyaltyService.lockedOrderPoints). */
export interface LockedPoints {
  /** Tổng điểm khoá. */
  locked: number;
  /** Phần khoá thuộc đơn có yêu cầu đổi/trả chờ duyệt / đã huỷ-trả chờ trừ điểm (không có ngày mở). */
  lockedReturn: number;
  /** Mốc muộn nhất phần khoá theo cửa sổ đổi/trả được mở; null nếu không có phần đó. */
  lockedUntil: Date | null;
}

/** dd/mm/yyyy theo giờ Việt Nam (UTC+7). */
function vnDateLabel(d: Date): string {
  const v = new Date(d.getTime() + 7 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(v.getUTCDate())}/${pad(v.getUTCMonth() + 1)}/${v.getUTCFullYear()}`;
}

/** Trần mặc định cho tích điểm tại quầy (ghi đè bằng SystemConfig, xem creditPosPoints). */
const POS_DEFAULTS = {
  /** 5 triệu/hoá đơn → tối đa 100.000 điểm ×1 (200.000 điểm ở hạng ×2) ở mức tích 2%. */
  maxOrderTotal: 5_000_000,
  /** 3.000.000 điểm/nhân viên/ngày ≈ 150 triệu doanh thu quầy ở ×1. */
  staffDailyPoints: 3_000_000,
  /** 1.000.000 điểm/thành viên/ngày ≈ 50 triệu mua tại quầy ở ×1. */
  memberDailyPoints: 1_000_000,
};

/** Số dòng tối đa mỗi lần admin xem sổ audit POS. */
const POS_AUDIT_PAGE = 200;

const MEMBER_CODE_PREFIX = 'TUBU';
/** referralCode sinh 8 (hoặc 10) ký tự — mã ngắn hơn không thể là mã thật, từ chối trước khi chạm DB. */
const MIN_MEMBER_CODE_LEN = 8;

function memberCodeOf(referralCode: string): string {
  return `${MEMBER_CODE_PREFIX}${referralCode}`;
}

/**
 * Tách chuỗi quét/gõ thành các ứng viên khớp CHÍNH XÁC. Bỏ khoảng trắng/gạch/chấm, viết hoa.
 * Ứng viên mã: chính chuỗi đó và phần sau tiền tố "TUBU" — mỗi ứng viên phải ≥ MIN_MEMBER_CODE_LEN.
 * Không có ứng viên nào hợp lệ → 400 (bản WIP: "", "TUBU" → endsWith("") → khớp mọi user).
 */
export function parseMemberCode(raw: string): { phone: string | null; codes: string[] } {
  const s = (raw ?? '').toUpperCase().replace(/[\s.-]/g, '');
  const phone = parseVnPhoneStrict(s);
  const codes = new Set<string>();
  if (/^[A-Z0-9]+$/.test(s)) {
    if (s.length >= MIN_MEMBER_CODE_LEN) codes.add(s);
    if (s.startsWith(MEMBER_CODE_PREFIX)) {
      const rest = s.slice(MEMBER_CODE_PREFIX.length);
      if (rest.length >= MIN_MEMBER_CODE_LEN) codes.add(rest);
    }
  }
  if (!phone && codes.size === 0) {
    throw new BadRequestException(
      'Mã thành viên không hợp lệ hoặc quá ngắn — quét mã QR trên thẻ, hoặc nhập mã TUBU… / SĐT đầy đủ.',
    );
  }
  return { phone, codes: [...codes] };
}

export function voucherSpecOf(
  row: Pick<WasteGift, 'id' | 'voucherType' | 'voucherValue' | 'voucherMinOrder' | 'voucherMaxDiscount' | 'voucherValidDays'>,
): WasteVoucherSpec {
  if (row.voucherType === null || row.voucherValue === null || row.voucherValidDays === null) {
    throw new InternalServerErrorException(`Quà ${row.id} thiếu cấu hình mã giảm giá.`);
  }
  return {
    type: row.voucherType,
    value: row.voucherValue,
    minOrder: row.voucherMinOrder,
    maxDiscount: row.voucherMaxDiscount,
    validDays: row.voucherValidDays,
  };
}

export function toGiftRedemptionDTO(
  r: WasteGiftRedemption,
  extra: { claimPoint: RewardCatalogDTO['claimPoint']; couponCode: string | null; couponEndAt?: Date | null; couponUsed?: boolean; staffView?: boolean },
): GiftRedemptionDTO {
  const ready = r.status === 'READY';
  return {
    id: r.id,
    giftId: r.giftId,
    giftKind: r.giftKind,
    giftName: r.giftName,
    pointsCost: r.pointsCost,
    status: r.status,
    code: ready ? r.code : null,
    claimExpiresAt: r.claimExpiresAt?.toISOString() ?? null,
    claimPoint: ready ? extra.claimPoint : null,
    fulfilledAt: r.fulfilledAt?.toISOString() ?? null,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    cancelReason: extra.staffView ? r.cancelReason : customerGiftCancelReason(r),
    refundedPoints: r.refundedPoints,
    couponCode: extra.couponCode,
    couponEndAt: extra.couponEndAt?.toISOString() ?? null,
    couponUsed: extra.couponUsed ?? false,
    createdAt: r.createdAt.toISOString(),
  };
}

const COUPON_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Mã voucher đổi quà: REWARD-<LOẠI><GIÁ TRỊ>-<8 ký tự ngẫu nhiên crypto>. Bản WIP dùng 4 số
 * Math.random + 4 ký tự cuối userId → cùng user đổi nhiều lần dễ trùng (P2002 → 500).
 * 32^8 ≈ 10^12 tổ hợp: trùng gần như không thể; nếu có, unique coupons.code vẫn chặn (tx rollback, không mất điểm).
 */
function rewardCouponCode(reward: { voucherType: CouponType | null; voucherValue: number | null }): string {
  const bytes = randomBytes(8);
  let rand = '';
  for (const b of bytes) rand += COUPON_ALPHABET[b % COUPON_ALPHABET.length];
  const type = reward.voucherType ?? '';
  const value = reward.voucherValue ?? 0;
  const tag = type === 'AMOUNT' ? `${Math.floor(value / 1000)}K` : type === 'PERCENT' ? `${value}P` : 'SHIP';
  return `REWARD-${type.slice(0, 3)}${tag}-${rand}`;
}
