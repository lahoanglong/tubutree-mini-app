import { GIFT_SHIP_LINES, giftOutOfStockLine } from './event-wheel-view';
import { ConflictException, Injectable } from '@nestjs/common';
import type { OrderStatus, Prisma } from '@prisma/client';
import { PUBLIC_IMAGE_PREFIX, publicProductThumb, shownVariationImage } from '../../common/public-image';
import { PrismaService } from '../../prisma/prisma.service';
import { SELLABLE_PANCAKE_VARIATION_WHERE } from '../cart/sellable';
import { SystemConfigService } from '../system-config/system-config.service';
import { cancelHandover, type HandoverFacts } from '../orders/order-transition';

/** Quà sự kiện đang nằm trong giỏ của khách, đủ để báo giá và ghi dòng đơn 0đ. */
export interface EventGiftLine {
  claimId: string;
  variationId: string;
  label: string;
  productName: string;
  productSlug: string;
  variationName: string;
  imageUrl: string | null;
  /** Giá đang bán của món, chỉ để màn gạch ngang; dòng quà trong đơn luôn 0đ. */
  listPrice: number;
  expiresAt: Date;
  freeshipThresholdVnd: number;
  themeKey: string;
  /** Phí giao phẳng dưới ngưỡng, để màn nói đúng số tiền được miễn. */
  stock: number;
  flatFee: number;
}

export const EVENT_GIFT_CHANGED = 'EVENT_GIFT_CHANGED';

export function eventGiftChangedError(
  message = 'Quà tặng sự kiện vừa thay đổi. Bạn tải lại trang thanh toán nhé.',
): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: EVENT_GIFT_CHANGED,
    message,
  });
}

/** Phần trả cho khách ở báo giá và giỏ: không lộ id biến thể. */
export function publicEventGift(g: EventGiftLine) {
  return {
    claimId: g.claimId,
    label: g.label,
    productName: g.productName,
    imageUrl: g.imageUrl,
    slug: g.productSlug,
    listPrice: g.listPrice,
    expiresAt: g.expiresAt.toISOString(),
    freeshipThresholdVnd: g.freeshipThresholdVnd,
    flatFee: g.flatFee,
    ...GIFT_SHIP_LINES,
  };
}

/** Dòng hàng giữ kho trước quà: giỏ đã lấy hết tồn của chính món quà thì không kèm quà, nếu không lần đặt nào cũng 409. */
export function giftFitsCart(
  gift: Pick<EventGiftLine, 'variationId' | 'stock'>,
  items: readonly { variationId: string; quantity: number }[],
): boolean {
  const taken = items.reduce((n, l) => (l.variationId === gift.variationId ? n + l.quantity : n), 0);
  return gift.stock > taken;
}

const httpsOrNull = (url: string | null | undefined) =>
  url && /^https:\/\//.test(url) ? url : null;

/** Ảnh món quà cho khách: ảnh riêng của phân loại, ảnh đầu, rồi ảnh đại diện. Ảnh tải thẳng (base64) đi ra dưới dạng đường dẫn `/public-image/...`. */
export function giftImage(p: { id: string; thumbnail: string | null; images?: readonly string[] }, variationImage?: string | null): string | null {
  const link = httpsOrNull(shownVariationImage(variationImage, p.images)) ?? httpsOrNull(p.images?.[0]);
  if (link) return link;
  const thumb = publicProductThumb(p);
  return thumb?.startsWith(`${PUBLIC_IMAGE_PREFIX}/`) ? thumb : httpsOrNull(thumb);
}

@Injectable()
export class EventWheelGiftService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  /** Món quà khách đã bấm "Nhận quà ngay", còn hạn, còn bán và còn hàng. Không xét cờ hay ngày kết thúc: quà đã trúng dùng được tới hết hạn. */
  async pending(userId: string): Promise<EventGiftLine | null> {
    return (await this.inCart(userId)).gift;
  }

  /** Như `pending`, kèm món quà vẫn của khách nhưng kho đang hết hoặc món đang ngừng bán, để giỏ nói rõ thay vì ẩn quà. */
  async inCart(userId: string): Promise<{ gift: EventGiftLine | null; outOfStock?: { claimId: string; label: string; line: string } }> {
    const claim = await this.prisma.seasonalEventGiftClaim.findFirst({
      where: { userId, status: 'IN_CART', expiresAt: { gt: new Date() } },
      orderBy: { updatedAt: 'desc' },
    });
    if (!claim) return { gift: null };
    const [variation, event, flatFee] = await Promise.all([
      this.prisma.variation.findFirst({
        where: { id: claim.variationId, stock: { gt: 0 }, ...SELLABLE_PANCAKE_VARIATION_WHERE },
        select: {
          name: true,
          imageUrl: true,
          stock: true,
          retailPrice: true,
          salePrice: true,
          product: { select: { id: true, name: true, slug: true, thumbnail: true, images: true } },
        },
      }),
      this.prisma.seasonalEvent.findUnique({
        where: { id: claim.eventId },
        select: { freeshipThresholdVnd: true, themeKey: true },
      }),
      this.config.get<number>('shipping.flat_fee_below_threshold', 19000),
    ]);
    if (!event) return { gift: null };
    if (!variation) return { gift: null, outOfStock: { claimId: claim.id, label: claim.label, line: giftOutOfStockLine(claim.expiresAt) } };
    return {
      gift: {
        claimId: claim.id,
        variationId: claim.variationId,
        label: claim.label,
        productName: variation.product.name,
        productSlug: variation.product.slug,
        variationName: variation.name,
        imageUrl: giftImage(variation.product, variation.imageUrl),
        listPrice: variation.salePrice ?? variation.retailPrice,
        expiresAt: claim.expiresAt,
        freeshipThresholdVnd: event.freeshipThresholdVnd,
        themeKey: event.themeKey,
        stock: variation.stock,
        flatFee,
      },
    };
  }

  /** Ba món nhỏ còn hàng để gợi ý mua thêm cho đủ ngưỡng miễn phí giao. */
  async suggestions(): Promise<
    { variationId: string; name: string; price: number; imageUrl: string | null }[]
  > {
    const rows = await this.prisma.variation.findMany({
      where: {
        ...SELLABLE_PANCAKE_VARIATION_WHERE,
        stock: { gt: 0 },
        retailPrice: { gte: 15_000, lte: 120_000 },
      },
      orderBy: [{ product: { soldApp30d: 'desc' } }, { id: 'asc' }],
      take: 24,
      select: {
        id: true,
        productId: true,
        retailPrice: true,
        salePrice: true,
        imageUrl: true,
        product: { select: { id: true, name: true, thumbnail: true, images: true } },
      },
    });
    const seen = new Set<string>();
    const out: { variationId: string; name: string; price: number; imageUrl: string | null }[] = [];
    for (const v of rows) {
      if (seen.has(v.productId)) continue;
      const price = v.salePrice ?? v.retailPrice;
      if (price <= 1000) continue;
      seen.add(v.productId);
      out.push({
        variationId: v.id,
        name: v.product.name,
        price,
        imageUrl: giftImage(v.product, v.imageUrl),
      });
      if (out.length === 3) break;
    }
    return out;
  }
}

export const GIFT_PHONE_USED =
  'Số điện thoại nhận hàng này đã nhận quà của sự kiện. Bạn chọn địa chỉ có số khác, hoặc bỏ quà khỏi giỏ để đặt đơn.';
const GIFT_PHONE_USED_EDIT = 'Số điện thoại này đã nhận quà của sự kiện. Đơn có quà tặng, bạn chọn số khác nhé.';

const phoneTail = (phone: string) => phone.replace(/\D/g, '').slice(-9);

/** Cùng một số nhận hàng dù viết 0… hay 84…. */
export const sameGiftPhone = (a: string, b: string): boolean => phoneTail(a) === phoneTail(b);

/**
 * Trần quà theo SĐT GIAO HÀNG, trong transaction đặt đơn: một người mở nhiều tài khoản Zalo vẫn chỉ nhận được số quà của một khách về
 * cùng một số. Đếm quà đã theo đơn (kể cả đơn bom hàng); đơn huỷ trước khi gửi trả quà về túi nên không tính. Số so theo 9 chữ số cuối
 * vì sổ địa chỉ có cả 0… lẫn 84…. Khoá theo số để hai tài khoản đặt cùng lúc không cùng lọt.
 */
export async function assertGiftPhoneFree(tx: Prisma.TransactionClient, claimId: string, phone: string, message = GIFT_PHONE_USED): Promise<void> {
  const tail = phoneTail(phone);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`event-wheel:ship-phone:${tail}`}, 0))`;
  const [row] = await tx.$queryRaw<{ used: number; max: number }[]>`
    SELECT e."maxPhysicalGiftsPerUser" AS max,
           (SELECT count(*)::int FROM "seasonal_event_gift_claims" c
              JOIN "orders" o ON o."id" = c."orderId"
             WHERE c."eventId" = mine."eventId" AND c."id" <> mine."id" AND c."status" IN ('REDEEMED', 'CANCELLED')
               AND right(regexp_replace(o."shippingAddress"->>'phone', '[^0-9]', '', 'g'), 9) = ${tail}) AS used
      FROM "seasonal_event_gift_claims" mine
      JOIN "seasonal_events" e ON e."id" = mine."eventId"
     WHERE mine."id" = ${claimId}`;
  if (row && row.used >= row.max) throw eventGiftChangedError(message);
}

/** Khách tự đổi SĐT nhận hàng của đơn kèm quà: kiểm lại trần theo số mới, không thì đặt bằng số khác rồi đổi về là lách được. Gọi trước khi khoá dòng đơn. */
export async function assertGiftOrderPhoneFree(tx: Prisma.TransactionClient, orderId: string, phone: string): Promise<void> {
  const claim = await tx.seasonalEventGiftClaim.findFirst({ where: { orderId, status: 'REDEEMED' }, select: { id: true } });
  if (claim) await assertGiftPhoneFree(tx, claim.id, phone, GIFT_PHONE_USED_EDIT);
}

/**
 * Gắn quà vào đơn vừa tạo, TRONG transaction đặt đơn. Điều kiện nằm trong chính câu UPDATE: hai đơn cùng giành một món quà thì chỉ một
 * câu sửa được dòng, đơn kia ném 409 và rollback cả đơn.
 */
export async function redeemEventGiftInTx(
  tx: Prisma.TransactionClient,
  userId: string,
  claimId: string,
  orderId: string,
): Promise<void> {
  const { count } = await tx.seasonalEventGiftClaim.updateMany({
    where: { id: claimId, userId, status: 'IN_CART', orderId: null, expiresAt: { gt: new Date() } },
    data: { status: 'REDEEMED', orderId },
  });
  if (count !== 1) throw eventGiftChangedError();
}

const BEFORE_HANDOVER: readonly OrderStatus[] = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED'];

/**
 * Trong transaction huỷ/trả đơn. `order` là ảnh chụp TRƯỚC lần lật trạng thái: huỷ khi hàng chưa rời kho thì quà về túi (còn hạn) hoặc hết
 * hạn; huỷ sau khi đã gửi hay hàng hoàn về người gửi (bom hàng) thì quà mất; trả hàng sau khi đã giao thì giữ REDEEMED.
 */
export async function releaseEventGiftClaims(
  tx: Prisma.TransactionClient,
  order: { id: string } & HandoverFacts,
  opts: { returnedToSender?: boolean } = {},
): Promise<void> {
  if (order.status === 'DELIVERED') return;
  const where = { orderId: order.id, status: 'REDEEMED' as const };
  // Mã vận đơn một mình chưa phải bàn giao: Pancake cho huỷ đơn kho đã đặt hãng mà hàng chưa đi.
  const handedOver =
    opts.returnedToSender || cancelHandover(order, { pancakeReportedCancel: true }) !== null;
  if (!(BEFORE_HANDOVER as readonly string[]).includes(order.status) || handedOver) {
    await tx.seasonalEventGiftClaim.updateMany({ where, data: { status: 'CANCELLED' } });
    return;
  }
  const now = new Date();
  await tx.seasonalEventGiftClaim.updateMany({
    where: { ...where, expiresAt: { gt: now } },
    data: { status: 'AVAILABLE', orderId: null },
  });
  // Hàng chưa rời kho mà quà đã hết hạn: quà không tới tay khách, trả lại suất cho khách sau.
  const lapsed = await tx.seasonalEventGiftClaim.findMany({
    where: { ...where, expiresAt: { lte: now } },
    select: { id: true, prizeId: true },
  });
  for (const claim of lapsed) {
    const { count } = await tx.seasonalEventGiftClaim.updateMany({
      where: { id: claim.id, status: 'REDEEMED' },
      data: { status: 'EXPIRED' },
    });
    if (count === 1) await refundPrizeSlot(tx, claim.prizeId);
  }
}

async function refundPrizeSlot(tx: Prisma.TransactionClient, prizeId: string): Promise<void> {
  await tx.$executeRaw`UPDATE "seasonal_event_prizes" SET "claimedCount" = GREATEST("claimedCount" - 1, 0) WHERE "id" = ${prizeId}`;
}

/**
 * Quà trong túi hoặc đã bỏ vào giỏ quá hạn mà khách chưa đặt (đặt đơn luôn đòi còn hạn): đổi sang EXPIRED và trả suất (quà chưa rời kho nên không mất gì). Gọi trong transaction
 * quay, trước khi giữ suất, để quà hết hạn không chiếm chỗ của khách sau.
 */
export async function expireLapsedGiftClaims(tx: Prisma.TransactionClient, eventId: string): Promise<void> {
  const lapsed = await tx.seasonalEventGiftClaim.findMany({
    where: { eventId, status: { in: ['AVAILABLE', 'IN_CART'] }, expiresAt: { lte: new Date() } },
    select: { id: true, prizeId: true },
    orderBy: { id: 'asc' },
  });
  for (const claim of lapsed) {
    const { count } = await tx.seasonalEventGiftClaim.updateMany({
      where: { id: claim.id, status: { in: ['AVAILABLE', 'IN_CART'] } },
      data: { status: 'EXPIRED' },
    });
    if (count === 1) await refundPrizeSlot(tx, claim.prizeId);
  }
}
