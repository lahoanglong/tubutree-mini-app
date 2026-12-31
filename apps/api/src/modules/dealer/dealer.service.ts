import { safeErrorStack, safeErrorText } from '../../common/prisma-log-safe';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { DealerRewardClaim, DealerRewardClaimStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { BANK_TRANSFER_PAUSED_DEALER_MESSAGE, bankTransferPaused } from '../checkout/bank-transfer-pause';
import { assertOrderingOpen } from '../checkout/ordering-pause';
import { NotificationsService } from '../notifications/notifications.service';
import { orderConfirmedData } from '../notifications/order-confirmed-data';
import { PancakeOrderService } from '../integrations/pancake/pancake-order.service';
import { ApplyDealerDto, DealerOrderDto } from './dto/dealer.dto';
import { lockVariationsInIdOrder, reserveAvailableVariationStock } from '../catalog/variation-stock';
import {
  assertVariationsSellable,
  isSellableVariation,
  productDiscontinuedError,
  SELLABLE_PANCAKE_VARIATION_WHERE,
} from '../cart/sellable';
import { generateUniqueOrderCode } from '../../common/order-code';
import { isSerializationFailure, LOCK_BUSY_MESSAGE } from '../../common/lock-busy';
import { notifyAdmins } from '../../common/notify-admins';
import { paginated, skipTake } from '../../common/pagination';
import { AnalyticsEventsService } from '../analytics/analytics-events.service';
import { resolveDealerRecipient } from './dealer-recipient';
import { assertInvoiceComplete } from './dealer-invoice.service';
import {
  DEALER_BLOCK_CREDIT_WHEN_OVERDUE_KEY,
  DEALER_BONUS_TOPUP_WINDOW_DAYS_DEFAULT,
  DEALER_BONUS_TOPUP_WINDOW_DAYS_KEY,
  DEALER_FREE_SHIP_THRESHOLD_DEFAULT,
  DEALER_FREE_SHIP_THRESHOLD_KEY,
  DEALER_MAX_DISCOUNT_PCT_DEFAULT,
  DEALER_MIN_ORDER_VALUE_DEFAULT,
  DEALER_MIN_ORDER_VALUE_KEY,
  DEALER_SHIPPING_FEE_BELOW_THRESHOLD_KEY,
  RETAIL_FLAT_SHIPPING_FEE_DEFAULT,
  RETAIL_FLAT_SHIPPING_FEE_KEY,
} from './dealer-config';
import { isPartnerOwnedVariation, partnerGoodsError, TUBU_OWNED_VARIATION_WHERE } from '../cart/partner-goods';
import { forBuyer } from '../orders/buyer-order-fields';
import { canonicalUserId } from '../external-points/external-claim-audit';
import { isStaffOwnOrder } from '../../common/staff-own-order';
import { assertBankRefUnusedByOrder, bankRefUsedByOrderMessage, bankRefUsedByWasteMessage, findOrderUsingBankRef, findWasteRequestUsingBankRef, isBankRefOnPayment, lockBankRef } from '../../common/bank-ref';
import { OTP_ONLY_ROLE_MESSAGE, isOtpOnlyAccount, isSignedInUser } from '../../common/real-user';
import { formatVndDigits } from '../../common/format-vnd';
import {
  PAYMENT_DISCOUNT_ACCOUNT_LABEL,
  PAYMENT_DISCOUNT_LABEL,
  PAYMENT_DISCOUNT_LEDGER_REF,
  settlePayment,
} from '@tubutree/shared-types';
import { DEALER_APPLICATION_LIST_SELECT } from './dealer-application-select';
import { plainOrderNote } from '@tubutree/shared-types';
import { nextTierOf, tierView, vnMonthBounds } from './dealer-tier-progress';
import { discountFractionToPct } from './dealer-tier-input';
import {
  aggregateReorderLines,
  creditAfterOrder,
  LAST_MONTH_REORDER_MAX_LINES,
  LAST_MONTH_REORDER_MAX_ORDERS,
  LAST_MONTH_REORDER_STATUSES,
  vnPreviousMonthBounds,
  type LastMonthReorderBlock,
} from './dealer-last-month-reorder';
import { touchOrderMirror } from '../integrations/mss/mss-order-mirror.touch';

const PAYMENT_STATUS_LABEL_VI: Record<string, string> = {
  UNPAID: 'Chưa thanh toán',
  PAID: 'Đã thanh toán',
  REFUNDED: 'Đã hoàn tiền',
  FAILED: 'Thanh toán lỗi',
};

interface BonusTier {
  min: number;
  pct: number;
}

/**
 * Trạng thái đơn đại lý mà đại lý KHÔNG còn tự huỷ được: orders.service.cancel cho huỷ đơn
 * PENDING_PAYMENT/CONFIRMED (đơn đã trả tiền còn được hoàn thẳng về ví). Đơn ở 2 trạng thái đó
 * mà được tính doanh số thì đặt đơn to cuối kỳ → nhận thưởng → tự huỷ là "in" thưởng từ không khí.
 */
export const DEALER_SETTLED_STATUSES: readonly string[] = ['PACKED', 'SHIPPING', 'DELIVERED'];

const KEY_IN_USE_MESSAGE = 'Idempotency-Key đã được sử dụng, bạn thử lại nhé.';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Giờ cron trả thưởng quý (dealer.cron.ts, 04:00 ngày 10 giờ VN) tính từ 00:00 ngày đó. */
const PAYOUT_HOUR_MS = 4 * 60 * 60 * 1000;

/**
 * Mốc chốt đơn (dòng lịch sử PACKED, paidAt, dòng công nợ ORDER) được ghi TRƯỚC khi transaction chốt đơn commit. Lượt trả
 * thưởng/trả bù đọc doanh số (READ COMMITTED) đúng lúc đó không thấy đơn, nhưng nếu ghi dòng thưởng ở giờ chạy thì về sau đơn
 * bị coi là "đã tính": đại lý mất khoản bù, huỷ đơn thì bị thu hồi khoản thưởng chưa từng được trả. Nên mỗi lượt chỉ tính đơn
 * chốt tới (giờ chạy − biên này) và ghi đúng mốc đó vào createdAt dòng thưởng: đơn chốt trước mốc chắc chắn đã commit lúc đọc.
 * Biên lớn hơn hẳn thời gian sống của transaction chốt đơn (timeout mặc định của Prisma, 5 giây) cộng lệch giờ app/DB; đơn chốt
 * trong biên để bước trả bù hằng ngày trả.
 */
export const SETTLE_VISIBILITY_MARGIN_MS = 60_000;

/** Mốc "doanh số đã thấy" của lượt chạy ở `now`. Kẹp theo giờ thật: `now` ở tương lai thì mốc có thể rơi vào đơn chưa commit. */
function settledVisibleBy(now: Date): Date {
  return new Date(Math.min(now.getTime(), Date.now()) - SETTLE_VISIBILITY_MARGIN_MS);
}

/** Nhãn tiếng Việt cho trạng thái yêu cầu nhận thưởng (message trả về đại lý/admin). */
const CLAIM_STATUS_LABEL: Record<DealerRewardClaimStatus, string> = {
  PENDING: 'Đang chờ duyệt',
  APPROVED: 'Đã duyệt, chờ trao thưởng',
  REJECTED: 'Bị từ chối',
  PAID: 'Đã trao thưởng',
};

const CLAIM_STATUSES = Object.keys(CLAIM_STATUS_LABEL) as DealerRewardClaimStatus[];

/** Doanh số đại lý trong 1 khung thời gian: phần ĐÃ CHỐT (tính thưởng) + phần còn chờ. */
interface DealerVolume {
  settled: number;
  settledCount: number;
  pending: number;
  pendingCount: number;
}

/** 1 kỳ thưởng (quý/năm, giờ VN): khoá lưu DB + nhãn hiển thị + mốc UTC [start, end). */
interface RewardPeriod {
  key: string;
  label: string;
  start: Date;
  end: Date;
}

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
/**
 * Trần tổng 1 đơn đại lý: Order.total/OrderItem.total và DealerCreditLedger.delta là INT4, tổng vượt
 * 2.147.483.647 sẽ vỡ ở DB thành lỗi 500. Chặn sớm bằng 400 rõ ràng; đơn lớn hơn thì tách nhiều đơn.
 */
export const DEALER_ORDER_TOTAL_MAX = 2_000_000_000;
/** Order.subtotal là Int 32 bit: tiền hàng theo giá gốc (trước chiết khấu) không được vượt số này. */
const INT32_MAX = 2_147_483_647;

/**
 * Ngưỡng/doanh số tích luỹ lưu BigInt (có thể vượt INT4) nhưng API và phép tính dùng number:
 * JSON.stringify không serialize được bigint, còn giá trị thực tế (≤ 1 triệu tỷ, DTO chặn) nằm
 * trong Number.MAX_SAFE_INTEGER nên đổi không mất chính xác.
 */
const rewardView = <T extends { threshold: bigint }>(r: T) => ({ ...r, threshold: Number(r.threshold) });
const claimView = <T extends { threshold: bigint; volumeAtClaim: bigint }>(c: T) => ({
  ...c,
  threshold: Number(c.threshold),
  volumeAtClaim: Number(c.volumeAtClaim),
});

/** Tính phần thưởng cho 1 mức doanh số theo bậc (thuần). */
function bonusForRevenue(revenue: number, sortedTiers: BonusTier[]) {
  const reached = [...sortedTiers].reverse().find((t) => revenue >= t.min) ?? null;
  const next = sortedTiers.find((t) => revenue < t.min) ?? null;
  const bonusPct = reached?.pct ?? 0;
  return { bonusPct, bonusAmount: Math.round((revenue * bonusPct) / 100), reached, next };
}

/**
 * Đại lý B2B (Build Spec §6.x, §15 dealer.*).
 * Giá đại lý = giá lẻ × (1 - chiết khấu bậc), kẹp theo dealer.max_discount_pct.
 * Đơn B2B có thể ghi công nợ (DealerCreditLedger).
 */
/** Mini App bắt `code` này để làm mới trạng thái hồ sơ thay vì để khách kẹt ở form. */
const DEALER_APPLICATION_PENDING = {
  code: 'DEALER_APPLICATION_PENDING',
  message: 'Bạn đã có đơn đăng ký đang chờ duyệt.',
};

@Injectable()
export class DealerService {
  private readonly logger = new Logger(DealerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    @Optional() private readonly notifications?: NotificationsService,
    // @Optional theo đúng kiểu `notifications` ở trên (18 chỗ test dựng service trực tiếp).
    // Thiếu wiring thì log cảnh báo to, KHÔNG im lặng bỏ qua — chính việc im lặng đã khiến
    // đơn đại lý không bao giờ tới kho mà không ai biết (P1-4).
    @Optional() private readonly pancakeOrder?: PancakeOrderService,
    // @Optional cùng lý do notifications/pancakeOrder ở trên — AnalyticsModule là @Global() nên
    // app thật luôn wiring được.
    @Optional() private readonly analytics?: AnalyticsEventsService,
  ) {}

  async apply(userId: string, dto: ApplyDealerDto) {
    const applicant = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true, zaloId: true } });
    // Đơn đại lý được duyệt tay: tài khoản Email vẫn gửi được như trước PO A3.
    if (!isSignedInUser(applicant)) throw new BadRequestException('Đăng nhập Zalo để đăng ký đại lý.');
    if (isOtpOnlyAccount(applicant)) throw new BadRequestException(OTP_ONLY_ROLE_MESSAGE);
    const pending = await this.prisma.dealerApplication.findFirst({
      where: { userId, status: 'PENDING' },
    });
    if (pending) throw new BadRequestException(DEALER_APPLICATION_PENDING);
    try {
      const created = await this.prisma.dealerApplication.create({ data: { ...dto, userId }, select: DEALER_APPLICATION_LIST_SELECT });
      await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        {
          template: 'OPS_DEALER_APPLICATION_PENDING',
          subject: `hồ sơ đại lý ${created.id}`,
          data: () => ({ business: created.businessName, owner: created.ownerName, phone: created.phone }),
        },
      ).catch((e) => this.logger.warn(`Báo admin hồ sơ đại lý ${created.id} lỗi: ${safeErrorText(e)}`));
      return created;
    } catch (err) {
      // TOCTOU: findFirst rồi create không transaction — 2 request apply() đồng thời có thể cùng
      // qua check "chưa có đơn PENDING" trước khi request đầu commit. Partial unique index
      // dealer_applications_pending_user_key (userId WHERE status='PENDING') chặn ở DB, request
      // thua ăn P2002 → trả đúng message nghiệp vụ thay vì lộ lỗi DB thô.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BadRequestException(DEALER_APPLICATION_PENDING);
      }
      throw err;
    }
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const application = await this.prisma.dealerApplication.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    const tier = user.metadata && (user.metadata as { dealerTierId?: string }).dealerTierId
      ? await this.prisma.dealerTier.findUnique({
          where: { id: (user.metadata as { dealerTierId: string }).dealerTierId },
        })
      : null;
    const creditAgg = await this.prisma.dealerCreditLedger.aggregate({
      where: { userId },
      _sum: { delta: true },
    });
    const rules = await this.orderRules();
    const partnerStore = await this.prisma.storefront.findFirst({
      where: { ownerUserId: userId, isSample: false, OR: [{ type: 'MERCHANT' }, { isPartner: true }] },
      select: { id: true },
    });
    return {
      isDealer: user.role === 'DEALER',
      // Tài khoản chỉ OTP bị apply từ chối (dealer.service apply): báo trước để màn không mở form hồ sơ có ảnh CCCD.
      applyBlocked: user.role !== 'DEALER' && isOtpOnlyAccount(user) ? ('OTP_ONLY' as const) : null,
      // Thẻ "Gian hàng đối tác" chỉ hiện khi đại lý thật sự có gian hàng đối tác để quản lý.
      hasPartnerStorefront: partnerStore != null,
      status: application?.status ?? 'NONE',
      // SELLER-12: hồ sơ bị từ chối phải cho người đăng ký biết vì sao để bổ sung rồi nộp lại.
      rejectionReason: application?.status === 'REJECTED' ? (application.rejectionReason ?? null) : null,
      reviewedAt: application?.reviewedAt ?? null,
      tier: tier ? { id: tier.id, name: tier.name, creditLimit: tier.creditLimit } : null,
      currentDebt: creditAgg._sum.delta ?? 0,
      // Màn đặt đơn cần các số này để báo phí giao và mức tối thiểu trước khi đại lý bấm đặt.
      orderRules: {
        minOrderValue: rules.minOrder,
        freeShipThreshold: rules.freeShipFrom,
        shippingFee: rules.feeBelow,
      },
    };
  }

  /** Bảng giá đại lý theo bậc của user. */
  async pricelist(userId: string) {
    const { discountPct, tier } = await this.dealerContext(userId);
    // Cùng điều kiện với placeOrder: FE cho đặt trước cả hàng tồn 0, nên một dòng không bán được mà vẫn
    // lên bảng giá sẽ làm cả đơn bị PRODUCT_DISCONTINUED.
    // Hàng của gian hàng đối tác chỉ bán giá lẻ (partner-goods.ts), không lên bảng giá đại lý.
    // Mini App hiện theo đúng thứ tự trả về; không sắp thì Postgres trả tuỳ ý và các dòng đổi chỗ giữa các lần tải.
    const variations = await this.prisma.variation.findMany({
      where: { AND: [SELLABLE_PANCAKE_VARIATION_WHERE, TUBU_OWNED_VARIATION_WHERE] },
      include: { product: { select: { name: true, brand: true, thumbnail: true } } },
      orderBy: [{ product: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
    });
    return variations.map((v) => {
      const dealerPrice = this.unitPrice(v, tier?.id, discountPct);
      return {
        variationId: v.id,
        sku: v.sku,
        product: v.product.name,
        brand: v.product.brand,
        thumbnail: v.product.thumbnail ?? null,
        variation: v.name,
        retailPrice: v.retailPrice,
        dealerPrice,
        discountPct: discountFractionToPct(discountPct),
        stock: v.stock,
      };
    });
  }

  async placeOrder(userId: string, dto: DealerOrderDto, idempotencyKey?: string, expected?: { total: number; month: string }) {
    const { discountPct, tier } = await this.dealerContext(userId);
    if (dto.invoiceRequest) assertInvoiceComplete(dto.invoiceRequest);
    // Chuẩn hoá key rỗng/khoảng trắng → undefined (mirror wallet.withdraw / checkout.placeOrder):
    // tránh ghi '' vào Order.idempotencyKey (unique) rồi request tiếp theo cũng '' đụng P2002.
    const key = idempotencyKey?.trim() || undefined;
    // Double-tap/retry cùng key → trả lại đơn đã tạo, KHÔNG tạo đơn/ghi công nợ lần 2.
    if (key) {
      const existing = await this.prisma.order.findUnique({ where: { idempotencyKey: key } });
      if (existing && existing.userId === userId) return this.orderForDealer(existing.id);
      if (existing) throw new BadRequestException(KEY_IN_USE_MESSAGE);
    }
    await assertOrderingOpen(this.config);
    if (dto.items.length === 0) throw new BadRequestException('Đơn trống.');

    const variations = await this.prisma.variation.findMany({
      where: { id: { in: dto.items.map((i) => i.variationId) } },
      include: { product: { select: { name: true, slug: true, isActive: true, approvalStatus: true, storefrontId: true } } },
    });
    const vmap = new Map(variations.map((v) => [v.id, v]));

    // Chiết khấu thương mại của bậc đại lý: đơn giá và `total` của dòng giữ giá lẻ (hoá đơn: tiền hàng đủ, dòng giảm riêng),
    // phần giảm gom thành một dòng giảm trên đơn (`discount`). Tiền khách thực trả từng dòng nằm ở `paidTotal`
    // (hoàn tiền, hoa hồng đọc số này khi các dòng cộng đúng bằng tiền hàng của đơn).
    // `subtotal` = tiền hàng theo đơn giá gốc; `goodsNet` = phải trả tiền hàng (ngưỡng tối thiểu, freeship, công nợ tính trên số này).
    let subtotal = 0;
    let tradeDiscount = 0;
    // Giá/tổng tiền tính đủ 100% số lượng đặt, KỂ CẢ phần sẽ đặt trước — đại lý trả đúng giá đã
    // chốt lúc đặt, không phải trả thêm khi hàng về (backorderedQty chỉ ảnh hưởng tồn kho).
    const items = dto.items.map((line) => {
      const v = vmap.get(line.variationId);
      if (!v) throw new BadRequestException(`Sản phẩm ${line.variationId} không tồn tại.`);
      if (!isSellableVariation(v)) throw productDiscontinuedError(v.product.name);
      if (isPartnerOwnedVariation(v)) throw partnerGoodsError('DEALER', v.product.name);
      const dealerPrice = this.unitPrice(v, tier?.id, discountPct);
      // Giá riêng theo bậc cao hơn giá lẻ thì không có gì để giảm: giữ giá đó, không ghi dòng giảm âm.
      const unitPrice = Math.max(v.retailPrice, dealerPrice);
      const paidTotal = dealerPrice * line.quantity;
      subtotal += unitPrice * line.quantity;
      tradeDiscount += (unitPrice - dealerPrice) * line.quantity;
      return {
        variationId: v.id,
        productName: v.product.name,
        productSlug: v.product.slug,
        variationName: v.name,
        unitPrice,
        quantity: line.quantity,
        total: unitPrice * line.quantity,
        paidTotal,
      };
    });

    const goodsNet = subtotal - tradeDiscount;
    if (goodsNet > DEALER_ORDER_TOTAL_MAX) {
      throw new BadRequestException(
        `Tổng đơn ${vnd(goodsNet)} vượt mức tối đa ${vnd(DEALER_ORDER_TOTAL_MAX)} cho một đơn đại lý — bạn tách thành nhiều đơn nhé.`,
      );
    }
    if (subtotal > INT32_MAX) {
      throw new BadRequestException('Tiền hàng theo giá gốc của đơn vượt giới hạn của hệ thống — bạn tách thành nhiều đơn nhé.');
    }
    const rules = await this.orderRules();
    if (rules.minOrder > 0 && goodsNet < rules.minOrder) {
      throw new BadRequestException({
        code: 'DEALER_ORDER_BELOW_MIN',
        message: `Đơn đại lý tối thiểu ${vnd(rules.minOrder)} tiền hàng, đơn của bạn mới ${vnd(goodsNet)}. Bạn thêm hàng vào đơn nhé.`,
      });
    }
    const shippingFee = goodsNet >= rules.freeShipFrom ? 0 : rules.feeBelow;
    const total = goodsNet + shippingFee;
    // Đặt lại đơn tháng trước: giá, bậc hoặc phí giao đổi giữa lúc khớp dấu bản xem trước và lúc đọc lại ở đây thì không ghi nợ số khác.
    if (expected && total !== expected.total) throw DealerService.reorderChanged(expected.month, total);

    // Kho Pancake cần tên, SĐT, địa chỉ người nhận — trước đây đơn đại lý chỉ có ghi chú "giao theo hợp đồng".
    const shippingAddress = await resolveDealerRecipient(this.prisma, userId, dto.addressId);
    if (!shippingAddress) {
      throw new BadRequestException(
        dto.addressId
          ? 'Không tìm thấy địa chỉ nhận hàng đã chọn.'
          : 'Chưa có địa chỉ nhận hàng. Bạn thêm địa chỉ trong sổ địa chỉ trước khi đặt đơn đại lý nhé.',
      );
    }

    const onCredit = dto.paymentMethod === 'CREDIT';
    if (!onCredit && (await bankTransferPaused(this.config))) throw new BadRequestException(BANK_TRANSFER_PAUSED_DEALER_MESSAGE);
    // Fast-fail thân thiện (không tốn lượt sinh mã đơn khi rõ ràng vượt). Check
    // QUYẾT ĐỊNH nằm trong transaction Serializable bên dưới để chống TOCTOU.
    // Đại lý chưa có tier = hạn mức 0 (không phải "không giới hạn"): admin có thể cấp role DEALER
    // mà chưa gán tier, trước đây nhánh `&& tier` bỏ qua hẳn kiểm tra và đặt được CREDIT vô hạn.
    const creditLimit = tier?.creditLimit ?? 0;
    const overLimitError = () =>
      new BadRequestException(
        tier
          ? 'Vượt hạn mức công nợ.'
          : 'Tài khoản đại lý chưa được gán bậc nên chưa có hạn mức công nợ. Bạn chọn thanh toán trả trước hoặc liên hệ Tubu Tree để được gán bậc nhé.',
      );
    const termDays = DealerService.netDaysOf(tier?.paymentTerms);
    if (onCredit) {
      if (rules.blockWhenOverdue) await this.assertNoOverdueCredit(this.prisma, userId, termDays, tier?.paymentTerms);
      const pre = await this.prisma.dealerCreditLedger.aggregate({ where: { userId }, _sum: { delta: true } });
      if ((pre._sum.delta ?? 0) + total > creditLimit) throw overLimitError();
    }

    const code = await generateUniqueOrderCode(this.prisma, 'DEALER');
    let order: Awaited<ReturnType<typeof this.prisma.order.create>> & { hasBackorder: boolean };
    const runTx = () =>
      this.prisma.$transaction(
        async (tx) => {
          // Kiểm tra hạn mức công nợ TRONG transaction Serializable: 2 đơn CREDIT
          // đồng thời không thể cùng vượt trần (một trong hai sẽ serialization-fail).
          if (onCredit) {
            if (rules.blockWhenOverdue) await this.assertNoOverdueCredit(tx, userId, termDays, tier?.paymentTerms);
            const agg = await tx.dealerCreditLedger.aggregate({ where: { userId }, _sum: { delta: true } });
            const debt = agg._sum.delta ?? 0;
            if (debt + total > creditLimit) throw overLimitError();
          }
          // Giữ chỗ tồn kho như mọi đường tạo đơn khác (checkout, CTV lên đơn hộ, đơn định
          // kỳ) — NHƯNG đại lý được phép đặt trước phần vượt tồn thay vì bị từ chối cả đơn:
          // giữ tối đa có thể, phần còn thiếu ghi vào `backorderedQty` để job đối soát lấp dần
          // khi hàng về (xem DealerBackorderService). Huỷ/trả đơn vẫn phải chỉ hoàn đúng phần
          // ĐÃ giữ (`quantity - backorderedQty`) — xem OrderReversalService.
          // SP có thể bị gỡ giữa lúc dựng giá và lúc ghi đơn — kiểm lại trong tx.
          await assertVariationsSellable(tx, items, { pancakeOnly: true });
          await lockVariationsInIdOrder(tx, items.map((l) => l.variationId), 'UPDATE');
          let hasBackorder = false;
          const itemsWithBackorder = [];
          for (const line of items) {
            const reserved = await reserveAvailableVariationStock(tx, line.variationId, line.quantity);
            const backorderedQty = line.quantity - reserved;
            if (backorderedQty > 0) hasBackorder = true;
            itemsWithBackorder.push({ ...line, backorderedQty });
          }
          const created = await tx.order.create({
            data: {
              code,
              userId,
              type: 'DEALER',
              status: onCredit ? 'CONFIRMED' : 'PENDING_PAYMENT',
              subtotal,
              // Chiết khấu thương mại của bậc đại lý. Không điền tierDiscount (nhãn "Ưu đãi hạng thành viên" của khách lẻ): tách
              // chiết khấu thương mại / điểm đọc thẳng `discount` khi các cột thành phần đều 0.
              discount: tradeDiscount,
              shippingFee,
              total,
              paymentMethod: 'BANK_TRANSFER',
              paymentStatus: 'UNPAID',
              shippingAddress: { ...shippingAddress },
              note: plainOrderNote(dto.note) ?? undefined,
              // Đi cùng đơn sang Pancake (pancake-order-body đọc invoiceRequest) và vào hàng chờ xuất hoá đơn của admin.
              ...(dto.invoiceRequest
                ? { invoiceRequest: { ...dto.invoiceRequest }, invoiceStatus: 'REQUESTED' as const }
                : {}),
              idempotencyKey: key ?? null,
              items: { create: itemsWithBackorder },
            },
          });
          if (onCredit) {
            await tx.dealerCreditLedger.create({
              data: { userId, delta: total, refType: 'ORDER', refId: created.id, note: `Đơn ${code}` },
            });
          }
          return { ...created, hasBackorder };
        },
        onCredit ? { isolationLevel: 'Serializable' } : undefined,
      );
    try {
      try {
        order = await runTx();
      } catch (first) {
        if (!isSerializationFailure(first)) throw first;
        // Tx thua đã rollback hết. Cùng key mà bên thắng đã ghi đơn thì trả đơn đó; chưa có thì chạy lại cả tx một lần.
        const won = key ? await this.prisma.order.findUnique({ where: { idempotencyKey: key } }) : null;
        if (won) {
          if (won.userId !== userId) throw new BadRequestException(KEY_IN_USE_MESSAGE);
          return this.orderForDealer(won.id);
        }
        order = await runTx();
      }
    } catch (err) {
      if (isSerializationFailure(err)) throw new ServiceUnavailableException(LOCK_BUSY_MESSAGE);
      // Race idempotency: 2 request cùng key chạy đồng thời — request thua ăn unique-violation
      // (P2002) trên idempotencyKey. Trả lại đơn mà request thắng đã tạo (mirror checkout.placeOrder).
      if (key && typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002') {
        const existing = await this.prisma.order.findUnique({ where: { idempotencyKey: key } });
        if (existing) {
          if (existing.userId !== userId) throw new BadRequestException(KEY_IN_USE_MESSAGE);
          return this.orderForDealer(existing.id);
        }
      }
      throw err;
    }
    // Đơn đại lý có thể không bao giờ được đẩy Pancake (còn hàng đặt trước, Pancake chưa cấu hình): báo MSS ngay khi tạo.
    await touchOrderMirror(order.id);
    // Đơn còn thiếu hàng (backorder) KHÔNG được đẩy Pancake ngay — kho vật lý chưa có đủ số
    // lượng để soạn/xuất, đẩy sớm chỉ tạo đơn ảo bên Pancake. DealerBackorderService sẽ tự đẩy
    // khi lấp đủ (xem reconcile()).
    if (order.hasBackorder) {
      this.logger.warn(
        `Đơn đại lý ${order.id} có hàng đặt trước — chưa đẩy Pancake, chờ đối soát tồn kho.`,
      );
    } else if (this.pancakeOrder) {
      // Đẩy sang Pancake như mọi đường tạo đơn khác — thiếu bước này thì kho vật lý KHÔNG BAO
      // GIỜ thấy đơn đại lý, không webhook nào khớp được (P1-4,
      // docs/2026-09-08-review-progress.md). Non-fatal: đơn + ghi công nợ đã commit xong, lỗi
      // xếp hàng không được lật ngược chúng; cron reconcile của Pancake quét lại sau.
      await this.pancakeOrder
        .enqueuePush(order.id)
        .catch((err) =>
          this.logger.error(`Xếp hàng đẩy Pancake lỗi cho đơn đại lý ${order.id}: ${safeErrorText(err)}`),
        );
    } else {
      this.logger.warn(`PancakeOrderService chưa wiring — đơn đại lý ${order.id} KHÔNG được đẩy sang kho.`);
    }
    return this.orderForDealer(order.id);
  }

  /** Số đọc từ cấu hình phải là số hữu hạn không âm, nếu không dùng mặc định (gõ nhầm chữ không được làm đơn thành NaN). */
  private async nonNegativeConfig(key: string, fallback: number): Promise<number> {
    const raw = Number(await this.config.get<number>(key, fallback));
    return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : fallback;
  }

  /** Luật đơn sỉ đã chốt: tối thiểu, ngưỡng miễn phí giao, phí giao dưới ngưỡng, khoá mua chịu khi quá hạn. */
  private async orderRules() {
    const retailFlat = await this.nonNegativeConfig(RETAIL_FLAT_SHIPPING_FEE_KEY, RETAIL_FLAT_SHIPPING_FEE_DEFAULT);
    const [minOrder, freeShipFrom, feeBelow, block] = await Promise.all([
      this.nonNegativeConfig(DEALER_MIN_ORDER_VALUE_KEY, DEALER_MIN_ORDER_VALUE_DEFAULT),
      this.nonNegativeConfig(DEALER_FREE_SHIP_THRESHOLD_KEY, DEALER_FREE_SHIP_THRESHOLD_DEFAULT),
      this.nonNegativeConfig(DEALER_SHIPPING_FEE_BELOW_THRESHOLD_KEY, retailFlat),
      // Chỉ `false` thật mới tắt: chuỗi "false" không được vô tình tắt khoá.
      this.config.get<unknown>(DEALER_BLOCK_CREDIT_WHEN_OVERDUE_KEY, true),
    ]);
    return { minOrder, freeShipFrom, feeBelow, blockWhenOverdue: block !== false };
  }

  /** "NET 15" → 15; PREPAID, trống hoặc sai dạng → null (không có hạn nợ để tính quá hạn). */
  private static netDaysOf(paymentTerms: string | null | undefined): number | null {
    const m = /^NET (\d+)$/.exec(paymentTerms ?? '');
    return m ? Number(m[1]) : null;
  }

  /**
   * Chặn đơn ghi công nợ khi đại lý còn nợ đơn quá hạn. Tiền đã trả (PAYMENT, thưởng quý) trừ vào đơn
   * CŨ NHẤT trước; đơn nào còn dư sau đó mới tính tuổi nợ. Đơn đã huỷ (ORDER_CANCEL) không còn là nợ.
   * Gọi lại trong transaction Serializable của đơn để khoản quá hạn chen vào giữa vẫn bị chặn.
   */
  private async assertNoOverdueCredit(
    db: Pick<Prisma.TransactionClient, 'dealerCreditLedger'>,
    userId: string,
    termDays: number | null,
    paymentTerms: string | null | undefined,
    now: Date = new Date(),
  ): Promise<void> {
    if (termDays === null) return;
    const rows = await db.dealerCreditLedger.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      select: { delta: true, refType: true, refId: true, createdAt: true },
    });
    const cancelled = new Set(rows.filter((r) => r.refType === 'ORDER_CANCEL' && r.refId).map((r) => r.refId));
    let credit = Math.max(
      0,
      -rows.filter((r) => r.refType !== 'ORDER' && r.refType !== 'ORDER_CANCEL').reduce((s, r) => s + r.delta, 0),
    );
    for (const r of rows) {
      if (r.refType !== 'ORDER' || r.delta <= 0 || (r.refId && cancelled.has(r.refId))) continue;
      const covered = Math.min(credit, r.delta);
      credit -= covered;
      if (r.delta - covered <= 0) continue;
      const dueAt = r.createdAt.getTime() + termDays * DAY_MS;
      if (now.getTime() > dueAt) {
        const vn = new Date(r.createdAt.getTime() + DealerService.VN_OFFSET);
        const pad = (n: number) => String(n).padStart(2, '0');
        throw new BadRequestException({
          code: 'DEALER_CREDIT_OVERDUE',
          message:
            `Bạn còn nợ đơn ngày ${pad(vn.getUTCDate())}/${pad(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()} đã quá hạn thanh toán (${paymentTerms}). ` +
            'Bạn thanh toán công nợ trước khi đặt thêm đơn ghi công nợ, hoặc chọn thanh toán trả trước nhé.',
        });
      }
      return; // đơn nợ cũ nhất còn dư chưa tới hạn thì các đơn sau (mới hơn) cũng chưa tới hạn
    }
  }

  /**
   * "Đặt lại đơn tháng trước": gộp các đơn sỉ đã nhận của tháng liền trước (giờ VN) thành một đơn theo bảng giá hôm nay, rồi kiểm trước
   * hạn mức công nợ còn lại. Chỉ là bản xem trước: đơn chỉ tạo ở `placeLastMonthReorder`, và `placeOrder` vẫn kiểm lại hạn mức trong
   * transaction Serializable. `quote` là dấu của các dòng và tiền: lệnh đặt phải gửi lại đúng dấu này, nên giá hay tồn đổi giữa lúc xem và
   * lúc bấm không tạo đơn công nợ có số tiền khác số đại lý đã thấy (`placeOrder` so lại tổng). Tồn đổi chỉ dời phần giao sau, không đổi tiền.
   */
  async lastMonthReorder(userId: string, now: Date = new Date()) {
    const { discountPct, tier } = await this.dealerContext(userId);
    const month = vnPreviousMonthBounds(now);
    const orders = await this.prisma.order.findMany({
      where: { userId, type: 'DEALER', status: { in: [...LAST_MONTH_REORDER_STATUSES] }, createdAt: { gte: month.start, lt: month.end } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: LAST_MONTH_REORDER_MAX_ORDERS,
      select: {
        code: true,
        items: { select: { id: true, variationId: true, quantity: true, isGift: true, productName: true, variationName: true } },
      },
    });
    const itemIds = orders.flatMap((o) => o.items.map((it) => it.id));
    const returned = itemIds.length
      ? await this.prisma.returnRequestItem.findMany({
          where: { orderItemId: { in: itemIds }, quantity: { gt: 0 }, returnRequest: { status: 'APPROVED' } },
          select: { orderItemId: true, quantity: true },
        })
      : [];
    const returnedQty = new Map<string, number>();
    for (const r of returned) returnedQty.set(r.orderItemId, (returnedQty.get(r.orderItemId) ?? 0) + r.quantity);
    const source = aggregateReorderLines(orders, returnedQty);

    // Cùng điều kiện với bảng giá: món ngừng bán, hàng đối tác hay không còn giao qua kho Tubu thì bỏ và nêu tên.
    const variations = source.length
      ? await this.prisma.variation.findMany({
          where: { AND: [{ id: { in: source.map((l) => l.variationId) } }, SELLABLE_PANCAKE_VARIATION_WHERE, TUBU_OWNED_VARIATION_WHERE] },
          select: { id: true, sku: true, retailPrice: true, dealerPrices: true, stock: true },
        })
      : [];
    const vmap = new Map(variations.map((v) => [v.id, v]));
    const skipped: string[] = [];
    const lines: { variationId: string; sku: string; name: string; quantity: number; unitPrice: number; lineTotal: number; stock: number }[] = [];
    for (const l of source) {
      const v = vmap.get(l.variationId);
      if (!v) {
        if (!skipped.includes(l.name)) skipped.push(l.name);
        continue;
      }
      // Cùng số `placeOrder` tính: tiền hàng phải trả = giá đại lý × số lượng (dòng giảm của bậc tách riêng trên đơn).
      const unitPrice = this.unitPrice(v, tier?.id, discountPct);
      lines.push({ variationId: v.id, sku: v.sku, name: l.name, quantity: l.quantity, unitPrice, lineTotal: unitPrice * l.quantity, stock: v.stock });
    }

    const rules = await this.orderRules();
    const goodsTotal = lines.reduce((s, l) => s + l.lineTotal, 0);
    const shippingFee = lines.length === 0 || goodsTotal >= rules.freeShipFrom ? 0 : rules.feeBelow;
    const total = goodsTotal + shippingFee;
    const creditLimit = tier?.creditLimit ?? 0;
    const quote = createHash('sha256')
      .update(JSON.stringify([month.label, lines.map((l) => [l.variationId, l.quantity, l.unitPrice]), shippingFee, total]))
      .digest('hex')
      .slice(0, 32);

    // Dư nợ và khoản quá hạn đọc chung một snapshot, như sổ công nợ.
    const termDays = DealerService.netDaysOf(tier?.paymentTerms);
    const { debt, overdue } = await this.prisma.$transaction(
      async (tx) => {
        const agg = await tx.dealerCreditLedger.aggregate({ where: { userId }, _sum: { delta: true } });
        let late: string | null = null;
        if (rules.blockWhenOverdue && lines.length > 0) {
          try {
            await this.assertNoOverdueCredit(tx, userId, termDays, tier?.paymentTerms, now);
          } catch (e) {
            if (!(e instanceof BadRequestException)) throw e;
            late = (e.getResponse() as { message?: string }).message ?? e.message;
          }
        }
        return { debt: agg._sum.delta ?? 0, overdue: late };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const credit = creditAfterOrder(creditLimit, debt, total);
    const transferPaused = credit.after < 0 && (await bankTransferPaused(this.config));

    const label = month.label;
    const block = ((): { code: LastMonthReorderBlock; message: string } | null => {
      if (orders.length === 0) return { code: 'NO_ORDERS', message: `Tháng ${label} bạn chưa có đơn sỉ nào đã nhận để đặt lại.` };
      if (lines.length === 0) return { code: 'NOTHING_SELLABLE', message: `Các mặt hàng của đơn tháng ${label} không còn bán sỉ.` };
      if (lines.length > LAST_MONTH_REORDER_MAX_LINES) {
        return {
          code: 'TOO_MANY_LINES',
          message: `Đơn tháng ${label} có ${lines.length} mặt hàng, một đơn đại lý tối đa ${LAST_MONTH_REORDER_MAX_LINES} mặt hàng. Bạn tách thành nhiều đơn ở bảng giá nhé.`,
        };
      }
      if (goodsTotal > DEALER_ORDER_TOTAL_MAX) {
        return {
          code: 'OVER_MAX',
          message: `Tổng đơn ${vnd(goodsTotal)} vượt mức tối đa ${vnd(DEALER_ORDER_TOTAL_MAX)} cho một đơn đại lý — bạn tách thành nhiều đơn nhé.`,
        };
      }
      if (rules.minOrder > 0 && goodsTotal < rules.minOrder) {
        return {
          code: 'BELOW_MIN',
          message: `Đơn đại lý tối thiểu ${vnd(rules.minOrder)} tiền hàng, đơn tháng ${label} còn ${vnd(goodsTotal)}. Bạn thêm hàng ở bảng giá nhé.`,
        };
      }
      if (!tier) {
        return {
          code: 'NO_TIER',
          message: 'Tài khoản đại lý chưa được gán bậc nên chưa có hạn mức công nợ. Bạn chọn thanh toán trả trước hoặc liên hệ Tubu Tree để được gán bậc nhé.',
        };
      }
      if (overdue) return { code: 'OVERDUE', message: overdue };
      if (credit.after < 0) {
        return {
          code: 'OVER_LIMIT',
          message:
            creditLimit <= 0 && credit.available === 0
              ? `Bạn chưa có hạn mức công nợ. ${transferPaused ? 'Bạn liên hệ Tubu Tree nhé.' : 'Bạn chọn Trả trước trong giỏ nhé.'}`
              : `Đơn ${vnd(total)} vượt hạn mức công nợ còn lại ${vnd(credit.available)}. Bạn giảm số lượng ${transferPaused ? '' : 'hoặc chọn Trả trước trong giỏ '}nhé.`,
        };
      }
      return null;
    })();

    return {
      month: label,
      orderCodes: orders.map((o) => o.code),
      lines,
      skipped,
      goodsTotal,
      shippingFee,
      total,
      credit,
      quote,
      block,
    };
  }

  /**
   * Đặt lại đơn tháng trước bằng một chạm, ghi công nợ. Bắt buộc Idempotency-Key: bấm đúp hay mạng thử lại trả đơn đã tạo, không ghi nợ hai
   * lần. Dấu `quote` khác bản xem trước (giá, bậc, phí giao đã đổi) thì 409 để đại lý xem số mới; bị chặn (hạn mức, quá hạn, tối thiểu) thì
   * 400 `DEALER_REORDER_<mã>`. Đơn tạo qua `placeOrder`, nơi hạn mức được kiểm lại trong transaction Serializable.
   */
  async placeLastMonthReorder(userId: string, quote: string, idempotencyKey: string | undefined, now: Date = new Date()) {
    const key = idempotencyKey?.trim() || undefined;
    if (!key) throw new BadRequestException('Thiếu Idempotency-Key, bạn tải lại trang rồi thử lại nhé.');
    const replay = async () => {
      const existing = await this.prisma.order.findUnique({ where: { idempotencyKey: key } });
      if (existing && existing.userId === userId) return this.orderForDealer(existing.id);
      if (existing) throw new BadRequestException(KEY_IN_USE_MESSAGE);
      return null;
    };
    // Lần trước đã tạo đơn (mạng báo lỗi): trả lại đơn đó trước khi xem lại, vì đơn vừa ghi nợ sẽ làm bản xem mới báo vượt hạn mức.
    const earlier = await replay();
    if (earlier) return earlier;

    try {
      const preview = await this.lastMonthReorder(userId, now);
      if (preview.block) throw new BadRequestException({ code: `DEALER_REORDER_${preview.block.code}`, message: preview.block.message });
      if (preview.quote !== quote) throw DealerService.reorderChanged(preview.month, preview.total);
      return await this.placeOrder(
        userId,
        { items: preview.lines.map((l) => ({ variationId: l.variationId, quantity: l.quantity })), paymentMethod: 'CREDIT' },
        key,
        { total: preview.total, month: preview.month },
      );
    } catch (e) {
      // Lần gửi lại cùng khoá chạy song song với lần đầu: lần đầu commit giữa chừng thì lần này thấy nợ mới và bị chặn, nhưng đơn đã có.
      if (e instanceof BadRequestException || e instanceof ConflictException) {
        const late = await replay();
        if (late) return late;
      }
      throw e;
    }
  }

  private static reorderChanged(month: string, total: number) {
    return new ConflictException({
      code: 'DEALER_REORDER_CHANGED',
      message: `Giá hoặc phí giao của đơn tháng ${month} vừa đổi, tổng mới là ${vnd(total)}. Bạn xem lại rồi đặt nhé.`,
    });
  }

  private async orderForDealer(id: string) {
    return forBuyer(await this.prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true } }));
  }

  async listOrders(userId: string) {
    const orders = await this.prisma.order.findMany({
      where: { userId, type: 'DEALER' },
      orderBy: { createdAt: 'desc' },
      include: { items: true },
      take: 100,
    });
    return orders.map(forBuyer);
  }

  async creditLedger(userId: string) {
    // `balance` là tổng cả sổ; `entries` chỉ 200 dòng gần nhất — cộng từ entries thì đại lý quá 200 dòng hiện sai dư nợ.
    // Hai câu đọc chung một snapshot REPEATABLE READ: đọc rời nhau thì một khoản admin ghi giữa hai câu chỉ có trong `balance`, và cột
    // "Dư nợ sau giao dịch" (web tính lùi từ `balance` qua `entries`) lệch đúng khoản đó. Giao dịch chỉ đọc nên không bao giờ lỗi tuần tự hoá.
    return this.prisma.$transaction(
      async (tx) => {
        const entries = await tx.dealerCreditLedger.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 200 });
        const agg = await tx.dealerCreditLedger.aggregate({ where: { userId }, _sum: { delta: true } });
        return { balance: agg._sum.delta ?? 0, entries };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /**
   * A5-09 (docs/audit-2026-09/05-ctv-dealer-staff.md): trước đây đại lý tự bấm "Báo đã CK" là TRỪ
   * NỢ NGAY LẬP TỨC (creditPayment cũ) — KHÔNG có xác nhận ngân hàng thật, và không chặn số tiền
   * báo vượt dư nợ hiện tại. Một đại lý có thể tự xoá nợ vô hạn lần bằng chính lời tự khai của
   * mình. Hành động này giờ CHỈ CÒN LÀ LỜI BÁO (một dòng DealerCreditPaymentReport + thông báo admin) — không đụng
   * DealerCreditLedger ở đâu cả. Sổ công nợ CHỈ giảm qua adminRecordCreditPayment (admin tự kiểm tra sao kê ngân hàng rồi
   * xác nhận, có trần theo dư nợ TẠI LÚC DUYỆT — xem method đó).
   */
  async reportCreditPayment(userId: string, amount: number, note?: string) {
    // Chặn nếu chưa phải đại lý (mirror mọi method công nợ/đơn hàng khác).
    await this.dealerContext(userId);
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('Số tiền không hợp lệ.');
    // Chặn sớm cho UX (đại lý biết ngay số báo có hợp lý không) — đây KHÔNG phải trần thật: trần
    // thật được admin re-check tại lúc duyệt (adminRecordCreditPayment), vì dư nợ có thể đổi giữa
    // lúc báo và lúc admin xử lý (đại lý vừa đặt đơn ghi nợ mới, hoặc một khoản báo khác vừa được
    // admin duyệt trước).
    const agg = await this.prisma.dealerCreditLedger.aggregate({ where: { userId }, _sum: { delta: true } });
    const balance = agg._sum.delta ?? 0;
    if (amount > balance) {
      throw new BadRequestException(`Số tiền báo (${vnd(amount)}) vượt dư nợ hiện tại của bạn (${vnd(balance)}).`);
    }
    // Lưu trước khi báo: tin báo admin có thể trôi hoặc lỗi, dòng này là việc kế toán còn phải đối chiếu (hộp việc dealerCreditReported).
    await this.prisma.dealerCreditPaymentReport.create({ data: { userId, amount, note: note?.trim().slice(0, 500) || null } });
    await notifyAdmins(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      {
        template: 'DEALER_CREDIT_PAYMENT_REPORTED',
        subject: `đại lý ${userId} đã chuyển khoản`,
        data: async () => ({
          dealer: await this.dealerLabel(userId),
          amount: amount.toLocaleString('vi-VN'),
          note: note?.trim() ?? '',
        }),
      },
    ).catch((e) => this.logger.warn(`Báo admin đại lý ${userId} đã chuyển khoản lỗi: ${safeErrorText(e)}`));
    return {
      ok: true,
      message: `Đã báo cho quản trị viên là bạn đã chuyển khoản ${vnd(amount)}. Sổ công nợ sẽ CHỈ cập nhật sau khi admin xác nhận đã nhận được tiền.`,
    };
  }

  /** Tên hiển thị của đại lý trong thông báo cho admin: tên, không có thì SĐT, không có nữa thì mã. */
  private async dealerLabel(userId: string): Promise<string> {
    const dealer = await this.prisma.user.findUnique({ where: { id: userId }, select: { fullName: true, phone: true } });
    return dealer?.fullName || dealer?.phone || userId;
  }

  /**
   * ADMIN xác nhận đã nhận chuyển khoản trả nợ của đại lý — nguồn DUY NHẤT được phép GIẢM
   * DealerCreditLedger ngoài các luồng hệ thống (ORDER_CANCEL, QUARTER_BONUS...). Thay cho
   * DealerService.creditPayment cũ (đại lý tự trừ nợ không cần ai xác nhận — A5-09). Admin tự
   * kiểm tra sao kê ngân hàng rồi gọi endpoint này (thường sau khi nhận DEALER_CREDIT_PAYMENT_REPORTED).
   *  - Trần: `amount` không được vượt dư nợ HIỆN TẠI — kiểm tra lại NGAY TRONG transaction
   *    Serializable (mirror DealerService.placeOrder nhánh onCredit) vì dư nợ có thể đã đổi giữa
   *    lúc admin xem màn hình và lúc bấm duyệt (đại lý vừa đặt đơn ghi nợ mới, hoặc một admin khác
   *    vừa duyệt một khoản khác cho CÙNG đại lý này).
   *  - Chống double-processing: Idempotency-Key optional → refId; unique (userId,refType,refId) đã
   *    có sẵn ở schema (@@unique([userId, refType, refId])) chặn tạo trùng — bấm đúp/retry mạng trả
   *    lại sổ công nợ hiện tại thay vì trừ 2 lần (mirror creditPayment cũ / wallet.withdraw).
   */
  async adminRecordCreditPayment(
    adminId: string,
    dealerUserId: string,
    amount: number,
    opts: { note?: string; bankRef?: string; idempotencyKey?: string; byStaff?: boolean; reportId?: string; paymentDiscount?: number } = {},
  ) {
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('Số tiền không hợp lệ.');
    // Chiết khấu thanh toán: hoá đơn vẫn đủ 100%, tiền thực thu là `amount`, phần xoá nợ thêm ghi vào TK 635. Kiểm kiểu và lý do ở
    // đây; trần theo dư nợ và theo phần trăm kiểm lại trong transaction (settlePayment).
    const paymentDiscount = opts.paymentDiscount ?? 0;
    if (!Number.isInteger(paymentDiscount) || paymentDiscount < 0) throw new BadRequestException('Chiết khấu thanh toán không hợp lệ.');
    if (paymentDiscount > 0 && !opts.note?.trim()) {
      throw new BadRequestException('Ghi lý do chiết khấu thanh toán (trả sớm hay đúng hạn theo hợp đồng) vào ô ghi chú.');
    }
    // Người đã mất vai trò đại lý mà còn nợ vẫn ghi nhận được (bên dưới), nên kế toán vốn là đại lý cũ có thể tự xoá nợ của mình.
    // So cả tài khoản gốc sau gộp (mergedIntoId): sổ nợ nằm ở tài khoản cũ đã gộp vào kế toán vẫn là sổ của chính họ.
    if (opts.byStaff && (dealerUserId === adminId || (await canonicalUserId(this.prisma, dealerUserId)) === (await canonicalUserId(this.prisma, adminId)))) {
      throw new ForbiddenException('Không ghi nhận trả nợ cho sổ công nợ của chính mình — nhờ quản trị viên.');
    }
    const dealer = await this.prisma.user.findUnique({
      where: { id: dealerUserId },
      select: { id: true, role: true, fullName: true, phone: true },
    });
    if (!dealer) throw new NotFoundException('Không tìm thấy đại lý.');
    // Đại lý bị thu hồi vai trò mà còn nợ vẫn phải ghi nhận được khoản họ trả; người chưa từng có sổ công nợ thì không phải đại lý.
    if (dealer.role !== 'DEALER') {
      const hasLedger = await this.prisma.dealerCreditLedger.findFirst({ where: { userId: dealerUserId }, select: { id: true } });
      if (!hasLedger) throw new NotFoundException('Không tìm thấy đại lý.');
    }

    // Ghi nhận từ một báo cáo của đại lý mà người gọi không gửi khoá: lấy chính báo cáo làm khoá, để unique
    // (userId, refType, refId) chặn trừ nợ hai lần cho cùng một báo cáo.
    const reportId = opts.reportId?.trim() || undefined;
    const key = opts.idempotencyKey?.trim() || (reportId ? `report:${reportId}` : undefined);
    if (key) {
      const existing = await this.prisma.dealerCreditLedger.findFirst({
        where: { userId: dealerUserId, refType: 'PAYMENT', refId: key },
      });
      if (existing) {
        if (existing.delta !== -amount) {
          const bankRef = opts.bankRef?.trim();
          throw new BadRequestException(
            opts.idempotencyKey?.trim()
              ? bankRef && bankRef === opts.idempotencyKey.trim()
                ? `Mã giao dịch ${bankRef} đã ghi nhận ${vnd(-existing.delta)} cho đại lý này. Kiểm tra lại mã hoặc bỏ trống ô mã.`
                : 'Idempotency-Key đã được sử dụng với số tiền khác, bạn thử lại nhé.'
              : 'Báo cáo này đã được ghi nhận với số tiền khác trước đó.',
          );
        }
        // Dòng xoá nợ chiết khấu thanh toán đi cùng khoá (`${key}:ck`): bấm lại cùng khoá mà đòi một mức chiết khấu khác với mức đã ghi thì
        // không được coi là phát lại (sẽ nuốt một khoản chiết khấu). Bỏ chiết khấu khi bấm lại thì không có gì ghi thêm: vẫn là phát lại.
        if (paymentDiscount > 0) {
          const priorDiscount = await this.prisma.dealerCreditLedger.findFirst({
            where: { userId: dealerUserId, refType: PAYMENT_DISCOUNT_LEDGER_REF, refId: `${key}:ck` },
            select: { delta: true },
          });
          if (-(priorDiscount?.delta ?? 0) !== paymentDiscount) {
            throw new BadRequestException('Khoản này đã được ghi với chiết khấu thanh toán khác trước đó, bạn tải lại sổ công nợ rồi kiểm tra nhé.');
          }
        }
        return this.creditLedgerWithReport(dealerUserId, reportId, true);
      }
    }

    let replay = false;
    try {
      await this.prisma.$transaction(
        async (tx) => {
          if (reportId) {
            // Đóng báo cáo trong cùng transaction với dòng sổ: ghi nhận xong mà báo cáo vẫn mở thì hộp việc đếm thừa, còn
            // báo cáo đóng mà sổ không ghi thì mất khoản. Chỉ đóng khi còn REPORTED nên hai lần bấm chỉ trừ một lần.
            const closed = await tx.dealerCreditPaymentReport.updateMany({
              where: { id: reportId, userId: dealerUserId, status: 'REPORTED' },
              data: { status: 'RECORDED', resolvedBy: adminId, resolvedAt: new Date(), resolveNote: `Đã ghi nhận ${vnd(amount)}` },
            });
            if (closed.count === 0) {
              const report = await tx.dealerCreditPaymentReport.findFirst({ where: { id: reportId, userId: dealerUserId }, select: { status: true } });
              if (!report) throw new NotFoundException('Không tìm thấy báo cáo chuyển khoản của đại lý này.');
              if (report.status === 'RECORDED') {
                replay = true;
                return;
              }
              throw new BadRequestException(
                'Báo cáo này đã được đánh dấu không thấy tiền. Nếu tiền đã về, ghi nhận thủ công ở khối công nợ, không kèm báo cáo.',
              );
            }
          }
          // Re-check TRONG transaction Serializable — dư nợ có thể đã đổi kể từ lúc admin xem màn
          // hình (đơn CREDIT mới / khoản báo khác vừa được duyệt). 2 admin duyệt đồng thời cho
          // cùng đại lý sẽ khiến 1 bên serialization-fail (P2034) thay vì cùng qua check.
          // Cùng mã đã xác nhận một đơn trả trước hoặc đã ghi giảm nợ (của đại lý nào cũng vậy) thì tiền đó đã được tính, không giảm nợ thêm lần nữa.
          const payRef = opts.bankRef?.trim();
          if (payRef) await this.assertBankRefFreeForPayment(tx, payRef, key ? { userId: dealerUserId, refId: key } : undefined);
          const agg = await tx.dealerCreditLedger.aggregate({ where: { userId: dealerUserId }, _sum: { delta: true } });
          const debt = agg._sum.delta ?? 0;
          if (paymentDiscount === 0 && amount > debt) {
            throw new BadRequestException(
              `Số tiền (${vnd(amount)}) vượt dư nợ hiện tại của đại lý (${vnd(debt)}).`,
            );
          }
          if (paymentDiscount > 0) {
            const settled = settlePayment({ receivable: debt, cashCollected: amount, paymentDiscount });
            if (!settled.ok) throw new BadRequestException(settled.reason);
          }
          const actor = `${opts.byStaff ? 'Kế toán' : 'Admin'} ${adminId}`;
          await tx.dealerCreditLedger.create({
            data: {
              userId: dealerUserId,
              delta: -amount,
              refType: 'PAYMENT',
              note: [
                `${actor} xác nhận đã nhận chuyển khoản`,
                opts.bankRef?.trim() ? `Mã GD ${opts.bankRef.trim()}` : null,
                opts.note?.trim() || null,
              ]
                .filter(Boolean)
                .join(' · '),
              ...(key ? { refId: key } : {}),
            },
          });
          if (paymentDiscount > 0) {
            // Hoá đơn vẫn đủ 100%: phần xoá nợ này không sửa đơn nào, chỉ giảm công nợ và ghi chi phí tài chính. Ghi chú không chứa "Mã GD"
            // để kiểm trùng mã giao dịch (isBankRefOnPayment) không đếm dòng này là một lần thu tiền.
            await tx.dealerCreditLedger.create({
              data: {
                userId: dealerUserId,
                delta: -paymentDiscount,
                refType: PAYMENT_DISCOUNT_LEDGER_REF,
                note: [`${actor} ghi ${PAYMENT_DISCOUNT_LABEL.toLowerCase()} ${vnd(paymentDiscount)} vào ${PAYMENT_DISCOUNT_ACCOUNT_LABEL}`, opts.note?.trim()]
                  .filter(Boolean)
                  .join(' · '),
                ...(key ? { refId: `${key}:ck` } : {}),
              },
            });
          }
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (err) {
      // Thua race Serializable: 2 lần duyệt công nợ của CÙNG đại lý chạm nhau. Câu ORM báo P2034, câu raw (khoá mã GD) báo P2010/40001.
      if (isSerializationFailure(err)) {
        throw new BadRequestException('Hệ thống đang bận xử lý công nợ đại lý này, bạn thử lại nhé.');
      }
      // Race 2 request cùng key: kẻ thua ăn P2002 trên unique (userId,refType,refId) → coi như
      // replay của cùng 1 lần xác nhận, trả kết quả hiện tại thay vì lỗi 500.
      if (key && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return this.creditLedgerWithReport(dealerUserId, reportId, true);
      }
      throw err;
    }

    if (replay) return this.creditLedgerWithReport(dealerUserId, reportId);

    this.logger.warn(
      `Admin ${adminId} xác nhận đại lý ${dealerUserId} đã trả nợ ${vnd(amount)}` +
        (paymentDiscount > 0 ? ` kèm ${PAYMENT_DISCOUNT_LABEL.toLowerCase()} ${vnd(paymentDiscount)} (${PAYMENT_DISCOUNT_ACCOUNT_LABEL})` : '') +
        (opts.bankRef ? ` (mã GD ${opts.bankRef})` : '') +
        '.',
    );
    if (this.notifications) {
      // Có chiết khấu thanh toán: đại lý phải thấy riêng tiền thực thu và phần xoá nợ để đối chiếu sổ, nên dùng mẫu tin riêng.
      // Hai lệnh notify viết thẳng mã mẫu: bộ kiểm tĩnh (notification-variables.spec) đối chiếu biến từng chỗ gọi với bảng biến.
      const sent =
        paymentDiscount > 0
          ? this.notifications
              .notify(dealerUserId, 'DEALER_CREDIT_PAYMENT_CONFIRMED_DISCOUNT', {
                amount: formatVndDigits(amount),
                discount: formatVndDigits(paymentDiscount),
                cleared: formatVndDigits(amount + paymentDiscount),
              })
              .catch((e) => this.logger.warn(`notify DEALER_CREDIT_PAYMENT_CONFIRMED_DISCOUNT lỗi (${dealerUserId}): ${safeErrorText(e)}`))
          : this.notifications
              .notify(dealerUserId, 'DEALER_CREDIT_PAYMENT_CONFIRMED', { amount: formatVndDigits(amount) })
              .catch((e) => this.logger.warn(`notify DEALER_CREDIT_PAYMENT_CONFIRMED lỗi (${dealerUserId}): ${safeErrorText(e)}`));
      await sent;
    }
    const ledger = await this.creditLedger(dealerUserId);
    const withDiscount = paymentDiscount > 0 ? { ...ledger, paymentDiscount } : ledger;
    return reportId ? { ...withDiscount, reportClosed: true } : withDiscount;
  }

  /**
   * Sổ công nợ kèm `reportClosed` khi người gọi gắn báo cáo. Đường "đã ghi trước đó" (mã GD trùng một khoản khác) không đóng báo
   * cáo, nên báo thật trạng thái để màn hình không nói "báo cáo đã đóng" khi dòng báo cáo vẫn nằm trong danh sách. Báo cáo đã
   * RECORDED mà lần gọi này không ghi gì (người khác ghi trước, hoặc bấm đúp) thì thêm `alreadyRecorded`: số vừa nhập chưa
   * chắc là số đã vào sổ.
   */
  private async creditLedgerWithReport(userId: string, reportId?: string, replayed = false) {
    // Dòng sổ không lưu reportId (chỉ refId = khoá), nên không phân biệt được khoá cũ thuộc báo cáo nào; `replayed` để màn hình biết lần này không ghi gì mới.
    const ledger = replayed ? { ...(await this.creditLedger(userId)), replayed: true as const } : await this.creditLedger(userId);
    if (!reportId) return ledger;
    const report = await this.prisma.dealerCreditPaymentReport.findFirst({ where: { id: reportId, userId }, select: { status: true } });
    const recorded = report?.status === 'RECORDED';
    return { ...ledger, reportClosed: recorded, ...(recorded ? { alreadyRecorded: true } : {}) };
  }

  /** Báo cáo chuyển khoản trả nợ của đại lý cho kế toán đối chiếu: mặc định chỉ dòng chưa xử lý, cũ nhất trước (việc gấp nhất lên đầu). */
  async listCreditPaymentReports(status: 'REPORTED' | 'ALL' = 'REPORTED') {
    const rows = await this.prisma.dealerCreditPaymentReport.findMany({
      where: status === 'ALL' ? {} : { status: 'REPORTED' },
      orderBy: { createdAt: status === 'ALL' ? 'desc' : 'asc' },
      take: 100,
    });
    const ids = [...new Set(rows.map((r) => r.userId))];
    const users = ids.length > 0 ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true, phone: true } }) : [];
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.map((r) => ({ ...r, dealer: byId.get(r.userId) ?? { id: r.userId, fullName: null, phone: null } }));
  }

  /** Kế toán không thấy tiền về: đóng báo cáo kèm lý do (bắt buộc) để đại lý và kế toán sau còn đọc được. Không đụng sổ công nợ. */
  async dismissCreditPaymentReport(adminId: string, reportId: string, reason: string): Promise<{ ok: true; alreadyProcessed: boolean }> {
    const resolveNote = reason?.trim();
    if (!resolveNote) throw new BadRequestException('Ghi lý do không thấy tiền để người sau còn đối chiếu.');
    const closed = await this.prisma.dealerCreditPaymentReport.updateMany({
      where: { id: reportId, status: 'REPORTED' },
      data: { status: 'DISMISSED', resolvedBy: adminId, resolvedAt: new Date(), resolveNote },
    });
    if (closed.count > 0) return { ok: true, alreadyProcessed: false };
    const existing = await this.prisma.dealerCreditPaymentReport.findUnique({ where: { id: reportId }, select: { status: true } });
    if (!existing) throw new NotFoundException('Không tìm thấy báo cáo chuyển khoản.');
    return { ok: true, alreadyProcessed: true };
  }

  /** Chênh lệch giờ VN (UTC+7) so với UTC — mốc quý/năm tính theo giờ tường VN, độc lập TZ máy chủ. */
  private static readonly VN_OFFSET = 7 * 60 * 60 * 1000;

  /** Mốc UTC [start, end) của quý `q` (0..3) năm `year`, theo giờ VN. */
  private static vnQuarterRange(year: number, q: number) {
    const VN = DealerService.VN_OFFSET;
    return {
      start: new Date(Date.UTC(year, q * 3, 1) - VN),
      end: new Date(Date.UTC(year, q * 3 + 3, 1) - VN),
    };
  }

  /** Kỳ thưởng quý `q` (0..3) — khoá 'Q3/2026' giống refId QUARTER_BONUS của thưởng quý. */
  private static quarterPeriod(year: number, q: number): RewardPeriod {
    const { start, end } = DealerService.vnQuarterRange(year, q);
    return { key: `Q${q + 1}/${year}`, label: `Quý ${q + 1}/${year}`, start, end };
  }

  /** Kỳ thưởng năm — khoá '2026'. */
  private static yearPeriod(year: number): RewardPeriod {
    const VN = DealerService.VN_OFFSET;
    return {
      key: `${year}`,
      label: `Năm ${year}`,
      start: new Date(Date.UTC(year, 0, 1) - VN),
      end: new Date(Date.UTC(year + 1, 0, 1) - VN),
    };
  }

  /**
   * Parse khoá kỳ theo loại kỳ của phần thưởng (DealerReward.period: 'YEAR' → '2026', còn lại
   * coi là quý → 'Q3/2026', đúng quy ước `r.period === 'YEAR'` ở rewardsProgress). Sai → null.
   */
  private static parsePeriodKey(rewardPeriod: string, key: string): RewardPeriod | null {
    if (rewardPeriod === 'YEAR') {
      const m = /^(\d{4})$/.exec(key);
      return m ? DealerService.yearPeriod(Number(m[1])) : null;
    }
    const m = /^Q([1-4])\/(\d{4})$/.exec(key);
    return m ? DealerService.quarterPeriod(Number(m[2]), Number(m[1]) - 1) : null;
  }

  /**
   * Phần thưởng còn "mở" cho kỳ `period` không: đang áp dụng, HOẶC đã tắt nhưng bị tắt SAU khi kỳ
   * kết thúc. Không có cột deactivatedAt → dùng `updatedAt` làm mốc tắt: tắt xong thì updatedAt ≥
   * lúc tắt, nên "tắt sau khi kỳ kết thúc" luôn được nhận ra (không bao giờ từ chối nhầm). Ngược
   * lại, reward tắt GIỮA kỳ rồi được SỬA thêm sau khi kỳ kết thúc sẽ bị coi là tắt sau kỳ — chấp
   * nhận được vì mọi yêu cầu vẫn phải qua admin duyệt (approveRewardClaim), không tự trao thưởng.
   */
  private static rewardOpenForPeriod(r: { isActive?: boolean; updatedAt?: Date | null }, period: RewardPeriod): boolean {
    if (r.isActive !== false) return true;
    return !!r.updatedAt && new Date(r.updatedAt).getTime() >= period.end.getTime();
  }

  /** Ngày cuối cùng (giờ VN) còn hiệu lực của hạn chót `deadline` (mốc loại trừ) — dd/mm/yyyy. */
  private static vnLastDayLabel(deadline: Date): string {
    const d = new Date(deadline.getTime() - 1 + DealerService.VN_OFFSET);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  }

  /**
   * Quý/năm HIỆN TẠI theo giờ VN + mốc UTC [start,end) của quý và của năm.
   * Dùng chung cho quarterlyReport / rewardsProgress / payoutQuarterlyBonuses (tránh lệch mốc).
   */
  private vnPeriodBounds(now: Date) {
    const VN = DealerService.VN_OFFSET;
    const vnNow = new Date(now.getTime() + VN); // giờ tường VN, đọc qua các field UTC*
    const q = Math.floor(vnNow.getUTCMonth() / 3); // 0..3
    const year = vnNow.getUTCFullYear();
    const quarter = DealerService.vnQuarterRange(year, q);
    return {
      q,
      year,
      qStart: quarter.start,
      qEnd: quarter.end,
      yStart: new Date(Date.UTC(year, 0, 1) - VN),
      yEnd: new Date(Date.UTC(year + 1, 0, 1) - VN),
    };
  }

  /** Kỳ quý/năm hiện tại + kỳ liền trước (để còn yêu cầu nhận thưởng trong thời gian gia hạn). */
  private rewardPeriods(now: Date) {
    const { q, year } = this.vnPeriodBounds(now);
    return {
      curQuarter: DealerService.quarterPeriod(year, q),
      curYear: DealerService.yearPeriod(year),
      prevQuarter: q === 0 ? DealerService.quarterPeriod(year - 1, 3) : DealerService.quarterPeriod(year, q - 1),
      prevYear: DealerService.yearPeriod(year - 1),
    };
  }

  /**
   * Doanh số đại lý trong [start, end) — nền DUY NHẤT cho báo cáo quý, thưởng quý (tiền thật
   * vào công nợ) và mốc thưởng tour/quà. Doanh số của một đơn là TIỀN HÀNG (total − shippingFee): phí ship
   * đại lý trả không phải hàng bán ra nên không đẩy đại lý lên bậc thưởng. Một đơn chỉ được tính ("đã chốt") khi:
   *  1. KHÔNG còn tự huỷ được (PACKED/SHIPPING/DELIVERED — xem DEALER_SETTLED_STATUSES), và
   *  2. đã có cam kết tiền: đã thanh toán (paymentStatus=PAID) hoặc là đơn "Ghi công nợ" (có
   *     dòng DealerCreditLedger refType=ORDER — đơn CREDIT không bao giờ lật PAID).
   * Trước đây tính MỌI đơn trừ CANCELLED/RETURNED: đặt đơn chuyển khoản 200tr cuối quý rồi không
   * trả → cron cộng thưởng quý 4% vào công nợ → đại lý tự huỷ đơn, thưởng vẫn giữ nguyên.
   * Đơn chưa đủ điều kiện (chưa trả/chưa đóng gói) cộng vào `pending` để hiển thị, KHÔNG tính thưởng.
   * `db` = transaction của caller khi cần thấy chính thay đổi chưa commit (thu hồi thưởng lúc
   * huỷ/trả đơn — xem clawbackQuarterBonusForOrder); mặc định đọc ngoài transaction.
   * `excludeOrderId` = bỏ hẳn 1 đơn (doanh số "các đơn khác" khi tính phần biên của đơn bị huỷ).
   * `countedBy` = chỉ tính đơn đã chốt (đủ cả 2 điều kiện trên) TẠI hoặc TRƯỚC mốc này — tức doanh số mà
   * lần trả thưởng ở mốc đó đã thấy, không tính đơn chốt muộn hơn.
   */
  private async dealerVolume(
    userId: string,
    start: Date,
    end: Date,
    db: Pick<Prisma.TransactionClient, 'order' | 'dealerCreditLedger' | 'orderStatusHistory'> = this.prisma,
    excludeOrderId?: string,
    countedBy?: Date,
  ): Promise<DealerVolume> {
    const orders = await db.order.findMany({
      where: {
        userId,
        type: 'DEALER',
        status: { notIn: ['CANCELLED', 'RETURNED'] },
        createdAt: { gte: start, lt: end },
        ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}),
      },
      select: { id: true, total: true, shippingFee: true, status: true, paymentStatus: true, createdAt: true, paidAt: true },
    });
    const isSettledStatus = (s: string) => DEALER_SETTLED_STATUSES.includes(s);
    const unpaidSettledIds = orders
      .filter((o) => isSettledStatus(o.status) && o.paymentStatus === 'UNPAID')
      .map((o) => o.id);
    const creditAtById = new Map<string, Date>();
    if (unpaidSettledIds.length > 0) {
      const debits = await db.dealerCreditLedger.findMany({
        where: { userId, refType: 'ORDER', refId: { in: unpaidSettledIds } },
        select: { refId: true, createdAt: true },
      });
      for (const d of debits) if (d.refId) creditAtById.set(d.refId, d.createdAt);
    }
    const v: DealerVolume = { settled: 0, settledCount: 0, pending: 0, pendingCount: 0 };
    const settledRows: typeof orders = [];
    for (const o of orders) {
      // Đã hoàn tiền/thanh toán lỗi thì không còn là doanh số — bỏ khỏi cả 2 phía.
      if (o.paymentStatus === 'REFUNDED' || o.paymentStatus === 'FAILED') continue;
      if (isSettledStatus(o.status) && (o.paymentStatus === 'PAID' || creditAtById.has(o.id))) {
        settledRows.push(o);
      } else {
        v.pending += o.total - o.shippingFee;
        v.pendingCount += 1;
      }
    }
    let counted = settledRows;
    if (countedBy) {
      const settledAt = await this.settledAtByOrder(
        db,
        settledRows.map((o) => ({ id: o.id, createdAt: o.createdAt, paidAt: o.paidAt, paid: o.paymentStatus === 'PAID' })),
        creditAtById,
      );
      counted = settledRows.filter((o) => settledAt.get(o.id)!.getTime() <= countedBy.getTime());
    }
    for (const o of counted) {
      v.settled += o.total - o.shippingFee;
      v.settledCount += 1;
    }
    return v;
  }

  /**
   * Lúc mỗi đơn BẮT ĐẦU được tính vào doanh số đã chốt = muộn hơn của (lần đầu lên PACKED/SHIPPING/DELIVERED,
   * lúc có cam kết tiền: paidAt nếu đã trả, hoặc lúc ghi dòng công nợ ORDER nếu mua chịu). Không có dòng lịch sử
   * hay paidAt (đơn cũ) thì lấy lúc tạo đơn — giữ cách tính cũ, không tự coi là chốt muộn.
   */
  private async settledAtByOrder(
    db: Pick<Prisma.TransactionClient, 'orderStatusHistory'>,
    rows: { id: string; createdAt: Date; paidAt: Date | null; paid: boolean }[],
    creditAtById: Map<string, Date>,
  ): Promise<Map<string, Date>> {
    const out = new Map<string, Date>();
    if (rows.length === 0) return out;
    const history = await db.orderStatusHistory.findMany({
      where: { orderId: { in: rows.map((r) => r.id) }, toStatus: { in: [...DEALER_SETTLED_STATUSES] } },
      select: { orderId: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const firstPacked = new Map<string, Date>();
    for (const h of history) if (!firstPacked.has(h.orderId)) firstPacked.set(h.orderId, h.createdAt);
    for (const r of rows) {
      const packedAt = firstPacked.get(r.id) ?? r.createdAt;
      const committedAt = (r.paid ? r.paidAt : creditAtById.get(r.id)) ?? r.createdAt;
      out.set(r.id, packedAt.getTime() >= committedAt.getTime() ? packedAt : committedAt);
    }
    return out;
  }

  /** Số ngày sau khi kỳ kết thúc vẫn được gửi yêu cầu nhận thưởng (config, mặc định 30, kẹp 0..366). */
  private async claimGraceDays(): Promise<number> {
    const raw = Number(await this.config.get<number>('dealer.reward_claim_grace_days', 30));
    return Number.isFinite(raw) && raw >= 0 ? Math.min(Math.floor(raw), 366) : 30;
  }

  /**
   * Báo cáo quý đại lý (#71): doanh số ĐÃ CHỐT của quý hiện tại (xem dealerVolume) + bậc thưởng
   * đạt được — cùng công thức với cron trả thưởng, nên con số đại lý thấy khớp số được trả.
   * Bậc thưởng lấy từ config dealer.quarterly_bonus_tiers (mặc định 50tr→2%, 100tr→3%, 200tr→4%).
   */
  async quarterlyReport(userId: string, now: Date = new Date()) {
    await this.dealerContext(userId); // chặn nếu chưa phải đại lý
    const { q, year, qStart: start, qEnd: end } = this.vnPeriodBounds(now);

    const vol = await this.dealerVolume(userId, start, end);
    const revenue = vol.settled;

    const sorted = await this.bonusTiers();
    const { bonusPct, bonusAmount, next } = bonusForRevenue(revenue, sorted);

    return {
      quarter: `Q${q + 1}/${year}`,
      periodStart: start.toISOString(),
      periodEnd: end.toISOString(),
      revenue,
      orderCount: vol.settledCount,
      // Đơn trong quý chưa thanh toán / chưa đóng gói — CHƯA tính thưởng, hiển thị để đại lý biết.
      pendingRevenue: vol.pending,
      pendingOrderCount: vol.pendingCount,
      bonusPct,
      bonusAmount,
      nextTier: next ? { min: next.min, pct: next.pct, toNext: next.min - revenue } : null,
      tiers: sorted,
    };
  }

  /**
   * Doanh số tháng này (giờ VN) so với mốc doanh số tháng của bậc chiết khấu kế tiếp. Cùng nền `dealerVolume` với báo cáo quý:
   * `volume` là phần đã chốt, `pendingVolume` là đơn còn chờ thanh toán/đóng gói. Lên bậc do Tubu Tree xét và gán, không tự động,
   * nên đây chỉ là số để đại lý biết còn cách mốc bao xa.
   */
  async tierProgress(userId: string, now: Date = new Date()) {
    const { tier } = await this.dealerContext(userId);
    const month = vnMonthBounds(now);
    const [vol, tiers, maxRaw] = await Promise.all([
      this.dealerVolume(userId, month.start, month.end),
      tier ? this.prisma.dealerTier.findMany({ select: { id: true, name: true, minOrderVolume: true, discountRules: true } }) : [],
      this.config.get<number>('dealer.max_discount_pct', DEALER_MAX_DISCOUNT_PCT_DEFAULT),
    ]);
    const maxDiscount = Number.isFinite(Number(maxRaw)) ? Number(maxRaw) : DEALER_MAX_DISCOUNT_PCT_DEFAULT;
    const next = nextTierOf(tiers, tier, maxDiscount);
    return {
      month: month.label,
      monthStart: month.start.toISOString(),
      monthEnd: month.end.toISOString(),
      volume: vol.settled,
      pendingVolume: vol.pending,
      currentTier: tier ? tierView(tier, maxDiscount) : null,
      nextTier: next ? { ...next, toGo: Math.max(0, next.minOrderVolume - vol.settled) } : null,
    };
  }

  /**
   * Tiến trình đạt mốc DealerReward: doanh số ĐÃ CHỐT của kỳ (quý/năm theo giờ VN) so với điều
   * kiện từng phần thưởng + trạng thái yêu cầu nhận thưởng (claimStatus) của kỳ đó.
   * Ngoài kỳ hiện tại, trả thêm dòng của kỳ LIỀN TRƯỚC khi (a) đã đạt và còn trong thời gian gia
   * hạn `dealer.reward_claim_grace_days` — để đại lý đạt mốc sát cuối quý vẫn yêu cầu được sau
   * khi sang quý mới — hoặc (b) đã có yêu cầu (để còn thấy trạng thái duyệt/trao).
   * Kỳ hiện tại chỉ gồm phần thưởng ĐANG áp dụng; kỳ liền trước gồm cả phần thưởng đã bị TẮT SAU khi
   * kỳ đó kết thúc (xem rewardOpenForPeriod) — admin tắt chương trình đầu quý mới không được xoá
   * quyền của đại lý đã đạt mốc quý cũ.
   * `now` truyền vào để test tất định.
   */
  async rewardsProgress(userId: string, now: Date = new Date()) {
    await this.dealerContext(userId); // chặn nếu chưa phải đại lý
    const graceDays = await this.claimGraceDays();
    const graceMs = graceDays * DAY_MS;
    const p = this.rewardPeriods(now);

    // Reward inactive chỉ có thể liên quan tới kỳ trước nếu bị tắt (updatedAt) từ khi kỳ liền trước
    // SỚM NHẤT kết thúc — prevYear.end (= đầu năm nay) ≤ prevQuarter.end.
    const rewards = (
      await this.prisma.dealerReward.findMany({
        where: { OR: [{ isActive: true }, { isActive: false, updatedAt: { gte: p.prevYear.end } }] },
        orderBy: [{ sortOrder: 'asc' }],
      })
    ).map(rewardView);
    const hasQuarterRewards = rewards.some((r) => r.period !== 'YEAR');
    const hasYearRewards = rewards.some((r) => r.period === 'YEAR');
    const EMPTY: DealerVolume = { settled: 0, settledCount: 0, pending: 0, pendingCount: 0 };
    const [curQ, curY, prevQ, prevY] = await Promise.all([
      this.dealerVolume(userId, p.curQuarter.start, p.curQuarter.end),
      this.dealerVolume(userId, p.curYear.start, p.curYear.end),
      hasQuarterRewards ? this.dealerVolume(userId, p.prevQuarter.start, p.prevQuarter.end) : EMPTY,
      hasYearRewards ? this.dealerVolume(userId, p.prevYear.start, p.prevYear.end) : EMPTY,
    ]);

    const claims = rewards.length
      ? await this.prisma.dealerRewardClaim.findMany({
          where: {
            userId,
            periodKey: { in: [p.curQuarter.key, p.curYear.key, p.prevQuarter.key, p.prevYear.key] },
          },
        })
      : [];
    const claimOf = new Map(claims.map((c) => [`${c.rewardId}|${c.periodKey}`, c]));

    type Reward = (typeof rewards)[number];
    const row = (r: Reward, period: RewardPeriod, vol: DealerVolume, isCurrentPeriod: boolean) => {
      const claim = claimOf.get(`${r.id}|${period.key}`) ?? null;
      // Mốc = threshold HIỆN TẠI của phần thưởng (DealerReward không lưu snapshot theo kỳ; claim
      // chụp lại threshold lúc gửi và admin duyệt theo bản chụp đó).
      const achieved = vol.settled >= r.threshold;
      const open = DealerService.rewardOpenForPeriod(r, period);
      const deadline = new Date(period.end.getTime() + graceMs);
      return {
        id: r.id,
        type: r.type,
        title: r.title,
        description: r.description,
        threshold: r.threshold,
        period: r.period,
        periodKey: period.key,
        periodLabel: period.label,
        isCurrentPeriod,
        volume: vol.settled,
        pendingVolume: vol.pending,
        achieved,
        toGo: Math.max(0, r.threshold - vol.settled),
        claimStatus: claim?.status ?? null,
        claimId: claim?.id ?? null,
        rejectionReason: claim?.rejectionReason ?? null,
        claimDeadline: deadline.toISOString(),
        canClaim: achieved && open && !claim && now.getTime() < deadline.getTime(),
      };
    };

    const current = rewards
      .filter((r) => r.isActive !== false)
      .map((r) => (r.period === 'YEAR' ? row(r, p.curYear, curY, true) : row(r, p.curQuarter, curQ, true)));
    const previous = rewards
      .map((r) => (r.period === 'YEAR' ? row(r, p.prevYear, prevY, false) : row(r, p.prevQuarter, prevQ, false)))
      .filter((x) => x.claimStatus !== null || x.canClaim);

    return {
      quarter: p.curQuarter.key,
      year: Number(p.curYear.key),
      quarterVolume: curQ.settled,
      yearVolume: curY.settled,
      quarterPendingVolume: curQ.pending,
      yearPendingVolume: curY.pending,
      claimGraceDays: graceDays,
      rewards: [...current, ...previous],
    };
  }

  /**
   * Đại lý gửi yêu cầu nhận thưởng mốc (tour/quà) cho 1 kỳ. Lưu DealerRewardClaim PENDING và báo
   * admin; admin duyệt/từ chối rồi xác nhận đã trao (approve/reject/markRewardClaimPaid).
   *  - `periodKey` bỏ trống = kỳ hiện tại của phần thưởng; cho phép kỳ liền trước trong thời gian
   *    gia hạn (dealer.reward_claim_grace_days).
   *  - Idempotent: unique (userId, periodKey, rewardId) — bấm lại/2 request đồng thời chỉ tạo đúng
   *    1 yêu cầu, lần sau trả lại yêu cầu cũ (alreadyClaimed) thay vì báo "đã ghi nhận" giả.
   *  - Chỉ tính doanh số ĐÃ CHỐT (dealerVolume) — đơn chưa trả/còn tự huỷ được không đủ điều kiện.
   *  - Phần thưởng đã TẮT: kỳ hiện tại không yêu cầu được nữa; kỳ ĐÃ KẾT THÚC vẫn yêu cầu được trong
   *    gia hạn nếu phần thưởng bị tắt SAU khi kỳ đó kết thúc (rewardOpenForPeriod).
   *  - Mốc xét = threshold HIỆN TẠI của phần thưởng (không có snapshot theo kỳ); claim lưu lại
   *    threshold lúc gửi để admin duyệt theo đúng con số đó.
   */
  async claimReward(
    userId: string,
    rewardId: string,
    opts: { periodKey?: string; note?: string } = {},
    now: Date = new Date(),
  ) {
    await this.dealerContext(userId);
    const rewardRow = await this.prisma.dealerReward.findUnique({ where: { id: rewardId } });
    const reward = rewardRow && rewardView(rewardRow);
    const STOPPED = 'Phần thưởng đại lý không tồn tại hoặc đã ngừng áp dụng.';
    if (!reward) throw new NotFoundException(STOPPED);

    const cur = this.rewardPeriods(now);
    const periodKey = opts.periodKey?.trim();
    const period = periodKey
      ? DealerService.parsePeriodKey(reward.period, periodKey)
      : reward.period === 'YEAR'
        ? cur.curYear
        : cur.curQuarter;
    if (!reward.isActive && (!period || now.getTime() < period.end.getTime() || !DealerService.rewardOpenForPeriod(reward, period))) {
      throw new NotFoundException(STOPPED);
    }
    if (!period) throw new BadRequestException('Kỳ thưởng không hợp lệ cho phần thưởng này.');
    if (now.getTime() < period.start.getTime()) {
      throw new BadRequestException(`${period.label} chưa bắt đầu.`);
    }

    // Đã gửi rồi → trả lại yêu cầu cũ (kể cả khi đã quá hạn gia hạn) — không tạo trùng, không báo admin lại.
    const existing = await this.prisma.dealerRewardClaim.findFirst({
      where: { userId, rewardId: reward.id, periodKey: period.key },
    });
    if (existing) return this.claimResponse(existing, period, true);

    const graceDays = await this.claimGraceDays();
    const deadline = new Date(period.end.getTime() + graceDays * DAY_MS);
    if (now.getTime() >= deadline.getTime()) {
      throw new BadRequestException(
        `Đã hết hạn gửi yêu cầu nhận thưởng ${period.label} (hạn chót ${DealerService.vnLastDayLabel(deadline)}).`,
      );
    }

    const vol = await this.dealerVolume(userId, period.start, period.end);
    if (vol.settled < reward.threshold) {
      throw new BadRequestException(
        `Doanh số đã chốt ${period.label} của bạn (${vnd(vol.settled)}) chưa đạt mốc nhận thưởng (${vnd(reward.threshold)}).` +
          (vol.pending > 0
            ? ` Còn ${vnd(vol.pending)} từ đơn chưa thanh toán hoặc chưa đóng gói — chỉ được tính khi đơn đã thanh toán/ghi công nợ và đã đóng gói.`
            : ''),
      );
    }

    let claim: DealerRewardClaim;
    try {
      claim = await this.prisma.dealerRewardClaim.create({
        data: {
          userId,
          rewardId: reward.id,
          periodKey: period.key,
          rewardTitle: reward.title,
          rewardType: reward.type,
          rewardPeriod: reward.period,
          threshold: reward.threshold,
          volumeAtClaim: vol.settled,
          note: opts.note?.trim() || null,
        },
      });
    } catch (err) {
      // Race 2 request cùng lúc cùng qua pre-check: unique (userId, periodKey, rewardId) chặn ở DB,
      // request thua ăn P2002 → trả yêu cầu của request thắng (mirror apply/creditPayment).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const won = await this.prisma.dealerRewardClaim.findFirst({
          where: { userId, rewardId: reward.id, periodKey: period.key },
        });
        if (won) return this.claimResponse(won, period, true);
      }
      throw err;
    }

    this.logger.log(
      `Đại lý ${userId} yêu cầu nhận thưởng "${reward.title}" ${period.label} (doanh số đã chốt ${vnd(vol.settled)}) — claim ${claim.id}.`,
    );
    // Non-fatal: yêu cầu đã lưu, admin vẫn thấy ở danh sách chờ duyệt dù gửi thông báo lỗi.
    await notifyAdmins(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      {
        template: 'DEALER_REWARD_CLAIM_NEW',
        subject: `yêu cầu nhận thưởng ${claim.id}`,
        data: async () => ({
          dealer: await this.dealerLabel(claim.userId),
          reward: claim.rewardTitle,
          period: period.label,
          volume: claim.volumeAtClaim.toLocaleString('vi-VN'),
        }),
      },
    ).catch((e) => this.logger.warn(`Báo admin yêu cầu nhận thưởng ${claim.id} lỗi: ${safeErrorText(e)}`));
    return this.claimResponse(claim, period, false);
  }

  private claimResponse(claim: DealerRewardClaim, period: RewardPeriod, alreadyClaimed: boolean) {
    return {
      success: true,
      alreadyClaimed,
      claimStatus: claim.status,
      message: alreadyClaimed
        ? `Bạn đã gửi yêu cầu nhận "${claim.rewardTitle}" (${period.label}) trước đó — trạng thái: ${CLAIM_STATUS_LABEL[claim.status]}.`
        : `Đã gửi yêu cầu nhận "${claim.rewardTitle}" (${period.label}). Tubu Tree sẽ xét duyệt và báo kết quả trong mục Thông báo của app.`,
      claim: {
        id: claim.id,
        status: claim.status,
        periodKey: claim.periodKey,
        volumeAtClaim: Number(claim.volumeAtClaim),
        createdAt: claim.createdAt,
      },
      reward: { id: claim.rewardId, title: claim.rewardTitle, type: claim.rewardType, threshold: Number(claim.threshold) },
      periodKey: period.key,
      periodLabel: period.label,
      currentVolume: Number(claim.volumeAtClaim),
    };
  }

  // ── Admin: xử lý yêu cầu nhận thưởng mốc đại lý ──

  /** Danh sách yêu cầu nhận thưởng (mới nhất trước), lọc theo trạng thái, kèm thông tin đại lý. */
  async listRewardClaims(status: string | undefined, page: number, limit: number) {
    if (status && !CLAIM_STATUSES.includes(status as DealerRewardClaimStatus)) {
      throw new BadRequestException('Trạng thái yêu cầu không hợp lệ.');
    }
    const where: Prisma.DealerRewardClaimWhereInput = status ? { status: status as DealerRewardClaimStatus } : {};
    const [items, total] = await this.prisma.$transaction([
      this.prisma.dealerRewardClaim.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(page, limit) }),
      this.prisma.dealerRewardClaim.count({ where }),
    ]);
    const userIds = [...new Set(items.map((c) => c.userId))];
    const [users, apps] = userIds.length
      ? await Promise.all([
          this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, phone: true } }),
          this.prisma.dealerApplication.findMany({
            where: { userId: { in: userIds }, status: 'APPROVED' },
            orderBy: { createdAt: 'desc' },
            select: { userId: true, businessName: true },
          }),
        ])
      : [[], []];
    const userOf = new Map(users.map((u) => [u.id, u]));
    const bizOf = new Map<string, string>();
    for (const a of apps) if (!bizOf.has(a.userId)) bizOf.set(a.userId, a.businessName);
    return paginated(
      items.map((c) => ({
        ...claimView(c),
        dealer: {
          id: c.userId,
          fullName: userOf.get(c.userId)?.fullName ?? null,
          phone: userOf.get(c.userId)?.phone ?? null,
          businessName: bizOf.get(c.userId) ?? null,
        },
      })),
      page,
      limit,
      total,
    );
  }

  /**
   * Duyệt yêu cầu PENDING → APPROVED. Kiểm lại doanh số ĐÃ CHỐT của kỳ ngay lúc duyệt: đơn có thể
   * bị huỷ/trả SAU khi đại lý gửi yêu cầu — tụt dưới mốc thì chặn duyệt (admin từ chối kèm lý do).
   * Chuyển trạng thái bằng updateMany có guard status → 2 admin bấm cùng lúc chỉ 1 người thắng.
   */
  async approveRewardClaim(adminId: string, id: string, note?: string) {
    const claimRow = await this.prisma.dealerRewardClaim.findUnique({ where: { id } });
    if (!claimRow) throw new NotFoundException('Không tìm thấy yêu cầu nhận thưởng.');
    const claim = claimView(claimRow);
    if (claim.status !== 'PENDING') {
      throw new BadRequestException(`Yêu cầu đang ở trạng thái "${CLAIM_STATUS_LABEL[claim.status]}" — không thể duyệt.`);
    }
    const period = DealerService.parsePeriodKey(claim.rewardPeriod, claim.periodKey);
    if (!period) throw new BadRequestException(`Kỳ thưởng "${claim.periodKey}" không hợp lệ.`);
    const vol = await this.dealerVolume(claim.userId, period.start, period.end);
    if (vol.settled < claim.threshold) {
      throw new BadRequestException(
        `Doanh số đã chốt ${period.label} của đại lý hiện chỉ còn ${vnd(vol.settled)} (mốc ${vnd(claim.threshold)}; lúc yêu cầu ${vnd(claim.volumeAtClaim)}) — có đơn đã huỷ/trả sau khi gửi yêu cầu. Hãy kiểm tra lại hoặc từ chối kèm lý do.`,
      );
    }
    const res = await this.prisma.dealerRewardClaim.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'APPROVED', reviewedBy: adminId, reviewedAt: new Date(), ...(note?.trim() ? { adminNote: note.trim() } : {}) },
    });
    if (res.count === 0) throw new BadRequestException('Yêu cầu vừa được xử lý bởi người khác — bạn tải lại nhé.');
    this.logger.log(`Admin ${adminId} duyệt yêu cầu nhận thưởng ${id} (${claim.rewardTitle} ${period.label}).`);
    await this.notifyDealerOfClaim(claimRow, period, 'DEALER_REWARD_CLAIM_APPROVED');
    return claimView(await this.prisma.dealerRewardClaim.findUniqueOrThrow({ where: { id } }));
  }

  /** Từ chối yêu cầu PENDING → REJECTED (bắt buộc lý do, gửi kèm cho đại lý). Trạng thái cuối. */
  async rejectRewardClaim(adminId: string, id: string, reason: string) {
    const why = reason?.trim();
    if (!why) throw new BadRequestException('Nhập lý do từ chối.');
    const res = await this.prisma.dealerRewardClaim.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'REJECTED', reviewedBy: adminId, reviewedAt: new Date(), rejectionReason: why },
    });
    const claim = await this.claimAfterTransition(id, res.count, 'từ chối');
    this.logger.log(`Admin ${adminId} từ chối yêu cầu nhận thưởng ${id}: ${why}`);
    await this.notifyDealerOfClaim(claim, null, 'DEALER_REWARD_CLAIM_REJECTED', { reason: why });
    return claimView(claim);
  }

  /**
   * Mở lại yêu cầu bị từ chối nhầm: REJECTED → PENDING (quyết định Q-09). Với đại lý, từ chối là trạng thái
   * cuối (unique [userId, periodKey, rewardId] chặn gửi lại), nên đây là đường sống duy nhất thay cho sửa DB.
   * Không báo đại lý: kết quả duyệt/từ chối sau đó vẫn gửi thông báo như bình thường, và doanh số đã chốt
   * vẫn được kiểm lại lúc duyệt. Lý do từ chối cũ chuyển vào adminNote để còn dấu vết ai từ chối, vì sao.
   */
  async reopenRewardClaim(adminId: string, id: string, note?: string) {
    const row = await this.prisma.dealerRewardClaim.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy yêu cầu nhận thưởng.');
    if (row.status !== 'REJECTED') {
      throw new BadRequestException(`Yêu cầu đang ở trạng thái "${CLAIM_STATUS_LABEL[row.status]}" — chỉ mở lại được yêu cầu đã bị từ chối.`);
    }
    const trail = [
      `Mở lại ${new Date().toISOString()} bởi admin ${adminId}`,
      `lần từ chối trước${row.reviewedBy ? ` (admin ${row.reviewedBy}${row.reviewedAt ? `, ${row.reviewedAt.toISOString()}` : ''})` : ''}: ${row.rejectionReason ?? 'không ghi lý do'}`,
      note?.trim() ? `lý do mở lại: ${note.trim()}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const res = await this.prisma.dealerRewardClaim.updateMany({
      where: { id, status: 'REJECTED' },
      data: {
        status: 'PENDING',
        rejectionReason: null,
        reviewedBy: null,
        reviewedAt: null,
        adminNote: row.adminNote ? `${row.adminNote} | ${trail}` : trail,
      },
    });
    const claim = await this.claimAfterTransition(id, res.count, 'mở lại');
    this.logger.warn(`Admin ${adminId} mở lại yêu cầu nhận thưởng ${id} (${claim.rewardTitle}, kỳ ${claim.periodKey}).`);
    return claimView(claim);
  }

  /** Xác nhận đã trao thưởng: chỉ từ APPROVED → PAID. */
  async markRewardClaimPaid(adminId: string, id: string, note?: string, opts: { byStaff?: boolean } = {}) {
    // Kế toán không tự duyệt được yêu cầu (chỉ ADMIN); chặn thêm trường hợp bản ghi do chính người chi duyệt.
    if (opts.byStaff) {
      const row = await this.prisma.dealerRewardClaim.findUnique({ where: { id }, select: { reviewedBy: true, userId: true } });
      if (row && (row.reviewedBy === adminId || row.userId === adminId)) {
        throw new ForbiddenException('Không chi thưởng do chính mình duyệt hoặc của chính mình — nhờ quản trị viên.');
      }
    }
    const res = await this.prisma.dealerRewardClaim.updateMany({
      where: { id, status: 'APPROVED' },
      data: { status: 'PAID', paidBy: adminId, paidAt: new Date(), ...(note?.trim() ? { adminNote: note.trim() } : {}) },
    });
    const claim = await this.claimAfterTransition(id, res.count, 'đánh dấu đã trao');
    this.logger.log(`Admin ${adminId} xác nhận đã trao thưởng ${id} (${claim.rewardTitle}).`);
    await this.notifyDealerOfClaim(claim, null, 'DEALER_REWARD_CLAIM_PAID');
    return claimView(claim);
  }

  // ── Admin: xác nhận đã nhận chuyển khoản cho đơn đại lý trả trước ──

  /**
   * Đường ghi trả nợ chạy Serializable nên snapshot đã chụp trước lúc chờ khoá: kiểm bằng kết nối riêng (mỗi câu một snapshot mới)
   * sau khi giữ khoá, để thấy dòng lịch sử mà bên xác nhận đơn vừa commit trước khi nhả khoá.
   */
  private async assertBankRefFreeForPayment(tx: Prisma.TransactionClient, bankRef: string, own?: { userId: string; refId: string }) {
    await lockBankRef(tx, bankRef);
    const usedOrder = await findOrderUsingBankRef(this.prisma, bankRef);
    if (usedOrder) {
      throw new ConflictException(bankRefUsedByOrderMessage(bankRef, usedOrder));
    }
    if (await isBankRefOnPayment(this.prisma, bankRef, own)) {
      throw new ConflictException(`Mã giao dịch ${bankRef} đã dùng để ghi giảm công nợ. Kiểm tra lại mã hoặc bỏ trống ô mã.`);
    }
    const usedWaste = await findWasteRequestUsingBankRef(this.prisma, bankRef);
    if (usedWaste) {
      throw new ConflictException(bankRefUsedByWasteMessage(bankRef, usedWaste));
    }
  }

  /**
   * Admin xác nhận đã nhận tiền chuyển khoản cho đơn đại lý TRẢ TRƯỚC: paymentStatus UNPAID → PAID
   * (PENDING_PAYMENT thì chuyển luôn CONFIRMED — y hệt webhook đối soát Pancake onPaymentReconcile).
   * Trước đây chỉ webhook Pancake lật được PAID, nên Pancake chưa cấu hình/đối soát trượt là đơn
   * kẹt UNPAID vĩnh viễn — không bao giờ vào doanh số đã chốt (thưởng quý, mốc thưởng).
   *  - CHỈ đơn DEALER; không nhận đơn "Ghi công nợ" (thanh toán công nợ đi qua sổ công nợ —
   *    creditPayment — đơn CREDIT không bao giờ lật PAID); không nhận đơn đã huỷ/trả (P1-3: tiền về
   *    sau khi huỷ phải hoàn thủ công, không lật PAID).
   *  - Guard atomic: updateMany where paymentStatus=UNPAID + status đúng như vừa đọc → webhook /
   *    huỷ đơn / admin khác chen giữa thì count=0, không ghi gì.
   *  - Ghi vết ai/lúc nào: 1 dòng order_status_history (actorType ADMIN, actorId, createdAt, note kèm
   *    mã giao dịch ngân hàng) trong CÙNG transaction + log. Cũng set `paidAt` (cột đã có từ Task 1
   *    analytics-foundation) + ghi event `order_paid` ATOMIC trong cùng transaction (Task 5).
   */
  async confirmDealerOrderPayment(adminId: string, id: string, dto: { bankRef?: string; note?: string; byStaff?: boolean } = {}) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id }, { code: id }] },
      select: { id: true, code: true, userId: true, endCustomerKey: true, shippingAddress: true, type: true, status: true, paymentStatus: true, total: true },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
    if (dto.byStaff && (await isStaffOwnOrder(this.prisma, adminId, order))) {
      throw new ForbiddenException('Không xác nhận đã nhận tiền cho đơn của chính mình (kể cả đặt hộ bằng SĐT của bạn) — nhờ quản trị viên.');
    }
    if (order.type !== 'DEALER') throw new BadRequestException('Chỉ xác nhận thanh toán thủ công cho đơn đại lý.');
    const summary = () => ({ id: order.id, code: order.code, status: order.status, paymentStatus: order.paymentStatus });
    if (order.paymentStatus === 'PAID') {
      return { ok: true, alreadyPaid: true, message: `Đơn ${order.code} đã được ghi nhận thanh toán trước đó.`, order: summary() };
    }
    if (order.status === 'CANCELLED' || order.status === 'RETURNED') {
      throw new BadRequestException(
        `Đơn ${order.code} đã huỷ/trả — nếu đã nhận tiền, cần hoàn tiền thủ công cho đại lý, không xác nhận thanh toán.`,
      );
    }
    if (order.paymentStatus !== 'UNPAID') {
      throw new BadRequestException(`Đơn ${order.code} đang ở trạng thái thanh toán «${PAYMENT_STATUS_LABEL_VI[order.paymentStatus] ?? order.paymentStatus}» — không thể xác nhận.`);
    }
    const debit = await this.prisma.dealerCreditLedger.findFirst({
      where: { userId: order.userId, refType: 'ORDER', refId: order.id },
      select: { id: true },
    });
    if (debit) {
      throw new BadRequestException(
        `Đơn ${order.code} là đơn "Ghi công nợ" — ghi nhận thanh toán qua sổ công nợ đại lý, không xác nhận ở đây.`,
      );
    }

    const bankRef = dto.bankRef?.trim() || null;
    const adminNote = dto.note?.trim() || null;
    const toStatus = order.status === 'PENDING_PAYMENT' ? 'CONFIRMED' : order.status;
    await this.prisma.$transaction(async (tx) => {
      if (bankRef) await assertBankRefUnusedByOrder(tx, bankRef, order.id);
      // paidAt (cột DB) và occurredAt (event) phải là CÙNG một mốc thời gian — 1 `new Date()` duy
      // nhất, không phải 2 lời gọi riêng có thể lệch vài mili-giây.
      const paidAt = new Date();
      const flip = await tx.order.updateMany({
        where: { id: order.id, type: 'DEALER', paymentStatus: 'UNPAID', status: order.status },
        data: {
          paymentStatus: 'PAID',
          paidAt,
          paymentUnlinkedAt: null,
          paymentUnlinkedFirstAt: null,
          ...(toStatus !== order.status ? { status: 'CONFIRMED' as const } : {}),
        },
      });
      if (flip.count === 0) {
        throw new BadRequestException('Đơn vừa thay đổi trạng thái (thanh toán/huỷ) — bạn tải lại rồi thử lại nhé.');
      }
      if (this.analytics) {
        await this.analytics.record(tx, {
          eventName: 'order_paid',
          userId: order.userId,
          platform: 'web',
          occurredAt: paidAt,
          props: { orderId: order.id, method: 'BANK_TRANSFER', amount: order.total, orderSource: 'dealer' },
        });
      }
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: order.status,
          toStatus,
          actorType: dto.byStaff ? 'STAFF' : 'ADMIN',
          actorId: adminId,
          note: [
            `${dto.byStaff ? 'Kế toán' : 'Admin'} xác nhận đã nhận chuyển khoản (UNPAID → PAID)`,
            bankRef ? `Mã GD ${bankRef}` : null,
            adminNote,
          ]
            .filter(Boolean)
            .join(' · '),
        },
      });
    });
    await touchOrderMirror(order.id);
    this.logger.warn(
      `Admin ${adminId} xác nhận thanh toán đơn đại lý ${order.code} (${vnd(order.total)}): UNPAID → PAID, ${order.status} → ${toStatus}` +
        (bankRef ? `, mã GD ${bankRef}` : ''),
    );
    // Đơn đã lên kho kèm "CHỜ CHUYỂN KHOẢN": báo Pancake đã thanh toán (chưa lên thì đẩy luôn).
    await this.pancakeOrder
      ?.enqueuePayment(order.id)
      .catch((e) => this.logger.error(`Xếp cập nhật thanh toán Pancake lỗi cho đơn ${order.code}: ${safeErrorText(e)}`));
    if (this.notifications) {
      await this.notifications
        .notify(order.userId, 'ORDER_CONFIRMED', orderConfirmedData({ code: order.code, paymentStatus: 'PAID' }))
        .catch((e) => this.logger.warn(`notify ORDER_CONFIRMED lỗi (${order.userId}): ${safeErrorText(e)}`));
    }
    return {
      ok: true,
      alreadyPaid: false,
      message: `Đã xác nhận thanh toán đơn ${order.code}.`,
      order: { id: order.id, code: order.code, status: toStatus, paymentStatus: 'PAID' as const },
    };
  }

  /** Sau updateMany có guard: count=0 → 404 nếu không có, 400 nếu sai trạng thái; ngược lại trả bản mới. */
  private async claimAfterTransition(id: string, count: number, action: string) {
    const claim = await this.prisma.dealerRewardClaim.findUnique({ where: { id } });
    if (!claim) throw new NotFoundException('Không tìm thấy yêu cầu nhận thưởng.');
    if (count === 0) {
      throw new BadRequestException(`Yêu cầu đang ở trạng thái "${CLAIM_STATUS_LABEL[claim.status]}" — không thể ${action}.`);
    }
    return claim;
  }

  /** Báo đại lý kết quả xử lý yêu cầu (non-fatal: trạng thái đã commit, lỗi gửi chỉ log). */
  private async notifyDealerOfClaim(
    claim: DealerRewardClaim,
    period: RewardPeriod | null,
    code: 'DEALER_REWARD_CLAIM_APPROVED' | 'DEALER_REWARD_CLAIM_REJECTED' | 'DEALER_REWARD_CLAIM_PAID',
    extra: Record<string, string> = {},
  ) {
    if (!this.notifications) return;
    const label = period?.label ?? DealerService.parsePeriodKey(claim.rewardPeriod, claim.periodKey)?.label ?? claim.periodKey;
    await this.notifications
      .notify(claim.userId, code, { reward: claim.rewardTitle, period: label, ...extra })
      .catch((e) => this.logger.warn(`notify ${code} lỗi (${claim.userId}): ${safeErrorText(e)}`));
  }

  private async bonusTiers(): Promise<BonusTier[]> {
    const tiers = await this.config.get<BonusTier[]>('dealer.quarterly_bonus_tiers', [
      { min: 50_000_000, pct: 2 },
      { min: 100_000_000, pct: 3 },
      { min: 200_000_000, pct: 4 },
    ]);
    return [...tiers].sort((a, b) => a.min - b.min);
  }

  /** Bản chụp bảng bậc của quý (null = quý chưa có: chưa tính thưởng hoặc đã trả trước khi có bản chụp). */
  private async quarterTiersSnapshot(db: Pick<Prisma.TransactionClient, 'dealerQuarterBonusTier'>, quarter: string): Promise<BonusTier[] | null> {
    const row = await db.dealerQuarterBonusTier.findUnique({ where: { quarter } });
    if (!row) return null;
    return [...(row.tiers as unknown as BonusTier[])].sort((a, b) => a.min - b.min);
  }

  /**
   * Chụp bảng bậc hiện hành cho quý ở lần tính thưởng đầu tiên, rồi trả bản đang lưu. Ghi kiểu tạo-một-lần (ON CONFLICT DO
   * NOTHING) và đọc lại, nên hai lượt chạy chồng nhau cùng thấy MỘT bản chụp dù mỗi lượt đọc cấu hình ở một thời điểm.
   * Chạy ngoài transaction của từng đại lý để bản chụp không bị rollback theo một đại lý lỗi.
   */
  private async freezeQuarterTiers(quarter: string, current: BonusTier[]): Promise<BonusTier[]> {
    await this.prisma.dealerQuarterBonusTier.createMany({
      data: [{ quarter, tiers: current as unknown as Prisma.InputJsonValue }],
      skipDuplicates: true,
    });
    return (await this.quarterTiersSnapshot(this.prisma, quarter)) ?? current;
  }

  /**
   * Cron (ngày 10 tháng đầu mỗi quý — xem DealerCron): trả thưởng doanh số cho quý VỪA KẾT THÚC
   * cho mọi đại lý, CHỈ trên doanh số đã chốt (dealerVolume). Chạy trễ vài ngày để đơn đặt cuối
   * quý kịp thanh toán/đóng gói và được tính (tính theo ngày TẠO đơn, nên vẫn thuộc quý cũ).
   * Thưởng ghi vào DealerCreditLedger delta ÂM (giảm công nợ) — nhất quán với creditPayment.
   * Idempotent theo (userId, refType=QUARTER_BONUS, refId=quý) → cron chạy lại không cộng trùng.
   */
  async payoutQuarterlyBonuses(now: Date = new Date()): Promise<{ paid: number; quarter: string; failed: number }> {
    const cur = this.vnPeriodBounds(now);
    let q = cur.q - 1; // quý TRƯỚC (vừa kết thúc)
    let year = cur.year;
    if (q < 0) {
      q = 3;
      year -= 1;
    }
    const { start, end } = DealerService.vnQuarterRange(year, q);
    const quarter = `Q${q + 1}/${year}`;

    // Lần tính thưởng đầu của quý chụp bảng bậc; chạy lại (cron lỗi giữa chừng, chạy tay) dùng lại bản đã chụp.
    const sorted = await this.freezeQuarterTiers(quarter, await this.bonusTiers());
    const dealers = await this.prisma.user.findMany({ where: { role: 'DEALER' }, select: { id: true } });

    let paid = 0;
    let failed = 0;
    for (const d of dealers) {
      // Đọc doanh số + ghi thưởng trong CÙNG 1 transaction, dưới khoá advisory (đại lý, quý) dùng
      // chung với clawbackQuarterBonusForOrder: trước đây payout đọc doanh số (còn gồm đơn X) trong
      // lúc X đang bị huỷ — lần huỷ chưa thấy dòng QUARTER_BONUS (payout chưa commit) nên không thu
      // hồi, payout ghi thưởng tính cả X → giữ thưởng trên đơn đã huỷ. Có khoá thì 2 bên tuần tự:
      // payout chạy sau thấy X đã huỷ; lần huỷ chạy sau thấy dòng thưởng và thu hồi phần biên.
      let outcome: { bonusAmount: number; revenue: number } | null;
      try {
        outcome = await this.prisma.$transaction(async (tx) => {
          await DealerService.lockDealerQuarter(tx, d.id, quarter);
          // Idempotent: đã trả thưởng quý này cho đại lý này thì bỏ qua (dưới khoá → không race giữa
          // 2 lượt cron/manual chồng nhau). Unique (userId,refType,refId) + catch P2002 là lưới cuối.
          // Đã có khoản trả bù của quý (lần trả đầu thất bại, chạy tay sau khi bước bù đã trả trọn) cũng tính là đã trả.
          const existed = await tx.dealerCreditLedger.findFirst({
            where: {
              userId: d.id,
              OR: [
                { refType: 'QUARTER_BONUS', refId: quarter },
                { refType: 'QUARTER_BONUS_TOPUP', refId: { startsWith: `${quarter}:topup:` } },
              ],
            },
            select: { id: true },
          });
          if (existed) return null;
          // CHỈ doanh số đã chốt (đã thanh toán/ghi công nợ + không còn tự huỷ được) — xem dealerVolume. Tính tới seenBy và ghi
          // createdAt = seenBy (xem SETTLE_VISIBILITY_MARGIN_MS): thu hồi và trả bù coi đúng tập đơn chốt ≤ createdAt là đã tính.
          const seenBy = settledVisibleBy(now);
          const revenue = (await this.dealerVolume(d.id, start, end, tx, undefined, seenBy)).settled;
          const { bonusAmount } = bonusForRevenue(revenue, sorted);
          if (bonusAmount <= 0) return null;
          await tx.dealerCreditLedger.create({
            data: { userId: d.id, delta: -bonusAmount, refType: 'QUARTER_BONUS', refId: quarter, note: `Thưởng doanh số ${quarter}`, createdAt: seenBy },
          });
          return { bonusAmount, revenue };
        });
      } catch (err) {
        // Lưới an toàn nếu khoá advisory không có tác dụng (vd pgbouncer transaction pooling): lượt
        // thua ăn P2002 trên unique(userId,refType,refId) → coi như ĐÃ trả thưởng (bỏ qua dealer này,
        // KHÔNG throw để không chặn các dealer còn lại trong cùng lượt chạy).
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          continue;
        }
        // Lỗi của một đại lý không được chặn các đại lý sau trong cùng lượt; đại lý lỗi chạy tay lại được vì chưa có dòng thưởng.
        failed += 1;
        this.logger.error(`Trả thưởng quý ${quarter} lỗi cho đại lý ${d.id}: ${safeErrorText(err)}`, safeErrorStack(err));
        continue;
      }
      if (!outcome) continue;
      const { bonusAmount, revenue } = outcome;
      if (this.notifications) {
        await this.notifications
          .notify(d.id, 'DEALER_BONUS_PAID', {
            quarter,
            amount: bonusAmount.toLocaleString('vi-VN'),
            revenue: revenue.toLocaleString('vi-VN'),
          })
          .catch((e) => this.logger.warn(`notify thưởng quý lỗi (${d.id}): ${safeErrorText(e)}`));
      }
      paid += 1;
    }
    if (paid > 0) this.logger.log(`Đã trả thưởng quý ${quarter} cho ${paid} đại lý.`);
    if (failed > 0) {
      this.logger.error(
        `Trả thưởng quý ${quarter}: ${failed} đại lý lỗi. Cửa sổ trả bù bật (từ 10 ngày) thì bước trả bù hằng ngày trả muộn cho các đại lý này; tắt thì cần chạy tay.`,
      );
    }
    return { paid, quarter, failed };
  }

  /** Số ngày sau ngày cuối quý còn được trả bù thưởng (config, mặc định 60, kẹp 0..120; 0 hoặc dưới 10 = tắt). */
  private async topUpWindowDays(): Promise<number> {
    const raw = Number(await this.config.get<number>(DEALER_BONUS_TOPUP_WINDOW_DAYS_KEY, DEALER_BONUS_TOPUP_WINDOW_DAYS_DEFAULT));
    if (!Number.isFinite(raw) || raw < 0) return DEALER_BONUS_TOPUP_WINDOW_DAYS_DEFAULT;
    // Dưới 10 ngày thì cửa sổ kết thúc trước ngày chốt thưởng: lượt quét lúc 05:00 ngày 10 vẫn rơi vào (quét thêm một ngày sau hạn)
    // và ghi dòng thưởng trước payout, khiến payout chạy tay sau đó bỏ qua. Coi là tắt, đúng như mô tả khoá cấu hình.
    return raw < 10 ? 0 : Math.min(Math.floor(raw), 120);
  }

  /**
   * Các quý cần quét trả bù tại `now`: đã qua ngày chốt 10 (lần trả đầu đã chạy hoặc đáng lẽ đã chạy) và chưa quá
   * `windowDays` ngày kể từ hết ngày cuối quý. Còn quét thêm MỘT ngày sau mốc hết hạn (`expiresAt`): cron chạy 05:00 nên
   * đơn chốt sau 05:00 ngày cuối cửa sổ chỉ được lượt này thấy; doanh số của lượt đó vẫn cắt đúng ở `expiresAt`.
   */
  private static topUpQuarters(now: Date, windowDays: number): (RewardPeriod & { closesAt: Date; expiresAt: Date })[] {
    const DAY = 24 * 60 * 60 * 1000;
    const vnNow = new Date(now.getTime() + DealerService.VN_OFFSET);
    let q = Math.floor(vnNow.getUTCMonth() / 3);
    let year = vnNow.getUTCFullYear();
    const out: (RewardPeriod & { closesAt: Date; expiresAt: Date })[] = [];
    // Cửa sổ tối đa 120 ngày không với quá 3 quý lùi lại; chừa dư để không phụ thuộc vào mức kẹp.
    for (let i = 0; i < 6; i++) {
      const period = DealerService.quarterPeriod(year, q);
      const closesAt = period.end.getTime() + 9 * DAY; // 00:00 ngày 10 giờ VN
      const expiresAt = period.end.getTime() + windowDays * DAY;
      if (now.getTime() >= closesAt && now.getTime() < expiresAt + DAY) {
        out.push({ ...period, closesAt: new Date(closesAt), expiresAt: new Date(expiresAt) });
      }
      q -= 1;
      if (q < 0) {
        q = 3;
        year -= 1;
      }
    }
    return out;
  }

  /**
   * Bảng bậc cho bước trả bù của quý. Có bản chụp (lần trả ngày 10 đã chạy) thì dùng bản đó. Chưa có bản chụp mà đã có dòng
   * thưởng là quý trả trước khi có bản chụp: giữ bảng hiện hành. Chưa ai được trả (ngày 10 không chạy) thì đây là lần tính
   * đầu của quý: chụp bảng hiện hành.
   */
  private async tiersForTopUp(quarter: string, current: BonusTier[]): Promise<BonusTier[]> {
    const snapshot = await this.quarterTiersSnapshot(this.prisma, quarter);
    if (snapshot) return snapshot;
    const anyPaid = await this.prisma.dealerCreditLedger.findFirst({
      where: {
        OR: [
          { refType: 'QUARTER_BONUS', refId: quarter },
          { refType: 'QUARTER_BONUS_TOPUP', refId: { startsWith: `${quarter}:topup:` } },
        ],
      },
      select: { id: true },
    });
    // Có dòng thưởng nghĩa là payout vừa chụp xen vào giữa hai lần đọc: đọc lại bản chụp, chỉ khi vẫn null mới là quý trả trước khi có bản chụp.
    return anyPaid ? ((await this.quarterTiersSnapshot(this.prisma, quarter)) ?? current) : this.freezeQuarterTiers(quarter, current);
  }

  /**
   * Cron hằng ngày: trả bù thưởng quý cho đơn chốt (đóng gói + có tiền/ghi nợ) SAU lần trả ngày 10, trong cửa sổ
   * `dealer.bonus_topup_window_days` ngày sau ngày cuối quý. Chỉ trả phần do đơn chốt muộn sinh ra: nếu doanh số đã chốt
   * (cắt ở cuối cửa sổ) không lớn hơn doanh số lần trả muộn nhất đã thấy thì không trả gì (đổi bậc thưởng sau ngày 10
   * KHÔNG sinh khoản bù); nếu lớn hơn thì ghi một dòng QUARTER_BONUS_TOPUP = min(thưởng mới − phần đang giữ, thưởng mới(V) −
   * thưởng mới(V lúc trả muộn nhất)), cả hai theo bản chụp bảng bậc của quý (xem freezeQuarterTiers; quý trả trước khi có bản chụp
   * dùng bảng hiện hành), nên chênh do đổi bậc của đơn cũ không lọt vào.
   * Phần đang giữ = QUARTER_BONUS + các khoản bù + điều chỉnh thu hồi. Không bao giờ thu bớt: thu hồi vẫn chỉ qua
   * clawbackQuarterBonusForOrder. Quý chưa có dòng thưởng nào mà doanh số đã đạt bậc từ trước giờ trả ngày 10 (lần trả
   * ngày 10 không chạy được) thì ghi QUARTER_BONUS "trả muộn" và báo như thưởng thường, không gọi là đơn chốt muộn.
   *
   * Idempotent: dưới khoá advisory (đại lý, quý) dùng chung với payout và thu hồi, nên 2 lượt chồng nhau tuần tự và lượt
   * sau thấy phần chênh = 0; unique (userId, refType, refId = `quý:topup:số thứ tự`) + bắt P2002 là lưới cuối khi khoá
   * advisory không có tác dụng. createdAt của dòng bù (và dòng trả muộn) là mốc "doanh số đã tính" cho lần thu hồi sau (xem clawback), nên
   * ghi đúng mốc cắt doanh số: min(hạn cửa sổ, giờ chạy − SETTLE_VISIBILITY_MARGIN_MS).
   */
  async topUpQuarterlyBonuses(now: Date = new Date()): Promise<{ toppedUp: number; quarters: string[]; failed: number }> {
    const windowDays = await this.topUpWindowDays();
    if (windowDays <= 0) return { toppedUp: 0, quarters: [], failed: 0 };
    const periods = DealerService.topUpQuarters(now, windowDays);
    if (periods.length === 0) return { toppedUp: 0, quarters: [], failed: 0 };

    const currentTiers = await this.bonusTiers();
    const dealers = await this.prisma.user.findMany({ where: { role: 'DEALER' }, select: { id: true } });
    let toppedUp = 0;
    let failed = 0;
    for (const period of periods) {
      const tiers = await this.tiersForTopUp(period.key, currentTiers);
      const pastExpiry = now.getTime() > period.expiresAt.getTime();
      for (const d of dealers) {
        let outcome: { amount: number; revenue: number; latePayout: boolean } | null;
        try {
          outcome = await this.prisma.$transaction(async (tx) => {
            await DealerService.lockDealerQuarter(tx, d.id, period.key);
            const rows = await tx.dealerCreditLedger.findMany({
              where: {
                userId: d.id,
                OR: [
                  { refType: 'QUARTER_BONUS', refId: period.key },
                  { refType: 'QUARTER_BONUS_TOPUP', refId: { startsWith: `${period.key}:topup:` } },
                  { refType: 'QUARTER_BONUS_ADJ', refId: { startsWith: `${period.key}:` } },
                ],
              },
              select: { delta: true, refType: true, createdAt: true },
            });
            const held = Math.max(-rows.reduce((sum, r) => sum + r.delta, 0), 0);
            const paidRows = rows.filter((r) => r.refType !== 'QUARTER_BONUS_ADJ');
            // Doanh số cắt ở expiresAt (lượt quét thêm chạy sau hạn) và không quá giờ chạy − biên (đơn đang chốt dở chưa commit, xem
            // SETTLE_VISIBILITY_MARGIN_MS). Dòng ghi mang đúng mốc này, nên thu hồi coi đúng các đơn chốt ≤ mốc là đã tính.
            const countedBy = new Date(Math.min(period.expiresAt.getTime(), settledVisibleBy(now).getTime()));
            const revenue = (await this.dealerVolume(d.id, period.start, period.end, tx, undefined, countedBy)).settled;
            const bonusNow = bonusForRevenue(revenue, tiers).bonusAmount;
            // Mốc "đã thấy": lần trả muộn nhất; chưa có lần trả nào thì mốc là giờ cron trả ngày 10.
            const seenAt =
              paidRows.length > 0
                ? new Date(Math.max(...paidRows.map((r) => r.createdAt.getTime())))
                : new Date(period.closesAt.getTime() + PAYOUT_HOUR_MS);
            const seenRevenue = (await this.dealerVolume(d.id, period.start, period.end, tx, undefined, seenAt)).settled;
            const bonusSeen = bonusForRevenue(seenRevenue, tiers).bonusAmount;

            if (paidRows.length === 0 && bonusSeen > 0 && bonusNow > 0) {
              // Đã đạt bậc ngay lúc trả ngày 10 mà không có dòng thưởng: lần trả đó không chạy được. Trả trọn như payout.
              await tx.dealerCreditLedger.create({
                data: { userId: d.id, delta: -bonusNow, refType: 'QUARTER_BONUS', refId: period.key, note: `Thưởng doanh số ${period.key} (trả muộn)`, createdAt: countedBy },
              });
              return { amount: bonusNow, revenue, latePayout: true };
            }
            if (revenue <= seenRevenue) return null;
            const amount = Math.min(bonusNow - held, bonusNow - bonusSeen);
            if (amount <= 0) return null;
            const seq = rows.filter((r) => r.refType === 'QUARTER_BONUS_TOPUP').length + 1;
            await tx.dealerCreditLedger.create({
              data: {
                userId: d.id,
                delta: -amount,
                refType: 'QUARTER_BONUS_TOPUP',
                refId: `${period.key}:topup:${seq}`,
                createdAt: countedBy,
                note: `Trả bù thưởng quý ${period.key}: đơn chốt sau ngày chốt thưởng, doanh số đã chốt ${vnd(revenue)}`,
              },
            });
            return { amount, revenue, latePayout: false };
          });
        } catch (err) {
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue;
          // Lỗi của một đại lý không được chặn các đại lý sau. Chưa có dòng nào được ghi nên lượt cron hôm sau thử lại, trừ lượt quét
          // sau hạn: quý đó không còn được quét nữa nên phải chạy tay hoặc đối soát.
          failed += 1;
          const after = pastExpiry ? ' Đã hết cửa sổ trả bù: cần chạy tay hoặc đối soát.' : '';
          this.logger.error(`Trả bù thưởng ${period.key} lỗi cho đại lý ${d.id}: ${safeErrorText(err)}.${after}`, safeErrorStack(err));
          continue;
        }
        if (!outcome) continue;
        toppedUp += 1;
        this.logger.log(`Trả bù thưởng ${period.key} ${vnd(outcome.amount)} cho đại lý ${d.id} (doanh số đã chốt ${vnd(outcome.revenue)}).`);
        if (this.notifications) {
          await this.notifications
            .notify(d.id, outcome.latePayout ? 'DEALER_BONUS_PAID' : 'DEALER_BONUS_TOPUP', {
              quarter: period.key,
              amount: outcome.amount.toLocaleString('vi-VN'),
              revenue: outcome.revenue.toLocaleString('vi-VN'),
            })
            .catch((e) => this.logger.warn(`notify trả bù thưởng lỗi (${d.id}): ${safeErrorText(e)}`));
        }
      }
    }
    if (failed > 0) this.logger.error(`Trả bù thưởng: ${failed} lượt đại lý lỗi (quý ${periods.map((p) => p.key).join(', ')}), quý còn trong cửa sổ thì lượt cron sau thử lại, quý đã hết cửa sổ cần chạy tay (xem log từng đại lý).`);
    return { toppedUp, quarters: periods.map((p) => p.key), failed };
  }

  /**
   * Khoá advisory theo (đại lý, quý) — tự nhả khi transaction kết thúc. Dùng chung cho
   * payoutQuarterlyBonuses và clawbackQuarterBonusForOrder để trả thưởng và thu hồi của CÙNG 1 quý
   * không bao giờ đọc doanh số chéo nhau.
   */
  private static async lockDealerQuarter(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, userId: string, quarter: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${userId}:${quarter}`}))`;
  }

  /**
   * Thu hồi thưởng doanh số quý khi 1 đơn đại lý bị huỷ/trả SAU khi quý của đơn (theo createdAt,
   * giờ VN — đúng cách payoutQuarterlyBonuses gom đơn) đã được trả thưởng. Không có bước này thì
   * đặt đơn to cuối quý (trả tiền + đóng gói) → nhận thưởng ngày 10 → trả hàng/hoàn tiền là giữ
   * nguyên phần thưởng tính trên chính đơn đó.
   *
   * Thu hồi theo PHẦN BIÊN của chính đơn này, KHÔNG tính lại cả quý:
   *   clawback = min(thưởng còn giữ, bonus(Vtrước) − bonus(Vtrước − đơn))
   * với Vtrước = doanh số ĐÃ CHỐT ngay trước lần huỷ = doanh số các đơn khác (dealerVolume qua `tx`,
   * loại hẳn đơn này theo id) + tiền hàng đơn này (total − shippingFee, cùng cách dealerVolume tính). Tính lại cả quý (bản trước) phạt nhầm quý trả
   * thưởng theo quy tắc CŨ (mọi đơn chưa huỷ đều tính): lần huỷ đầu tiên thu luôn cả phần chênh giữa
   * 2 quy tắc. CHỈ thu khi đơn ĐANG được tính vào doanh số đã chốt ngay trước lần huỷ: trạng thái cũ
   * (ảnh chụp `order.status` trước lần lật) ∈ PACKED/SHIPPING/DELIVERED và (đã PAID — theo
   * `opts.paidBeforeReversal` của guard hoàn tiền, mặc định ảnh chụp paymentStatus — hoặc là đơn ghi
   * công nợ có dòng ledger ORDER). Cùng bậc/công thức với payout: bản chụp bảng bậc của quý (quý chưa có bản chụp thì bonusTiers).
   * "Doanh số đã chốt" ở đây là doanh số MÀ LẦN TRẢ THƯỞNG ĐÃ THẤY: đơn (kể cả "các đơn khác") chỉ tính khi đã chốt
   * (lên PACKED + có tiền/ghi nợ) không muộn hơn createdAt của dòng QUARTER_BONUS — xem wasCountedByPayout/settledAtByOrder.
   * Thưởng còn giữ = dòng QUARTER_BONUS + mọi dòng QUARTER_BONUS_TOPUP (trả bù, xem topUpQuarterlyBonuses) + mọi dòng
   * QUARTER_BONUS_ADJ của quý; mốc "đã chốt" là lần trả muộn nhất (thưởng gốc hoặc khoản bù mới nhất); thu hồi ghi 1 dòng
   * QUARTER_BONUS_ADJ delta DƯƠNG (tăng lại công nợ). Không bao giờ điều chỉnh tăng.
   *
   * BẮT BUỘC gọi trong transaction của lần lật trạng thái (OrderReversalService.reverseFinancials):
   *  - khoá advisory (đại lý, quý) TRƯỚC mọi lần đọc — xếp hàng với payout của quý đó và với lần
   *    huỷ khác cùng quý; rồi khoá dòng QUARTER_BONUS (FOR UPDATE). Lượt sau đọc lại (READ COMMITTED,
   *    câu lệnh mới) đơn đã huỷ + dòng ADJ đã commit của lượt trước → tổng các phần biên telescoping
   *    = bonus(V) − bonus(V − các đơn đã huỷ), không thu trùng.
   *  - idempotent theo unique (userId, refType, refId=`${quarter}:${orderId}`) qua createMany
   *    skipDuplicates (ON CONFLICT DO NOTHING — KHÔNG ném P2002, vốn làm hỏng cả transaction
   *    Postgres đang dở).
   * Báo đại lý (DEALER_BONUS_ADJUSTED) chỉ SAU KHI transaction đã commit — xem notifyBonusAdjustedAfterCommit.
   */
  async clawbackQuarterBonusForOrder(
    tx: Prisma.TransactionClient,
    order: {
      id: string;
      code?: string | null;
      userId: string;
      type: string;
      createdAt: Date;
      total: number;
      shippingFee: number;
      status: string;
      paymentStatus: string;
    },
    opts: { paidBeforeReversal?: boolean } = {},
  ): Promise<{ quarter: string | null; clawedBack: number }> {
    if (order.type !== 'DEALER') return { quarter: null, clawedBack: 0 };
    const { q, year, qStart, qEnd } = this.vnPeriodBounds(new Date(order.createdAt));
    const quarter = `Q${q + 1}/${year}`;

    await DealerService.lockDealerQuarter(tx, order.userId, quarter);
    // Mọi dòng đã trả của quý: thưởng gốc + các khoản trả bù. Mốc doanh số đã tính là lần trả MUỘN NHẤT.
    const payRows = await tx.$queryRaw<{ id: string; delta: number; createdAt: Date }[]>`
      SELECT "id", "delta", "createdAt" FROM "dealer_credit_ledgers"
      WHERE "userId" = ${order.userId}
        AND (("refType" = 'QUARTER_BONUS' AND "refId" = ${quarter})
          OR ("refType" = 'QUARTER_BONUS_TOPUP' AND "refId" LIKE ${`${quarter}:topup:%`}))
      FOR UPDATE`;
    if (payRows.length === 0) return { quarter, clawedBack: 0 }; // quý chưa trả thưởng → payout sau tự tính đúng

    const adjustments = await tx.dealerCreditLedger.findMany({
      where: { userId: order.userId, refType: 'QUARTER_BONUS_ADJ', refId: { startsWith: `${quarter}:` } },
      select: { delta: true },
    });
    // Thưởng ghi delta âm, thu hồi ghi delta dương → thưởng còn giữ = -(tổng delta).
    const heldBonus = -(payRows.reduce((s, r) => s + Number(r.delta), 0) + adjustments.reduce((s, a) => s + a.delta, 0));
    if (heldBonus <= 0) return { quarter, clawedBack: 0 };

    if (!(await this.wasCountedBeforeReversal(tx, order, opts.paidBeforeReversal))) {
      return { quarter, clawedBack: 0 }; // đơn không nằm trong doanh số đã chốt → thưởng không tính trên nó
    }
    // createdAt của mỗi dòng thưởng/trả bù là đúng mốc cắt doanh số của lượt ghi nó (xem SETTLE_VISIBILITY_MARGIN_MS) nên
    // createdAt của dòng muộn nhất là mốc "doanh số đã tính". Đơn (và các đơn khác) chốt sau mốc đó chưa từng góp vào
    // thưởng đã trả: không được thu hồi vì chúng, và không được làm "doanh số các đơn khác" phình ra khiến phần biên của
    // đơn đã tính bị thu quá tay.
    const payoutAt = new Date(Math.max(...payRows.map((r) => new Date(r.createdAt).getTime())));
    if (!(await this.wasCountedByPayout(tx, order, payoutAt, opts.paidBeforeReversal))) {
      return { quarter, clawedBack: 0 };
    }

    const others = (await this.dealerVolume(order.userId, qStart, qEnd, tx, order.id, payoutAt)).settled;
    const before = others + order.total - order.shippingFee;
    const tiers = (await this.quarterTiersSnapshot(tx, quarter)) ?? (await this.bonusTiers());
    const marginal = bonusForRevenue(before, tiers).bonusAmount - bonusForRevenue(others, tiers).bonusAmount;
    const clawback = Math.min(heldBonus, marginal);
    if (clawback <= 0) return { quarter, clawedBack: 0 };

    const refId = `${quarter}:${order.id}`;
    const created = await tx.dealerCreditLedger.createMany({
      data: [
        {
          userId: order.userId,
          delta: clawback,
          refType: 'QUARTER_BONUS_ADJ',
          refId,
          note: `Điều chỉnh thưởng doanh số ${quarter} (huỷ/trả đơn ${order.code ?? order.id})`,
        },
      ],
      skipDuplicates: true,
    });
    if (created.count === 0) return { quarter, clawedBack: 0 };
    this.logger.warn(
      `Thu hồi ${vnd(clawback)} thưởng ${quarter} của đại lý ${order.userId} do huỷ/trả đơn ${order.code ?? order.id} ` +
        `(phần biên ${vnd(marginal)}: doanh số đã chốt ${vnd(before)} → ${vnd(others)}; thưởng còn giữ ${vnd(heldBonus)} → ${vnd(heldBonus - clawback)}).`,
    );
    this.notifyBonusAdjustedAfterCommit(order.userId, refId, {
      quarter,
      amount: clawback.toLocaleString('vi-VN'),
      order_code: order.code ?? order.id,
      remaining: (heldBonus - clawback).toLocaleString('vi-VN'),
    });
    return { quarter, clawedBack: clawback };
  }

  /**
   * Đơn có nằm trong doanh số ĐÃ CHỐT ngay trước lần huỷ không (cùng định nghĩa dealerVolume):
   * trạng thái cũ PACKED/SHIPPING/DELIVERED, chưa REFUNDED/FAILED, và (đã PAID hoặc ghi công nợ).
   */
  private async wasCountedBeforeReversal(
    tx: Pick<Prisma.TransactionClient, 'dealerCreditLedger'>,
    order: { id: string; userId: string; status: string; paymentStatus: string },
    paidBeforeReversal?: boolean,
  ): Promise<boolean> {
    if (!DEALER_SETTLED_STATUSES.includes(order.status)) return false;
    if (order.paymentStatus === 'REFUNDED' || order.paymentStatus === 'FAILED') return false;
    if (paidBeforeReversal ?? order.paymentStatus === 'PAID') return true;
    const debit = await tx.dealerCreditLedger.findFirst({
      where: { userId: order.userId, refType: 'ORDER', refId: order.id },
      select: { id: true },
    });
    return !!debit;
  }

  /** Đơn đã chốt (đủ điều kiện tính thưởng) từ TRƯỚC hoặc đúng lúc lần trả thưởng `payoutAt` chưa. */
  private async wasCountedByPayout(
    tx: Pick<Prisma.TransactionClient, 'order' | 'dealerCreditLedger' | 'orderStatusHistory'>,
    order: { id: string; userId: string; createdAt: Date; paymentStatus: string },
    payoutAt: Date,
    paidBeforeReversal?: boolean,
  ): Promise<boolean> {
    const paid = paidBeforeReversal ?? order.paymentStatus === 'PAID';
    const creditAtById = new Map<string, Date>();
    let paidAt: Date | null = null;
    if (paid) {
      paidAt = (await tx.order.findUnique({ where: { id: order.id }, select: { paidAt: true } }))?.paidAt ?? null;
    } else {
      const debit = await tx.dealerCreditLedger.findFirst({
        where: { userId: order.userId, refType: 'ORDER', refId: order.id },
        select: { createdAt: true },
      });
      if (debit?.createdAt) creditAtById.set(order.id, debit.createdAt);
    }
    const createdAt = new Date(order.createdAt);
    const at = await this.settledAtByOrder(tx, [{ id: order.id, createdAt, paidAt, paid }], creditAtById);
    return at.get(order.id)!.getTime() <= payoutAt.getTime();
  }

  /** Lịch kiểm tra (ms) trước khi báo điều chỉnh thưởng — xem notifyBonusAdjustedAfterCommit. */
  private static readonly ADJ_NOTIFY_DELAYS_MS = [1_000, 5_000, 30_000, 120_000];

  /**
   * Báo đại lý khoản thưởng quý bị thu hồi — CHỈ khi transaction huỷ/trả đơn đã commit. Thu hồi chạy
   * giữa transaction của caller (OrderReversalService) nên không gửi ngay được: gửi rồi transaction
   * rollback là báo một khoản thu hồi không có thật. Lên lịch kiểm tra NGOÀI tx: dòng
   * QUARTER_BONUS_ADJ (unique theo refId) chỉ đọc được sau commit → thấy thì báo đúng 1 lần; sau vài
   * lần vẫn không thấy (đã rollback) thì bỏ. Best-effort: tiến trình tắt giữa chừng thì mất thông báo,
   * nhưng khoản điều chỉnh vẫn hiện trong sổ công nợ (ghi chú kèm mã đơn).
   */
  private notifyBonusAdjustedAfterCommit(userId: string, refId: string, data: Record<string, string>) {
    if (!this.notifications) {
      this.logger.warn(`NotificationsService chưa wiring — không báo được đại lý ${userId} về điều chỉnh thưởng ${refId}.`);
      return;
    }
    const delays = DealerService.ADJ_NOTIFY_DELAYS_MS;
    const attempt = (i: number) => {
      const t = setTimeout(() => {
        void (async () => {
          let committed = false;
          try {
            committed = !!(await this.prisma.dealerCreditLedger.findFirst({
              where: { userId, refType: 'QUARTER_BONUS_ADJ', refId },
              select: { id: true },
            }));
          } catch (e) {
            this.logger.warn(`Kiểm tra điều chỉnh thưởng ${refId} lỗi: ${safeErrorText(e)}`);
          }
          if (committed) {
            await this.notifications!
              .notify(userId, 'DEALER_BONUS_ADJUSTED', data)
              .catch((e) => this.logger.warn(`notify DEALER_BONUS_ADJUSTED lỗi (${userId}): ${safeErrorText(e)}`));
            return;
          }
          if (i + 1 < delays.length) attempt(i + 1);
          else this.logger.warn(`Không thấy dòng điều chỉnh thưởng ${refId} sau ${delays.length} lần — coi như đã rollback, không báo.`);
        })();
      }, delays[i]);
      t.unref?.();
    };
    attempt(0);
  }

  // ── Mẫu đơn lưu sẵn (#64) ──
  async listTemplates(userId: string) {
    await this.dealerContext(userId);
    return this.prisma.dealerOrderTemplate.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async saveTemplate(userId: string, name: string, items: { variationId: string; quantity: number }[]) {
    await this.dealerContext(userId);
    const clean = (items ?? [])
      .filter((i) => i?.variationId && Number(i.quantity) > 0)
      .map((i) => ({ variationId: String(i.variationId), quantity: Math.floor(Number(i.quantity)) }));
    if (clean.length === 0) throw new BadRequestException('Mẫu đơn trống.');
    return this.prisma.dealerOrderTemplate.create({
      data: { userId, name: name.trim() || 'Mẫu đơn', items: clean },
    });
  }

  async deleteTemplate(userId: string, id: string) {
    await this.dealerContext(userId);
    // deleteMany theo (id,userId) → chỉ xoá mẫu của chính mình, không lộ mẫu người khác.
    const res = await this.prisma.dealerOrderTemplate.deleteMany({ where: { id, userId } });
    if (res.count === 0) throw new BadRequestException('Không tìm thấy mẫu đơn.');
    return { ok: true };
  }

  // ── Helpers ──
  /**
   * Giá đại lý cho 1 variation: ƯU TIÊN giá riêng theo bậc đã nhập (Variation.dealerPrices[tierId]),
   * fallback giá lẻ × (1 - chiết khấu bậc). Cho phép admin đặt giá B2B cố định khác công thức %.
   */
  private unitPrice(
    v: { retailPrice: number; dealerPrices?: unknown },
    tierId: string | undefined,
    discountPct: number,
  ): number {
    const override = tierId ? (v.dealerPrices as Record<string, number> | null)?.[tierId] : undefined;
    if (typeof override === 'number' && override > 0) return override;
    return Math.round(v.retailPrice * (1 - discountPct));
  }

  private async dealerContext(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.role !== 'DEALER') throw new ForbiddenException('Tài khoản chưa được duyệt làm đại lý.');
    const tierId = (user.metadata as { dealerTierId?: string } | null)?.dealerTierId;
    const tier = tierId ? await this.prisma.dealerTier.findUnique({ where: { id: tierId } }) : null;

    const maxDiscount = await this.config.get<number>('dealer.max_discount_pct', DEALER_MAX_DISCOUNT_PCT_DEFAULT);
    const rules = (tier?.discountRules as { default?: number } | undefined) ?? {};
    const discountPct = Math.min(rules.default ?? 0.2, maxDiscount);
    return { discountPct, tier };
  }
}
