import { safeErrorText } from '../../common/prisma-log-safe';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { assertOrderingOpen, orderingPaused } from '../checkout/ordering-pause';
import { PricingService } from '../pricing/pricing.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WalletLedgerService } from '../wallet/wallet-ledger.service';
import { AnalyticsEventsService } from '../analytics/analytics-events.service';
import { reserveVariationStock } from '../catalog/variation-stock';
import { isPancakeFulfilledLine } from '../integrations/pancake/pancake-fulfilment';
import { assertVariationsSellable, isSellableVariation, productDiscontinuedError } from '../cart/sellable';
import { isPartnerOwnedVariation, partnerGoodsError } from '../cart/partner-goods';
import { overStockText } from '../cart/cart.stock-message';
import { CRON_TZ } from '../../common/cron-tz';
import { TrackCron } from '../../common/cron-run/track-cron';
import { generateUniqueOrderCode } from '../../common/order-code';
import { formatVnDate, startOfVnDay, vnDateKey } from '../../common/vn-time';
import { publicImage } from '../../common/public-image';
import { SUBSCRIPTION_ORDER_NOTE } from './subscription-note';
import {
  COD_LIMIT_TEXT,
  isAddressFkViolation,
  isIdempotencyViolation,
  isUniqueViolation,
  OPEN_STATUSES,
  SCHEDULE_CHANGED_MESSAGE,
  SUBSCRIPTION_COD_MAX,
  SUBSCRIPTION_CRON_HOUR_VN,
  SubscriptionAddressError,
  SubscriptionCodLimitError,
  SubscriptionOutOfStockError,
  SubscriptionPartnerGoodsError,
  SubscriptionsService,
  SubscriptionWalletShortError,
  subscriptionCycleAmounts,
  subscriptionDuplicateError,
  WALLET_SHORT_MESSAGE,
  type LockedSubRow,
  type PlacedCycleOrder,
  type SubscriptionPaymentMethod,
  type SystemPauseCode,
} from './subscriptions.service';
import {
  classifyBoxLine,
  resumeNextRunAt,
  SUBSCRIPTION_BOX_ENABLED_KEY,
  validateBoxItems,
  type BoxItemInput,
} from './subscription-box-rules';

const BOX_NOT_FOUND = 'Không tìm thấy hộp định kỳ.';
const BOX_OFF = 'Hộp định kỳ chưa mở.';
const RUN_NOW_TODAY = 'Hộp này đã có đơn hôm nay, kỳ sau Tubu giao theo lịch nhé.';
const RUN_NOW_INACTIVE = 'Chỉ đặt kỳ này ngay khi hộp đang chạy.';
const DUE_PAGE_SIZE = 200;
const DUE_MAX_PAGES = 50;

export interface CreateBoxInput {
  items: BoxItemInput[];
  intervalWeeks: number;
  addressId: string;
  startDate?: string;
  paymentMethod?: SubscriptionPaymentMethod;
}
export interface UpdateBoxInput {
  intervalWeeks?: number;
  addressId?: string;
  paymentMethod?: SubscriptionPaymentMethod;
  nextRunDate?: string;
  expectedNextRunAt?: string;
}

interface BoxNotices {
  /** Món hết hàng kỳ này: bỏ kỳ này, kỳ sau giao lại. */
  skipped: string[];
  /** Món ngừng bán/hàng đối tác: tách khỏi hộp, tạm dừng. */
  detached: { name: string; code: SystemPauseCode; subId: string }[];
}

interface PlaceBoxArgs {
  boxId: string;
  cycleAt: Date;
  code: string;
  /** Cron: chỉ các món đã claim. Bỏ trống = mọi món ACTIVE của hộp. */
  onlyIds?: string[];
  /** Có đơn của hộp từ mốc này thì không ra đơn nữa (cron chạm tay "Đặt kỳ này ngay"). */
  orderedSince?: Date;
  /** true (cron): thiếu hàng/ngừng bán thì giao phần còn lại. false (đơn đầu, đặt ngay): có món không giao được thì báo lỗi, khách đang chờ. */
  partial: boolean;
}

type PlaceBoxResult = { placed: (PlacedCycleOrder & { nextRunAt: Date }) | null; notices: BoxNotices };

/**
 * Hộp định kỳ (W209, phương án B): MỖI món vẫn là một `Subscription` (cột `boxId`), các món cùng hộp có chung chủ, địa chỉ, chu kỳ,
 * cách trả và ngày giao. Cron gom các món đến hạn của một hộp thành MỘT đơn nhiều dòng, MỘT phí ship, đúng % bậc từng dòng như các gói lẻ.
 * Sau cờ `subscriptions.box_enabled` (mặc định tắt). Gói lẻ (`boxId` null) không đổi hành vi.
 */
@Injectable()
export class SubscriptionBoxesService {
  private readonly logger = new Logger(SubscriptionBoxesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly pricing: PricingService,
    private readonly loyalty: LoyaltyService,
    private readonly notifications: NotificationsService,
    private readonly analytics: AnalyticsEventsService,
    private readonly walletLedger: WalletLedgerService,
    private readonly subs: SubscriptionsService,
  ) {}

  async isEnabled(): Promise<boolean> {
    return (await this.config.get<boolean>(SUBSCRIPTION_BOX_ENABLED_KEY, false)) === true;
  }

  private async assertEnabled(): Promise<void> {
    if (!(await this.isEnabled())) throw new NotFoundException(BOX_OFF);
  }

  /** Khoá mọi món của hộp theo id tăng dần (cùng thứ tự khoá ở mọi đường, tránh khoá chéo). */
  private async lockMembers(
    tx: Prisma.TransactionClient,
    boxId: string,
    statuses: string[],
    onlyIds?: string[],
  ): Promise<LockedSubRow[]> {
    return tx.$queryRaw<LockedSubRow[]>`
      SELECT "id", "userId", "variationId", "quantity", "addressId", "status", "paymentMethod"::text AS "paymentMethod",
             "intervalWeeks", "nextRunAt", "lastOrderId", "retryCount", "boxId"
      FROM "subscriptions"
      WHERE "boxId" = ${boxId} AND "status" = ANY(${statuses}::text[])
        AND (${onlyIds ?? null}::text[] IS NULL OR "id" = ANY(${onlyIds ?? []}::text[]))
      ORDER BY "id" FOR UPDATE`;
  }

  private async lockOwned(tx: Prisma.TransactionClient, userId: string, boxId: string, statuses: string[]): Promise<LockedSubRow[]> {
    const rows = await this.lockMembers(tx, boxId, statuses);
    if (rows.length === 0 || rows[0]!.userId !== userId) throw new NotFoundException(BOX_NOT_FOUND);
    return rows;
  }

  private async assertItemSellable(variationId: string, quantity: number, userId: string, addressId: string): Promise<void> {
    const variation = await this.prisma.variation.findUnique({
      where: { id: variationId },
      include: { product: { select: { name: true, isActive: true, approvalStatus: true, fulfilment: true, storefrontId: true } } },
    });
    if (!variation) throw new BadRequestException('Sản phẩm không khả dụng.');
    if (!isSellableVariation(variation)) throw productDiscontinuedError(variation.product.name);
    if (isPartnerOwnedVariation(variation)) throw partnerGoodsError('SUBSCRIPTION', variation.product.name);
    if (!isPancakeFulfilledLine({ pancakeId: variation.pancakeId, fulfilment: variation.product.fulfilment })) {
      throw new BadRequestException('Sản phẩm do nhà cung cấp tự giao, chưa hỗ trợ giao định kỳ.');
    }
    if (variation.stock > 0 && quantity > variation.stock) throw new BadRequestException(overStockText(variation.stock, variation.product.name));
    const open = await this.prisma.subscription.findFirst({ where: { userId, variationId, addressId, status: { in: OPEN_STATUSES } } });
    if (open) throw subscriptionDuplicateError(open, variation.product.name);
  }

  async create(userId: string, dto: CreateBoxInput) {
    await this.assertEnabled();
    await assertOrderingOpen(this.config);
    this.subs.assertIntervalWeeks(dto.intervalWeeks);
    const paymentMethod = this.subs.parsePaymentMethod(dto.paymentMethod);
    await this.subs.assertTransferOpen(paymentMethod);
    for (const it of dto.items) this.subs.assertQuantity(it.quantity);
    const bad = validateBoxItems(dto.items);
    if (bad) throw new BadRequestException(bad);
    const firstRunAt = this.subs.parseStartDate(dto.startDate);
    const address = await this.prisma.address.findUnique({ where: { id: dto.addressId } });
    if (!address || address.userId !== userId) throw new BadRequestException('Địa chỉ không hợp lệ.');
    for (const it of dto.items) await this.assertItemSellable(it.variationId, it.quantity, userId, dto.addressId);

    const startNow = firstRunAt === null;
    const code = startNow ? await generateUniqueOrderCode(this.prisma, 'SUBSCRIPTION') : null;
    let placed: PlacedCycleOrder | null = null;
    let boxId: string;
    try {
      const res = await this.prisma.$transaction(async (tx) => {
        const now = new Date();
        const box = await tx.subscriptionBox.create({ data: { userId } });
        for (const it of dto.items) {
          await tx.subscription
            .create({
              data: {
                userId,
                variationId: it.variationId,
                quantity: Math.max(1, it.quantity),
                intervalWeeks: dto.intervalWeeks,
                addressId: dto.addressId,
                paymentMethod,
                nextRunAt: firstRunAt ?? now,
                boxId: box.id,
              },
            })
            .catch((err: unknown) => {
              if (isAddressFkViolation(err)) throw new BadRequestException('Địa chỉ không hợp lệ.');
              throw err;
            });
        }
        await this.analytics.record(tx, {
          eventName: 'subscription_changed',
          userId,
          platform: 'miniapp',
          props: { boxId: box.id, action: 'box_created', items: dto.items.length, intervalWeeks: dto.intervalWeeks },
        });
        if (!startNow || !code) return { boxId: box.id, placed: null };
        try {
          const r = await this.placeBoxOrder(tx, { boxId: box.id, cycleAt: now, code, partial: false });
          if (!r.placed) throw new BadRequestException('Không tạo được đơn đầu của hộp định kỳ.');
          return { boxId: box.id, placed: r.placed };
        } catch (err) {
          throw this.subs.cycleRequestError(err, 'đơn đầu tiên');
        }
      });
      boxId = res.boxId;
      placed = res.placed;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      throw new ConflictException({ code: 'SUBSCRIPTION_DUPLICATE', message: 'Đã có lịch định kỳ cho một món trong hộp ở địa chỉ này.' });
    }
    if (placed) await this.subs.afterOrderPlaced(placed);
    const o = placed?.order;
    return {
      boxId,
      firstOrder: o ? { id: o.id, code: o.code, status: o.status, paymentMethod: o.paymentMethod, total: o.total } : null,
    };
  }

  /** Hộp của khách: mỗi hộp một mục gồm các món, tiền một kỳ và phí ship dự kiến (một lần). */
  async list(userId: string) {
    await this.assertEnabled();
    const members = await this.prisma.subscription.findMany({
      where: { userId, boxId: { not: null }, status: { in: OPEN_STATUSES } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (members.length === 0) return [];
    const variations = await this.prisma.variation.findMany({
      where: { id: { in: [...new Set(members.map((m) => m.variationId))] } },
      include: { product: { select: { name: true, thumbnail: true, slug: true } } },
    });
    const vmap = new Map(variations.map((v) => [v.id, v]));
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { tierId: true } });
    const pct = await this.subs.effectiveDiscountPct(userId, this.prisma, { floorCount: members.some((m) => m.status === 'ACTIVE') ? 1 : 0 });
    const byBox = new Map<string, typeof members>();
    for (const m of members) byBox.set(m.boxId!, [...(byBox.get(m.boxId!) ?? []), m]);
    const out = [];
    for (const [boxId, items] of byBox) {
      const head = items[0]!;
      let subtotal = 0;
      let goods = 0;
      let discount = 0;
      const rows = items.map((m) => {
        const v = vmap.get(m.variationId);
        const unitPrice = v ? (v.salePrice ?? v.retailPrice) : 0;
        const amt = subscriptionCycleAmounts(unitPrice, m.quantity, pct);
        if (m.status === 'ACTIVE') {
          subtotal += amt.subtotal;
          goods += amt.goods;
          discount += amt.discount;
        }
        return {
          subscriptionId: m.id,
          variationId: m.variationId,
          status: m.status,
          pausedReason: m.status === 'PAUSED' ? (m.pausedReason ?? null) : null,
          quantity: m.quantity,
          productName: v?.product.name ?? 'Sản phẩm',
          variationName: v?.name ?? '',
          slug: v?.product.slug ?? null,
          thumbnail: v ? publicImage('product', v.productId, 'thumb', v.product.thumbnail) : null,
          unitPrice,
        };
      });
      const shippingFee = subtotal > 0 ? await this.pricing.calcShippingFee({ subtotal, tierId: user?.tierId ?? null }) : 0;
      out.push({
        id: boxId,
        status: items.some((m) => m.status === 'ACTIVE') ? 'ACTIVE' : 'PAUSED',
        intervalWeeks: head.intervalWeeks,
        addressId: head.addressId,
        paymentMethod: head.paymentMethod,
        nextRunAt: head.nextRunAt,
        effectiveDiscountPct: pct,
        cycleSubtotal: subtotal,
        cycleDiscount: discount,
        cycleGoods: goods,
        estimatedShippingFee: shippingFee,
        items: rows,
      });
    }
    return out;
  }

  /** Đổi lịch/địa chỉ/cách trả cho CẢ hộp trong một giao dịch (khoá mọi món như tx sinh đơn kỳ). Đổi chu kỳ không tự dời ngày giao. */
  async update(userId: string, boxId: string, dto: UpdateBoxInput) {
    await this.assertEnabled();
    const paymentMethod = dto.paymentMethod === undefined ? undefined : this.subs.parsePaymentMethod(dto.paymentMethod);
    await this.subs.assertTransferOpen(paymentMethod);
    if (dto.intervalWeeks !== undefined) this.subs.assertIntervalWeeks(dto.intervalWeeks);
    const rescheduledAt = dto.nextRunDate === undefined ? undefined : this.subs.parseRescheduleDate(dto.nextRunDate);
    const expected = this.subs.parseExpectedNextRunAt(dto.expectedNextRunAt, rescheduledAt !== undefined);
    try {
      await this.prisma.$transaction(async (tx) => {
        const members = await this.lockOwned(tx, userId, boxId, OPEN_STATUSES);
        if (expected && members[0]!.nextRunAt.getTime() !== expected.getTime()) throw new ConflictException(SCHEDULE_CHANGED_MESSAGE);
        if (dto.addressId !== undefined && dto.addressId !== members[0]!.addressId) {
          const addr = await tx.address.findUnique({ where: { id: dto.addressId } });
          if (!addr || addr.userId !== userId) throw new BadRequestException('Địa chỉ không hợp lệ.');
        }
        await tx.subscription.updateMany({
          where: { id: { in: members.map((m) => m.id) } },
          data: {
            ...(dto.addressId !== undefined ? { addressId: dto.addressId } : {}),
            ...(dto.intervalWeeks !== undefined ? { intervalWeeks: dto.intervalWeeks } : {}),
            ...(paymentMethod !== undefined ? { paymentMethod } : {}),
            ...(rescheduledAt !== undefined ? { nextRunAt: rescheduledAt, retryCount: 0 } : {}),
          },
        });
        await this.analytics.record(tx, {
          eventName: 'subscription_changed',
          userId,
          platform: 'miniapp',
          props: { boxId, action: 'box_updated' },
        });
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException({ code: 'SUBSCRIPTION_DUPLICATE', message: 'Đã có lịch định kỳ khác cho một món trong hộp ở địa chỉ đó.' });
      }
      if (isAddressFkViolation(err)) throw new BadRequestException('Địa chỉ không hợp lệ.');
      throw err;
    }
    return this.boxView(userId, boxId);
  }

  async addItem(userId: string, boxId: string, item: BoxItemInput) {
    await this.assertEnabled();
    await assertOrderingOpen(this.config);
    this.subs.assertQuantity(item.quantity);
    const head = await this.prisma.subscription.findFirst({ where: { boxId, userId, status: { in: OPEN_STATUSES } }, orderBy: { id: 'asc' } });
    if (!head) throw new NotFoundException(BOX_NOT_FOUND);
    await this.assertItemSellable(item.variationId, item.quantity, userId, head.addressId);
    try {
      await this.prisma.$transaction(async (tx) => {
        const members = await this.lockOwned(tx, userId, boxId, OPEN_STATUSES);
        const bad = validateBoxItems([item], { existingCount: members.length });
        if (bad) throw new BadRequestException(bad);
        if (members.some((m) => m.variationId === item.variationId)) throw new BadRequestException('Món này đã có trong hộp.');
        const lead = members.find((m) => m.status === 'ACTIVE') ?? members[0]!;
        await tx.subscription.create({
          data: {
            userId,
            variationId: item.variationId,
            quantity: Math.max(1, item.quantity),
            intervalWeeks: lead.intervalWeeks,
            addressId: lead.addressId,
            paymentMethod: lead.paymentMethod,
            nextRunAt: lead.nextRunAt,
            status: lead.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
            pausedReason: lead.status === 'PAUSED' ? 'customer' : null,
            boxId,
          },
        });
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException({ code: 'SUBSCRIPTION_DUPLICATE', message: 'Món này đã có lịch định kỳ ở địa chỉ này.' });
      throw err;
    }
    return this.boxView(userId, boxId);
  }

  /** Bỏ một món khỏi hộp = huỷ gói của món đó; các món còn lại giữ nguyên lịch. */
  async removeItem(userId: string, boxId: string, subscriptionId: string) {
    await this.assertEnabled();
    await this.prisma.$transaction(async (tx) => {
      const members = await this.lockOwned(tx, userId, boxId, OPEN_STATUSES);
      if (!members.some((m) => m.id === subscriptionId)) throw new NotFoundException('Không tìm thấy món trong hộp.');
      await tx.subscription.updateMany({ where: { id: subscriptionId, boxId }, data: { status: 'CANCELLED', pausedReason: null, retryCount: 0 } });
      await this.analytics.record(tx, {
        eventName: 'subscription_changed',
        userId,
        platform: 'miniapp',
        props: { boxId, subscriptionId, action: 'box_item_removed' },
      });
    });
    return this.boxView(userId, boxId);
  }

  async setStatus(userId: string, boxId: string, status: 'ACTIVE' | 'PAUSED' | 'CANCELLED') {
    await this.assertEnabled();
    await this.prisma.$transaction(async (tx) => {
      const members = await this.lockOwned(tx, userId, boxId, OPEN_STATUSES);
      if (status === 'ACTIVE') {
        const vars = await tx.variation.findMany({
          where: { id: { in: members.map((m) => m.variationId) } },
          select: { id: true, product: { select: { name: true, storefrontId: true } } },
        });
        for (const v of vars) if (isPartnerOwnedVariation(v)) throw partnerGoodsError('SUBSCRIPTION', v.product.name);
      }
      const lead = members[0]!;
      const nextRunAt =
        status === 'ACTIVE'
          ? resumeNextRunAt({
              nextRunAt: lead.nextRunAt,
              intervalWeeks: lead.intervalWeeks,
              now: new Date(),
              todayVn: startOfVnDay(new Date()),
              cronHourVn: SUBSCRIPTION_CRON_HOUR_VN,
            })
          : undefined;
      await tx.subscription.updateMany({
        where: { id: { in: members.map((m) => m.id) } },
        data: {
          status,
          retryCount: 0,
          pausedReason: status === 'PAUSED' ? 'customer' : null,
          ...(nextRunAt ? { nextRunAt } : {}),
        },
      });
      await this.analytics.record(tx, {
        eventName: 'subscription_changed',
        userId,
        platform: 'miniapp',
        props: { boxId, action: status === 'ACTIVE' ? 'box_resumed' : status === 'PAUSED' ? 'box_paused' : 'box_cancelled' },
      });
    });
    return this.boxView(userId, boxId);
  }

  async skipCycle(userId: string, boxId: string, expectedNextRunAt: string | undefined) {
    await this.assertEnabled();
    const expected = this.subs.parseExpectedNextRunAt(expectedNextRunAt, false);
    await this.prisma.$transaction(async (tx) => {
      const members = await this.lockOwned(tx, userId, boxId, ['ACTIVE']);
      const lead = members[0]!;
      if (expected && lead.nextRunAt.getTime() !== expected.getTime()) throw new ConflictException(SCHEDULE_CHANGED_MESSAGE);
      await tx.subscription.updateMany({
        where: { id: { in: members.map((m) => m.id) } },
        data: { nextRunAt: this.subs.addWeeks(lead.nextRunAt, lead.intervalWeeks), retryCount: 0 },
      });
    });
    return this.boxView(userId, boxId);
  }

  /** "Đặt kỳ này ngay" cho cả hộp: một đơn, kỳ sau tính từ hôm nay. Một ngày một đơn mỗi hộp (khoá mọi món nên chạm đúp xếp hàng). */
  async runNow(userId: string, boxId: string) {
    await this.assertEnabled();
    await assertOrderingOpen(this.config);
    const cycleAt = startOfVnDay(new Date());
    const code = await generateUniqueOrderCode(this.prisma, 'SUBSCRIPTION');
    let placed: PlacedCycleOrder & { nextRunAt: Date };
    try {
      placed = await this.prisma.$transaction(async (tx) => {
        const members = await this.lockOwned(tx, userId, boxId, OPEN_STATUSES);
        if (!members.some((m) => m.status === 'ACTIVE')) throw new BadRequestException(RUN_NOW_INACTIVE);
        if (members.some((m) => m.paymentMethod === 'BANK_TRANSFER')) await this.subs.assertTransferOpen('BANK_TRANSFER');
        const today = await tx.order.findFirst({
          where: { idempotencyKey: { startsWith: `subscription-box:${boxId}:` }, createdAt: { gte: cycleAt }, ...INCLUDE_DELETED },
          select: { id: true },
        });
        if (today) throw new ConflictException(RUN_NOW_TODAY);
        // Như gói lẻ: đưa lịch về hôm nay trước khi ra đơn để kỳ đã hẹn không ra thêm một đơn nữa (placeBoxOrder tính kỳ sau từ hôm nay).
        await tx.subscription.updateMany({ where: { boxId, status: 'ACTIVE' }, data: { nextRunAt: cycleAt, retryCount: 0 } });
        const r = await this.placeBoxOrder(tx, { boxId, cycleAt, code, partial: false });
        if (!r.placed) throw new BadRequestException(RUN_NOW_INACTIVE);
        return r.placed;
      });
    } catch (err) {
      if (isIdempotencyViolation(err)) throw new ConflictException(RUN_NOW_TODAY);
      throw this.subs.cycleRequestError(err, 'đơn kỳ này');
    }
    await this.subs.afterOrderPlaced(placed);
    const o = placed.order;
    return {
      order: { id: o.id, code: o.code, status: o.status, paymentMethod: o.paymentMethod, total: o.total },
      box: await this.boxView(userId, boxId),
    };
  }

  private async boxView(userId: string, boxId: string) {
    const all = await this.list(userId);
    return all.find((b) => b.id === boxId) ?? null;
  }

  /**
   * Ghi MỘT đơn cho các món ACTIVE của hộp trong tx của caller, dưới khoá FOR UPDATE mọi món. Số lượng, địa chỉ, cách trả đọc từ dòng đang khoá.
   * - Giá: từng dòng theo % bậc như gói lẻ (cùng `subscriptionCycleAmounts`); phí ship MỘT lần trên tạm tính cả hộp; điểm theo tiền hàng sau giảm.
   * - Món ngừng bán / hàng đối tác: tách khỏi hộp và tạm dừng (không kéo cả hộp). Món hết hàng: bỏ kỳ này, vẫn ACTIVE, kỳ sau giao lại.
   * - Ví trừ MỘT lần trên tổng; thiếu thì ném lỗi, rollback cả đơn lẫn kho. COD kiểm hạn mức trên TỔNG.
   * - Khoá idempotencyKey theo (hộp, kỳ). Không món nào giao được thì không có đơn, `placed` null.
   */
  async placeBoxOrder(tx: Prisma.TransactionClient, a: PlaceBoxArgs): Promise<PlaceBoxResult> {
    const notices: BoxNotices = { skipped: [], detached: [] };
    const members = await this.lockMembers(tx, a.boxId, ['ACTIVE'], a.onlyIds);
    if (members.length === 0) return { placed: null, notices };
    if (a.orderedSince) {
      const dup = await tx.order.findFirst({
        where: { idempotencyKey: { startsWith: `subscription-box:${a.boxId}:` }, createdAt: { gte: a.orderedSince }, ...INCLUDE_DELETED },
        select: { id: true },
      });
      if (dup) return { placed: null, notices };
    }
    const lead = members[0]!;
    const addr = await tx.address.findUnique({ where: { id: lead.addressId } });
    if (!addr || addr.userId !== lead.userId) throw new SubscriptionAddressError('invalid address');
    const address: Prisma.InputJsonValue = {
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
    const user = await tx.user.findUniqueOrThrow({ where: { id: lead.userId } });

    type Line = { sub: LockedSubRow; variationId: string; productName: string; productSlug: string; variationName: string; unitPrice: number };
    const lines: Line[] = [];
    for (const m of members) {
      const variation = await tx.variation.findUnique({
        where: { id: m.variationId },
        include: { product: { select: { name: true, slug: true, isActive: true, approvalStatus: true, storefrontId: true, fulfilment: true } } },
      });
      const name = variation?.product.name ?? 'Sản phẩm';
      const sellable = !!variation && isSellableVariation(variation);
      // Món không còn do kho Tubu giao (mất pancakeId, đổi fulfilment) xử như hàng đối tác: tách khỏi hộp, không kéo cả hộp vào nhánh lỗi chung.
      const partnerOwned =
        !!variation &&
        (isPartnerOwnedVariation(variation) || !isPancakeFulfilledLine({ pancakeId: variation.pancakeId, fulfilment: variation.product.fulfilment }));
      const shippable = sellable && !partnerOwned;
      if (shippable) await assertVariationsSellable(tx, [{ variationId: variation!.id, productName: name }], { pancakeOnly: true });
      const hit = shippable ? await reserveVariationStock(tx, variation!.id, m.quantity) : null;
      const verdict = classifyBoxLine({ sellable, partnerOwned, inStock: !!hit });
      if (verdict === 'ship') {
        lines.push({
          sub: m,
          variationId: variation!.id,
          productName: name,
          productSlug: variation!.product.slug,
          variationName: variation!.name,
          unitPrice: variation!.salePrice ?? variation!.retailPrice,
        });
        continue;
      }
      if (!a.partial) {
        if (verdict === 'detach_discontinued') throw productDiscontinuedError(variation?.product.name);
        if (verdict === 'detach_partner') throw new SubscriptionPartnerGoodsError(name);
        throw new SubscriptionOutOfStockError(`Sản phẩm "${name}" không đủ tồn kho cho đơn định kỳ.`);
      }
      if (verdict === 'skip_this_cycle') {
        notices.skipped.push(name);
      } else {
        const code: SystemPauseCode = verdict === 'detach_partner' ? 'partner_goods' : 'inactive_product';
        notices.detached.push({ name, code, subId: m.id });
        await tx.subscription.updateMany({ where: { id: m.id, status: 'ACTIVE' }, data: { boxId: null, status: 'PAUSED', pausedReason: code } });
      }
    }
    const stillMembers = members.filter((m) => !notices.detached.some((d) => d.subId === m.id));
    const advance = async (shippedIds: string[], orderId: string | null): Promise<Date> => {
      const sample = stillMembers[0];
      if (!sample) return a.cycleAt;
      let nextRunAt = sample.nextRunAt;
      // Cron đã dời nextRunAt ở bước claim; đơn đầu / đặt ngay thì kỳ kế tính từ hôm nay.
      if (nextRunAt.getTime() <= a.cycleAt.getTime()) nextRunAt = this.subs.addWeeks(startOfVnDay(a.cycleAt), sample.intervalWeeks);
      await tx.subscription.updateMany({ where: { id: { in: stillMembers.map((m) => m.id) } }, data: { nextRunAt, retryCount: 0 } });
      if (orderId && shippedIds.length) await tx.subscription.updateMany({ where: { id: { in: shippedIds } }, data: { lastOrderId: orderId } });
      return nextRunAt;
    };
    if (lines.length === 0) {
      await advance([], null);
      return { placed: null, notices };
    }

    // Đếm cả hộp: bước claim đã dời mọi món (chu kỳ 6-10 tuần vượt cửa sổ 35 ngày) nên chỉ đếm món dẫn đầu sẽ hạ bậc giảm.
    const pct = await this.subs.effectiveDiscountPct(lead.userId, tx, { selfIds: members.map((m) => m.id) });
    let subtotal = 0;
    let discount = 0;
    let goods = 0;
    const priced = lines.map((l) => {
      const amt = subscriptionCycleAmounts(l.unitPrice, l.sub.quantity, pct);
      subtotal += amt.subtotal;
      discount += amt.discount;
      goods += amt.goods;
      return { l, amt };
    });
    const shippingFee = await this.pricing.calcShippingFee({ subtotal, tierId: user.tierId });
    const multiplier = await this.loyalty.getTierMultiplier(user.tierId);
    const pointsEarned = await this.pricing.calcPointsEarned(goods, multiplier);
    const total = goods + shippingFee;
    const method = lead.paymentMethod;
    const paid = method === 'WALLET';
    if (method === 'COD' && total > SUBSCRIPTION_COD_MAX) throw new SubscriptionCodLimitError('cod limit');

    const order = await tx.order.create({
      data: {
        code: a.code,
        idempotencyKey: `subscription-box:${a.boxId}:${a.cycleAt.toISOString()}`,
        userId: lead.userId,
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
        shippingAddress: address,
        note: SUBSCRIPTION_ORDER_NOTE,
        source: 'subscription',
        platform: 'system',
        subscriptionId: lines[0]!.sub.id,
        items: {
          create: priced.map(({ l, amt }) => ({
            variationId: l.variationId,
            productName: l.productName,
            productSlug: l.productSlug,
            variationName: l.variationName,
            unitPrice: l.unitPrice,
            quantity: l.sub.quantity,
            total: amt.subtotal,
          })),
        },
      },
    });
    if (method === 'WALLET' && total > 0) {
      try {
        await this.walletLedger.applyDelta(tx, {
          userId: lead.userId,
          delta: -total,
          type: 'ORDER_PAY',
          refType: 'ORDER',
          refId: order.id,
          reason: `Thanh toán đơn định kỳ ${a.code}`,
          insufficientMessage: WALLET_SHORT_MESSAGE,
        });
      } catch (err) {
        if (err instanceof BadRequestException) throw new SubscriptionWalletShortError(WALLET_SHORT_MESSAGE);
        throw err;
      }
    }
    await this.analytics.record(tx, {
      eventName: 'order_placed',
      userId: lead.userId,
      platform: 'system',
      props: { orderId: order.id, orderSource: 'subscription', boxId: a.boxId, total, paymentMethod: method },
    });
    if (paid) {
      await this.analytics.record(tx, {
        eventName: 'order_paid',
        userId: lead.userId,
        platform: 'system',
        props: { orderId: order.id, method, amount: total, secsFromPlaced: 0 },
      });
    }
    await this.analytics.record(tx, {
      eventName: 'subscription_changed',
      userId: lead.userId,
      platform: 'system',
      props: { boxId: a.boxId, action: 'order_created', orderId: order.id, items: lines.length },
    });
    const nextRunAt = await advance(lines.map((l) => l.sub.id), order.id);
    return { placed: { order, userId: lead.userId, nextRunAt }, notices };
  }

  // ---------------------------------------------------------------- cron

  /** Cron 3h sáng (cùng giờ cron gói lẻ; hai bên tách nhau theo `boxId`): mỗi hộp đến hạn ra MỘT đơn. Cờ tắt thì không chạy. */
  @Cron(`0 ${SUBSCRIPTION_CRON_HOUR_VN} * * *`, { timeZone: CRON_TZ })
  @TrackCron()
  async processDueBoxes(): Promise<void> {
    try {
      if (!(await this.isEnabled()) || (await orderingPaused(this.config))) return;
      const now = new Date();
      const dueBefore = new Date(startOfVnDay(now).getTime() + 864e5);
      const claimBase = startOfVnDay(now);
      let created = 0;
      for (let page = 0; page < DUE_MAX_PAGES; page++) {
        const due = await this.prisma.subscription.findMany({
          where: { status: 'ACTIVE', boxId: { not: null }, nextRunAt: { lt: dueBefore } },
          orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }],
          take: DUE_PAGE_SIZE,
          select: { id: true, boxId: true, nextRunAt: true },
        });
        const byBox = new Map<string, { id: string; nextRunAt: Date }[]>();
        for (const s of due) byBox.set(s.boxId!, [...(byBox.get(s.boxId!) ?? []), { id: s.id, nextRunAt: s.nextRunAt }]);
        let progressed = false;
        for (const boxId of byBox.keys()) {
          let claim: Awaited<ReturnType<typeof this.claimDueBox>>;
          try {
            claim = await this.claimDueBox(boxId, dueBefore, claimBase);
          } catch (err) {
            this.logger.error(`Box ${boxId} claim lỗi: ${safeErrorText(err)}`);
            continue;
          }
          if (!claim) continue;
          progressed = true;
          try {
            if (await this.runBoxCycle(boxId, claim, claimBase)) created++;
          } catch (err) {
            this.logger.error(`Box ${boxId} lỗi: ${safeErrorText(err)}`);
          }
        }
        if (due.length < DUE_PAGE_SIZE || !progressed) break;
      }
      if (created) this.logger.log(`Subscription box orders created: ${created}`);
    } catch (err) {
      this.logger.error(`processDueBoxes lỗi: ${safeErrorText(err)}`);
    }
  }

  /** Claim cả hộp: dời nextRunAt của các món đến hạn TRƯỚC khi ra đơn, có điều kiện theo dòng đang khoá, nên nhiều instance không ra đơn trùng. */
  private async claimDueBox(
    boxId: string,
    dueBefore: Date,
    claimBase: Date,
  ): Promise<{ userId: string; ids: string[]; cycleAt: Date; nextRunAt: Date; retryCount: number } | null> {
    return this.prisma.$transaction(async (tx) => {
      const rows = (await this.lockMembers(tx, boxId, ['ACTIVE'])).filter((r) => r.nextRunAt < dueBefore);
      if (rows.length === 0) return null;
      const nextRunAt = this.subs.addWeeks(claimBase, rows[0]!.intervalWeeks);
      const claimedIds: string[] = [];
      // Mọi món ACTIVE đến hạn dưới khoá hộp, không đòi khớp bản lúc quét: món vừa thêm hoặc nằm ở trang quét khác vẫn đi cùng đơn của hộp.
      for (const r of rows) {
        const res = await tx.subscription.updateMany({ where: { id: r.id, status: 'ACTIVE', nextRunAt: r.nextRunAt }, data: { nextRunAt } });
        if (res.count > 0) claimedIds.push(r.id);
      }
      if (claimedIds.length === 0) return null;
      const claimedRows = rows.filter((r) => claimedIds.includes(r.id));
      const cycleAt = new Date(Math.min(...claimedRows.map((r) => r.nextRunAt.getTime())));
      return { userId: rows[0]!.userId, ids: claimedIds, cycleAt, nextRunAt, retryCount: Math.max(...claimedRows.map((r) => r.retryCount)) };
    });
  }

  private async runBoxCycle(
    boxId: string,
    claim: { userId: string; ids: string[]; cycleAt: Date; nextRunAt: Date; retryCount: number },
    orderedSince: Date,
  ): Promise<boolean> {
    const missed = ` (kỳ này không giao, kỳ kế tiếp ngày ${formatVnDate(claim.nextRunAt)})`;
    let result: PlaceBoxResult;
    try {
      const code = await generateUniqueOrderCode(this.prisma, 'SUBSCRIPTION');
      result = await this.prisma.$transaction((tx) =>
        this.placeBoxOrder(tx, { boxId, cycleAt: claim.cycleAt, code, onlyIds: claim.ids, orderedSince, partial: true }),
      );
    } catch (err) {
      if (err instanceof SubscriptionAddressError) {
        await this.pauseBox(boxId, claim.userId, `Địa chỉ giao hàng không còn hợp lệ${missed}`, 'invalid_address');
        return false;
      }
      if (err instanceof SubscriptionWalletShortError) {
        await this.pauseBox(boxId, claim.userId, `Số dư Ví Tubu không đủ để thanh toán đơn kỳ này${missed}`, 'insufficient_wallet');
        return false;
      }
      if (err instanceof SubscriptionCodLimitError) {
        await this.pauseBox(
          boxId,
          claim.userId,
          `Giá trị đơn kỳ vượt hạn mức thanh toán khi nhận hàng (${COD_LIMIT_TEXT}), hãy bớt món hoặc đổi sang Ví Tubu/chuyển khoản${missed}`,
          'cod_limit',
        );
        return false;
      }
      this.logger.error(`Box ${boxId} lỗi: ${safeErrorText(err)}`);
      const written = await this.prisma.order.findUnique({
        where: { idempotencyKey: `subscription-box:${boxId}:${claim.cycleAt.toISOString()}` },
        select: { id: true },
      });
      if (!written) await this.retryBox(boxId, claim, 'Hệ thống đang bận', 'transient_error');
      return false;
    }
    await this.sendNotices(claim.userId, boxId, result.notices, result.placed !== null);
    if (!result.placed) return false;
    await this.subs.afterOrderPlaced(result.placed);
    return true;
  }

  /**
   * `placed`: kỳ này có ra đơn không. Món hết hàng dùng mẫu RIÊNG `SUBSCRIPTION_BOX_SKIPPED` (không dùng "chưa đặt được": khi đơn vẫn ra, khách sẽ nhận thêm tin "đã đặt" của
   * chính kỳ đó và hai câu mâu thuẫn). Còn đơn → "phần còn lại vẫn được giao"; không ra đơn nào (mọi món hết hàng) → chỉ báo kỳ sau giao lại, không hứa giao phần còn lại.
   */
  private async sendNotices(userId: string, boxId: string, n: BoxNotices, placed: boolean): Promise<void> {
    if (n.skipped.length > 0) {
      await this.notifications.notifySafe(
        userId,
        'SUBSCRIPTION_BOX_SKIPPED',
        { items: n.skipped.join(', '), note: placed ? 'Phần còn lại của hộp vẫn được giao kỳ này, món hết hàng sẽ giao lại ở kỳ sau.' : 'Tubu sẽ giao lại ở kỳ sau.' },
        undefined,
        `box=${boxId}`,
      );
    }
    for (const d of n.detached) {
      await this.notifications.notifySafe(
        userId,
        'SUBSCRIPTION_PAUSED',
        { reason: `Món "${d.name}" đã tách khỏi hộp và tạm dừng vì ${d.code === 'partner_goods' ? 'chuyển sang hàng đối tác' : 'ngừng bán'}` },
        undefined,
        `sub=${d.subId}`,
      );
    }
  }

  /** Cả hộp tạm dừng (địa chỉ hỏng, ví thiếu, quá hạn mức COD): các món chung địa chỉ/cách trả nên cùng chịu. Chỉ lật món còn ACTIVE. */
  private async pauseBox(boxId: string, userId: string, reason: string, code: SystemPauseCode): Promise<void> {
    await this.prisma.subscription.updateMany({ where: { boxId, status: 'ACTIVE' }, data: { status: 'PAUSED', pausedReason: code } });
    await this.notifications.notifySafe(userId, 'SUBSCRIPTION_PAUSED', { reason }, undefined, `box=${boxId}`);
    await this.analytics.recordBestEffort({
      eventName: 'subscription_changed',
      userId,
      platform: 'system',
      props: { boxId, action: 'order_failed', reason: code },
    });
  }

  /** Lỗi tạm thời: hẹn lại 0h ngày mai cho các món đã claim, tối đa `subscribe.stock_retry_days` đêm (cùng luật gói lẻ), hết lượt thì bỏ kỳ. */
  private async retryBox(
    boxId: string,
    claim: { userId: string; ids: string[]; nextRunAt: Date; retryCount: number },
    reason: string,
    reasonCode: string,
  ): Promise<void> {
    const maxRetries = await this.subs.stockRetryDays();
    let retry: string | null;
    if (claim.retryCount < maxRetries) {
      const retryAt = new Date(`${vnDateKey(new Date(Date.now() + 864e5))}T00:00:00+07:00`);
      await this.prisma.subscription.updateMany({
        where: { id: { in: claim.ids }, status: 'ACTIVE' },
        data: { nextRunAt: retryAt, retryCount: { increment: 1 } },
      });
      retry = claim.retryCount === 0 ? 'Lịch vẫn giữ, Tubu sẽ tự thử lại vào ngày mai.' : null;
    } else {
      if (claim.retryCount > 0) await this.prisma.subscription.updateMany({ where: { id: { in: claim.ids }, status: 'ACTIVE' }, data: { retryCount: 0 } });
      retry = `Lịch vẫn giữ nhưng kỳ này không giao, kỳ kế tiếp ngày ${formatVnDate(claim.nextRunAt)}.`;
    }
    if (retry) await this.notifications.notifySafe(claim.userId, 'SUBSCRIPTION_ORDER_FAILED', { reason, retry }, undefined, `box=${boxId}`);
    await this.analytics.recordBestEffort({
      eventName: 'subscription_changed',
      userId: claim.userId,
      platform: 'system',
      props: { boxId, action: 'order_failed', reason: reasonCode },
    });
  }
}
