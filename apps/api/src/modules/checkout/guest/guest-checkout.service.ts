import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { IDEMPOTENCY_KEY_RE } from '../idempotency-key';
import { ConfigService } from '@nestjs/config';
import { Prisma, type User } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { INCLUDE_DELETED } from '../../../prisma/soft-delete';
import type { Env } from '../../../config/env.validation';
import { isRealUser } from '../../../common/real-user';
import { buyerFlashLimitKeys, flashIpHash } from '../../flash-sale/flash-buyer-keys';
import { safeEqualStrings } from '../../../common/safe-equal';
import { SystemConfigService } from '../../system-config/system-config.service';
import { assertOrderingOpen, orderingPaused } from '../ordering-pause';
import { AnalyticsEventsService } from '../../analytics/analytics-events.service';
import { AuthService } from '../../auth/auth.service';
import { BankTransferService } from '../../integrations/payment/bank-transfer.service';
import { CheckoutService, type GuestCheckoutContext } from '../checkout.service';
import type { PlaceOrderDto, QuoteDto } from '../dto/checkout.dto';
import { flowerMatchesPlaced } from '../flower-checkout';
import { MAX_ITEM_QUANTITY } from '../../cart/dto/cart.dto';
import { GUEST_ORDER_CLAIMED, type CodSwitchResultDTO, type GuestOrderBlockReason, type GuestOrderLookupDTO, type GuestOrderTrackDTO, type GuestReorderAddressDTO, type GuestReorderDTO } from '@tubutree/shared-types';
import { OrderCodSwitchService } from '../../orders/order-cod-switch.service';
import { OrdersService, customerCancelBlock } from '../../orders/orders.service';
import { guestCancelRefusal } from '../../orders/guest-cancel-rule';
import { MssOrderEventRecorder } from '../../integrations/mss/mss-order-event.recorder';
import { guestTrackExtras } from './guest-track-extras';
import { guestRefundStatus } from './guest-refund-status';
import { isPartnerPrepaid } from '../../orders/partner-prepaid';
import { pendingPaymentDeadline } from '../../orders/pending-payment-ttl';
import { zoneHcmHintOf } from '../zone-delivery-rules';
import { orderZaloFriendCard } from '../../integrations/mss/order-zalo-friend-card';
import { codSwitchEligible } from '../../orders/cod-switch';
import { guestZaloId } from '../../auth/device-id';
import { GUEST_DEVICE_RE, type GuestAddressDto, type GuestCancelDto, type GuestLineDto, type GuestLookupDto, type GuestPlaceOrderDto, type GuestQuoteDto } from './dto/guest-checkout.dto';
import { guestOwnerCannotLogin, isLiveGuestOwner, signGuestLookupKey, verifyGuestLookupKey } from './guest-track-link';
import { GUEST_ORDER_BLOCKED_EVENT, GUEST_ORDER_PLACED_EVENT } from './guest-order-block-stats';
import { guestOrderReviews } from './guest-order-reviews';
import { guestReviewerName } from '../../../common/mask-name';
import { firstStatusTimes } from '../../orders/order-status-times';
import { readGuestInviteOffer, type GuestInviteOffer } from '../../referral/guest-invite';
import {
  GUEST_CLOSED_STATUSES,
  GUEST_DEVICE_DAILY_CAP,
  GUEST_MIN_FILL_MS,
  GUEST_PHONE_OPEN_CAP,
  GUEST_PHONE_WINDOW_CAP,
  GUEST_PHONE_WINDOW_DAYS,
  GUEST_TRACK_TTL_DAYS,
  WEB_GUEST_ORDER_CANCEL_ENABLED_KEY,
  WEB_GUEST_REORDER_ENABLED_KEY,
  guestCodOverMaxMessage,
  readGuestCheckoutSettings,
  type GuestCheckoutSettings,
} from './guest-checkout.config';

const DAY_MS = 86_400_000;
/** Đơn vãng lai chưa xong cũ hơn mốc này không còn được đếm vào trần "đơn chưa hoàn tất" (đếm theo chỉ mục createdAt, không quét cả bảng). */
const OPEN_LOOKBACK_DAYS = 90;
/** Lần gửi khác khoá (tab thứ hai) trong khoảng này với đúng các món của đơn vừa đặt: không dựng lại giỏ, checkout trả đơn vừa đặt. */
const RECENT_REPLAY_MS = 2 * 60_000;
/** Dòng địa chỉ của một khách vãng lai: giữ vài dòng gần nhất (đơn lưu bản chụp địa chỉ nên xoá dòng cũ không ảnh hưởng đơn). */
const MAX_GUEST_ADDRESSES = 5;

export const GUEST_LIMIT = 'GUEST_LIMIT';
export const GUEST_LOGIN_REQUIRED = 'GUEST_LOGIN_REQUIRED';
/** Một câu cho mọi lần chặn (trần SĐT, IP, thiết bị, số bị chặn, ô bẫy, điền quá nhanh): không lộ lớp nào đã chặn. */
export const GUEST_LIMIT_MESSAGE = 'Hiện chưa đặt thêm được đơn khi chưa đăng nhập. Bạn đăng nhập Zalo để đặt tiếp và theo dõi đơn ở một nơi nhé.';
const LOGIN_REQUIRED_MESSAGE = 'Trình duyệt này đã gắn với một tài khoản. Bạn đăng nhập Zalo để đặt hàng nhé.';
const NOT_FOUND_MESSAGE = 'Không tìm thấy đơn hàng.';
const LOOKUP_NOT_FOUND_MESSAGE = 'Không tìm thấy đơn khớp mã đơn và số điện thoại này.';
export const GUEST_ORDER_CLAIMED_MESSAGE = 'Đơn này đã được lưu vào tài khoản Zalo. Bạn đăng nhập Zalo để xem đơn trong Đơn của tôi nhé.';

const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');
/** Băm giả để nhánh "không có đơn" vẫn so một lần như nhánh có đơn. */
const DUMMY_HASH = sha256Hex('guest-order-key-missing');
/** SĐT giả cho nhánh "không có đơn" của tra cứu: vẫn so một lần, không bao giờ khớp số thật (không đúng khuôn 0xxxxxxxxx). */
const DUMMY_PHONE = 'no-guest-phone';

/** 0912345678 → 091****678. */
export function maskPhone(phone: string): string {
  return phone.length >= 10 ? `${phone.slice(0, 3)}****${phone.slice(-3)}` : '****';
}

function orderClaimed(): ForbiddenException {
  return new ForbiddenException({ statusCode: 403, error: 'Forbidden', code: GUEST_ORDER_CLAIMED, message: GUEST_ORDER_CLAIMED_MESSAGE });
}

/** `reason` chỉ để đếm ở máy chủ, không nằm trong thân trả về: khách không biết lớp nào đã chặn. */
class GuestLimitException extends ForbiddenException {
  constructor(readonly reason: GuestOrderBlockReason) {
    super({ statusCode: 403, error: 'Forbidden', code: GUEST_LIMIT, message: GUEST_LIMIT_MESSAGE });
  }
}

function mergeLines(lines: readonly GuestLineDto[]): Map<string, number> {
  const merged = new Map<string, number>();
  for (const l of lines) merged.set(l.variationId, Math.min(MAX_ITEM_QUANTITY, (merged.get(l.variationId) ?? 0) + l.quantity));
  return merged;
}

/**
 * Cách trả tiền bị khoá với khách vãng lai: luật chung của đơn cộng trần COD khi chưa đăng nhập. `loginRequired` khi cả hai cách đều khoá
 * (hàng gian hàng đối tác không nhận chuyển khoản, COD vượt trần): khách chỉ đặt được sau khi đăng nhập, web đổi nút đặt thành nút đăng nhập.
 */
function guestPayment(blocked: Record<string, string>, total: number, codMax: number): { blockedPaymentMethods: Record<string, string>; loginRequired?: true } {
  const out: Record<string, string> = {};
  for (const method of ['COD', 'BANK_TRANSFER'] as const) {
    const reason = blocked[method];
    if (reason) out[method] = reason;
  }
  const canTransfer = !out.BANK_TRANSFER;
  if (!out.COD && total > codMax) out.COD = guestCodOverMaxMessage(codMax, canTransfer);
  if (!out.COD) return { blockedPaymentMethods: out };
  return { blockedPaymentMethods: out, ...(canTransfer ? {} : { loginRequired: true as const }) };
}

const ADDRESS_FIELDS = ['recipient', 'phone', 'province', 'district', 'ward', 'street', 'provinceCode', 'districtCode', 'wardCode'] as const;
const sameAddress = (snapshot: unknown, a: GuestAddressDto) =>
  typeof snapshot === 'object' && snapshot !== null && ADDRESS_FIELDS.every((k) => (snapshot as Record<string, unknown>)[k] === a[k]);

const sameLines = (a: ReadonlyMap<string, number>, b: readonly { variationId: string; quantity: number }[]) =>
  a.size === b.length && b.every((l) => a.get(l.variationId) === l.quantity);

export interface GuestRequestMeta {
  deviceId: string;
  ip: string;
}

/**
 * Đặt hàng trên web không cần đăng nhập Zalo (cờ web.guest_checkout_enabled). Khách là một dòng users vãng lai theo deviceId của trình
 * duyệt (không cấp phiên), giỏ trên trình duyệt được chép vào giỏ máy chủ của dòng đó rồi đi đúng đường tính tiền và đặt đơn của
 * CheckoutService (chế độ khách: không mã, không hạng, không Điểm Xanh; giá Giờ vàng như mọi khách, giới hạn mua mỗi suất đếm thêm theo SĐT
 * và IP). Đơn mang SĐT khách gõ (orders.guestPhone), băm khoá theo dõi (orders.guestTokenHash) và băm IP (orders.guestIpHash) để kiểm trần.
 */
@Injectable()
export class GuestCheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly checkout: CheckoutService,
    private readonly auth: AuthService,
    private readonly bankTransfer: BankTransferService,
    private readonly config: SystemConfigService,
    private readonly analytics: AnalyticsEventsService,
    private readonly env: ConfigService<Env, true>,
    private readonly codSwitch: OrderCodSwitchService,
    @Optional() private readonly mssEvents?: MssOrderEventRecorder,
    // Optional: test dựng service bằng tay không cần đường huỷ; OrdersModule luôn cấp ở app thật.
    @Optional() private readonly orders?: OrdersService,
  ) {}

  private ipHashOf(ip: string): string | null {
    return flashIpHash(ip, this.env.get('JWT_ACCESS_SECRET', { infer: true }));
  }

  private async settingsOrNotFound(): Promise<GuestCheckoutSettings> {
    const settings = await readGuestCheckoutSettings(this.config);
    if (!settings.enabled) throw new NotFoundException();
    return settings;
  }

  private async guestUser(deviceId: string): Promise<User> {
    const user = await this.auth.ensureGuestUser(deviceId);
    if (user.isBlocked) throw new GuestLimitException('FILTER');
    if (isRealUser(user)) {
      throw new ConflictException({ statusCode: 409, error: 'Conflict', code: GUEST_LOGIN_REQUIRED, message: LOGIN_REQUIRED_MESSAGE });
    }
    return user;
  }

  /**
   * Chép giỏ trình duyệt vào giỏ máy chủ của khách (thay toàn bộ, bỏ mã giảm giá và lựa chọn quà cũ), dưới khoá dòng giỏ như đặt đơn.
   * Không dựng lại khi lần gửi này là lần gửi lại của đơn đã có (cùng Idempotency-Key, hoặc tab khác gửi đúng các món, địa chỉ, cách
   * trả và thông tin giao hoa của đơn vừa đặt): giỏ đã được đơn đó dọn, dựng lại là đặt thêm một đơn. Dòng trỏ biến thể không có thật bị bỏ (khoá ngoại).
   */
  private async syncCart(
    userId: string,
    lines: readonly GuestLineDto[],
    replayGuard?: { idempotencyKey: string; address: GuestAddressDto; paymentMethod: string; flower: GuestPlaceOrderDto['flower'] },
  ): Promise<void> {
    const merged = mergeLines(lines);
    const known = await this.prisma.variation.findMany({ where: { id: { in: [...merged.keys()] } }, select: { id: true } });
    const knownIds = new Set(known.map((v) => v.id));
    const wanted = [...merged].filter(([id]) => knownIds.has(id)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    let cartId: string;
    try {
      cartId = (await this.prisma.cart.upsert({ where: { userId }, update: {}, create: { userId }, select: { id: true } })).id;
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      cartId = (await this.prisma.cart.findUniqueOrThrow({ where: { userId }, select: { id: true } })).id;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "carts" WHERE "id" = ${cartId} FOR NO KEY UPDATE`;
      if (replayGuard) {
        if (await tx.order.findUnique({ where: { idempotencyKey: replayGuard.idempotencyKey }, select: { id: true } })) return;
        const recent = await tx.order.findFirst({
          where: { userId, guestPhone: { not: null }, status: { not: 'CANCELLED' }, createdAt: { gte: new Date(Date.now() - RECENT_REPLAY_MS) } },
          orderBy: { createdAt: 'desc' },
          select: { id: true, checkoutGroup: true, paymentMethod: true, shippingAddress: true },
        });
        if (recent && recent.paymentMethod === replayGuard.paymentMethod && sameAddress(recent.shippingAddress, replayGuard.address)) {
          // Đơn tách kiện: phần hoa nằm ở kiện hoa, có thể không phải đơn vừa đọc, nên so trên cả nhóm.
          const placed = await tx.order.findMany({
            where: recent.checkoutGroup ? { checkoutGroup: recent.checkoutGroup, userId, ...INCLUDE_DELETED } : { id: recent.id },
            select: { shippingAddress: true, items: { select: { variationId: true, quantity: true, isGift: true } } },
          });
          const items = placed.flatMap((o) => o.items).filter((i) => !i.isGift);
          if (sameLines(new Map(wanted), items) && placed.every((o) => flowerMatchesPlaced(o.shippingAddress, replayGuard.flower))) return;
        }
      }
      await tx.cartItem.deleteMany({ where: { cartId, variationId: { notIn: wanted.map(([id]) => id) } } });
      for (const [variationId, quantity] of wanted) {
        await tx.cartItem.upsert({
          where: { cartId_variationId: { cartId, variationId } },
          update: { quantity },
          create: { cartId, variationId, quantity },
        });
      }
      // Giỏ máy chủ của khách chỉ là bản sao để tính tiền: đánh dấu "đã nhắc" cùng mốc cập nhật để cron nhắc giỏ bỏ quên bỏ qua nó.
      const now = new Date();
      await tx.cart.update({ where: { id: cartId }, data: { couponCode: null, giftChoice: null, abandonRemindedAt: now, updatedAt: now } });
    });
  }

  /** Dòng địa chỉ cho lần tính tiền này: dùng lại dòng cùng nội dung (gửi lại cùng địa chỉ ra cùng bản chụp), không thì tạo mới. */
  private async addressFor(userId: string, a: GuestAddressDto): Promise<string> {
    const fields = {
      recipient: a.recipient,
      phone: a.phone,
      province: a.province,
      district: a.district,
      ward: a.ward,
      street: a.street,
      provinceCode: a.provinceCode,
      districtCode: a.districtCode,
      wardCode: a.wardCode,
    };
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`guest-address:${userId}`}))`;
      const same = await tx.address.findFirst({ where: { userId, ...fields }, select: { id: true, isDefault: true } });
      if (same) {
        // Quay lại địa chỉ đã nhập trước đó: nó thành địa chỉ gần nhất, để giỏ /gio-hang (`lastAddressId`) tính phí đúng địa chỉ trang thanh toán vừa dùng.
        if (!same.isDefault) {
          await tx.address.updateMany({ where: { userId, id: { not: same.id } }, data: { isDefault: false } });
          await tx.address.update({ where: { id: same.id }, data: { isDefault: true } });
        }
        return same.id;
      }
      const created = await tx.address.create({ data: { ...fields, userId, isDefault: true }, select: { id: true } });
      await tx.address.updateMany({ where: { userId, id: { not: created.id } }, data: { isDefault: false } });
      // addresses không có cột thời gian; id cuid tăng theo thời điểm tạo nên giữ các dòng có id lớn nhất.
      const stale = await tx.address.findMany({ where: { userId }, orderBy: { id: 'desc' }, skip: MAX_GUEST_ADDRESSES, select: { id: true } });
      if (stale.length > 0) await tx.address.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } });
      return created.id;
    });
  }

  /**
   * Địa chỉ khách nhập gần nhất trên thiết bị này (addressFor giữ dòng mới nhất là mặc định); null khi chưa từng báo giá có địa chỉ. Kèm phường, tỉnh
   * để giỏ hiện "Giao tới …" (tubu-w75-03): chỉ phần đó, không tên, SĐT hay số nhà.
   */
  private async lastAddress(userId: string): Promise<{ id: string; ward: string; province: string } | null> {
    return this.prisma.address.findFirst({ where: { userId, isDefault: true }, orderBy: { id: 'desc' }, select: { id: true, ward: true, province: true } });
  }

  /**
   * Báo giá có `address` (trang thanh toán) như trước. Không có `address` (giỏ /gio-hang): theo địa chỉ khách nhập gần nhất trên thiết bị này
   * (cùng dòng địa chỉ nên cùng số với trang thanh toán), kèm `shipTo` (phường, tỉnh của địa chỉ đó) cho dòng "Giao tới …"; chưa từng nhập thì
   * tiền hàng, giảm combo, Hộp Xanh kèm phí giao và tổng ước tính; `shippingFee`, `total` và `shipTo` là null. Có `area` (đang chọn dở nơi giao): như chưa
   * từng nhập, kèm `zoneHint` khi khu giao từ chối nơi đó.
   */
  async quote(meta: GuestRequestMeta, dto: GuestQuoteDto) {
    const settings = await this.settingsOrNotFound();
    const user = await this.guestUser(meta.deviceId);
    await this.syncCart(user.id, dto.lines);
    const ipHash = this.ipHashOf(meta.ip);
    const last = dto.address || dto.area ? null : await this.lastAddress(user.id);
    const addressId = dto.address ? await this.addressFor(user.id, dto.address) : (last?.id ?? null);
    if (!addressId) {
      const goods = await this.checkout.goodsQuote(user.id, buyerFlashLimitKeys(user, { phone: null, ipHash }), dto.area);
      return {
        ...goods,
        ...(goods.totalEstimate != null ? guestPayment(goods.blockedPaymentMethods, goods.totalEstimate, settings.codMax) : {}),
        shippingFee: null,
        total: null,
        shipTo: null,
      };
    }
    let q: Awaited<ReturnType<CheckoutService['quote']>>;
    try {
      q = dto.address
        ? await this.checkout.quote(user.id, { addressId } as QuoteDto, { ipHash })
        : await this.checkout.quoteSilent(user.id, { addressId } as QuoteDto, { ipHash });
    } catch (err) {
      // Giỏ /gio-hang chỉ hỏi giá theo địa chỉ gần nhất của máy: giỏ có Thực phẩm/Hoa mà địa chỉ đó ngoài TP.HCM thì không phải lỗi, trả tiền hàng kèm gợi ý
      // để trang giỏ nói rõ vì sao chưa có phí giao (trang thanh toán vẫn báo lỗi như cũ).
      const hint = !dto.address ? zoneHcmHintOf(err) : null;
      if (!hint) throw err;
      const goods = await this.checkout.goodsQuote(user.id, buyerFlashLimitKeys(user, { phone: null, ipHash }));
      return { ...goods, shippingEstimate: null, totalEstimate: null, shippingFee: null, total: null, shipTo: last ? { ward: last.ward, province: last.province } : null, zoneHint: hint };
    }
    return {
      ...(last ? { shipTo: { ward: last.ward, province: last.province } } : {}),
      // Món đang Giờ vàng mà lần mua này tính giá thường (SĐT, IP hay thiết bị đã mua hết suất của món): web mời đăng nhập Zalo.
      flashNotice: q.items.some((it) => it.flashLimitNotice != null),
      shipments: q.shipments,
      ...guestPayment(q.blockedPaymentMethods, q.total, settings.codMax),
      codMax: settings.codMax,
      subtotal: q.subtotal,
      discount: q.discount,
      comboDiscount: q.comboDiscount,
      ...(q.greenBoxDiscount !== undefined ? { greenBoxDiscount: q.greenBoxDiscount } : {}),
      ...(q.quantityTierDiscount !== undefined ? { quantityTierDiscount: q.quantityTierDiscount } : {}),
      shippingFee: q.shippingFee,
      ...(q.giftTrial ? { giftTrial: q.giftTrial } : {}),
      total: q.total,
      items: q.items.map((it) => ({
        id: it.id,
        variationId: it.variationId,
        productName: it.productName,
        variationName: it.variationName,
        slug: it.slug,
        thumbnail: it.thumbnail,
        unitPrice: it.unitPrice,
        listUnitPrice: it.listUnitPrice,
        isFlash: it.isFlash,
        quantity: it.quantity,
        total: it.total,
        ...(it.flowerLine ? { flowerLine: true as const } : {}),
        ...(it.quantityTiers?.length
          ? {
              quantityTiers: it.quantityTiers,
              quantityTierLineDiscount: 'quantityTierLineDiscount' in it ? (it.quantityTierLineDiscount ?? 0) : 0,
            }
          : {}),
      })),
    };
  }

  /** Kiểm trần dưới khoá theo SĐT rồi theo IP (luôn cùng thứ tự nên hai lần đặt không khoá chéo). Đếm theo lần đặt (một nhóm tách = một). */
  private capsChecker(userId: string, phone: string, ipHash: string | null, settings: GuestCheckoutSettings) {
    return async (tx: Prisma.TransactionClient) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`guest-phone:${phone}`}))`;
      if (ipHash) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`guest-ip:${ipHash}`}))`;
      const now = Date.now();
      const closed = Prisma.join(GUEST_CLOSED_STATUSES.map((s) => Prisma.sql`${s}`));
      const [row] = await tx.$queryRaw<{ open: bigint; window: bigint; ip: bigint; device: bigint }[]>`
        SELECT
          (SELECT COUNT(DISTINCT COALESCE("checkoutGroup", "code")) FROM "orders"
            WHERE "guestPhone" = ${phone} AND "createdAt" >= ${new Date(now - OPEN_LOOKBACK_DAYS * DAY_MS)}
              AND "status"::text NOT IN (${closed})) AS "open",
          (SELECT COUNT(DISTINCT COALESCE("checkoutGroup", "code")) FROM "orders"
            WHERE "guestPhone" = ${phone} AND "createdAt" >= ${new Date(now - GUEST_PHONE_WINDOW_DAYS * DAY_MS)}) AS "window",
          (SELECT COUNT(DISTINCT COALESCE("checkoutGroup", "code")) FROM "orders"
            WHERE "guestIpHash" = ${ipHash ?? ''} AND "createdAt" >= ${new Date(now - DAY_MS)}) AS "ip",
          (SELECT COUNT(DISTINCT COALESCE("checkoutGroup", "code")) FROM "orders"
            WHERE "userId" = ${userId} AND "guestPhone" IS NOT NULL AND "createdAt" >= ${new Date(now - DAY_MS)}) AS "device"`;
      const n = (v: bigint | undefined) => Number(v ?? 0);
      if (n(row?.open) >= GUEST_PHONE_OPEN_CAP) throw new GuestLimitException('PHONE_OPEN');
      if (n(row?.window) >= GUEST_PHONE_WINDOW_CAP) throw new GuestLimitException('PHONE_WINDOW');
      if (n(row?.device) >= GUEST_DEVICE_DAILY_CAP) throw new GuestLimitException('DEVICE');
      // Xét sau cùng để số đếm NETWORK chỉ gồm lượt mà riêng trần mạng đã chặn.
      if (ipHash !== null && n(row?.ip) >= settings.dailyIpCap) throw new GuestLimitException('NETWORK');
    };
  }

  /** Đếm ở đây, sau khi giao dịch đặt đơn đã rollback và checkout đã thử trả lại đơn cũ: chỉ lượt thật sự bị từ chối mới tính. */
  async placeOrder(meta: GuestRequestMeta, dto: GuestPlaceOrderDto, idempotencyKey: string | undefined) {
    try {
      return await this.placeOrderInner(meta, dto, idempotencyKey);
    } catch (err) {
      if (err instanceof GuestLimitException) {
        await this.analytics.recordBestEffort({ eventName: GUEST_ORDER_BLOCKED_EVENT, platform: 'web', props: { reason: err.reason } });
      }
      throw err;
    }
  }

  private async placeOrderInner(meta: GuestRequestMeta, dto: GuestPlaceOrderDto, idempotencyKey: string | undefined) {
    const settings = await this.settingsOrNotFound();
    if (!idempotencyKey || !IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
      throw new BadRequestException('Phiên đặt hàng không hợp lệ, bạn tải lại trang nhé.');
    }
    // Chặn trước khi tạo tài khoản khách và ghi giỏ; lần gửi lại của đơn đã đặt vẫn nhận lại đơn đó.
    if ((await orderingPaused(this.config)) && !(await this.prisma.order.findUnique({ where: { idempotencyKey }, select: { id: true } }))) {
      await assertOrderingOpen(this.config);
    }
    const phone = dto.address.phone;
    if ((dto.website ?? '').trim() !== '' || dto.fillMs < GUEST_MIN_FILL_MS || settings.blockedPhones.has(phone)) {
      throw new GuestLimitException('FILTER');
    }
    const user = await this.guestUser(meta.deviceId);
    const startedAt = new Date();
    await this.syncCart(user.id, dto.lines, { idempotencyKey, address: dto.address, paymentMethod: dto.paymentMethod, flower: dto.flower });
    const addressId = await this.addressFor(user.id, dto.address);
    const tokenHash = sha256Hex(dto.trackingKey);
    const ipHash = this.ipHashOf(meta.ip);
    const ctx: GuestCheckoutContext = {
      phone,
      tokenHash,
      ipHash,
      codMax: settings.codMax,
      assertCaps: this.capsChecker(user.id, phone, ipHash, settings),
    };
    const placeDto = {
      addressId,
      paymentMethod: dto.paymentMethod,
      expectedTotal: dto.expectedTotal,
      note: dto.note,
      flower: dto.flower,
      giftVariationId: dto.giftVariationId,
      orderZaloConsent: dto.orderZaloConsent === true,
      referralCode: dto.referralCode,
      affiliateLinkCode: dto.affiliateLinkCode,
      contentSource: dto.contentSource,
      firstTouch: dto.firstTouch,
    } as PlaceOrderDto;
    const placed = await this.checkout.placeOrder(user.id, placeDto, idempotencyKey, 'web', ctx);
    const primary = await this.prisma.order.findUniqueOrThrow({
      where: { id: placed.id },
      select: { id: true, code: true, status: true, paymentMethod: true, total: true, checkoutGroup: true, guestTokenHash: true, createdAt: true },
    });
    const group = primary.checkoutGroup
      ? await this.prisma.order.findMany({ where: { checkoutGroup: primary.checkoutGroup, userId: user.id }, orderBy: { code: 'asc' }, select: { code: true, total: true } })
      : [{ code: primary.code, total: primary.total }];
    const keyAccepted = primary.guestTokenHash !== null && safeEqualStrings(primary.guestTokenHash, tokenHash);
    const total = group.reduce((s, o) => s + o.total, 0);
    if (keyAccepted && primary.createdAt >= startedAt) {
      await this.analytics.recordBestEffort({
        eventName: GUEST_ORDER_PLACED_EVENT,
        userId: user.id,
        platform: 'web',
        props: { paymentMethod: primary.paymentMethod, total, orderCount: group.length },
      });
    }
    return {
      code: primary.code,
      status: primary.status,
      paymentMethod: primary.paymentMethod,
      total,
      codes: group.map((o) => o.code),
      // false: lần gửi này trả lại đơn đã đặt từ khoá theo dõi khác (tab khác), trình duyệt dùng khoá đã lưu cho mã đơn đó.
      keyAccepted,
    };
  }

  private linkSecret(): string | undefined {
    return this.env.get('JWT_ACCESS_SECRET', { infer: true });
  }

  /** Chỉ dòng đơn, không kèm món: mã có thật hay không phải tốn cùng một truy vấn trước khi khoá hay SĐT được so, món tải sau khi khớp. */
  private async findGuestOrder(code: string) {
    const order = await this.prisma.order.findUnique({ where: { code } });
    return order?.deletedAt ? null : order;
  }

  /**
   * Đơn theo mã + khoá; mọi trường hợp sai (không có mã, không phải đơn vãng lai, sai khoá, hết hạn) cùng một 404. Khoá là khoá trình duyệt
   * tạo lúc đặt (so băm) hoặc khoá tạm do tra cứu mã + SĐT cấp (`guest-track-link`). Khoá tạm cấp trước khi đơn về tài khoản Zalo thôi mở được
   * đơn đó (404 như hết hạn); khoá trình duyệt gốc vẫn mở được, vì người giữ nó là người đặt.
   */
  private async orderByKey(code: string, key: string | undefined) {
    const order = await this.findGuestOrder(code);
    const hash = order?.guestTokenHash ?? DUMMY_HASH;
    const byOwnKey = safeEqualStrings(hash, sha256Hex(key ?? ''));
    const byLookupKey = !!key && verifyGuestLookupKey(key, order?.code ?? code, hash, this.linkSecret());
    if (!order?.guestTokenHash || !key || !(byOwnKey || byLookupKey)) throw new NotFoundException(NOT_FOUND_MESSAGE);
    if (!byOwnKey && (await this.claimedByAccount(order.userId))) throw new NotFoundException(NOT_FOUND_MESSAGE);
    return this.trackable(order);
  }

  /** Đơn vãng lai đã rời tay khách vãng lai (kiểm theo chiều ngược, xem `isLiveGuestOwner`): chỉ chủ còn sống mới tra được bằng mã + SĐT. */
  private async claimedByAccount(userId: string): Promise<boolean> {
    return !isLiveGuestOwner(await this.ownerOf(userId));
  }

  private ownerOf(userId: string) {
    return this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true, zaloId: true, mergedIntoId: true } });
  }

  /** Đơn đã xong (giao, huỷ, hoàn) quá GUEST_TRACK_TTL_DAYS thì 404 như sai mã (cùng câu với nơi gọi). */
  private async trackable(order: NonNullable<Awaited<ReturnType<GuestCheckoutService['findGuestOrder']>>>, notFoundMessage = NOT_FOUND_MESSAGE) {
    const statusTimes = await this.statusTimesOf(order.id);
    const closedStamp = order.status === 'CANCELLED' || order.status === 'RETURNED' ? statusTimes[order.status] : undefined;
    const closedAt =
      order.status === 'DELIVERED'
        ? (order.deliveredAt ?? (statusTimes.DELIVERED ? new Date(statusTimes.DELIVERED) : order.updatedAt))
        : order.status === 'CANCELLED' || order.status === 'RETURNED'
          ? (closedStamp ? new Date(closedStamp) : order.updatedAt)
          : null;
    if (closedAt && Date.now() - closedAt.getTime() > GUEST_TRACK_TTL_DAYS * DAY_MS) throw new NotFoundException(notFoundMessage);
    return { order, statusTimes, closedAt };
  }

  private async statusTimesOf(orderId: string): Promise<Record<string, string>> {
    const rows = await this.prisma.orderStatusHistory.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
      select: { fromStatus: true, toStatus: true, createdAt: true },
    });
    return firstStatusTimes(rows);
  }

  /** Trang theo dõi đơn: chỉ trạng thái, món, tiền, SĐT che 4 số giữa, phường/xã và tỉnh (không tên, không số nhà). */
  async track(code: string, key: string | undefined): Promise<GuestOrderTrackDTO> {
    return this.viewOf(await this.orderByKey(code, key));
  }

  private async viewOf({ order, statusTimes, closedAt }: Awaited<ReturnType<GuestCheckoutService['trackable']>>): Promise<GuestOrderTrackDTO> {
    const address = (order.shippingAddress ?? {}) as { ward?: unknown; province?: unknown };
    const [items, siblings, codSwitchable, zaloFriendCard, reviews, quickReorder, refundStatus, paymentDeadline, cancellable, invite] = await Promise.all([
      this.prisma.orderItem.findMany({ where: { orderId: order.id }, orderBy: { id: 'asc' } }),
      order.checkoutGroup
        ? this.prisma.order.findMany({
            where: { checkoutGroup: order.checkoutGroup, userId: order.userId, guestTokenHash: order.guestTokenHash, code: { not: order.code } },
            orderBy: { code: 'asc' },
            select: { code: true, status: true, total: true },
          })
        : Promise.resolve([]),
      readGuestCheckoutSettings(this.config).then((settings) => codSwitchEligible(this.prisma, order, settings.codMax)),
      orderZaloFriendCard(this.prisma, this.mssEvents?.gate(), order, 'order'),
      guestOrderReviews(this.prisma, this.config, order),
      this.quickReorderOn(),
      this.refundStatusOf(order),
      isPartnerPrepaid(order) ? pendingPaymentDeadline(order, this.config) : null,
      this.cancellableBy(order),
      // Lời mời là phần thêm: đọc lỗi thì trang đơn vẫn hiện, chỉ không mời.
      this.inviteFor(order).catch(() => null),
    ]);
    return {
      code: order.code,
      status: order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      createdAt: order.createdAt.toISOString(),
      deliveredAt: order.deliveredAt?.toISOString() ?? null,
      statusTimes,
      subtotal: order.subtotal,
      discount: order.discount,
      shippingFee: order.shippingFee,
      total: order.total,
      items: items.map((it) => ({
        productName: it.productName,
        variationName: it.variationName,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        total: it.total,
        isGift: it.isGift,
      })),
      phoneMasked: maskPhone(order.guestPhone ?? ''),
      area: {
        ward: typeof address.ward === 'string' ? address.ward : '',
        province: typeof address.province === 'string' ? address.province : '',
      },
      siblings,
      expiresAt: closedAt ? new Date(closedAt.getTime() + GUEST_TRACK_TTL_DAYS * DAY_MS).toISOString() : null,
      codSwitchable,
      zaloFriendCard,
      refundStatus,
      paymentDeadline,
      ...(invite ? { inviteOffer: invite.offer } : {}),
      ...guestTrackExtras(order, items),
      ...(reviews ? { reviews } : {}),
      ...(quickReorder ? { quickReorder: true as const } : {}),
      ...(cancellable ? { cancellable: true as const } : {}),
    };
  }

  /** Đơn đã về tài khoản Zalo thì chủ tài khoản huỷ trong Đơn của tôi: máy còn giữ khoá cũ không thấy nút ở đây. */
  private async cancellableBy(order: NonNullable<Awaited<ReturnType<GuestCheckoutService['findGuestOrder']>>>): Promise<boolean> {
    if (!(await this.guestCancelOn()) || customerCancelBlock(order, order.userId) !== null) return false;
    return (await guestCancelRefusal(this.prisma, order)) === null && !(await this.claimedByAccount(order.userId));
  }

  private async guestCancelOn(): Promise<boolean> {
    return (await this.config.get<unknown>(WEB_GUEST_ORDER_CANCEL_ENABLED_KEY, false)) === true;
  }

  /** Người được đánh giá món của đơn bằng khoá theo dõi, kèm tên người nhận đã rút gọn. Đơn đã về một tài khoản thì chủ tài khoản đánh giá trong Đơn của tôi. */
  async reviewerOf(code: string, key: string | undefined): Promise<{ userId: string; orderId: string; authorName: string }> {
    const { order } = await this.orderByKey(code, key);
    const owner = await this.prisma.user.findUnique({
      where: { id: order.userId },
      select: { phone: true, zaloId: true, mergedIntoId: true, isBlocked: true },
    });
    if (!isLiveGuestOwner(owner)) throw orderClaimed();
    if (owner?.isBlocked) throw new BadRequestException('Đơn này hiện chưa đánh giá được.');
    const { recipient } = (order.shippingAddress ?? {}) as { recipient?: unknown };
    return { userId: order.userId, orderId: order.id, authorName: guestReviewerName(typeof recipient === 'string' ? recipient : null) };
  }

  private async refundStatusOf(order: { id: string; userId: string }) {
    const rows = await this.prisma.orderCustomerRefund.findMany({ where: { orderId: order.id }, select: { method: true, status: true, bankAccountNo: true } });
    return rows.length === 0 ? null : guestRefundStatus(rows, guestOwnerCannotLogin(await this.ownerOf(order.userId)));
  }

  /**
   * Tra đơn đặt không đăng nhập bằng mã đơn + SĐT đặt hàng (khách mất đường dẫn, đổi máy, xoá dữ liệu trình duyệt). Mọi trường hợp không khớp
   * (không có mã, không phải đơn vãng lai, sai SĐT, hết hạn theo dõi) cùng một 404 và cùng số lần so, để không dò được mã đơn nào có thật.
   * Khớp thì cấp khoá theo dõi tạm (24 giờ) thay cho khoá gốc mà máy chủ không giữ. Khớp nhưng đơn đã về tài khoản Zalo: 403 GUEST_ORDER_CLAIMED,
   * không bản xem, không khoá (chủ tài khoản xem đơn sau khi đăng nhập); câu báo không nói tài khoản nào, và chỉ ai đã gõ đúng cả mã lẫn SĐT mới thấy.
   */
  async lookup(dto: GuestLookupDto): Promise<GuestOrderLookupDTO> {
    const { tracked, tokenHash } = await this.orderByPhone(dto);
    const { order } = tracked;
    const view = await this.viewOf(tracked);
    const { key, expiresAt } = signGuestLookupKey(order.code, tokenHash, this.linkSecret());
    const code = encodeURIComponent(order.code);
    const awaitingTransfer = view.paymentMethod === 'BANK_TRANSFER' && view.status === 'PENDING_PAYMENT' && view.paymentStatus !== 'PAID';
    return {
      order: view,
      trackingKey: key,
      trackPath: `/don/${code}#k=${key}`,
      bankPath: awaitingTransfer ? `/thanh-toan/chuyen-khoan/${code}#k=${key}` : null,
      linkExpiresAt: expiresAt.toISOString(),
    };
  }

  private async orderByPhone(dto: GuestLookupDto) {
    const order = await this.findGuestOrder(dto.orderCode);
    const phoneMatches = safeEqualStrings(order?.guestPhone ?? DUMMY_PHONE, dto.phone);
    if (!order?.guestTokenHash || !order.guestPhone || !phoneMatches) throw new NotFoundException(LOOKUP_NOT_FOUND_MESSAGE);
    const tracked = await this.trackable(order, LOOKUP_NOT_FOUND_MESSAGE);
    if (await this.claimedByAccount(order.userId)) throw orderClaimed();
    return { tracked, tokenHash: order.guestTokenHash };
  }

  /**
   * Khách chưa đăng nhập tự huỷ đơn chưa đóng gói, chưa trả tiền bằng mã đơn + SĐT (cờ web.guest_order_cancel_enabled). Không khớp thì trả lời y hệt
   * `lookup`. Việc huỷ đi đúng đường của khách đăng nhập (OrdersService.cancel: Pancake huỷ theo, trả kho và mã giảm giá, báo nhân viên).
   */
  async cancel(dto: GuestCancelDto): Promise<GuestOrderTrackDTO> {
    if (!this.orders || !(await this.guestCancelOn())) throw new NotFoundException();
    const { order } = (await this.orderByPhone(dto)).tracked;
    await this.orders.cancel(order.userId, order.code, { cancelReasonCode: dto.cancelReasonCode, cancelReasonText: dto.cancelReasonText }, { guest: true });
    return this.viewOf((await this.orderByPhone(dto)).tracked);
  }

  async bankQr(code: string, key: string | undefined) {
    const { order } = await this.orderByKey(code, key);
    const settings = await readGuestCheckoutSettings(this.config);
    return this.bankTransfer.getBankQr(order.code, order.userId, { codMax: settings.codMax, friendScope: 'order' });
  }

  /**
   * Đổi đơn chuyển khoản chưa trả sang trả tiền khi nhận bằng khoá theo dõi (khoá trình duyệt hay khoá tạm của tra cứu: cùng `orderByKey`, sai khoá
   * cùng một 404). Trần thu hộ là trần COD của đặt hàng không đăng nhập, như lúc chọn cách trả ở thanh toán.
   */
  async switchToCod(code: string, key: string | undefined): Promise<CodSwitchResultDTO> {
    const { order } = await this.orderByKey(code, key);
    const settings = await readGuestCheckoutSettings(this.config);
    return this.codSwitch.switchToCod(order.id, { actorType: 'CUSTOMER', actorId: null, codMax: settings.codMax });
  }

  /**
   * "Mua lại đơn này" ở trang theo dõi: món của đơn đã giao hay đã huỷ còn mua được, để trình duyệt thêm vào giỏ khách. Cùng luật với Mua lại của
   * khách đăng nhập (OrdersService.repurchase): bỏ quà 0đ, món ngừng bán/chưa duyệt, món hết hàng; số lượng kẹp theo tồn kho lúc hỏi. Không ghi gì.
   */
  async reorderLines(code: string, key: string | undefined, deviceId?: string): Promise<GuestReorderDTO> {
    const { order } = await this.orderByKey(code, key);
    if (order.status !== 'DELIVERED' && order.status !== 'CANCELLED') {
      throw new ConflictException('Đơn còn đang xử lý, bạn mua lại sau khi đơn xong nhé.');
    }
    const items = await this.prisma.orderItem.findMany({
      where: { orderId: order.id, isGift: false },
      orderBy: { id: 'asc' },
      select: { variationId: true, productName: true, variationName: true, quantity: true, unitPrice: true },
    });
    const quick = await this.quickReorderOn();
    const variations = await this.prisma.variation.findMany({
      where: { id: { in: [...new Set(items.map((i) => i.variationId))] } },
      select: { id: true, stock: true, isActive: true, product: { select: { slug: true, isActive: true, approvalStatus: true } } },
    });
    const byId = new Map(variations.map((v) => [v.id, v]));
    const wanted = new Map<string, { quantity: number; paidPrice: number; productName: string; variationName: string | null }>();
    const skipped: GuestReorderDTO['skipped'] = [];
    for (const it of items) {
      const v = byId.get(it.variationId);
      if (!v || !v.isActive || !v.product.isActive || v.product.approvalStatus !== 'APPROVED') {
        skipped.push({ productName: it.productName, variationName: it.variationName || null, reason: 'INACTIVE' });
        continue;
      }
      if (v.stock <= 0) {
        skipped.push({ productName: it.productName, variationName: it.variationName || null, reason: 'OUT_OF_STOCK' });
        continue;
      }
      const prev = wanted.get(v.id);
      wanted.set(v.id, {
        quantity: (prev?.quantity ?? 0) + it.quantity,
        paidPrice: Math.max(prev?.paidPrice ?? 0, it.unitPrice),
        productName: it.productName,
        variationName: it.variationName || null,
      });
    }
    const lines: GuestReorderDTO['lines'] = [];
    for (const [variationId, w] of wanted) {
      const v = byId.get(variationId)!;
      const maxQty = Math.min(MAX_ITEM_QUANTITY, v.stock);
      lines.push({
        variationId,
        slug: v.product.slug,
        quantity: Math.min(w.quantity, maxQty),
        maxQty,
        // Chỉ khi tồn là thứ cắt số: trần số lượng mỗi món không phải "chỉ còn".
        ...(v.stock < Math.min(w.quantity, MAX_ITEM_QUANTITY) ? { reducedFrom: w.quantity } : {}),
        productName: w.productName,
        variationName: w.variationName,
        ...(quick ? { paidPrice: w.paidPrice } : {}),
      });
    }
    const address = quick ? await this.addressForOrderingDevice(order, deviceId) : null;
    return { lines, skipped, ...(address ? { address } : {}) };
  }

  private async quickReorderOn(): Promise<boolean> {
    return (await this.config.get<unknown>(WEB_GUEST_REORDER_ENABLED_KEY, false)) === true;
  }

  /**
   * Địa chỉ của đơn cho đúng máy đã đặt: mã thiết bị gửi lên phải là mã của dòng khách vãng lai đang giữ đơn. Khoá đơn không đủ, vì khoá nằm trong
   * đường dẫn khách hay chuyển cho người khác. Đơn đã về tài khoản thì chủ đơn không còn là dòng khách đó nên máy cũ cũng thôi nhận.
   */
  private async addressForOrderingDevice(order: { userId: string; shippingAddress: Prisma.JsonValue }, deviceId: string | undefined): Promise<GuestReorderAddressDTO | null> {
    if (!deviceId || !GUEST_DEVICE_RE.test(deviceId)) return null;
    const owner = await this.prisma.user.findUnique({ where: { id: order.userId }, select: { zaloId: true } });
    if (!owner?.zaloId || !safeEqualStrings(owner.zaloId, guestZaloId(deviceId))) return null;
    const a = (order.shippingAddress ?? {}) as Record<string, unknown>;
    const text = (k: string) => (typeof a[k] === 'string' ? (a[k] as string) : '');
    return {
      recipient: text('recipient'),
      phone: text('phone'),
      province: text('province'),
      provinceCode: text('provinceCode'),
      ward: text('ward'),
      wardCode: text('wardCode'),
      street: text('street'),
    };
  }

  /**
   * Cấp link mời bạn cho khách vãng lai đang giữ đơn (cờ referral.guest_invite_enabled). Ghi dấu TRƯỚC khi trả mã: ai cầm mã qua đường này
   * đều phải xác minh SĐT mới được thưởng. Cờ tắt, đơn huỷ hay hoàn, đơn đã về tài khoản, khách bị khoá: cùng một 404 với sai khoá.
   */
  async invite(code: string, key: string | undefined): Promise<{ referralCode: string }> {
    const { order } = await this.orderByKey(code, key);
    const invite = await this.inviteFor(order);
    if (!invite) throw new NotFoundException(NOT_FOUND_MESSAGE);
    await this.prisma.guestReferralInvite.createMany({ data: [{ userId: order.userId }], skipDuplicates: true });
    return { referralCode: invite.referralCode };
  }

  /** Chỉ đọc: khách này mời được lúc này hay không, kèm mức thưởng. Trang đơn chỉ nhận mức thưởng, mã thì phải xin qua `invite`. */
  private async inviteFor(order: { userId: string; status: string }): Promise<{ referralCode: string; offer: GuestInviteOffer } | null> {
    if (order.status === 'CANCELLED' || order.status === 'RETURNED') return null;
    const offer = await readGuestInviteOffer(this.config);
    if (!offer) return null;
    const owner = await this.prisma.user.findUnique({
      where: { id: order.userId },
      select: { phone: true, zaloId: true, mergedIntoId: true, isBlocked: true, referralCode: true },
    });
    return owner && isLiveGuestOwner(owner) && !owner.isBlocked ? { referralCode: owner.referralCode, offer } : null;
  }

  /** Đưa đơn vãng lai của trình duyệt này về tài khoản Zalo đang đăng nhập (chạy được cả khi cờ đã tắt, cho đơn đã đặt). */
  async claim(userId: string, deviceId: string): Promise<{ claimed: number; needsZalo?: true }> {
    const claimed = await this.auth.claimGuestOrders(userId, deviceId);
    if (claimed > 0) {
      await this.analytics.recordBestEffort({ eventName: 'guest_order_claimed', userId, platform: 'web', props: { orderCount: claimed } });
      return { claimed };
    }
    // Tài khoản đăng nhập bằng SĐT chưa có Zalo thì chưa gộp được: báo để trình duyệt giữ dấu chờ tới lần đăng nhập Zalo. Chỉ khi khách đã xin
    // link mời; còn lại thì bỏ dấu, để người đăng nhập sau trên máy chung không nhận đơn của người trước.
    const account = await this.prisma.user.findUnique({ where: { id: userId }, select: { zaloId: true } });
    if (!account || account.zaloId) return { claimed };
    const guest = await this.prisma.user.findUnique({ where: { zaloId: guestZaloId(deviceId) }, select: { id: true } });
    const invited = guest && (await this.prisma.guestReferralInvite.findUnique({ where: { userId: guest.id }, select: { userId: true } }));
    return invited ? { claimed, needsZalo: true } : { claimed };
  }
}
