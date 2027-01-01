import { Injectable, Logger, Optional } from '@nestjs/common';
import { INCLUDE_DELETED } from '../../../prisma/soft-delete';
import { SystemConfigService } from '../../system-config/system-config.service';
import { orderingPaused } from '../../checkout/ordering-pause';
import { loadPromoRequireConfirmed } from '../../notifications/notification-categories';
import { PrismaService } from '../../../prisma/prisma.service';
import { MssHealthService } from './mss-health.service';
import { buildCartAbandonedBody, MssCartBodyError } from './mss-cart-event-body';
import {
  cartConsentAtSource,
  cartConsentOf,
  cartConsentSource,
  cartDedupeSince,
  cartExpiresAt,
  cartRefOf,
  cartTouchedSince,
  MSS_CART_LIVE_RESULTS,
  MSS_CART_MAX_AGE_MS,
  type MssCartConsentSkip,
} from './mss-cart-event-types';
import { newEventId } from './mss-order-event-body';
import { SELLABLE_VARIATION_WHERE } from '../../cart/sellable';
import { hasPendingDeletionRequest } from '../../notifications/pending-deletion';

export interface CartAbandonRemindedInput {
  userId: string;
  cartId: string;
  /** `updatedAt` của giỏ TRƯỚC khi job nhắc nhận việc (lần nhận việc đặt lại `updatedAt`). */
  abandonedAt: Date;
  /** Mốc job nhắc nhận việc (cùng giá trị đặt vào `abandonRemindedAt` và `updatedAt` của giỏ). */
  remindedAt: Date;
}

export type MssCartRecordOutcome =
  | 'recorded'
  | 'gate_closed'
  | 'too_old'
  | 'empty'
  | 'cart_changed'
  | 'ordered'
  | 'not_found'
  | MssCartConsentSkip
  | 'deletion_pending'
  | 'ordering_paused'
  | 'zns_channel'
  | 'deduped'
  | 'duplicate'
  | 'body_invalid'
  | 'error';

/** Mẫu tin trong app của job nhắc giỏ; admin đổi nó sang ZNS thì khách đã có một tin ngoài app, MSS không gửi thêm. */
const CART_ABANDONED_TEMPLATE = 'CART_ABANDONED';

/**
 * Ghi một sự kiện `cart.abandoned` để MSS nhắc khách qua Zalo, ngay sau khi job nhắc giỏ trong app gửi xong tin (w36-01). Không bao giờ
 * ném: mọi lý do (cờ, năng lực MSS, đồng ý, SĐT, trần 7 ngày, lỗi DB) chỉ trả về một mã, tin trong app không bị ảnh hưởng.
 */
@Injectable()
export class MssCartEventRecorder {
  private readonly logger = new Logger(MssCartEventRecorder.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly health: MssHealthService,
    @Optional() private readonly config?: SystemConfigService,
  ) {}

  async onCartAbandonReminded(input: CartAbandonRemindedInput, now: Date = new Date()): Promise<MssCartRecordOutcome> {
    try {
      const outcome = await this.record(input, now);
      if (outcome === 'recorded') this.logger.log(`mss_cart_event_recorded cart=${input.cartId}`);
      return outcome;
    } catch (err) {
      this.logger.warn(`Không ghi được sự kiện giỏ MSS (cart=${input.cartId}): ${err instanceof Error ? err.message : String(err)}`);
      return 'error';
    }
  }

  private async record(input: CartAbandonRemindedInput, now: Date): Promise<MssCartRecordOutcome> {
    if (await orderingPaused(this.config)) return 'ordering_paused';
    if (!(await this.health.assertCapability('cartAbandonedZalo'))) return 'gate_closed';
    if (now.getTime() - input.abandonedAt.getTime() > MSS_CART_MAX_AGE_MS) return 'too_old';

    const user = await this.prisma.user.findUnique({
      where: { id: input.userId },
      select: {
        phone: true,
        phoneVerifiedAt: true,
        isBlocked: true,
        notifyPromo: true,
        notifyPromoAt: true,
        notifyOrderZalo: true,
        notifyOrderZaloAt: true,
        notifyOrderZaloSource: true,
      },
    });
    if (!user) return 'not_found';
    const consent = cartConsentOf(user, now, await loadPromoRequireConfirmed(this.config));
    if (typeof consent === 'string') return consent;
    if (await hasPendingDeletionRequest(this.prisma, input.userId)) return 'deletion_pending';

    const tpl = await this.prisma.notificationTemplate.findUnique({ where: { code: CART_ABANDONED_TEMPLATE }, select: { channel: true, zaloTemplateId: true } });
    if (tpl?.channel === 'ZNS' && tpl.zaloTemplateId) return 'zns_channel';

    const lastOrder =
      user.notifyOrderZaloSource === 'checkout'
        ? await this.prisma.order.findFirst({ where: { userId: input.userId, ...INCLUDE_DELETED }, orderBy: { createdAt: 'desc' }, select: { platform: true } })
        : null;
    // Đọc lại giỏ ngay trước khi ghi: số món và tên trong tin là của giỏ lúc này, không phải lúc job nhắc đọc.
    const cart = await this.prisma.cart.findUnique({
      where: { id: input.cartId },
      select: {
        updatedAt: true,
        items: {
          where: { variation: SELLABLE_VARIATION_WHERE },
          orderBy: { id: 'asc' },
          select: { quantity: true, variation: { select: { product: { select: { name: true } } } } },
        },
      },
    });
    if (!cart) return 'empty';
    if (cartTouchedSince(cart.updatedAt, input.abandonedAt, input.remindedAt)) return 'cart_changed';
    const ordered = await this.prisma.order.findFirst({ where: { userId: input.userId, createdAt: { gt: input.abandonedAt }, ...INCLUDE_DELETED }, select: { id: true } });
    if (ordered) return 'ordered';
    const itemCount = cart.items.reduce((s, l) => s + Math.max(0, l.quantity), 0);
    if (itemCount < 1) return 'empty';

    const eventId = newEventId(now.getTime());
    const cartRef = cartRefOf(input.cartId, input.abandonedAt);
    let body: { json: string; sha256: string };
    try {
      body = buildCartAbandonedBody({
        eventId,
        occurredAt: now,
        cart: { ref: cartRef, updatedAt: input.abandonedAt, itemCount, firstItemName: cart.items[0]?.variation.product.name ?? null },
        customer: { phone: consent.phone, phoneSource: consent.phoneSource },
        consent: { at: consent.at, source: cartConsentSource(user.notifyOrderZaloSource, lastOrder?.platform ?? null) },
      });
    } catch (err) {
      if (err instanceof MssCartBodyError) {
        this.logger.warn(`Thân sự kiện giỏ MSS không hợp lệ (cart=${input.cartId}): ${err.message}`);
        return 'body_invalid';
      }
      throw err;
    }

    const atSource = cartConsentAtSource(user);
    const outcome = await this.prisma.$transaction(async (tx) => {
      // Hai lượt nhắc chồng nhau (hai instance, hai giỏ của cùng khách) đếm rồi chèn tuần tự theo khách: trần 7 ngày không bị vượt.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`mss-cart:${input.userId}`}))`;
      const live = await tx.mssCartEvent.count({
        where: {
          userId: input.userId,
          type: 'cart.abandoned',
          createdAt: { gte: cartDedupeSince(now) },
          OR: [
            { status: { in: ['PENDING', 'SENDING'] } },
            // 2xx mà không đọc được mã (null): coi như MSS đang giữ, tính vào trần.
            { status: 'ACCEPTED', OR: [{ resultStatus: { in: [...MSS_CART_LIVE_RESULTS] } }, { resultStatus: null }] },
          ],
        },
      });
      if (live > 0) return 'deduped' as const;
      const created = await tx.mssCartEvent.createMany({
        data: [
          {
            eventId,
            type: 'cart.abandoned',
            userId: input.userId,
            cartRef,
            cartId: input.cartId,
            cartUpdatedAt: input.abandonedAt,
            cartRemindedAt: input.remindedAt,
            occurredAt: now,
            body: body.json,
            bodySha256: body.sha256,
            nextAttemptAt: now,
            expiresAt: cartExpiresAt('cart.abandoned', input.abandonedAt, now),
            createdAt: now,
          },
        ],
        skipDuplicates: true,
      });
      return created.count === 1 ? ('recorded' as const) : ('duplicate' as const);
    });
    // TB-17: payload giữ nguyên, nhưng mỗi lần một dòng THẬT được ghi mà consent.at phải dùng mốc thay thế (khách cũ chưa có mốc khuyến mãi) thì ghi
    // cảnh báo để thấy quy mô; chỉ đếm dòng đã ghi, không đếm lượt dừng ở kênh ZNS, thân lỗi hay trùng.
    if (outcome === 'recorded' && atSource !== 'promo') {
      this.logger.warn(`mss_cart_consent_at_fallback user=${input.userId} source=${atSource}: khách chưa có notifyPromoAt, consent.at dùng mốc thay thế`);
    }
    return outcome;
  }
}
