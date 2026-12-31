import { safeErrorText } from '../../common/prisma-log-safe';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Address, Order, Prisma } from '@prisma/client';
import { floorMoneyByRateChecked } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { PricingService } from '../pricing/pricing.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PancakeOrderService } from '../integrations/pancake/pancake-order.service';
import { WalletLedgerService } from '../wallet/wallet-ledger.service';
import { reserveVariationStock } from '../catalog/variation-stock';
import { isPancakeFulfilledLine } from '../integrations/pancake/pancake-fulfilment';
import {
  assertVariationsSellable,
  isProductDiscontinuedError,
  isSellableVariation,
  productDiscontinuedError,
} from '../cart/sellable';
import { AnalyticsEventsService } from '../analytics/analytics-events.service';
import {
  DEFAULT_PENDING_PAYMENT_TTL_HOURS,
  MAX_TTL_HOURS,
  MIN_TTL_HOURS,
  PENDING_PAYMENT_TTL_KEY,
} from '../orders/pending-payment-expiry.cron';
import { customerPayBy } from '../orders/pending-payment-ttl';
import { CRON_TZ } from '../../common/cron-tz';
import { generateUniqueOrderCode } from '../../common/order-code';
import { formatVnDate, startOfVnDay, vnDateKey, vnDaysBetween } from '../../common/vn-time';
import {
  isPartnerOwnedVariation,
  partnerGoodsError,
  partnerGoodsMessage,
} from '../cart/partner-goods';
import { overStockText } from '../cart/cart.stock-message';
import { TrackCron } from '../../common/cron-run/track-cron';
import { publicImage } from '../../common/public-image';
import { intervalCandidates, SMART_INTERVAL_ENABLED_KEY, SMART_INTERVAL_LOOKBACK_DAYS, SMART_INTERVAL_MAX } from './smart-interval';
import { SUBSCRIPTION_ORDER_NOTE, composeSubscriptionNote } from './subscription-note';
import { touchOrderMirror } from '../integrations/mss/mss-order-mirror.touch';
import {
  composeFlowerNote,
  dayMonth,
  FLOWER_ZONE_FLAG,
  isChodeliMuaHoSku,
  isDayOff,
  isHcmAddress,
  storedFlowerOf,
  validateFlowerOrder,
  type DaysOff,
  type FlowerOrderValue,
  type ZoneDaysOff,
} from '@tubutree/shared-types';
import { fulfillerOf } from '../checkout/checkout-split';
import { BANK_TRANSFER_PAUSED_MESSAGE, bankTransferPaused } from '../checkout/bank-transfer-pause';
import { assertOrderingOpen, orderingPaused } from '../checkout/ordering-pause';
import {
  assertZoneHcmOnly,
  loadZoneHcmPolicy,
  type ZoneHcmPolicy,
} from '../checkout/zone-delivery-rules';
import { zoneCutoffOf, zoneDaysOffOf } from '../catalog/zone-storefronts';
import {
  DEFAULT_MERCHANT_COMMISSION_PCT,
  DEFAULT_MERCHANT_SHIPPING_FEE,
} from '../merchant/merchant-config';
import { merchantOrderRecipient } from '../merchant/partner-store';
import {
  addDaysKey,
  deliveryOfRunAt,
  isFlowerSlot,
  parsePrograms,
  programSettingsError,
  PARTNER_PROGRAMS_KEY,
  PROGRAM_INTERVAL_WEEKS,
  programDeliveryDate,
  programFoodPayload,
  isSubscribeProgram,
  programLineStage,
  programNextRunAt,
  programOfStorefrontSlug,
  programRunAfterDelivery,
  programScheduledRunKey,
  programShippingFee,
  programWelcomeTaken,
  PROGRAM_STOREFRONT_SLUG,
  runAtOfDelivery,
  storedProgramDelivery,
  SUBSCRIBE_PROGRAMS,
  type ProgramHistoryOrder,
  type ProgramSettings,
  type SubscribeProgram,
} from './partner-programs';

/** Phương thức trả cho gói định kỳ (Q-13). Cổng ZaloPay/VNPAY cần khách thao tác mỗi kỳ nên không nhận. */
export const SUBSCRIPTION_PAYMENT_METHODS = ['COD', 'WALLET', 'BANK_TRANSFER'] as const;
export type SubscriptionPaymentMethod = (typeof SUBSCRIPTION_PAYMENT_METHODS)[number];

/** Chu kỳ giao hợp lệ (tuần) của hàng Tubu (Refill Sống Xanh) và hộp định kỳ. Gói chương trình đối tác dùng `PROGRAM_INTERVAL_WEEKS`. */
export const SUBSCRIPTION_INTERVAL_WEEKS = [4, 6, 8, 10] as const;

/** Mọi chu kỳ DTO gói lẻ nhận (hàng Tubu + chương trình đối tác); dịch vụ kiểm lại theo loại gói. */
export const ANY_SUBSCRIPTION_INTERVAL_WEEKS: readonly number[] = [
  ...new Set<number>([...PROGRAM_INTERVAL_WEEKS, ...SUBSCRIPTION_INTERVAL_WEEKS]),
].sort((a, b) => a - b);

/** Đối tác tự giao chỉ nhận COD hoặc Ví Tubu (checkout-split `MERCHANT_METHODS`), nên gói chương trình đối tác cũng vậy. */
const PROGRAM_PAYMENT_METHODS: readonly string[] = ['COD', 'WALLET'];
const PROGRAM_PAYMENT_MESSAGE =
  'Hàng do nhà cung cấp tự giao chỉ thanh toán được khi nhận hàng (COD) hoặc bằng Ví Tubu.';
const PROGRAM_STORE_PAUSED_MESSAGE = 'Gian hàng đang tạm nghỉ, bạn đặt định kỳ lại sau nhé.';
const PROGRAM_FLOWER_CLOSED_MESSAGE = 'Khu hoa chưa mở, chưa đặt hoa định kỳ được.';
const PROGRAM_CLOSED_MESSAGE = 'Đặt định kỳ của gian hàng này đang tạm ngưng, bạn thử lại sau nhé.';
const PROGRAM_ZONE_UPDATING_MESSAGE = 'Khu giao đang cập nhật, bạn thử lại sau nhé.';
/**
 * Gói chương trình mà món không còn thuộc chương trình (món sang gian hàng khác, gian hàng thôi tự giao). Gói này vốn được đặt định kỳ hợp lệ,
 * nên không dùng câu "hàng gian hàng đối tác không đặt định kỳ được" của hàng đối tác ngoài chương trình.
 */
const programItemGoneMessage = (productName: string): string =>
  `Sản phẩm "${productName}" không còn trong chương trình đặt định kỳ của gian hàng`;

const intervalText = (weeks: number): string =>
  weeks === 1 ? 'mỗi tuần' : weeks === 4 ? 'mỗi tháng' : `${weeks} tuần một lần`;

/** Khách chỉ được hẹn ngày bắt đầu trong khoảng này (tính theo ngày giờ Việt Nam). */
export const MAX_START_DAYS_AHEAD = 60;

/** Dời ngày giao kỳ tới (`nextRunDate` của PATCH): từ ngày mai tới chừng này ngày tới, giờ Việt Nam. */
export const RESCHEDULE_MAX_DAYS_AHEAD = 90;

/** Cùng trần số lượng một dòng giỏ hàng (cart.dto). */
export const MAX_SUBSCRIPTION_QUANTITY = 999;

/**
 * Hạn mức đơn COD — bằng hằng số ở checkout.service (đơn kỳ không đi qua checkout nên phải tự chặn, không thì gói
 * số lượng lớn lách được hạn mức COD).
 */
export const SUBSCRIPTION_COD_MAX = 5_000_000;

/** Giờ VN cron processDue chạy mỗi ngày; setStatus dựa vào mốc này để biết bật lại có kịp đơn hôm nay không. */
export const SUBSCRIPTION_CRON_HOUR_VN = 3;
/** Cron mỗi đêm quét tối đa PAGE gói/trang, tối đa MAX_PAGES trang (chặn vòng lặp vô hạn nếu dữ liệu bất thường). */
const DUE_PAGE_SIZE = 200;
const DUE_MAX_PAGES = 50;

/** Số đêm thử lại một kỳ vì hết hàng/lỗi tạm thời trước khi bỏ kỳ (subscribe.stock_retry_days; 0 = không thử lại). */
export const STOCK_RETRY_DAYS_KEY = 'subscribe.stock_retry_days';
export const DEFAULT_STOCK_RETRY_DAYS = 3;
const MAX_STOCK_RETRY_DAYS = 7;

interface CreateSubInput {
  variationId: string;
  quantity: number;
  intervalWeeks: number;
  addressId: string;
  /**
   * YYYY-MM-DD giờ Việt Nam; bỏ trống hoặc hôm nay = tạo đơn đầu ngay. Gói chương trình đối tác: là NGÀY GIAO kỳ đầu (đơn lên trước
   * một ngày); bỏ trống hoặc ngày giao sớm nhất = ra đơn đầu ngay.
   */
  startDate?: string;
  paymentMethod?: SubscriptionPaymentMethod;
  /** Gói Hoa: khung giờ giao (FLOWER_DELIVERY_SLOTS), bắt buộc. */
  deliverySlot?: string;
  /** Gói Hoa: lời chúc in thiệp mỗi kỳ, tuỳ chọn. */
  cardMessage?: string | null;
}

interface UpdateSubInput {
  quantity?: number;
  intervalWeeks?: number;
  addressId?: string;
  paymentMethod?: SubscriptionPaymentMethod;
  /** Chỉ gói Hoa. */
  deliverySlot?: string;
  /** Chỉ gói Hoa; chuỗi rỗng hoặc null = bỏ lời chúc. */
  cardMessage?: string | null;
  /** YYYY-MM-DD giờ Việt Nam: ngày giao kỳ tới mới, thắng ngày do đổi chu kỳ tính ra. */
  nextRunDate?: string;
  /** Gói chương trình đối tác: YYYY-MM-DD ngày GIAO kỳ tới, thay cho `nextRunDate` (máy chủ lùi một ngày ra ngày lên đơn). */
  nextDeliveryDate?: string;
  /** ISO của `nextRunAt` khách đang thấy; bắt buộc khi có `nextRunDate`/`nextDeliveryDate`. */
  expectedNextRunAt?: string;
}

/**
 * Đánh dấu riêng lỗi hết hàng khi tạo đơn định kỳ (khác BadRequestException chung) để
 * runCycle phân biệt được và báo user — hết hàng CÓ THỂ là tạm thời nên KHÔNG pause
 * lịch như nhánh isActive=false/địa chỉ hỏng, chỉ báo rồi để cron thử lại chu kỳ sau.
 */
export class SubscriptionOutOfStockError extends Error {}
/** Địa chỉ của gói đã mất/không còn thuộc khách lúc sinh đơn kỳ. */
export class SubscriptionAddressError extends Error {}
/**
 * Sản phẩm của gói đã thành hàng của gian hàng đối tác: không có giảm giá định kỳ, gói tạm dừng. `inProgram`: gói chương trình mà món đã rời
 * chương trình; vẫn tạm dừng (mã `partner_goods`) nhưng câu báo nói đúng chuyện đó.
 */
export class SubscriptionPartnerGoodsError extends Error {
  constructor(
    readonly productName: string,
    readonly inProgram = false,
  ) {
    super(
      inProgram
        ? programItemGoneMessage(productName)
        : partnerGoodsMessage('SUBSCRIPTION', productName),
    );
  }
}
/** Ví Tubu không đủ trả đơn kỳ: không sinh đơn nợ, gói tạm dừng. */
export class SubscriptionWalletShortError extends Error {}
/** Đơn kỳ trả COD vượt hạn mức COD: không sinh đơn, gói tạm dừng. */
export class SubscriptionCodLimitError extends Error {}

export const COD_LIMIT_TEXT = `${SUBSCRIPTION_COD_MAX.toLocaleString('vi-VN')}đ`;

export const WALLET_SHORT_MESSAGE = 'Số dư Ví Tubu không đủ để thanh toán đơn định kỳ.';

/** Món nằm trong hộp: lịch, địa chỉ, cách trả sửa cho cả hộp, không sửa riêng một món. */
export const BOXED_MESSAGE = 'Món này nằm trong một hộp định kỳ, hãy sửa lịch của cả hộp.';
export const SCHEDULE_CHANGED_MESSAGE = 'Lịch giao vừa thay đổi, hãy tải lại rồi thử lại.';

const RUN_NOW_TODAY_MESSAGE = 'Gói này đã có đơn hôm nay, kỳ sau Tubu giao theo lịch nhé.';
const RUN_NOW_INACTIVE_MESSAGE = 'Chỉ đặt kỳ này ngay khi lịch đang chạy.';

/** Mã lỗi ổn định cho FE: đã có gói còn chạy cùng SP + địa chỉ (C-057, Q-13). */
export const SUBSCRIPTION_DUPLICATE = 'SUBSCRIPTION_DUPLICATE';

/** `pausedReason` khi khách tự bấm Tạm dừng; các mã hệ thống tự dừng là `SystemPauseCode`. Giao diện đọc cả hai qua app-core/subscription-pause-copy. */
const CUSTOMER_PAUSE_REASON = 'customer';
/** Khớp `SUBSCRIPTION_PAUSE_REASONS` (trừ 'customer') của app-core: subscription-pause-copy.spec.ts đọc dòng này để bắt lệch. */
export type SystemPauseCode =
  | 'inactive_product'
  | 'invalid_address'
  | 'partner_goods'
  | 'insufficient_wallet'
  | 'cod_limit';

/** Trạng thái nằm trong partial unique index subscriptions_user_variation_address_open_key. */
export const OPEN_STATUSES = ['ACTIVE', 'PAUSED'];

// Gói ACTIVE mới tạo trong khoảng này vẫn tính vào bậc giảm dù chưa ra đơn.
const TIER_WINDOW_DAYS = 35;
/** Gói đã ra đơn trong chừng này ngày vẫn được tính vào bậc (chu kỳ dài nhất 10 tuần = 70 ngày, cộng 7 ngày thử lại hết hàng, cộng 2 ngày dư cho lô cron). */
const TIER_LAST_ORDER_DAYS = 79;

export function subscriptionDuplicateError(open: { id: string; status: string }, productName: string): ConflictException {
  const message =
    open.status === 'PAUSED'
      ? `Bạn đã có gói giao định kỳ "${productName}" tới địa chỉ này đang tạm dừng, hãy bật lại gói đó thay vì tạo gói mới.`
      : `Bạn đã có gói giao định kỳ "${productName}" tới địa chỉ này, hãy sửa gói đó hoặc chọn địa chỉ khác.`;
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: SUBSCRIPTION_DUPLICATE,
    message,
    subscriptionId: open.id,
  });
}

export function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'P2002';
}

/** P2002 trên khoá idempotency của đơn (một kỳ một đơn), không phải trùng mã đơn hay khoá khác. */
export function isIdempotencyViolation(err: unknown): boolean {
  return (
    isUniqueViolation(err) &&
    JSON.stringify((err as { meta?: { target?: unknown } }).meta?.target ?? '').includes(
      'idempotencyKey',
    )
  );
}

type DiscountTier = { minActive: number; pct: number };

/**
 * Bậc giảm kế tiếp của thang `subscribe.discount_tiers`: bậc có ngưỡng gói nhỏ nhất vượt số gói đang tính và % cao hơn % đang áp.
 * Cấu hình hỏng (không phải mảng, bậc thiếu số) thì bỏ qua bậc đó; không còn bậc nào cao hơn thì null.
 */
export function nextDiscountTier(tiers: unknown, activeCount: number, currentPct: number): { countNeeded: number; discountPct: number } | null {
  if (!Array.isArray(tiers)) return null;
  let best: DiscountTier | null = null;
  for (const t of tiers as Partial<DiscountTier>[]) {
    if (!t || !Number.isInteger(t.minActive) || typeof t.pct !== 'number' || !Number.isFinite(t.pct)) continue;
    const tier = t as DiscountTier;
    if (tier.minActive <= activeCount || tier.pct <= currentPct) continue;
    if (!best || tier.minActive < best.minActive || (tier.minActive === best.minActive && tier.pct > best.pct)) best = tier;
  }
  return best ? { countNeeded: best.minActive - activeCount, discountPct: best.pct } : null;
}

export function isAddressFkViolation(err: unknown): boolean {
  const e = err as { code?: string; meta?: { field_name?: string } } | null;
  return e?.code === 'P2003' && String(e.meta?.field_name ?? '').includes('addressId');
}

/** Dòng gói đọc dưới khoá FOR UPDATE trong tx sinh đơn — nguồn duy nhất cho số lượng/địa chỉ/cách trả. */
export interface LockedSubRow {
  id: string;
  userId: string;
  variationId: string;
  quantity: number;
  addressId: string;
  status: string;
  paymentMethod: SubscriptionPaymentMethod;
  intervalWeeks: number;
  nextRunAt: Date;
  lastOrderId: string | null;
  retryCount: number;
  boxId: string | null;
  /** 'food' | 'flower' với gói chương trình đối tác; null = hàng Tubu. */
  program: string | null;
  /** % đã chốt của gói chương trình (đọc ::float8). */
  discountPct: number | null;
  deliverySlot: string | null;
  cardMessage: string | null;
}

/** Cột gian hàng `fulfillerOf` cần, cùng lựa chọn với giỏ/checkout. */
const PROGRAM_STOREFRONT_SELECT = { slug: true,
  title: true,
  ownerUserId: true,
  type: true,
  isPartner: true,
  ordersPausedAt: true,
  shippingFee: true,
  freeShipFrom: true,
  commissionPct: true,
  owner: { select: { role: true, isBlocked: true } },
} as const satisfies Prisma.StorefrontSelect;

/**
 * Kỳ của gói chương trình không ra đơn vì lý do tự hết (gian hàng tạm nghỉ, chủ tạm tắt chương trình hay khu hoa, danh sách khu giao đang
 * cập nhật): giữ lịch, thử lại như hết hàng, không tạm dừng gói. `message` là câu 400 cho thao tác khách tự bấm, `reason` là câu báo khách.
 */
export class SubscriptionCycleHoldError extends Error {
  constructor(
    message: string,
    readonly reason: string,
    readonly reasonCode: 'store_paused' | 'program_closed' | 'zone_updating',
  ) {
    super(message);
  }
}

/**
 * Tiền hàng một kỳ định kỳ: phần giảm làm tròn xuống đồng, tiền hàng không âm. MỘT công thức cho cả đơn kỳ
 * (runCycle) lẫn thẻ lịch định kỳ ở miniapp, để số khách thấy khớp số bị tính.
 */
export function subscriptionCycleAmounts(unitPrice: number, quantity: number, discountPct: number) {
  const subtotal = unitPrice * quantity;
  const discount = floorMoneyByRateChecked(subtotal, discountPct);
  return { subtotal, discount, goods: Math.max(0, subtotal - discount) };
}

function cycleAmountsView(unitPrice: number, quantity: number, discountPct: number) {
  const { subtotal, discount, goods } = subscriptionCycleAmounts(unitPrice, quantity, discountPct);
  return { cycleSubtotal: subtotal, cycleDiscount: discount, cycleGoods: goods };
}

/** Đơn kỳ vừa ghi xong, kèm phần việc chạy sau commit (Pancake, thông báo). */
export interface PlacedCycleOrder {
  order: Order;
  userId: string;
}

/** Một kỳ cron đã nhận (đã dời `nextRunAt`) của một gói. */
interface ClaimedCycle {
  sub: {
    id: string;
    userId: string;
    retryCount: number;
    intervalWeeks: number;
    /** Gói chương trình: ngày lên đơn đã hẹn của kỳ này (YYYY-MM-DD giờ VN), để lượt thử lại giữ đúng thứ giao. */
    scheduledKey?: string;
  };
  /** `nextRunAt` lúc nhận kỳ: phần khoá idempotency của đơn kỳ. */
  cycleAt: Date;
  /** Kỳ kế bước nhận kỳ đã ghi. */
  nextRunAt: Date;
  /** Gói chương trình: khoá gom đơn lúc nhận kỳ (`programGroupKey`). */
  groupKey?: string;
}

/**
 * Các gói chương trình gom chung một đơn kỳ khi cùng khách, cùng chương trình (một chương trình một gian hàng), cùng địa chỉ, cùng cách trả và
 * cùng khung giờ, lời chúc (đơn hoa chỉ có một thiệp). Cùng đến hạn trong một lượt cron nên cùng ngày giao.
 */
function programGroupKey(
  r: Pick<
    LockedSubRow,
    'userId' | 'program' | 'addressId' | 'paymentMethod' | 'deliverySlot' | 'cardMessage'
  >,
): string {
  return JSON.stringify([
    r.userId,
    r.program,
    r.addressId,
    r.paymentMethod,
    r.deliverySlot ?? null,
    r.cardMessage ?? null,
  ]);
}

/** Lỗi chỉ của một gói trong đơn gom: gói đó ra khỏi đơn và chạy riêng như trước (tạm dừng, thử lại), các gói còn lại vẫn có đơn. */
function isMemberCycleError(err: unknown): boolean {
  return (
    isProductDiscontinuedError(err) ||
    err instanceof SubscriptionPartnerGoodsError ||
    err instanceof SubscriptionOutOfStockError ||
    err instanceof SubscriptionCycleHoldError ||
    err instanceof SubscriptionAddressError
  );
}

const cycleIdempotencyKey = (subId: string, cycleAt: Date): string =>
  `subscription:${subId}:${cycleAt.toISOString()}`;

/**
 * Subscribe & Save (Build Spec §6.14.4): đặt định kỳ 4/6/8/10 tuần.
 * Chiết khấu theo THANG BẬC (subscribe.discount_tiers, kiểu Amazon): càng nhiều
 * gói ACTIVE thật (mới tạo trong 35 ngày, hoặc có đơn chưa huỷ trong 79 ngày), % giảm càng cao (chọn bậc minActive cao nhất đạt được),
 * cap 15%. subscribe.discount_pct giữ lại làm fallback cho bậc cơ bản (minActive:1).
 * Đơn đầu giao ngay hoặc từ ngày khách chọn; cron tạo các đơn kỳ sau khi đến hạn, trả bằng
 * COD / Ví Tubu / chuyển khoản (Q-13) → user skip/pause/cancel/sửa bất kỳ lúc nào.
 */
@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly pricing: PricingService,
    private readonly loyalty: LoyaltyService,
    private readonly notifications: NotificationsService,
    private readonly pancakeOrder: PancakeOrderService,
    private readonly analytics: AnalyticsEventsService,
    private readonly walletLedger: WalletLedgerService,
  ) {}

  async create(userId: string, dto: CreateSubInput) {
    await assertOrderingOpen(this.config);
    const paymentMethod = this.parsePaymentMethod(dto.paymentMethod);
    this.assertQuantity(dto.quantity);
    await this.assertTransferOpen(paymentMethod);
    const variation = await this.prisma.variation.findUnique({
      where: { id: dto.variationId },
      include: {
        product: {
          select: { name: true, isActive: true, approvalStatus: true, fulfilment: true, storefrontId: true,
            storefront: { select: PROGRAM_STOREFRONT_SELECT },
          },
        },
      },
    });
    if (!variation) throw new BadRequestException('Sản phẩm không khả dụng.');
    if (!isSellableVariation(variation)) throw productDiscontinuedError(variation.product.name);
    // Hàng gian hàng đối tác chỉ đặt định kỳ được khi gian hàng thuộc một chương trình đang bật (Chợ Deli, La Vie Est Belle).
    const program = isPartnerOwnedVariation(variation)
      ? await this.openProgramOf(variation.product.storefront?.slug)
      : null;
    if (isPartnerOwnedVariation(variation) && !program) throw partnerGoodsError('SUBSCRIPTION', variation.product.name);
    this.assertIntervalWeeks(dto.intervalWeeks, program);
    // Đơn định kỳ hàng Tubu đẩy thẳng kho Tubu (Pancake). Hàng chương trình đối tác do gian hàng tự giao như đơn đặt ở giỏ.
    if (
      !program &&
      !isPancakeFulfilledLine({ pancakeId: variation.pancakeId, fulfilment: variation.product.fulfilment,
      })
    ) {
      throw new BadRequestException('Sản phẩm do nhà cung cấp tự giao, chưa hỗ trợ giao định kỳ.');
    }
    // Bộ chọn số lượng không kẹp theo tồn trên 20 (không lộ tồn), nên chặn ở đây: gói đòi nhiều hơn tồn hiện có thì kỳ nào cũng hụt hàng.
    // Hết hàng hẳn vẫn cho hẹn như trước.
    if (variation.stock > 0 && dto.quantity > variation.stock) throw new BadRequestException(overStockText(variation.stock, variation.product.name));
    const address = await this.prisma.address.findUnique({ where: { id: dto.addressId } });
    if (!address || address.userId !== userId) throw new BadRequestException('Địa chỉ không hợp lệ.');

    let firstRunAt: Date | null;
    let programFields: {
      program: SubscribeProgram;
      discountPct: number;
      deliverySlot: string | null;
      cardMessage: string | null;
    } | null = null;
    if (program) {
      if (!PROGRAM_PAYMENT_METHODS.includes(paymentMethod))
        throw new BadRequestException(PROGRAM_PAYMENT_MESSAGE);
      this.assertProgramFulfiller(variation);
      await this.assertProgramAddress(program.key, address);
      const cutoff = await zoneCutoffOf(this.config);
        const now = new Date();
      firstRunAt = this.parseProgramStart(program.key, dto.startDate, now, cutoff, await zoneDaysOffOf(this.config));
      const extras = await this.programExtras(
        program.key,
        address,
        dto.deliverySlot,
        dto.cardMessage,
        now,
      );
      programFields = {
        program: program.key,
        discountPct: program.settings.discountPct,
        ...extras,
      };
    } else {
      firstRunAt = this.parseStartDate(dto.startDate);
    }

    const quantity = Math.max(1, dto.quantity);
    const key = { userId, variationId: dto.variationId, addressId: dto.addressId };
    const asRequested = {
      quantity, intervalWeeks: dto.intervalWeeks,
      paymentMethod,
      deliverySlot: programFields?.deliverySlot ?? null,
      cardMessage: programFields?.cardMessage ?? null,
    };
    // Giao ngay: gói + đơn đầu cùng một transaction — đơn đầu không đặt được (hết hàng, ví thiếu)
    // thì không để lại gói nào, khách thấy lỗi và chọn lại thay vì có gói "chạy" mà không có hàng.
    const startNow = firstRunAt === null;
    const code = startNow ? await generateUniqueOrderCode(this.prisma, 'SUBSCRIPTION') : null;
    let placed: PlacedCycleOrder | null = null;
    let created: Awaited<ReturnType<typeof this.insertSubscription>>;
    try {
      const res = await this.prisma.$transaction(async (tx) => {
        const open = await tx.subscription.findFirst({ where: { ...key, status: { in: OPEN_STATUSES } } });
        if (open) return { duplicate: this.resolveDuplicate(open, asRequested, variation.product.name) };
        const now = new Date();
        const sub = await this.insertSubscription(
          tx,
          userId,
          dto,
          quantity,
          paymentMethod,
          firstRunAt ?? now,
          programFields,
        );
        if (!startNow || !code) return { sub, placed: null };
        const first = await this.placeFirstOrder(tx, sub.id, now, code);
        return { sub: { ...sub, ...first.subPatch }, placed: first.placed };
      });
      if ('duplicate' in res) return res.duplicate;
      created = res.sub;
      placed = res.placed;
    } catch (err) {
      // Request song song cùng lọt qua bước đọc ở trên: partial unique index chặn kẻ đến sau (P2002).
      if (!isUniqueViolation(err)) throw err;
      const open = await this.prisma.subscription.findFirst({ where: { ...key, status: { in: OPEN_STATUSES } } });
      if (!open) throw err;
      return this.resolveDuplicate(open, asRequested, variation.product.name);
    }
    if (placed) await this.afterOrderPlaced(placed);
    const o = placed?.order;
    return {
      ...created,
      firstOrder: o
        ? { id: o.id, code: o.code, status: o.status, paymentMethod: o.paymentMethod, total: o.total }
        : null,
    };
  }

  /**
   * Đơn đầu của gói giao ngay, trong tx tạo gói. Lỗi kỳ đầu đổi thành 400 tiếng Việt và rollback cả gói —
   * khác cron (kỳ sau), nơi cùng lỗi đó dẫn tới tạm dừng gói/thử lại kỳ sau.
   */
  private async placeFirstOrder(tx: Prisma.TransactionClient, subId: string, now: Date, code: string) {
    try {
      const placed = await this.placeCycleOrder(tx, subId, now, code);
      if (!placed) throw new BadRequestException('Không tạo được đơn đầu của gói định kỳ.');
      return { placed, subPatch: { lastOrderId: placed.order.id, nextRunAt: placed.nextRunAt } };
    } catch (err) {
      throw this.cycleRequestError(err, 'đơn đầu tiên');
    }
  }

  /**
   * Lỗi ghi đơn kỳ khi khách đang chờ (đơn đầu giao ngay, "Đặt kỳ này ngay"): đổi thành 400 tiếng Việt, tx đã rollback. Cron (kỳ sau) xử lý
   * cùng lỗi đó khác: tạm dừng gói hay thử lại đêm sau. `orderLabel` là đơn đang nói tới trong câu ví thiếu.
   */
  cycleRequestError(err: unknown, orderLabel: string): unknown {
    if (err instanceof SubscriptionOutOfStockError) return new BadRequestException(err.message);
    if (err instanceof SubscriptionWalletShortError) {
      return new BadRequestException(`Số dư Ví Tubu không đủ để thanh toán ${orderLabel}, hãy nạp thêm hoặc chọn cách trả khác.`);
    }
    if (err instanceof SubscriptionAddressError)
      return new BadRequestException('Địa chỉ không hợp lệ.');
    if (err instanceof SubscriptionPartnerGoodsError)
      return err.inProgram
        ? new BadRequestException(`${programItemGoneMessage(err.productName)}.`)
        : partnerGoodsError('SUBSCRIPTION', err.productName);
    if (err instanceof SubscriptionCycleHoldError) return new BadRequestException(err.message);
    if (err instanceof SubscriptionCodLimitError) {
      return new BadRequestException(
        `Đơn vượt hạn mức thanh toán khi nhận hàng (${COD_LIMIT_TEXT}), bạn giảm số lượng hoặc chọn Ví Tubu/chuyển khoản nhé.`,
      );
    }
    return err;
  }

  /**
   * Đã có gói còn chạy cho cùng SP + địa chỉ (Q-13). Bấm đúp/retry gửi lại y hệt → trả lại gói đó
   * (idempotent, không kèm firstOrder). Khác số lượng/chu kỳ/cách trả hoặc gói đang tạm dừng → 409 để
   * khách sửa/bật lại gói cũ thay vì âm thầm có 2 lịch giao cùng chỗ hoặc mất cách trả vừa chọn.
   */
  private resolveDuplicate(
    open: {
      id: string;
      status: string;
      quantity: number;
      intervalWeeks: number;
      paymentMethod?: string | null;
      deliverySlot?: string | null;
      cardMessage?: string | null;
    },
    req: {
      quantity: number;
      intervalWeeks: number;
      paymentMethod: SubscriptionPaymentMethod;
      deliverySlot: string | null;
      cardMessage: string | null;
    },
    productName: string,
  ) {
    if (
      open.status === 'ACTIVE' &&
      open.quantity === req.quantity &&
      open.intervalWeeks === req.intervalWeeks &&
      (open.paymentMethod ?? 'COD') === req.paymentMethod &&
      (open.deliverySlot ?? null) === req.deliverySlot &&
      (open.cardMessage ?? null) === req.cardMessage
    ) {
      return open;
    }
    throw subscriptionDuplicateError(open, productName);
  }

  private async insertSubscription(
    tx: Prisma.TransactionClient,
    userId: string,
    dto: CreateSubInput,
    quantity: number,
    paymentMethod: SubscriptionPaymentMethod,
    nextRunAt: Date,
    programFields: {
      program: SubscribeProgram;
      discountPct: number;
      deliverySlot: string | null;
      cardMessage: string | null;
    } | null = null,
  ) {
    const sub = await tx.subscription
      .create({
        data: {
          userId, variationId: dto.variationId,
          quantity, intervalWeeks: dto.intervalWeeks, addressId: dto.addressId,
          paymentMethod,
          nextRunAt,
          ...(programFields ?? {}),
        },
      })
      .catch((err: unknown) => {
        // Địa chỉ bị xoá giữa lúc kiểm ở trên và lúc ghi gói: FK RESTRICT (C-014) báo P2003.
        if (isAddressFkViolation(err)) throw new BadRequestException('Địa chỉ không hợp lệ.'); throw err;
      });
    await this.analytics.record(tx, {
      eventName: 'subscription_changed',
      userId,
      platform: 'miniapp',
      props: {
        subscriptionId: sub.id,
        action: 'created',
        variationId: dto.variationId,
        intervalWeeks: dto.intervalWeeks,
      },
    });
    return sub;
  }

  /**
   * Sửa số lượng / địa chỉ / cách trả / chu kỳ của gói đang chạy hoặc tạm dừng (Q-13, Q22). Khoá dòng gói như tx
   * sinh đơn kỳ: cron đang ghi đơn thì chờ, nên đơn kỳ luôn theo trọn bản cũ hoặc trọn bản mới.
   */
  async update(userId: string, id: string, dto: UpdateSubInput) {
    const paymentMethod = dto.paymentMethod === undefined ? undefined : this.parsePaymentMethod(dto.paymentMethod);
    if (dto.quantity !== undefined) this.assertQuantity(dto.quantity);
    await this.assertTransferOpen(paymentMethod);
    if (
      dto.intervalWeeks !== undefined &&
      !ANY_SUBSCRIPTION_INTERVAL_WEEKS.includes(dto.intervalWeeks)
    )
    this.assertIntervalWeeks(dto.intervalWeeks);
    if (dto.nextRunDate !== undefined && dto.nextDeliveryDate !== undefined)
      throw new BadRequestException('Chỉ gửi một ngày giao kỳ tới.');
    const rescheduledAt =
      dto.nextRunDate !== undefined
        ? this.parseRescheduleDate(dto.nextRunDate)
        : dto.nextDeliveryDate !== undefined
          ? this.parseProgramRescheduleDate(dto.nextDeliveryDate)
          : undefined;
    const expectedNextRunAt = this.parseExpectedNextRunAt(dto.expectedNextRunAt, rescheduledAt !== undefined);
    const daysOff = dto.nextDeliveryDate !== undefined ? await zoneDaysOffOf(this.config) : {};
    let productName = 'Sản phẩm';
    let variationId: string | null = null;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const sub = await this.lockSubscription(tx, id);
        if (!sub || sub.userId !== userId) throw new NotFoundException('Không tìm thấy lịch đặt định kỳ.');
        if (!OPEN_STATUSES.includes(sub.status)) {
          throw new BadRequestException('Gói định kỳ đã huỷ, không sửa được nữa.');
        }
        if (
          sub.boxId &&
          (dto.addressId !== undefined ||
            dto.intervalWeeks !== undefined ||
            dto.paymentMethod !== undefined ||
            dto.nextRunDate !== undefined ||
            dto.nextDeliveryDate !== undefined)
        ) {
          throw new BadRequestException(BOXED_MESSAGE);
        }
        // Ngày khách chọn tính từ "Lần kế" trên màn hình. Cron đã ra đơn kỳ đó (nextRunAt sang kỳ sau) mà vẫn ghi thì kỳ đó giao
        // rồi lại thêm đơn ở ngày mới: hai đơn, gói trả Ví bị trừ hai lần. So dưới khoá dòng, cùng khoá tx sinh đơn kỳ giữ.
        if (expectedNextRunAt && sub.nextRunAt.getTime() !== expectedNextRunAt.getTime()) {
          throw new ConflictException(SCHEDULE_CHANGED_MESSAGE);
        }
        variationId = sub.variationId;
        const variation = await tx.variation.findUnique({
          where: { id: sub.variationId },
          include: { product: { select: { name: true, isActive: true, approvalStatus: true } } },
        });
        productName = variation?.product.name ?? productName;
        if (!variation || !isSellableVariation(variation)) throw productDiscontinuedError(variation?.product.name);
        const program = this.programOfRow(sub);
        // Gói đối tác giao sau ngày lên đơn một ngày nên dời theo ngày giao; gói Tubu lên đơn là giao. Client gửi nhầm loại thì từ chối, không
        // để hàng giao lệch một ngày mà không ai biết.
        if (program ? dto.nextRunDate !== undefined : dto.nextDeliveryDate !== undefined)
          throw new BadRequestException(
            'Ngày giao kỳ tới không hợp lệ, bạn tải lại trang rồi chọn lại nhé.',
          );
        if (program && dto.nextDeliveryDate !== undefined) this.assertProgramDayOpen(dto.nextDeliveryDate, daysOff[program]);
        const newAddr =
          dto.addressId !== undefined && dto.addressId !== sub.addressId
            ? await tx.address.findUnique({ where: { id: dto.addressId } })
            : null;
        if (newAddr && newAddr.userId !== userId) throw new BadRequestException('Địa chỉ không hợp lệ.');
        const programPatch = await this.programUpdatePatch(tx, sub, program, dto, paymentMethod);
        if (dto.addressId !== undefined && dto.addressId !== sub.addressId) {
          if (!newAddr) throw new BadRequestException('Địa chỉ không hợp lệ.');
          if (program) await this.assertProgramAddress(program, newAddr);
          const open = await tx.subscription.findFirst({
            where: {
              userId,
              variationId: sub.variationId,
              addressId: dto.addressId,
              status: { in: OPEN_STATUSES },
              id: { not: id },
            },
          });
          if (open) throw subscriptionDuplicateError(open, productName);
        }
        const intervalPatch = await this.intervalPatch(tx, sub, dto.intervalWeeks);
        const updated = await tx.subscription
          .update({
            where: { id },
            data: {
              ...intervalPatch,
              ...programPatch,
              // Ngày khách chọn thắng ngày do đổi chu kỳ tính ra; kỳ đang thử lại vì hết hàng thì đếm lại từ đầu như mọi lần dời lịch.
              ...(rescheduledAt ? { nextRunAt: rescheduledAt, retryCount: 0 } : {}),
              ...(dto.quantity !== undefined ? { quantity: dto.quantity } : {}),
              ...(dto.addressId !== undefined ? { addressId: dto.addressId } : {}),
              ...(paymentMethod !== undefined ? { paymentMethod } : {}),
            },
          })
          .catch((err: unknown) => {
            if (isAddressFkViolation(err)) throw new BadRequestException('Địa chỉ không hợp lệ.');
            throw err;
          });
        await this.analytics.record(tx, {
          eventName: 'subscription_changed',
          userId,
          platform: 'miniapp',
          props: {
            subscriptionId: id,
            action: 'updated',
            quantity: updated.quantity,
            intervalWeeks: updated.intervalWeeks,
            nextRunAt: updated.nextRunAt,
            addressChanged: updated.addressId !== sub.addressId,
            paymentMethod: updated.paymentMethod,
            rescheduled: rescheduledAt !== undefined,
          },
        });
        return updated;
      });
    } catch (err) {
      // Hai gói cùng SP đổi song song sang cùng một địa chỉ: partial unique index chặn kẻ đến sau.
      if (!isUniqueViolation(err) || !dto.addressId || !variationId) throw err;
      const open = await this.prisma.subscription.findFirst({
        where: { userId, variationId, addressId: dto.addressId, status: { in: OPEN_STATUSES }, id: { not: id } },
      });
      if (!open) throw err;
      throw subscriptionDuplicateError(open, productName);
    }
  }

  /**
   * Đổi chu kỳ: ngày giao kế = 0h VN của ngày đơn kỳ gần nhất + chu kỳ mới, không sớm hơn 0h ngày mai giờ VN (cùng mức
   * báo trước tối thiểu của ngày bắt đầu lúc tạo gói, để cron 3h sáng không giao ngay trong ngày khách bấm lưu).
   * Neo 0h chứ không neo giờ tạo đơn: createdAt của đơn cron luôn muộn hơn `now` lúc cron bắt đầu, neo thẳng thì đến
   * ngày hẹn cron 3h chạy sớm hơn nextRunAt và lỡ nhịp một ngày so với ngày đã báo khách.
   * Gói chưa ra đơn nào giữ nguyên ngày bắt đầu khách đã chọn: chu kỳ chỉ có nghĩa từ đơn thứ hai. Gói tạm dừng cũng
   * tính như gói đang chạy để bật lại giữ đúng ngày; setStatus chỉ dời khi ngày đó đã qua. Bậc giảm tính theo số gói
   * ACTIVE nên không bị đụng tới.
   */
  private async intervalPatch(tx: Prisma.TransactionClient, sub: LockedSubRow, intervalWeeks: number | undefined) {
    if (intervalWeeks === undefined || intervalWeeks === sub.intervalWeeks) return {};
    if (!sub.lastOrderId) return { intervalWeeks };
    const last = await tx.order.findUnique({ where: { id: sub.lastOrderId }, select: { createdAt: true, shippingAddress: true } });
    if (!last) return { intervalWeeks };
    const earliest = new Date(startOfVnDay().getTime() + 864e5);
    const due = this.addWeeks(startOfVnDay(last.createdAt), intervalWeeks);
    const nextRunAt = due < earliest ? earliest : due;
    const program = this.programOfRow(sub);
    if (!program) return { intervalWeeks, nextRunAt, retryCount: 0 };
    // Đơn trước có thể đã bị đợt nghỉ dời tới ngày mở: kỳ theo nhịp mới không được dồn vào đúng ngày đó.
    const off = (await zoneDaysOffOf(this.config))[program];
    const delivered = storedProgramDelivery(last.shippingAddress) ?? deliveryOfRunAt(startOfVnDay(last.createdAt), off);
    return { intervalWeeks, nextRunAt: programRunAfterDelivery(nextRunAt, delivered, intervalWeeks, off), retryCount: 0 };
  }

  /**
   * Gợi ý giao định kỳ theo nhịp mua của chính khách (cờ `subscriptions.smart_interval_enabled`). Phân loại khách đã nhận ở ≥ 2 đơn DELIVERED (trong
   * một năm), chu kỳ là trung vị khoảng cách làm tròn về 4/6/8/10 tuần (`smart-interval.ts`). Bỏ món đã có gói ACTIVE/PAUSED, món ngừng bán, hết hàng,
   * hàng gian hàng đối tác (tự giao hay giao hộ: không có giảm định kỳ). Tối đa 3, lần nhận gần nhất trước. Chỉ đọc; không đổi giá, không phát điểm.
   */
  async suggestions(userId: string, now: Date = new Date()) {
    if ((await this.config.get<boolean>(SMART_INTERVAL_ENABLED_KEY, false)) !== true) return { enabled: false, items: [] };
    const since = new Date(now.getTime() - SMART_INTERVAL_LOOKBACK_DAYS * 86_400_000);
    const rows = await this.prisma.orderItem.findMany({
      where: { order: { userId, status: 'DELIVERED', deliveredAt: { gte: since } } },
      select: { variationId: true, order: { select: { deliveredAt: true } } },
      orderBy: { order: { deliveredAt: 'desc' } },
      take: 500,
    });
    const candidates = intervalCandidates(
      rows.flatMap((r) =>
        r.order.deliveredAt
          ? [{ variationId: r.variationId, deliveredAt: r.order.deliveredAt }]
          : [],
      ),
      SUBSCRIPTION_INTERVAL_WEEKS,
    );
    if (candidates.length === 0) return { enabled: true, items: [] };
    const ids = candidates.map((c) => c.variationId);
    const [open, variations] = await Promise.all([
      this.prisma.subscription.findMany({ where: { userId, status: { in: OPEN_STATUSES }, variationId: { in: ids } }, select: { variationId: true } }),
      this.prisma.variation.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          name: true,
          productId: true,
          isActive: true,
          stock: true,
          retailPrice: true,
          salePrice: true,
          pancakeId: true,
          product: { select: { name: true, slug: true, thumbnail: true, isActive: true, approvalStatus: true, fulfilment: true, storefrontId: true } },
        },
      }),
    ]);
    const subscribed = new Set(open.map((o) => o.variationId));
    const byId = new Map(variations.map((v) => [v.id, v]));
    const items = [];
    for (const c of candidates) {
      const v = byId.get(c.variationId);
      if (!v || subscribed.has(v.id) || !isSellableVariation(v) || v.stock <= 0) continue;
      // Đơn kỳ chỉ đi kho Tubu qua Pancake (`PANCAKE_FULFILLED_VARIATION_WHERE` ở lúc tạo gói): món không giao được kiểu đó thì không mời.
      if (!isPancakeFulfilledLine({ pancakeId: v.pancakeId, fulfilment: v.product.fulfilment }) || isPartnerOwnedVariation(v)) continue;
      items.push({
        variationId: v.id,
        productName: v.product.name,
        variationName: v.name,
        slug: v.product.slug,
        thumbnail: publicImage('product', v.productId, 'thumb', v.product.thumbnail),
        unitPrice: v.salePrice ?? v.retailPrice,
        intervalWeeks: c.intervalWeeks,
        lastDeliveredAt: c.lastDeliveredAt.toISOString(),
      });
      if (items.length >= SMART_INTERVAL_MAX) break;
    }
    return { enabled: true, items };
  }

  /** Mặc định 100 gói mới nhất (tối đa 200); cursor = id gói cuối của trang trước. */
  async list(userId: string, opts: { take?: number; cursor?: string } = {}) {
    const subs = await this.prisma.subscription.findMany({
      where: { userId, status: { not: 'CANCELLED' } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(Math.max(opts.take ?? 100, 1), 200),
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    });
    if (subs.length === 0) return [];
    const lastOrderIds = subs.flatMap((s) => (s.lastOrderId ? [s.lastOrderId] : []));
    // Bậc giảm chỉ tính gói hàng Tubu; gói chương trình đối tác giữ % đã chốt lúc đăng ký.
    const hasActive = subs.some((s) => s.status === 'ACTIVE' && !s.program);
    const hasProgram = subs.some((s) => isSubscribeProgram(s.program));
    const daysOff = hasProgram ? await zoneDaysOffOf(this.config) : {};
    const [variations, tier, lastOrders, defaultShippingFee] = await Promise.all([
      this.prisma.variation.findMany({
        where: { id: { in: subs.map((s) => s.variationId) } },
        include: {
          product: {
            select: {
              name: true,
              thumbnail: true,
              slug: true,
              storefrontId: true,
              storefront: { select: { shippingFee: true, freeShipFrom: true } },
            },
          },
        },
      }),
      this.discountTierStatus(userId, this.prisma, { floorCount: hasActive ? 1 : 0 }),
      lastOrderIds.length > 0
        ? this.prisma.order.findMany({ where: { id: { in: lastOrderIds }, ...INCLUDE_DELETED }, select: { id: true, createdAt: true } })
        : Promise.resolve([]),
      hasProgram
        ? this.config.get<number>('merchant.default_shipping_fee', DEFAULT_MERCHANT_SHIPPING_FEE)
        : Promise.resolve(DEFAULT_MERCHANT_SHIPPING_FEE),
    ]);
    const vmap = new Map(variations.map((v) => [v.id, v]));
    const programStores = [
      ...new Set(
        subs.flatMap((s) => {
          const sf = s.program ? vmap.get(s.variationId)?.product.storefrontId : null;
          return sf ? [sf] : [];
        }),
      ),
    ];
    // Một truy vấn cho mọi gói chương trình: thẻ nói đúng điều cron sẽ làm ở kỳ tới (nguyên giá + điểm chào gói, hay đã giảm).
    const history = await this.programHistory(this.prisma, userId, programStores);
    const lastOrderAt = new Map(lastOrders.map((o) => [o.id, o.createdAt]));
    const effectiveDiscountPct = tier.pct;
    // Chỉ khi có gói đang chạy: khách chỉ còn gói tạm dừng thì bật lại một gói là có bậc, câu "thêm 1 gói" sẽ sai.
    const nextTier = hasActive ? nextDiscountTier(tier.tiers, tier.activeCount, tier.pct) : null;
    const stageOf = (s: (typeof subs)[number]) => {
      const storefrontId = vmap.get(s.variationId)?.product.storefrontId ?? null;
      return s.program && storefrontId
        ? programLineStage(history, s.id, storefrontId, s.intervalWeeks)
        : null;
    };
    // Máy chủ tặng điểm chào gói cho đơn chương trình đầu tiên ra ở gian hàng: chỉ hứa ở gói đang chạy lên đơn sớm nhất.
    const welcomeSub = new Map<string, { id: string; at: Date }>();
    for (const s of subs) {
      const storefrontId = vmap.get(s.variationId)?.product.storefrontId;
      if (!storefrontId || s.status !== 'ACTIVE' || !stageOf(s)?.welcomePct) continue;
      const cur = welcomeSub.get(storefrontId);
      if (!cur || s.nextRunAt < cur.at) welcomeSub.set(storefrontId, { id: s.id, at: s.nextRunAt });
    }
    return subs.map((s) => {
      const v = vmap.get(s.variationId);
      const program = s.program ?? null;
      const storefrontId = v?.product.storefrontId ?? null;
      const stage = stageOf(s);
      const welcomePct =
        stage?.welcomePct && storefrontId && welcomeSub.get(storefrontId)?.id === s.id
          ? stage.welcomePct
          : null;
      const programPct = program ? Number(s.discountPct ?? 0) : null;
      const pct = program ? (stage?.discounted ? (programPct ?? 0) : 0) : effectiveDiscountPct;
      const amounts = cycleAmountsView(v ? (v.salePrice ?? v.retailPrice) : 0, s.quantity, pct);
      const store = v?.product.storefront;
      return {
        id: s.id,
        boxId: s.boxId ?? null,
        /** 'food' | 'flower' = gói chương trình đối tác (giao hôm sau ngày lên đơn); null = hàng Tubu. */
        program,
        /** Ngày giao dự kiến của kỳ tới (YYYY-MM-DD giờ VN): gói đối tác lên đơn trước một ngày, hàng Tubu lên đơn là giao. */
        nextDeliveryDate: program
          ? deliveryOfRunAt(s.nextRunAt, isSubscribeProgram(program) ? daysOff[program] : null)
          : vnDateKey(s.nextRunAt),
        deliverySlot: s.deliverySlot ?? null,
        cardMessage: s.cardMessage ?? null,
        quantity: s.quantity,
        intervalWeeks: s.intervalWeeks,
        status: s.status,
        // Chỉ nói lý do khi gói đang tạm dừng: gói đã bật lại hay còn chạy không mang lý do cũ.
        pausedReason: s.status === 'PAUSED' ? (s.pausedReason ?? null) : null,
        nextRunAt: s.nextRunAt,
        addressId: s.addressId,
        paymentMethod: s.paymentMethod ?? 'COD',
        lastOrderId: s.lastOrderId ?? null,
        // Mini App tính trước ngày giao kế khi khách chọn chu kỳ khác, cùng luật với intervalPatch.
        lastOrderAt: (s.lastOrderId && lastOrderAt.get(s.lastOrderId)) || null,
        productName: v?.product.name ?? 'Sản phẩm',
        variationName: v?.name ?? '',
        thumbnail: v ? publicImage('product', v.productId, 'thumb', v.product.thumbnail) : null,
        slug: v?.product.slug ?? null,
        unitPrice: v ? (v.salePrice ?? v.retailPrice) : 0,
        /** % giảm của kỳ tới. Gói chương trình: 0 tới khi gói có đơn đang giao / đã giao (đơn 1 nguyên giá). */
        effectiveDiscountPct: pct,
        /** Gói chương trình: % giảm đã chốt, áp từ đơn thứ hai. Hàng Tubu: null. */
        programDiscountPct: programPct,
        /** Gói chương trình: kỳ tới đã được giảm chưa. Hàng Tubu: null. */
        discountActive: stage ? stage.discounted : null,
        /** Gói chương trình: đã có đơn kỳ nào chưa (kỳ tới là đơn đầu nguyên giá, hay chờ đơn trước giao xong). Hàng Tubu: null. */
        programOrdered: stage ? stage.ordered : null,
        /** % Điểm Xanh tặng ở kỳ tới (đơn đầu, khách chưa nhận lần nào ở gian hàng này, gói lên đơn sớm nhất ở đó); null khi không tặng. */
        welcomePointsPct: welcomePct,
        /** Bậc giảm kế tiếp (cùng một giá trị trên mọi gói hàng Tubu của khách): còn thiếu bao nhiêu gói đang chạy và % của bậc đó. */
        nextTier: program ? null : nextTier,
        ...amounts,
        /**
         * Gói chương trình: phí giao của một đơn kỳ chỉ có gói này, cùng hàm đơn kỳ dùng (gian hàng đặt phí, miễn từ ngưỡng). Đơn kỳ gom các gói cùng
         * gian hàng, địa chỉ, ngày giao, cách trả thì cả đơn tính một lần. Null với hàng Tubu (phí theo đơn Tubu) hoặc khi không đọc được gian hàng.
         */
        cycleShippingFee:
          program && store
            ? programShippingFee(store, defaultShippingFee, amounts.cycleSubtotal)
            : null,
      };
    });
  }

  /**
   * % giảm hiệu lực cho đơn Subscribe & Save của userId, theo THANG BẬC
   * subscribe.discount_tiers: chọn bậc minActive cao nhất mà số gói "thật" của user đạt được.
   * Gói thật = ACTIVE và (mới tạo trong 35 ngày HOẶC có đơn kỳ chưa huỷ/trả trong 79 ngày gần nhất),
   * để khách không nâng bậc bằng cách giữ chỗ nhiều gói rồi dời ngày liên tục.
   * - selfId: gói đang tạo đơn, luôn tự đếm (đơn đầu giao ngay chưa có lastOrderId, kỳ cron đã dời nextRunAt).
   * - floorCount: sàn số gói khi người gọi biết user có gói ACTIVE sắp ra đơn (danh sách hiện bậc thấp nhất
   *   thay vì 0%, đúng với bậc mà đơn kỳ đầu tiên của gói đó sẽ được áp).
   */
  async effectiveDiscountPct(
    userId: string,
    db: Pick<Prisma.TransactionClient, 'subscription' | 'order'> = this.prisma,
    opts: { selfId?: string; selfIds?: string[]; floorCount?: number } = {},
  ): Promise<number> {
    return (await this.discountTierStatus(userId, db, opts)).pct;
  }

  /** Như `effectiveDiscountPct`, kèm số gói đang tính và thang bậc đọc được, để danh sách nói bậc kế tiếp bằng đúng số đó. */
  private async discountTierStatus(
    userId: string,
    db: Pick<Prisma.TransactionClient, 'subscription' | 'order'>,
    opts: { selfId?: string; selfIds?: string[]; floorCount?: number },
  ): Promise<{ pct: number; activeCount: number; tiers: DiscountTier[] }> {
    const basePct = await this.config.get<number>('subscribe.discount_pct', 0.12);
    const tiers = await this.config.get<DiscountTier[]>('subscribe.discount_tiers', [{ minActive: 1, pct: basePct }]);
    const now = Date.now();
    const created = new Date(now - TIER_WINDOW_DAYS * 86_400_000);
    // Gói chỉ được đếm khi còn sống thật: mới tạo trong 35 ngày, hoặc đã ra đơn gần đây, hoặc đang tạo đơn.
    // Dời nextRunDate hay lastOrderId của đơn cũ không còn giữ chỗ vĩnh viễn.
    const recentOrders = await db.order.findMany({
      where: { userId, subscriptionId: { not: null }, status: { notIn: ['CANCELLED', 'RETURNED'] }, createdAt: { gte: new Date(now - TIER_LAST_ORDER_DAYS * 86_400_000) } },
      select: { id: true },
    });
    const counted = await db.subscription.count({
      where: {
        userId,
        status: 'ACTIVE',
        program: null,
        OR: [
          { createdAt: { gte: created } },
          ...(recentOrders.length ? [{ lastOrderId: { in: recentOrders.map((o) => o.id) } }] : []),
          ...(opts.selfId ? [{ id: opts.selfId }] : []),
          ...(opts.selfIds?.length ? [{ id: { in: opts.selfIds } }] : []),
        ],
      },
    });
    const activeCount = Math.max(counted, opts.floorCount ?? 0);
    const applicable = tiers.filter((t) => activeCount >= t.minActive).sort((a, b) => b.pct - a.pct);
    return { pct: applicable[0]?.pct ?? 0, activeCount, tiers };
  }

  async setStatus(userId: string, id: string, status: 'ACTIVE' | 'PAUSED' | 'CANCELLED') {
    const sub = await this.prisma.subscription.findUnique({ where: { id } });
        if (!sub || sub.userId !== userId) throw new NotFoundException('Không tìm thấy lịch đặt định kỳ.');
    if (sub.boxId && status !== 'CANCELLED') throw new BadRequestException(BOXED_MESSAGE);
    if (status === 'ACTIVE') {
      const variation = await this.prisma.variation.findUnique({
        where: { id: sub.variationId },
        select: {
          pancakeId: true,
          sku: true,
          product: {
            select: { name: true, fulfilment: true, storefrontId: true,
              storefront: { select: PROGRAM_STOREFRONT_SELECT },
            },
          },
        },
      });
      // Bật lại gói chương trình: chương trình còn mở, đúng gian hàng của gói, gian hàng còn nhận đơn. Hàng đối tác ngoài chương trình thì như cũ.
      const program = this.programOfRow(sub);
      const open =
        program && variation ? await this.openProgramOf(variation.product.storefront?.slug) : null;
      if (program) {
        if (!variation || open?.key !== program) throw partnerGoodsError('SUBSCRIPTION', variation?.product.name);
        this.assertProgramFulfiller(variation);
        // Bật lại mà khu hoa đóng hay địa chỉ ngoài khu giao thì cron 03:00 sẽ dừng gói lại ngay: báo luôn lúc bấm.
        if (program === 'flower' && (await this.config.get<unknown>(FLOWER_ZONE_FLAG, false)) !== true)
          throw new BadRequestException(PROGRAM_FLOWER_CLOSED_MESSAGE);
        const addr = await this.prisma.address.findFirst({
          where: { id: sub.addressId, userId },
          select: { province: true, district: true, ward: true, provinceCode: true, districtCode: true, wardCode: true },
        });
        if (!addr) throw new BadRequestException('Địa chỉ không hợp lệ.');
        await this.assertProgramAddress(program, addr);
      } else if (isPartnerOwnedVariation(variation)) { throw partnerGoodsError('SUBSCRIPTION', variation?.product.name);
      }
    }
    // Bật lại: cron 03:00 VN nhận mọi gói có nextRunAt trước 0h VN ngày mai, nên chỉ cần biết cron hôm nay còn chạy không.
    // - Ngày hẹn từ mai trở đi: giữ nguyên (giờ lẻ của ngày đó vẫn ra đúng ngày).
    // - Hẹn hôm nay và cron hôm nay chưa chạy: giữ nguyên, đơn ra sáng nay đúng ngày "Lần kế" khách thấy. Không so nextRunAt
    //   với giờ bấm: nextRunAt neo 0h VN nên luôn nhỏ hơn giờ bấm, so vậy thì gói chưa lỡ kỳ nào cũng bị dời cả một chu kỳ.
    // - Hẹn hôm nay mà cron đã chạy (gói đang tạm dừng nên bị bỏ qua): nextRunAt còn ở tương lai (giờ lẻ của dữ liệu cũ) thì
    //   dời sang 0h ngày mai; đã qua thì gói đã lỡ kỳ, dời một chu kỳ tính từ hôm nay để không ra đơn bù ngoài lịch.
    let nextRunAt = sub.nextRunAt;
    if (status === 'ACTIVE') {
      const resumeNow = new Date();
      const todayVn = startOfVnDay(resumeNow);
      const tomorrowVn = new Date(todayVn.getTime() + 864e5);
      const cronStillToRunToday = resumeNow.getTime() < todayVn.getTime() + SUBSCRIPTION_CRON_HOUR_VN * 3600e3;
      if (sub.nextRunAt >= tomorrowVn || (sub.nextRunAt >= todayVn && cronStillToRunToday)) {
        nextRunAt = sub.nextRunAt;
      } else if (sub.nextRunAt >= resumeNow) {
        nextRunAt = tomorrowVn;
      } else {
        const resumed = this.addWeeks(todayVn, sub.intervalWeeks);
        nextRunAt = resumed < tomorrowVn ? tomorrowVn : resumed;
      }
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Ghi có điều kiện theo bản vừa đọc: cron claim chen giữa (dời nextRunAt) mà ghi theo id thì trả nextRunAt cũ về, lịch lệch kỳ.
        const written = await tx.subscription.updateMany({
          where: { id, userId, status: sub.status, nextRunAt: sub.nextRunAt },
          data: { status, nextRunAt, retryCount: 0, pausedReason: status === 'PAUSED' ? CUSTOMER_PAUSE_REASON : null },
        });
        if (written.count === 0) throw new ConflictException(SCHEDULE_CHANGED_MESSAGE);
        const updated = await tx.subscription.findUniqueOrThrow({ where: { id } });
        await this.analytics.record(tx, {
          eventName: 'subscription_changed',
          userId,
          platform: 'miniapp',
          props: {
            subscriptionId: id,
            action: status === 'ACTIVE' ? 'resumed' : status === 'PAUSED' ? 'paused' : 'cancelled',
          },
        });
        return updated;
      });
    } catch (err) {
      // Bật lại gói đã huỷ trong khi khách đã tạo gói mới cùng SP + địa chỉ: partial unique chặn (P2002).
      if (!isUniqueViolation(err)) throw err;
      const open = await this.prisma.subscription.findFirst({
        where: {
          userId: sub.userId,
          variationId: sub.variationId,
          addressId: sub.addressId,
          status: { in: OPEN_STATUSES },
          id: { not: id },
        },
      });
      if (!open) throw err;
      const variation = await this.prisma.variation.findUnique({
        where: { id: sub.variationId },
        select: { product: { select: { name: true } } },
      });
      throw subscriptionDuplicateError(open, variation?.product.name ?? 'Sản phẩm');
    }
  }

  /**
   * Save-flow: bỏ qua 1 kỳ giao kế tiếp mà KHÔNG hủy/tạm dừng lịch — đẩy nextRunAt thêm 1 chu kỳ tính từ nextRunAt hiện tại, giữ ACTIVE.
   * `expectedNextRunAt` là "Lần kế" khách đang thấy, so dưới khoá dòng như dời ngày: cron 03:00 vừa ra đơn kỳ đó (nextRunAt đã sang kỳ sau)
   * thì 409, không lặng lẽ bỏ qua kỳ SAU trong khi khách tưởng đã bỏ kỳ vừa giao.
   * Thiếu trường thì bỏ kỳ đang có như trước: bản Mini App đã cài trên máy khách (ZMP cũ) và tab web mở trước lúc deploy gửi skip không thân,
   * bắt buộc ngay thì nút "Bỏ qua kỳ này" của họ hỏng hẳn tới khi có ZMP mới. Hai client hiện tại luôn gửi.
   */
  async skipCycle(userId: string, id: string, expectedNextRunAt: string | undefined) {
    const expected = this.parseExpectedNextRunAt(expectedNextRunAt, false);
    return this.prisma.$transaction(async (tx) => {
      const sub = await this.lockSubscription(tx, id);
      if (!sub || sub.userId !== userId) throw new NotFoundException('Không tìm thấy lịch đặt định kỳ.');
      if (sub.boxId) throw new BadRequestException(BOXED_MESSAGE);
      if (sub.status !== 'ACTIVE') throw new BadRequestException('Chỉ bỏ qua kỳ khi lịch đang chạy.');
      if (expected && sub.nextRunAt.getTime() !== expected.getTime()) throw new ConflictException(SCHEDULE_CHANGED_MESSAGE);
      // Gói chương trình đang thử lại có nextRunAt đã dời khỏi ngày hẹn: cộng nhịp từ đó thì lệch thứ giao mọi kỳ sau, nên tính từ ngày hẹn như cron.
      const program = this.programOfRow(sub);
      const nextRunAt = program
        ? programNextRunAt(sub, new Date(), (await zoneDaysOffOf(this.config))[program])
        : this.addWeeks(sub.nextRunAt, sub.intervalWeeks);
      return tx.subscription.update({ where: { id }, data: { nextRunAt, retryCount: 0 } });
    });
  }

  /**
   * "Đặt kỳ này ngay": ra đơn của kỳ tới ngay hôm nay rồi tính kỳ sau từ hôm nay, như đơn đầu giao ngay. Chỉ gói ACTIVE.
   * Một ngày một đơn cho mỗi gói: khoá dòng gói (FOR UPDATE) nên chạm đúp xếp hàng, lượt sau thấy đơn hôm nay và nhận 409.
   * Khoá idempotency của đơn là 0h VN hôm nay, trùng khoá cron dùng cho kỳ đến hạn hôm nay (nextRunAt neo 0h VN): cron vừa nhận kỳ
   * mà chưa kịp ghi đơn thì chỉ một bên ghi được, bên kia gặp P2002 (cron coi là đã ghi, khách nhận 409).
   */
  async runNow(userId: string, id: string) {
    await assertOrderingOpen(this.config);
    const now = new Date();
    const cycleAt = startOfVnDay(now);
    const code = await generateUniqueOrderCode(this.prisma, 'SUBSCRIPTION');
    let placed: PlacedCycleOrder & { nextRunAt: Date };
    try {
      placed = await this.prisma.$transaction(async (tx) => {
        const sub = await this.lockSubscription(tx, id);
        if (!sub || sub.userId !== userId) throw new NotFoundException('Không tìm thấy lịch đặt định kỳ.');
        if (sub.boxId) throw new BadRequestException(BOXED_MESSAGE);
        if (sub.status !== 'ACTIVE') throw new BadRequestException(RUN_NOW_INACTIVE_MESSAGE);
        await this.assertTransferOpen(sub.paymentMethod);
        const today = await tx.order.findFirst({
          where: { ...this.orderedSinceWhere(sub, cycleAt), ...INCLUDE_DELETED },
          select: { id: true },
        });
        if (today) throw new ConflictException(RUN_NOW_TODAY_MESSAGE);
        // nextRunAt không sau cycleAt thì placeCycleOrder tính kỳ kế = 0h VN hôm nay + chu kỳ (nhánh đơn đầu giao ngay).
        await tx.subscription.update({ where: { id }, data: { nextRunAt: cycleAt, retryCount: 0 } });
        const res = await this.placeCycleOrder(tx, id, cycleAt, code);
        if (!res) throw new BadRequestException(RUN_NOW_INACTIVE_MESSAGE);
        return res;
      });
    } catch (err) {
      if (isIdempotencyViolation(err)) throw new ConflictException(RUN_NOW_TODAY_MESSAGE);
      throw this.cycleRequestError(err, 'đơn kỳ này');
    }
    await this.afterOrderPlaced(placed);
    await this.analytics.recordBestEffort({
      eventName: 'subscription_changed',
      userId,
      platform: 'miniapp',
      props: { subscriptionId: id, action: 'run_now', orderId: placed.order.id },
    });
    const sub = await this.prisma.subscription.findUniqueOrThrow({ where: { id } });
    const o = placed.order;
    return { ...sub, order: { id: o.id, code: o.code, status: o.status, paymentMethod: o.paymentMethod, total: o.total } };
  }

  /**
   * Cron 3h sáng: xử lý các subscription đến hạn → tạo đơn kỳ + dời chu kỳ.
   *
   * Toàn thân bọc try/catch: @Cron không tự bắt lỗi — findMany/updateMany lỗi (DB blip...) ném ra
   * ngoài là unhandledRejection, Node 20 mặc định crash cả process. Lỗi tạo đơn từng subscription
   * đã được cô lập ở try/catch trong vòng lặp bên dưới.
   */
  @Cron(`0 ${SUBSCRIPTION_CRON_HOUR_VN} * * *`, { timeZone: CRON_TZ })
  @TrackCron()
  async processDue(): Promise<void> {
    try {
      // Dừng trước khi nhận kỳ: kỳ đến hạn giữ nguyên ngày, không bị tính là lỗi hay bị bỏ qua.
      if (await orderingPaused(this.config)) return;
      const now = new Date();
      // Đến hạn theo NGÀY VN: cron 03:00 phải lấy cả gói hẹn 14:23 của cùng ngày (gói cũ còn lưu giờ lẻ), nên mốc cắt là 0h VN ngày mai.
      const dueBefore = new Date(startOfVnDay(now).getTime() + 864e5);
      const claimBase = startOfVnDay(now);
      const daysOff = await zoneDaysOffOf(this.config);
      let created = 0;
      // Cũ nhất trước và quét hết các trang: trước đây take 200 không orderBy nên phần dư dồn sang đêm sau, mà gói đã
      // claim thì rời tập "đến hạn" nên trang kế luôn là các gói chưa xử lý.
      for (let page = 0; page < DUE_MAX_PAGES; page++) {
        const due = await this.prisma.subscription.findMany({
          where: { status: 'ACTIVE', nextRunAt: { lt: dueBefore }, boxId: null },
          orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }],
          take: DUE_PAGE_SIZE,
        });
        for (const sub of due) {
          let claims: ClaimedCycle[] | null;
          try {
            claims = await this.claimDue(sub, claimBase, dueBefore, daysOff);
          } catch (err) {
            // Chờ khoá quá hạn tx (khách đang giữ dòng gói), DB chập chờn: bỏ gói này đêm nay, các gói sau vẫn chạy.
            this.logger.error(`Subscription ${sub.id} claim lỗi: ${safeErrorText(err)}`);
            continue;
          }
          if (!claims) continue; // instance khác đã claim, hoặc khách vừa đổi lịch/trạng thái
          try {
            if (claims.length > 1) {
              created += await this.runProgramGroup(claims, claimBase);
            } else if (
              await this.runCycle(
                claims[0]!.sub,
                claims[0]!.cycleAt,
                claims[0]!.nextRunAt,
                claimBase,
              )
            ) {
              created++;
            }
          } catch (err) {
            this.logger.error(`Subscription ${sub.id} lỗi: ${safeErrorText(err)}`);
          }
        }
        if (due.length < DUE_PAGE_SIZE) break;
      }
      if (created) this.logger.log(`Subscription orders created: ${created}`);
    } catch (err) {
      this.logger.error(`processDue lỗi: ${safeErrorText(err)}`);
    }
  }

  /**
   * CLAIM một kỳ đến hạn: dời nextRunAt TRƯỚC khi tạo đơn, chỉ khi gói còn ACTIVE và nextRunAt vẫn là bản lúc quét, nên nhiều instance cron
   * không ra đơn trùng. Khoá dòng gói (FOR UPDATE) trước bước so-và-dời, cùng thứ tự khoá với sửa/bỏ qua/đặt ngay: chu kỳ và lượt thử lại
   * đọc từ bản đang khoá chứ không từ bản quét (trang 200 gói xử lý tuần tự, khách có thể đổi chu kỳ giữa lúc quét và lúc tới lượt).
   * Gói chương trình: kỳ kế = ngày đã hẹn + nhịp (`programNextRunAt`), và nhận luôn các gói cùng nhóm gom đơn đang đến hạn (`programGroupKey`),
   * khoá theo thứ tự id, mỗi gói vẫn dời có điều kiện như trên nên mỗi kỳ chỉ được nhận một lần. Trả các kỳ đã nhận, gói quét được đứng đầu.
   */
  private async claimDue(
    scanned: { id: string; nextRunAt: Date },
    claimBase: Date,
    dueBefore: Date,
    daysOff: ZoneDaysOff,
  ): Promise<ClaimedCycle[] | null> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockSubscription(tx, scanned.id);
      if (!row || row.status !== 'ACTIVE') return null;
      const program = this.programOfRow(row);
      const nextOf = (r: LockedSubRow): Date =>
        program ? programNextRunAt(r, claimBase, daysOff[program]) : this.addWeeks(claimBase, r.intervalWeeks);
      const view = (r: LockedSubRow, cycleAt: Date, nextRunAt: Date): ClaimedCycle => ({
        sub: {
          id: r.id,
          userId: r.userId,
          retryCount: r.retryCount,
          intervalWeeks: r.intervalWeeks,
          ...(program ? { scheduledKey: programScheduledRunKey(r) } : {}),
        },
        cycleAt,
        nextRunAt,
        ...(program ? { groupKey: programGroupKey(r) } : {}),
      });
      const nextRunAt = nextOf(row);
      const claimed = await tx.subscription.updateMany({
        where: { id: scanned.id, status: 'ACTIVE', nextRunAt: scanned.nextRunAt },
        data: { nextRunAt },
      });
      if (claimed.count === 0) return null;
      const out = [view(row, scanned.nextRunAt, nextRunAt)];
      if (!program || row.boxId) return out;
      const key = programGroupKey(row);
      const mates = await tx.subscription.findMany({
        where: {
          userId: row.userId,
          program: row.program,
          addressId: row.addressId,
          paymentMethod: row.paymentMethod,
          deliverySlot: row.deliverySlot,
          cardMessage: row.cardMessage,
          status: 'ACTIVE',
          boxId: null,
          nextRunAt: { lt: dueBefore },
          id: { not: row.id },
        },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      for (const { id } of mates) {
        if (id === row.id) continue;
        const m = await this.lockSubscription(tx, id);
        if (
          !m ||
          m.status !== 'ACTIVE' ||
          m.boxId ||
          m.nextRunAt >= dueBefore ||
          programGroupKey(m) !== key
        )
          continue;
        const next = nextOf(m);
        const res = await tx.subscription.updateMany({
          where: { id, status: 'ACTIVE', nextRunAt: m.nextRunAt },
          data: { nextRunAt: next },
        });
        if (res.count > 0) out.push(view(m, m.nextRunAt, next));
      }
      return out;
    });
  }

  /**
   * Nhiều gói chương trình cùng nhóm đến hạn: MỘT đơn kỳ, một phí giao, Ví trừ một lần. Gói nào lỗi riêng (hết hàng, ngừng bán, rời chương trình…)
   * ra khỏi đơn và chạy riêng như trước. Không ghi được đơn gom (Ví thiếu cho cả đơn, vượt hạn mức COD, DB chập chờn): tx rollback, mọi gói chạy
   * riêng như trước; đơn gom lỡ đã ghi thì `placeCycleOrder` thấy qua `lastOrderId` và không ra đơn thứ hai. Trả số đơn mới.
   */
  private async runProgramGroup(claims: ClaimedCycle[], orderedSince: Date): Promise<number> {
    let res: { placed: PlacedCycleOrder | null; asides: ClaimedCycle[] };
    try {
      const code = await generateUniqueOrderCode(this.prisma, 'SUBSCRIPTION');
      res = await this.prisma.$transaction((tx) =>
        this.placeProgramGroupOrder(tx, claims, code, orderedSince),
      );
    } catch (err) {
      this.logger.warn(
        `Đơn gom gói ${claims.map((c) => c.sub.id).join(',')} không ghi được, chạy từng gói: ${safeErrorText(err)}`,
      );
      res = { placed: null, asides: claims };
    }
    let created = 0;
    if (res.placed) {
      await this.afterOrderPlaced(res.placed);
      created++;
    }
    for (const c of res.asides) {
      try {
        if (await this.runCycle(c.sub, c.cycleAt, c.nextRunAt, orderedSince)) created++;
      } catch (err) {
        this.logger.error(`Subscription ${c.sub.id} lỗi: ${safeErrorText(err)}`);
      }
    }
    return created;
  }

  /**
   * Ghi đơn gom trong tx của caller, dưới khoá FOR UPDATE từng gói (thứ tự id). Gói không còn ACTIVE thì thôi (như `placeCycleOrder` trả null);
   * gói vừa đổi địa chỉ/cách trả/khung giờ hay gặp lỗi riêng thì vào `asides` để chạy riêng. Mỗi dòng giá theo % đã chốt của gói đó; phí giao
   * tính một lần trên tiền hàng cả đơn (trước giảm); COD kiểm hạn mức và Ví trừ trên TỔNG. Khoá idempotency là khoá kỳ của gói đầu trong đơn.
   */
  private async placeProgramGroupOrder(
    tx: Prisma.TransactionClient,
    claims: ClaimedCycle[],
    code: string,
    orderedSince: Date,
  ): Promise<{ placed: PlacedCycleOrder | null; asides: ClaimedCycle[] }> {
    const asides: ClaimedCycle[] = [];
    type Plan = Awaited<ReturnType<typeof this.programCyclePlan>>;
    const lines: {
      claim: ClaimedCycle;
      sub: LockedSubRow;
      plan: Plan;
      variation: { id: string; name: string; product: { name: string; slug: string } };
      unitPrice: number;
    }[] = [];
    let addr: Address | null = null;
    // Cùng thứ tự khoá với đơn một gói (dòng gói, rồi khoá khách, rồi tồn kho): khoá đủ các gói trước khi giữ món nào.
    const sorted = [...claims].sort((a, b) =>
      a.sub.id < b.sub.id ? -1 : a.sub.id > b.sub.id ? 1 : 0,
    );
    const lockedRows = new Map<string, LockedSubRow | null>();
    for (const c of sorted) lockedRows.set(c.sub.id, await this.lockSubscription(tx, c.sub.id));
    if (sorted[0]) await this.lockProgramWelcome(tx, sorted[0].sub.userId);
    for (const c of sorted) {
      const sub = lockedRows.get(c.sub.id) ?? null;
      if (!sub || sub.status !== 'ACTIVE') continue;
      const program = this.programOfRow(sub);
      if (!program || sub.boxId || programGroupKey(sub) !== c.groupKey) {
        asides.push(c);
        continue;
      }
      if (
        await tx.order.findFirst({
          where: { ...this.orderedSinceWhere(sub, orderedSince), ...INCLUDE_DELETED },
          select: { id: true },
        })
      )
        continue;
      try {
        const variation = await tx.variation.findUnique({
          where: { id: sub.variationId },
          include: {
            product: {
              select: {
                name: true,
                slug: true,
                isActive: true,
                approvalStatus: true,
                fulfilment: true,
                storefrontId: true,
                storefront: { select: PROGRAM_STOREFRONT_SELECT },
              },
            },
          },
        });
        if (!variation || !isSellableVariation(variation))
          throw productDiscontinuedError(variation?.product.name);
        if (!isPartnerOwnedVariation(variation))
          throw new SubscriptionPartnerGoodsError(variation.product.name, true);
        addr ??= await tx.address.findUnique({ where: { id: sub.addressId } });
        if (!addr || addr.userId !== sub.userId)
          throw new SubscriptionAddressError('invalid address');
        const plan = await this.programCyclePlan(program, sub, variation, addr);
        if (lines.length > 0 && plan.storefrontId !== lines[0]!.plan.storefrontId) {
          asides.push(c);
          continue;
        }
        await assertVariationsSellable(
          tx,
          [{ variationId: variation.id, productName: variation.product.name }],
          { pancakeOnly: false },
        );
        if (!(await reserveVariationStock(tx, variation.id, sub.quantity))) {
          throw new SubscriptionOutOfStockError(
            `Sản phẩm "${variation.product.name}" không đủ tồn kho cho đơn định kỳ.`,
          );
        }
        lines.push({
          claim: c,
          sub,
          plan,
          variation,
          unitPrice: variation.salePrice ?? variation.retailPrice,
        });
      } catch (err) {
        if (!isMemberCycleError(err)) throw err;
        asides.push(c);
      }
    }
    if (lines.length === 0 || !addr) return { placed: null, asides };

    const lead = lines[0]!;
    const userId = lead.sub.userId;
    const prices = await this.programLinePrices(
      tx,
      userId,
      lead.plan.storefrontId,
      lines.map((l) => ({
        subId: l.sub.id,
        intervalWeeks: l.sub.intervalWeeks,
        discountPct: l.plan.discountPct,
        unitPrice: l.unitPrice,
        quantity: l.sub.quantity,
      })),
    );
    let subtotal = 0;
    let discount = 0;
    let goods = 0;
    const priced = lines.map((l, i) => {
      const amt = prices.rows[i]!;
      subtotal += amt.subtotal;
      discount += amt.discount;
      goods += amt.goods;
      return { l, amt };
    });
    const shippingFee = lead.plan.shippingFee(subtotal);
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const multiplier = await this.loyalty.getTierMultiplier(user.tierId);
    // Điểm chào gói nằm trong pointsEarned: chỉ cộng khi đơn giao thành công, huỷ/trả thì không có hoặc bị thu hồi.
    const pointsEarned =
      (await this.pricing.calcPointsEarned(goods, multiplier)) + prices.welcomePoints;
    const total = goods + shippingFee;
    const method = lead.sub.paymentMethod;
    const paid = method === 'WALLET';
    if (method === 'COD' && total > SUBSCRIPTION_COD_MAX)
      throw new SubscriptionCodLimitError('cod limit');
    const address: Prisma.JsonObject = {
      recipient: addr.recipient,
      phone: addr.phone,
      province: addr.province,
      district: addr.district,
      ward: addr.ward,
      street: addr.street,
      provinceCode: addr.provinceCode,
      districtCode: addr.districtCode,
      wardCode: addr.wardCode,
    };
    const order = await tx.order.create({
      data: {
        code,
        idempotencyKey: cycleIdempotencyKey(lead.sub.id, lead.claim.cycleAt),
        userId,
        type: 'RETAIL',
        status: method === 'BANK_TRANSFER' ? 'PENDING_PAYMENT' : 'CONFIRMED',
        subtotal,
        discount,
        shippingFee,
        total,
        pointsEarned,
        paymentMethod: method,
        paymentStatus: paid ? 'PAID' : 'UNPAID',
        paidAt: paid ? new Date() : null,
        shippingAddress: { ...address, ...lead.plan.zone },
        note: lead.plan.flower
          ? composeSubscriptionNote(composeFlowerNote(lead.plan.flower))
          : SUBSCRIPTION_ORDER_NOTE,
        source: 'subscription',
        platform: 'system',
        // Đơn chỉ mang một subscriptionId; các gói còn lại trỏ về đơn qua lastOrderId (orderedSinceWhere đọc cả hai) và qua dòng hàng.
        subscriptionId: lead.sub.id,
        fulfiller: 'MERCHANT',
        fulfillerStorefrontId: lead.plan.storefrontId,
        merchantCommissionPct: lead.plan.commissionPct,
        items: {
          create: priced.map(({ l, amt }) => ({
            variationId: l.variation.id,
            productName: l.variation.product.name,
            productSlug: l.variation.product.slug,
            variationName: l.variation.name,
            unitPrice: l.unitPrice,
            quantity: l.sub.quantity,
            total: amt.subtotal,
            // Đơn gom có dòng giảm, dòng nguyên giá: hoàn tiền / đối soát đọc paidTotal từng dòng, chia theo tỉ lệ sẽ lệch.
            paidTotal: amt.goods,
            // Mốc đơn theo gói: lịch sử đơn của từng gói (đơn 1 hay từ đơn 2) đọc gói ở dòng hàng.
            subscriptionId: l.sub.id,
          })),
        },
      },
    });
    if (method === 'WALLET' && total > 0) {
      try {
        await this.walletLedger.applyDelta(tx, {
          userId,
          delta: -total,
          type: 'ORDER_PAY',
          refType: 'ORDER',
          refId: order.id,
          reason: `Thanh toán đơn định kỳ ${code}`,
          insufficientMessage: WALLET_SHORT_MESSAGE,
        });
      } catch (err) {
        if (err instanceof BadRequestException)
          throw new SubscriptionWalletShortError(WALLET_SHORT_MESSAGE);
        throw err;
      }
    }
    const subscriptionIds = lines.map((l) => l.sub.id);
    await this.analytics.record(tx, {
      eventName: 'order_placed',
      userId,
      platform: 'system',
      props: {
        orderId: order.id,
        orderSource: 'subscription',
        subscriptionId: lead.sub.id,
        subscriptionIds,
        total,
        paymentMethod: method,
      },
    });
    if (paid) {
      await this.analytics.record(tx, {
        eventName: 'order_paid',
        userId,
        platform: 'system',
        props: { orderId: order.id, method, amount: total, secsFromPlaced: 0 },
      });
    }
    for (const l of lines) {
      await this.analytics.record(tx, {
        eventName: 'subscription_changed',
        userId,
        platform: 'system',
        props: { subscriptionId: l.sub.id, action: 'order_created', orderId: order.id },
      });
      const after = await tx.subscription.update({
        where: { id: l.sub.id },
        data: { lastOrderId: order.id, retryCount: 0 },
        select: { nextRunAt: true, intervalWeeks: true },
      });
      // Như placeCycleOrder: khách đổi chu kỳ chen giữa bước nhận kỳ và bước khoá dòng thì tính lại kỳ kế từ ngày giao của đơn vừa ghi.
      if (
        after.nextRunAt.getTime() <= l.claim.cycleAt.getTime() ||
        after.intervalWeeks !== l.claim.sub.intervalWeeks
      ) {
        await tx.subscription.update({
          where: { id: l.sub.id },
          data: {
            nextRunAt: runAtOfDelivery(addDaysKey(l.plan.deliveryDate, 7 * after.intervalWeeks)),
          },
        });
      }
    }
    return { placed: { order, userId }, asides };
  }

  /**
   * Đơn kỳ của gói đã ghi từ `since`. Đơn gom nhiều gói chương trình chỉ mang `subscriptionId` của một gói, nên gói chương trình xét thêm đơn
   * `lastOrderId` của chính nó.
   */
  private orderedSinceWhere(
    sub: Pick<LockedSubRow, 'id' | 'program' | 'lastOrderId'>,
    since: Date,
  ): Prisma.OrderWhereInput {
    return this.programOfRow(sub) && sub.lastOrderId
      ? { createdAt: { gte: since }, OR: [{ subscriptionId: sub.id }, { id: sub.lastOrderId }] }
      : { subscriptionId: sub.id, createdAt: { gte: since } };
  }

  /**
   * Một kỳ đã claim: ghi đơn rồi xử lý hậu quả từng loại lỗi. Trả true nếu có đơn mới. `nextRunAt` = kỳ kế mà bước
   * claim đã ghi; bật lại lịch giữ nguyên ngày đó nên tin tạm dừng nói rõ kỳ này không giao và ngày kỳ kế tiếp.
   */
  private async runCycle(
    sub: {
      id: string;
      userId: string;
      retryCount?: number;
      intervalWeeks?: number;
      scheduledKey?: string;
    },
    cycleAt: Date,
    nextRunAt: Date,
    orderedSince?: Date,
  ): Promise<boolean> {
    let placed: PlacedCycleOrder | null;
    const missed = ` (kỳ này không giao, kỳ kế tiếp ngày ${formatVnDate(nextRunAt)})`;
    try {
      // Sinh mã trong try: bước claim đã dời nextRunAt, nên lỗi ở đây (DB bận, hết lượt mã) phải đi nhánh thử lại bên dưới, không mất kỳ.
      const code = await generateUniqueOrderCode(this.prisma, 'SUBSCRIPTION');
      placed = await this.prisma.$transaction((tx) => this.placeCycleOrder(tx, sub.id, cycleAt, code, sub.intervalWeeks, orderedSince));
    } catch (err) {
      if (isProductDiscontinuedError(err)) {
        await this.pauseSubscription(sub, 'Sản phẩm đã ngừng bán', 'inactive_product');
        return false;
      }
      if (err instanceof SubscriptionAddressError) {
        await this.pauseSubscription(sub, `Địa chỉ giao hàng không còn hợp lệ${missed}`, 'invalid_address');
        return false;
      }
      if (err instanceof SubscriptionPartnerGoodsError) {
        await this.pauseSubscription(sub, err.message, 'partner_goods');
        return false;
      }
      if (err instanceof SubscriptionWalletShortError) {
        await this.pauseSubscription(sub, `Số dư Ví Tubu không đủ để thanh toán đơn kỳ này${missed}`, 'insufficient_wallet');
        return false;
      }
      if (err instanceof SubscriptionCodLimitError) {
        await this.pauseSubscription(
          sub,
          `Giá trị đơn kỳ vượt hạn mức thanh toán khi nhận hàng (${COD_LIMIT_TEXT}), hãy giảm số lượng hoặc đổi sang Ví Tubu/chuyển khoản${missed}`,
          'cod_limit',
        );
        return false;
      }
      if (err instanceof SubscriptionCycleHoldError) {
        // Đối tác bấm "Tạm nghỉ", chủ tạm tắt chương trình vài ngày: giữ lịch, thử lại từng đêm như hết hàng. Tạm dừng gói thì khách phải tự bật lại.
        await this.retryOrSkipCycle(sub, nextRunAt, err.reason, err.reasonCode);
        return false;
      }
      if (err instanceof SubscriptionOutOfStockError) {
        // Hết hàng thường chỉ tạm thời: không pause lịch, cũng không bỏ cả chu kỳ 4-10 tuần — thử lại từng đêm.
        await this.retryOrSkipCycle(sub, nextRunAt, 'Hết hàng tạm thời', 'out_of_stock');
        return false;
      }
      // Lỗi còn lại (P2034, DB chập chờn...): tx đã rollback nên không có đơn dở — trừ khi đơn kỳ này đã ghi xong và lỗi
      // đến sau đó, khi đó không thử lại kẻo đẻ đơn thứ hai.
      this.logger.error(`Subscription ${sub.id} lỗi: ${safeErrorText(err)}`);
      const written = await this.prisma.order.findUnique({
        where: { idempotencyKey: cycleIdempotencyKey(sub.id, cycleAt) },
        select: { id: true },
      });
      if (!written) await this.retryOrSkipCycle(sub, nextRunAt, 'Hệ thống đang bận', 'transient_error');
      return false;
    }
    if (!placed) return false;
    await this.afterOrderPlaced(placed);
    return true;
  }

  /**
   * Kỳ không ra đơn vì lý do có thể tự hết: hẹn lại 0h ngày mai (giờ VN, trước cron 3h) tối đa
   * `subscribe.stock_retry_days` đêm, báo khách một lần ở lần đầu. Hết lượt thì bỏ kỳ — nextRunAt đã ở kỳ kế do bước
   * claim — và báo ngày kỳ kế tiếp.
   */
  private async retryOrSkipCycle(
    sub: { id: string; userId: string; retryCount?: number; scheduledKey?: string },
    nextCycleAt: Date,
    reason: string,
    reasonCode: string,
  ): Promise<void> {
    const attempt = sub.retryCount ?? 0;
    const maxRetries = await this.stockRetryDays();
    let retry: string | null;
    if (attempt < maxRetries) {
      const retryAt = new Date(`${vnDateKey(new Date(Date.now() + 864e5))}T00:00:00+07:00`);
      // Gói chương trình: retryCount phải bằng số ngày từ ngày đã hẹn tới ngày thử lại (`programScheduledRunKey` lùi đúng chừng ấy). Đêm nào cron
      // không chạy thì ngày thử lại cách hơn một ngày, nên ghi đúng số ngày thay vì cộng một.
      const days = sub.scheduledKey
        ? vnDaysBetween(new Date(`${sub.scheduledKey}T00:00:00+07:00`), retryAt)
        : attempt + 1;
      await this.prisma.subscription.updateMany({
        where: { id: sub.id, status: 'ACTIVE' },
        data: { nextRunAt: retryAt, retryCount: days === attempt + 1 ? { increment: 1 } : days },
      });
      retry = attempt === 0 ? 'Lịch vẫn giữ, Tubu sẽ tự thử lại vào ngày mai.' : null;
    } else {
      if (attempt > 0) {
        await this.prisma.subscription.updateMany({ where: { id: sub.id, status: 'ACTIVE' }, data: { retryCount: 0 } });
      }
      retry = `Lịch vẫn giữ nhưng kỳ này không giao, kỳ kế tiếp ngày ${formatVnDate(nextCycleAt)}.`;
    }
    if (retry) await this.notifications.notifySafe(sub.userId, 'SUBSCRIPTION_ORDER_FAILED', { reason, retry }, undefined, `sub=${sub.id}`);
    await this.analytics.recordBestEffort({
      eventName: 'subscription_changed',
      userId: sub.userId,
      platform: 'system',
      props: { subscriptionId: sub.id, action: 'order_failed', reason: reasonCode },
    });
  }

  async stockRetryDays(): Promise<number> {
    const raw = await this.config.get<unknown>(STOCK_RETRY_DAYS_KEY, DEFAULT_STOCK_RETRY_DAYS);
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= MAX_STOCK_RETRY_DAYS
      ? raw
      : DEFAULT_STOCK_RETRY_DAYS;
  }

  /**
   * Ghi đơn của một kỳ trong tx của caller. Số lượng, địa chỉ, cách trả đọc từ dòng gói dưới khoá
   * FOR UPDATE — không dùng bản đọc lúc quét — nên khách sửa/tạm dừng gói chen giữa thì đơn theo bản
   * mới nhất, hoặc không có đơn. Ví Tubu trừ trong cùng tx (thiếu → rollback cả đơn lẫn kho).
   * Khoá idempotencyKey theo (gói, kỳ) chặn ở DB việc một kỳ ra hai đơn; refId sổ ví = id đơn.
   * Trả null khi gói không còn ACTIVE.
   */
  private async placeCycleOrder(
    tx: Prisma.TransactionClient,
    subId: string,
    cycleAt: Date,
    code: string,
    scannedIntervalWeeks?: number,
    orderedSince?: Date,
  ): Promise<(PlacedCycleOrder & { nextRunAt: Date }) | null> {
    const sub = await this.lockSubscription(tx, subId);
    if (!sub || sub.status !== 'ACTIVE') return null;
    // Cron đã claim (dời nextRunAt) nhưng chưa khoá dòng thì khách bấm "Đặt kỳ này ngay" chen vào và ra đơn với khoá idempotency của
    // 0h hôm nay, khác khoá kỳ cron đang cầm: đơn của khách đã là đơn kỳ này, cron không ra đơn thứ hai (run-now cũng chặn chiều ngược lại).
    if (
      orderedSince &&
      (await tx.order.findFirst({
        where: { ...this.orderedSinceWhere(sub, orderedSince), ...INCLUDE_DELETED },
        select: { id: true },
      }))
    )
      return null;
    const variation = await tx.variation.findUnique({
      where: { id: sub.variationId },
      include: {
        product: {
          select: { name: true, slug: true, isActive: true, approvalStatus: true, fulfilment: true, storefrontId: true,
            storefront: { select: PROGRAM_STOREFRONT_SELECT },
          },
        },
      },
    });
        if (!variation || !isSellableVariation(variation)) throw productDiscontinuedError(variation?.product.name);
    const program = this.programOfRow(sub);
    // Hàng Tubu đã thành hàng đối tác (hoặc ngược lại, gói chương trình mà món không còn ở gian hàng đó): không giảm theo luật nào, tạm dừng.
    if (isPartnerOwnedVariation(variation) !== (program !== null)) {
      throw new SubscriptionPartnerGoodsError(variation.product.name, program !== null);
    }
    const addr = await tx.address.findUnique({ where: { id: sub.addressId } });
    if (!addr || addr.userId !== sub.userId) throw new SubscriptionAddressError('invalid address');
    const address: Prisma.JsonObject = {
      recipient: addr.recipient,
      phone: addr.phone,
      province: addr.province,
      district: addr.district,
      ward: addr.ward,
      street: addr.street,
      provinceCode: addr.provinceCode,
      districtCode: addr.districtCode,
      wardCode: addr.wardCode,
    };
    const user = await tx.user.findUniqueOrThrow({ where: { id: sub.userId } });

    const unitPrice = variation.salePrice ?? variation.retailPrice;
    const partner = program ? await this.programCyclePlan(program, sub, variation, addr) : null;
    const line = { subId: sub.id, intervalWeeks: sub.intervalWeeks, unitPrice, quantity: sub.quantity };
    const programPrices = partner
      ? await this.programLinePrices(tx, sub.userId, partner.storefrontId, [
          { ...line, discountPct: partner.discountPct },
        ])
      : null;
    const { subtotal, discount, goods } =
      programPrices?.rows[0] ??
      subscriptionCycleAmounts(
        unitPrice,
        sub.quantity,
        await this.effectiveDiscountPct(sub.userId, tx, { selfId: sub.id }),
      );
    const shippingFee = partner
      ? partner.shippingFee(subtotal)
      : await this.pricing.calcShippingFee({ subtotal, tierId: user.tierId });
    const multiplier = await this.loyalty.getTierMultiplier(user.tierId);
    // Điểm chào gói nằm trong pointsEarned: chỉ cộng khi đơn giao thành công, huỷ/trả thì không có hoặc bị thu hồi.
    const pointsEarned =
      (await this.pricing.calcPointsEarned(goods, multiplier)) + (programPrices?.welcomePoints ?? 0);
    const total = goods + shippingFee;
    const method = sub.paymentMethod;
    const paid = method === 'WALLET';
    if (method === 'COD' && total > SUBSCRIPTION_COD_MAX) throw new SubscriptionCodLimitError('cod limit');

    // Trừ stock ATOMIC (mirror checkout.placeOrder/affiliate.processGroupOrder) TRONG cùng
    // transaction với tạo đơn — không đủ stock → throw, rollback; nextRunAt đã advance ở claim
    // nên không double-charge, chu kỳ sau sẽ thử lại.
    await assertVariationsSellable(
      tx,
      [{ variationId: variation.id, productName: variation.product.name }],
      {
        pancakeOnly: !partner,
      },
    );
    const stockHit = await reserveVariationStock(tx, variation.id, sub.quantity);
    if (!stockHit) {
      throw new SubscriptionOutOfStockError(`Sản phẩm "${variation.product.name}" không đủ tồn kho cho đơn định kỳ.`);
    }
    const order = await tx.order.create({
      data: {
        code,
        idempotencyKey: cycleIdempotencyKey(sub.id, cycleAt),
        userId: sub.userId,
        type: 'RETAIL',
        // Chuyển khoản đi đúng luồng đơn trả trước: chờ tiền, quá hạn thì cron huỷ đơn tự hoàn kho.
        status: method === 'BANK_TRANSFER' ? 'PENDING_PAYMENT' : 'CONFIRMED',
        subtotal,
        discount,
        shippingFee,
        total,
        pointsEarned,
        paymentMethod: method,
        paymentStatus: paid ? 'PAID' : 'UNPAID',
        paidAt: paid ? new Date() : null,
        shippingAddress: partner ? { ...address, ...partner.zone } : address,
        // Kho/Pancake đọc chữ này, nên giữ nguyên giá trị lưu. App-core (SUBSCRIPTION_ORDER_NOTE) nhận ra đơn định kỳ bằng đúng chữ này
        // để hiện nhãn "Đơn định kỳ" thay vì ghi chú tiếng Anh; đổi chữ ở đây thì phải đổi cả bên đó. Đơn hoa nối thiệp/người nhận sau dấu.
        note: partner?.flower
          ? composeSubscriptionNote(composeFlowerNote(partner.flower))
          : SUBSCRIPTION_ORDER_NOTE,
        source: 'subscription',
        platform: 'system',
        subscriptionId: sub.id,
        // Đơn chương trình đối tác do gian hàng tự giao như đơn ở giỏ: không lên Pancake, gian hàng thấy ở "Đơn cần giao", phí sàn theo gian hàng.
        ...(partner
          ? {
              fulfiller: 'MERCHANT' as const,
              fulfillerStorefrontId: partner.storefrontId,
              merchantCommissionPct: partner.commissionPct,
            }
          : {}),
        items: {
          create: [
            {
              variationId: variation.id,
              productName: variation.product.name,
              productSlug: variation.product.slug,
              variationName: variation.name,
              unitPrice,
              quantity: sub.quantity,
              total: subtotal,
              ...(partner ? { paidTotal: goods } : {}),
              subscriptionId: sub.id,
            },
          ],
        },
      },
    });
    if (method === 'WALLET' && total > 0) {
      try {
        await this.walletLedger.applyDelta(tx, {
          userId: sub.userId,
          delta: -total,
          type: 'ORDER_PAY',
          refType: 'ORDER',
          refId: order.id,
          reason: `Thanh toán đơn định kỳ ${code}`,
          insufficientMessage: WALLET_SHORT_MESSAGE,
        });
      } catch (err) {
        if (err instanceof BadRequestException) throw new SubscriptionWalletShortError(WALLET_SHORT_MESSAGE);
        throw err;
      }
    }
    await this.analytics.record(tx, {
      eventName: 'order_placed',
      userId: sub.userId,
      platform: 'system',
      props: { orderId: order.id, orderSource: 'subscription', subscriptionId: sub.id, total, paymentMethod: method },
    });
    if (paid) {
      await this.analytics.record(tx, {
        eventName: 'order_paid',
        userId: sub.userId,
        platform: 'system',
        props: { orderId: order.id, method, amount: total, secsFromPlaced: 0 },
      });
    }
    await this.analytics.record(tx, {
      eventName: 'subscription_changed',
      userId: sub.userId,
      platform: 'system',
      props: { subscriptionId: sub.id, action: 'order_created', orderId: order.id },
    });
    const after = await tx.subscription.update({
      where: { id: sub.id },
      data: { lastOrderId: order.id, retryCount: 0 },
      select: { nextRunAt: true, intervalWeeks: true },
    });
    // Đơn đầu giao ngay ghi trong tx tạo gói: kỳ kế tính từ hôm nay (cron thì đã dời ở bước claim).
    let nextRunAt = after.nextRunAt;
    // Gói đối tác neo kỳ kế theo ngày GIAO của đơn vừa ghi: đơn đặt sau giờ chốt giao trễ một ngày, tính từ ngày lên đơn thì thứ giao trôi.
    const nextFromPlaced = (from: Date) =>
      partner
        ? runAtOfDelivery(addDaysKey(partner.deliveryDate, 7 * after.intervalWeeks))
        : this.addWeeks(startOfVnDay(from), after.intervalWeeks);
    if (nextRunAt.getTime() <= cycleAt.getTime()) {
      nextRunAt = nextFromPlaced(cycleAt);
      await tx.subscription.update({ where: { id: sub.id }, data: { nextRunAt } });
    } else if (scannedIntervalWeeks !== undefined && after.intervalWeeks !== scannedIntervalWeeks) {
      // Khách đổi chu kỳ chen giữa bước claim và khoá dòng: PATCH tính từ đơn kỳ trước nên ngày kế có thể sát hôm nay.
      // Đơn vừa ghi mới là đơn kỳ gần nhất, tính lại từ nó để không ra hai đơn hai ngày liền.
      nextRunAt = nextFromPlaced(order.createdAt);
      await tx.subscription.update({ where: { id: sub.id }, data: { nextRunAt } });
    }
    return { order, userId: sub.userId, nextRunAt };
  }

  /**
   * Sau commit: đẩy Pancake như mọi đường tạo đơn khác. Thiếu bước này thì kho vật lý KHÔNG BAO GIỜ
   * thấy đơn định kỳ (P1-4, docs/2026-09-08-review-progress.md). Non-fatal: lỗi xếp hàng không được làm
   * hỏng chu kỳ cron — cron reconcile của Pancake quét lại đơn chưa có pancakeOrderId.
   */
  async afterOrderPlaced({ order, userId }: PlacedCycleOrder): Promise<void> {
    await touchOrderMirror(order.id);
    if (order.fulfiller === 'MERCHANT' && order.fulfillerStorefrontId) {
      // Đơn chương trình đối tác không đi Pancake: báo chủ gian hàng như đơn đặt ở giỏ (checkout). Cầu nối Chợ Deli tự quét đơn CONFIRMED có dòng CDL-.
      const ownerId = await merchantOrderRecipient(this.prisma, order.fulfillerStorefrontId, null);
      if (ownerId) {
        await this.notifications.notifySafe(
          ownerId,
          'MERCHANT_ORDER_NEW',
          { order_code: order.code, total: order.total.toLocaleString('vi-VN') },
          undefined,
          `order=${order.code}`,
        );
      }
    } else {
    await this.pancakeOrder
      .enqueuePush(order.id)
      .catch((err) =>
        this.logger.error(`Xếp hàng đẩy Pancake lỗi cho đơn ${order.code}: ${safeErrorText(err)}`),
      );
    }
    if (order.status === 'PENDING_PAYMENT') {
      const ttlHours = await this.pendingPaymentTtlHours();
      const untilDeadline = (customerPayBy(order, ttlHours) - order.createdAt.getTime()) / 3_600_000;
      const hours = untilDeadline > ttlHours ? Math.floor(untilDeadline) : ttlHours;
      await this.notifications
        .notifySafe(userId, 'SUBSCRIPTION_ORDER_AWAITING_PAYMENT', {
          order_code: order.code,
          amount: order.total.toLocaleString('vi-VN'),
          hours: String(hours),
        }, undefined, `order=${order.code}`);
      return;
    }
    await this.notifications.notifySafe(userId, 'SUBSCRIPTION_ORDER', { order_code: order.code }, undefined, `order=${order.code}`);
  }

  /** Không sinh đơn được vì lý do không tự hết (SP ngừng bán, địa chỉ hỏng, ví thiếu): tạm dừng + báo khách. */
  private async pauseSubscription(sub: { id: string; userId: string }, reason: string, reasonCode: SystemPauseCode): Promise<void> {
    // Chỉ lật gói còn ACTIVE: khách vừa huỷ thì giữ CANCELLED.
    await this.prisma.subscription.updateMany({ where: { id: sub.id, status: 'ACTIVE' }, data: { status: 'PAUSED', pausedReason: reasonCode } });
    await this.notifications.notifySafe(sub.userId, 'SUBSCRIPTION_PAUSED', { reason }, undefined, `sub=${sub.id}`);
    await this.analytics.recordBestEffort({
      eventName: 'subscription_changed',
      userId: sub.userId,
      platform: 'system',
      props: { subscriptionId: sub.id, action: 'order_failed', reason: reasonCode },
    });
  }

  private async lockSubscription(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<LockedSubRow | null> {
    const rows = await tx.$queryRaw<LockedSubRow[]>`
      SELECT "id", "userId", "variationId", "quantity", "addressId", "status", "paymentMethod"::text AS "paymentMethod",
             "intervalWeeks", "nextRunAt", "lastOrderId", "retryCount", "boxId",
             "program", "discountPct"::float8 AS "discountPct", "deliverySlot", "cardMessage"
      FROM "subscriptions" WHERE "id" = ${id} FOR UPDATE`;
    return rows[0] ?? null;
  }

  /**
   * Luật chủ 18/12 (U3) cho các dòng của một đơn kỳ chương trình: dòng của gói đã có đơn đang giao / đã giao thì giảm % đã chốt, còn lại
   * nguyên giá; đơn đầu của khách ở gian hàng được tặng Điểm Xanh chào gói theo nhịp. Khoá theo khách + gian hàng tới hết tx TRƯỚC khi đọc
   * lịch sử: hai đơn đầu ghi song song (hai lượt cron, cron và "Đặt kỳ này ngay", tạo hai gói cùng lúc) đều thấy lịch sử rỗng và cùng nhận điểm.
   */
  private async programLinePrices(
    tx: Prisma.TransactionClient,
    userId: string,
    storefrontId: string,
    lines: readonly {
      subId: string;
      intervalWeeks: number;
      discountPct: number;
      unitPrice: number;
      quantity: number;
    }[],
  ): Promise<{ rows: ReturnType<typeof subscriptionCycleAmounts>[]; welcomePoints: number }> {
    await this.lockProgramWelcome(tx, userId);
    const history = await this.programHistory(tx, userId, [storefrontId]);
    const vndPerPoint = await this.vndPerPoint();
    let welcomePoints = 0;
    const rows = lines.map((l) => {
      const stage = programLineStage(history, l.subId, storefrontId, l.intervalWeeks);
      const amt = subscriptionCycleAmounts(l.unitPrice, l.quantity, stage.discounted ? l.discountPct : 0);
      if (stage.welcomePct)
        welcomePoints += Math.floor(floorMoneyByRateChecked(amt.subtotal, stage.welcomePct) / vndPerPoint);
      return amt;
    });
    return { rows, welcomePoints };
  }

  /**
   * Khoá theo khách tới hết tx (khoá lại trong cùng tx không chờ). Đơn một gói và đơn gom đều khoá TRƯỚC khi giữ tồn kho, cùng một thứ tự,
   * để hai đường không chờ nhau.
   */
  private async lockProgramWelcome(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`subscribe-welcome:${userId}`}))`;
  }

  /**
   * Phiếu đăng ký hỏi trước khi hứa điểm chào gói: true = khách chưa có đơn định kỳ nào ở gian hàng của chương trình và chưa có gói nào của
   * chương trình đang chạy / tạm dừng (gói đó có thể lên đơn trước và nhận điểm), gói mới sẽ được tặng. Chương trình chưa có gian hàng thì
   * false (không hứa).
   */
  async programWelcome(userId: string): Promise<Record<SubscribeProgram, boolean>> {
    const [stores, live] = await Promise.all([
      this.prisma.storefront.findMany({
        where: { slug: { in: SUBSCRIBE_PROGRAMS.map((p) => PROGRAM_STOREFRONT_SLUG[p]) } },
        select: { id: true, slug: true },
      }),
      this.prisma.subscription.findMany({
        where: { userId, program: { not: null }, status: { in: ['ACTIVE', 'PAUSED'] } },
        select: { program: true },
      }),
    ]);
    const history = await this.programHistory(
      this.prisma,
      userId,
      stores.map((s) => s.id),
    );
    const eligible = (p: SubscribeProgram) => {
      const sf = stores.find((s) => s.slug === PROGRAM_STOREFRONT_SLUG[p]);
      return !!sf && !live.some((s) => s.program === p) && !programWelcomeTaken(history, sf.id);
    };
    return { food: eligible('food'), flower: eligible('flower') };
  }

  /**
   * Đơn định kỳ chưa huỷ của khách ở các gian hàng này (kể cả đơn đã trả hàng), kèm gói của từng dòng: nền của luật đơn 1 nguyên giá /
   * từ đơn 2 giảm (programLineStage). Đơn gom chỉ mang một `subscriptionId`, gói còn lại đọc ở dòng hàng.
   */
  private programHistory(
    db: Prisma.TransactionClient,
    userId: string,
    storefrontIds: string[],
  ): Promise<ProgramHistoryOrder[]> {
    if (storefrontIds.length === 0) return Promise.resolve([]);
    return db.order.findMany({
      where: {
        userId,
        source: 'subscription',
        fulfillerStorefrontId: { in: storefrontIds },
        status: { not: 'CANCELLED' },
      },
      select: {
        status: true,
        subscriptionId: true,
        fulfillerStorefrontId: true,
        items: { select: { subscriptionId: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }

  private async vndPerPoint(): Promise<number> {
    const raw = await this.config.get<number>('loyalty.vnd_per_point_redeem', 1);
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 ? raw : 1;
  }

  /** Không truyền chương trình = hàng Tubu / hộp định kỳ (4/6/8/10 tuần). Gói chương trình: chỉ các nhịp chủ mở cho chương trình đó. */
  assertIntervalWeeks(weeks: number, program: { settings: ProgramSettings } | null = null): void {
    if (program) {
      if (!program.settings.intervalWeeks.includes(weeks)) {
        throw new BadRequestException(
          `Gói này chỉ giao ${program.settings.intervalWeeks.map(intervalText).join(', ')}.`,
        );
      }
      return;
    }
    if (!(SUBSCRIPTION_INTERVAL_WEEKS as readonly number[]).includes(weeks)) {
      throw new BadRequestException('Chu kỳ chỉ nhận 4/6/8/10 tuần.');
    }
  }

  /** Cấu hình hai chương trình đối tác (đọc qua cache 60 giây của SystemConfigService). */
  async programs(): Promise<Record<SubscribeProgram, ProgramSettings>> {
    const raw = await this.config.get<unknown>(PARTNER_PROGRAMS_KEY, null);
    // Giá trị hỏng (vd. còn % cũ ngoài 3–5%) làm cả hai chương trình TẮT: ghi log một lần mỗi lỗi để vận hành thấy, không im lặng.
    const err = raw === null || raw === undefined ? null : programSettingsError(raw);
    if (err && err !== this.programsConfigError)
      this.logger.warn(`${PARTNER_PROGRAMS_KEY} không hợp lệ, hai chương trình đối tác coi như TẮT: ${safeErrorText(err)}`);
    this.programsConfigError = err;
    return parsePrograms(raw);
  }
  private programsConfigError: string | null = null;

  /** Chương trình ĐANG MỞ của gian hàng có slug này; null khi gian hàng không thuộc chương trình nào hoặc chương trình đang tắt. */
  private async openProgramOf(
    slug: string | null | undefined,
  ): Promise<{ key: SubscribeProgram; settings: ProgramSettings } | null> {
    const key = programOfStorefrontSlug(slug);
    if (!key) return null;
    const settings = (await this.programs())[key];
    return settings.enabled ? { key, settings } : null;
  }

  private programOfRow(sub: { program?: string | null }): SubscribeProgram | null {
    return isSubscribeProgram(sub.program) ? sub.program : null;
  }

  /** Hàng chương trình phải do chính gian hàng tự giao; gian hàng chưa nhận đơn (tạm nghỉ, chủ bị khoá) thì nói vậy, còn lại (kho Tubu giao hộ...) như hàng đối tác. */
  private assertProgramFulfiller(variation: Parameters<typeof fulfillerOf>[0] & { sku: string; product: { name: string } }): void {
    // Món đặt trước (Mua hộ) không có lịch D+1 mà đơn kỳ hứa.
    if (isChodeliMuaHoSku(variation.sku)) throw partnerGoodsError('SUBSCRIPTION', variation.product.name);
    const f = fulfillerOf(variation);
    if (f.kind === 'MERCHANT') return;
    if (f.kind === 'UNAVAILABLE')
      throw new BadRequestException(PROGRAM_STORE_PAUSED_MESSAGE); throw partnerGoodsError('SUBSCRIPTION', variation.product.name);
  }

  /** Thực phẩm và Hoa chỉ giao TP.HCM cũ: cùng hàng rào với checkout (`assertZoneHcmOnly`, 400 mang mã để client mời đổi địa chỉ). */
  private async assertProgramAddress(
    program: SubscribeProgram,
    address: {
      province: string;
      district: string;
      ward: string;
      provinceCode?: string | null;
      districtCode?: string | null;
      wardCode?: string | null;
    },
    policy?: ZoneHcmPolicy,
  ): Promise<void> {
    assertZoneHcmOnly(
      [program === 'food' ? { foodLine: true } : { flowerLine: true }],
      address,
      policy ?? (await loadZoneHcmPolicy(this.config)),
    );
  }

  /** Địa chỉ trông như TP.HCM nhưng danh sách phường loại chưa hợp lệ: lỗi cấu hình của Tubu, không phải địa chỉ của khách sai. */
  private zoneUpdating(policy: ZoneHcmPolicy, address: Parameters<typeof isHcmAddress>[0]): boolean {
    return policy.enabled && !policy.wardsValid && isHcmAddress(address, policy.excludedWards);
  }

  /**
   * Ngày giao kỳ đầu của gói chương trình (YYYY-MM-DD). Trả null = ra đơn đầu ngay (bỏ trống, hoặc đúng ngày giao sớm nhất của một đơn đặt
   * bây giờ); còn lại là 0h VN ngày lên đơn (trước ngày giao một ngày) để cron 03:00 ra đơn.
   */
  parseProgramStart(
    program: SubscribeProgram,
    startDate: string | undefined,
    now: Date,
    cutoff: string | null,
    daysOff: ZoneDaysOff = {},
  ): Date | null {
    if (startDate === undefined || startDate === '') return null;
    const invalid = () => new BadRequestException('Ngày giao không hợp lệ.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw invalid();
    const at = new Date(`${startDate}T00:00:00+07:00`);
    if (Number.isNaN(at.getTime()) || vnDateKey(at) !== startDate) throw invalid();
    const earliest = programDeliveryDate(program, now, cutoff, daysOff);
    if (startDate < earliest)
      throw new BadRequestException(
        `Ngày giao sớm nhất là ${formatVnDate(new Date(`${earliest}T00:00:00+07:00`))}, bạn chọn lại nhé.`,
      );
    if (startDate === earliest) return null;
    if (startDate > addDaysKey(vnDateKey(now), MAX_START_DAYS_AHEAD)) {
      throw new BadRequestException(
        `Chỉ chọn ngày giao đầu tiên trong vòng ${MAX_START_DAYS_AHEAD} ngày tới.`,
      );
    }
    this.assertProgramDayOpen(startDate, daysOff[program]);
    return runAtOfDelivery(startDate);
  }

  /** Khách tự chọn ngày thì từ chối ngày nghỉ của khu thay vì lặng lẽ dời: ngày trên màn hình phải là ngày giao thật. */
  private assertProgramDayOpen(date: string, off: DaysOff | undefined): void {
    if (isDayOff(date, off)) throw new BadRequestException(`Ngày ${dayMonth(date)} nghỉ giao. Bạn chọn ngày khác nhé.`);
  }

  /**
   * Khung giờ và lời chúc của gói Hoa, kiểm bằng đúng bộ kiểm đơn hoa ở giỏ (người nhận = địa chỉ giao của gói). Ngày thử là ngày mai: khung giờ
   * nào cũng kịp, nên chỉ lỗi thật của khung giờ, lời chúc, tên và SĐT người nhận lộ ra. Gói Thực phẩm không có hai trường này.
   */
  private async programExtras(
    program: SubscribeProgram,
    address: { recipient: string; phone: string },
    deliverySlot: string | null | undefined,
    cardMessage: string | null | undefined,
    now: Date,
  ): Promise<{ deliverySlot: string | null; cardMessage: string | null }> {
    if (program !== 'flower') {
      if ((deliverySlot ?? null) !== null || (cardMessage ?? '') !== '')
        throw new BadRequestException('Chỉ gói hoa định kỳ có khung giờ giao và lời chúc.');
      return { deliverySlot: null, cardMessage: null };
    }
    if ((await this.config.get<unknown>(FLOWER_ZONE_FLAG, false)) !== true)
      throw new BadRequestException(PROGRAM_FLOWER_CLOSED_MESSAGE);
    if (!isFlowerSlot(deliverySlot)) throw new BadRequestException('Chọn khung giờ giao hoa.');
    const r = validateFlowerOrder(
      {
        recipientName: address.recipient,
        recipientPhone: address.phone,
        deliverySlot,
        deliveryDate: addDaysKey(vnDateKey(now), 1),
        cardMessage,
      },
      now,
    );
    if (!r.ok)
      throw new BadRequestException(Object.values(r.errors)[0] ?? 'Thông tin giao hoa chưa đúng.');
    return { deliverySlot: r.value.deliverySlot, cardMessage: r.value.cardMessage };
  }

  /** Phần PATCH riêng của gói chương trình (chu kỳ theo chương trình, cách trả, khung giờ/lời chúc hoa). Gói hàng Tubu: kiểm như cũ. */
  private async programUpdatePatch(
    tx: Prisma.TransactionClient,
    sub: LockedSubRow,
    program: SubscribeProgram | null,
    dto: UpdateSubInput,
    paymentMethod: SubscriptionPaymentMethod | undefined,
  ): Promise<{ deliverySlot?: string | null; cardMessage?: string | null }> {
    if (!program) {
    if (dto.intervalWeeks !== undefined) this.assertIntervalWeeks(dto.intervalWeeks);
      if (dto.deliverySlot !== undefined || dto.cardMessage !== undefined)
        throw new BadRequestException('Chỉ gói hoa định kỳ có khung giờ giao và lời chúc.'); return {};
    }
    if (dto.intervalWeeks !== undefined)
      this.assertIntervalWeeks(dto.intervalWeeks, { settings: (await this.programs())[program] });
    if (paymentMethod !== undefined && !PROGRAM_PAYMENT_METHODS.includes(paymentMethod))
      throw new BadRequestException(PROGRAM_PAYMENT_MESSAGE);
    if (dto.deliverySlot === undefined && dto.cardMessage === undefined) return {};
    const addr = await tx.address.findFirst({
      where: { id: dto.addressId ?? sub.addressId, userId: sub.userId },
      select: { recipient: true, phone: true },
    });
    if (!addr) throw new BadRequestException('Địa chỉ không hợp lệ.');
    return this.programExtras(
      program,
      addr,
      dto.deliverySlot === undefined ? sub.deliverySlot : dto.deliverySlot,
      dto.cardMessage === undefined ? sub.cardMessage : dto.cardMessage,
      new Date(),
    );
  }

  /**
   * Tiền và khuôn đơn kỳ của gói chương trình, dưới khoá dòng gói. Lỗi nào tự hết được (gian hàng tạm nghỉ) thì thử lại; lỗi không tự hết
   * (chương trình tắt, gian hàng ngừng bán, địa chỉ ngoài khu giao) thì tạm dừng gói như hàng Tubu.
   */
  private async programCyclePlan(
    program: SubscribeProgram,
    sub: LockedSubRow,
    variation: Parameters<typeof fulfillerOf>[0] & {
      sku: string;
      product: {
        name: string;
        storefrontId: string | null;
        storefront?: {
          slug: string;
          shippingFee: number | null;
          freeShipFrom: number | null;
          commissionPct: Prisma.Decimal | null;
        } | null;
      };
    },
    addr: {
      recipient: string;
      phone: string;
      province: string;
      district: string;
      ward: string;
      provinceCode?: string | null;
      districtCode?: string | null;
      wardCode?: string | null;
    },
  ) {
    const store = variation.product.storefront;
    if (!store || programOfStorefrontSlug(store.slug) !== program || isChodeliMuaHoSku(variation.sku))
      throw new SubscriptionPartnerGoodsError(variation.product.name, true);
    if (!(await this.openProgramOf(store.slug)))
      throw new SubscriptionCycleHoldError(PROGRAM_CLOSED_MESSAGE, 'Đặt định kỳ đang tạm ngưng', 'program_closed');
    const f = fulfillerOf(variation);
    if (f.kind !== 'MERCHANT') {
      if (f.kind === 'UNAVAILABLE' && f.reason === 'STORE_PAUSED')
        throw new SubscriptionCycleHoldError(
          PROGRAM_STORE_PAUSED_MESSAGE,
          'Gian hàng tạm nghỉ',
          'store_paused',
        );
      throw new SubscriptionPartnerGoodsError(variation.product.name, true);
    }
    if (program === 'flower' && (await this.config.get<unknown>(FLOWER_ZONE_FLAG, false)) !== true)
      throw new SubscriptionCycleHoldError(PROGRAM_FLOWER_CLOSED_MESSAGE, 'Khu hoa đang tạm đóng', 'program_closed');
    const policy = await loadZoneHcmPolicy(this.config);
    if (this.zoneUpdating(policy, addr))
      throw new SubscriptionCycleHoldError(PROGRAM_ZONE_UPDATING_MESSAGE, 'Khu giao đang cập nhật', 'zone_updating');
    try {
      await this.assertProgramAddress(program, addr, policy);
    } catch (err) {
      if (err instanceof BadRequestException)
        throw new SubscriptionAddressError('outside delivery zone'); throw err;
    }
    const now = new Date();
    const cutoff = await zoneCutoffOf(this.config);
    const daysOff = await zoneDaysOffOf(this.config);
    let zone: Prisma.JsonObject;
    let flower: FlowerOrderValue | null = null;
    let deliveryDate: string;
    if (program === 'food') {
      const food = programFoodPayload(now, cutoff, daysOff);
      deliveryDate = food.date;
      zone = { food: food as unknown as Prisma.JsonObject };
    } else {
      deliveryDate = programDeliveryDate('flower', now, cutoff, daysOff);
      const r = validateFlowerOrder(
        {
          recipientName: addr.recipient,
          recipientPhone: addr.phone,
          deliverySlot: sub.deliverySlot,
          deliveryDate,
          cardMessage: sub.cardMessage,
        },
        now,
      );
      if (!r.ok) throw new SubscriptionAddressError('invalid flower delivery fields');
      flower = r.value;
      zone = { flower: storedFlowerOf(r.value) as unknown as Prisma.JsonObject };
    }
    const [defaultFee, defaultPct] = await Promise.all([
      this.config.get<number>('merchant.default_shipping_fee', DEFAULT_MERCHANT_SHIPPING_FEE),
      this.config.get<number>('merchant.commission_pct', DEFAULT_MERCHANT_COMMISSION_PCT),
    ]);
    return {
      discountPct: Number(sub.discountPct ?? 0),
      storefrontId: f.storefrontId,
      commissionPct: store.commissionPct != null ? Number(store.commissionPct) : defaultPct,
      shippingFee: (subtotal: number) => programShippingFee(store, defaultFee, subtotal),
      zone,
      flower,
      deliveryDate,
    };
  }

  assertQuantity(quantity: number): void {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_SUBSCRIPTION_QUANTITY) {
      throw new BadRequestException(`Số lượng không hợp lệ (1–${MAX_SUBSCRIPTION_QUANTITY}).`);
    }
  }

  /** Gói và hộp không nhận chuyển khoản mới khi đang tạm dừng (bank-transfer-pause.ts). */
  async assertTransferOpen(method: string | null | undefined): Promise<void> {
    if (method === 'BANK_TRANSFER' && (await bankTransferPaused(this.config))) throw new BadRequestException(BANK_TRANSFER_PAUSED_MESSAGE);
  }

  parsePaymentMethod(method: string | undefined): SubscriptionPaymentMethod {
    if (method === undefined) return 'COD';
    if ((SUBSCRIPTION_PAYMENT_METHODS as readonly string[]).includes(method)) return method as SubscriptionPaymentMethod;
    throw new BadRequestException('Gói định kỳ chỉ nhận thanh toán khi nhận hàng, Ví Tubu hoặc chuyển khoản.');
  }

  /**
   * null = giao ngay (bỏ trống hoặc chọn hôm nay). Ngày sau = kỳ đầu lúc 0h ngày đó giờ Việt Nam, để lượt
   * cron 3h sáng cùng ngày sinh đơn.
   */
  parseStartDate(startDate: string | undefined): Date | null {
    if (startDate === undefined || startDate === '') return null;
    const invalid = () => new BadRequestException('Ngày bắt đầu giao không hợp lệ.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw invalid();
    const at = new Date(`${startDate}T00:00:00+07:00`);
    if (Number.isNaN(at.getTime()) || vnDateKey(at) !== startDate) throw invalid();
    const today = vnDateKey();
    if (startDate < today) throw new BadRequestException('Ngày bắt đầu giao đã qua, bạn chọn lại nhé.');
    if (startDate === today) return null;
    const last = vnDateKey(new Date(Date.now() + MAX_START_DAYS_AHEAD * 864e5));
    if (startDate > last) {
      throw new BadRequestException(`Chỉ chọn ngày bắt đầu giao trong vòng ${MAX_START_DAYS_AHEAD} ngày tới.`);
    }
    return at;
  }

  /** Ngày giao kỳ tới khách chọn (YYYY-MM-DD giờ VN) thành 0h VN ngày đó, để cron 3h sáng cùng ngày ra đơn. Từ ngày mai tới `RESCHEDULE_MAX_DAYS_AHEAD` ngày. */
  parseExpectedNextRunAt(raw: string | undefined, required: boolean): Date | undefined {
    if (raw === undefined) {
      if (required) throw new BadRequestException(SCHEDULE_CHANGED_MESSAGE);
      return undefined;
    }
    const at = new Date(raw);
    if (Number.isNaN(at.getTime())) throw new BadRequestException(SCHEDULE_CHANGED_MESSAGE);
    return at;
  }

  parseRescheduleDate(date: string): Date {
    const invalid = () => new BadRequestException('Ngày giao kỳ tới không hợp lệ.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw invalid();
    const at = new Date(`${date}T00:00:00+07:00`);
    if (Number.isNaN(at.getTime()) || vnDateKey(at) !== date) throw invalid();
    if (date <= vnDateKey()) throw new BadRequestException('Ngày giao kỳ tới phải từ ngày mai, muốn giao hôm nay thì chọn "Đặt kỳ này ngay".');
    if (date > vnDateKey(new Date(Date.now() + RESCHEDULE_MAX_DAYS_AHEAD * 864e5))) {
      throw new BadRequestException(`Chỉ dời ngày giao trong vòng ${RESCHEDULE_MAX_DAYS_AHEAD} ngày tới.`);
    }
    return at;
  }

  /**
   * Ngày GIAO mới của gói chương trình (PATCH `nextDeliveryDate`) → 0h VN ngày lên đơn. Sớm nhất ngày kia: cron 03:00 hôm nay đã chạy,
   * đơn ra sớm nhất sáng mai và giao ngày kia; muốn nhận sớm hơn thì "Đặt kỳ này ngay".
   */
  parseProgramRescheduleDate(date: string): Date {
    const invalid = () => new BadRequestException('Ngày giao kỳ tới không hợp lệ.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw invalid();
    const at = new Date(`${date}T00:00:00+07:00`);
    if (Number.isNaN(at.getTime()) || vnDateKey(at) !== date) throw invalid();
    const today = vnDateKey();
    const earliest = addDaysKey(today, 2);
    if (date < earliest) {
      throw new BadRequestException(
        `Ngày giao sớm nhất là ${formatVnDate(new Date(`${earliest}T00:00:00+07:00`))}, muốn nhận sớm hơn thì chọn "Đặt kỳ này ngay".`,
      );
    }
    if (date > addDaysKey(today, RESCHEDULE_MAX_DAYS_AHEAD + 1)) {
      throw new BadRequestException(`Chỉ dời ngày giao trong vòng ${RESCHEDULE_MAX_DAYS_AHEAD} ngày tới.`);
    }
    return runAtOfDelivery(date);
  }

  private async pendingPaymentTtlHours(): Promise<number> {
    const raw = await this.config.get<unknown>(PENDING_PAYMENT_TTL_KEY, DEFAULT_PENDING_PAYMENT_TTL_HOURS);
    const n = typeof raw === 'number' && Number.isFinite(raw) ? raw : DEFAULT_PENDING_PAYMENT_TTL_HOURS;
    return Math.min(MAX_TTL_HOURS, Math.max(MIN_TTL_HOURS, n));
  }

  addWeeks(from: Date, weeks: number): Date {
    return new Date(from.getTime() + weeks * 7 * 864e5);
  }
}
