import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import {
  CART_SHARE_ENABLED_KEY,
  CART_SHARE_KEEP_DAYS,
  CART_SHARE_MAX_QTY,
  cartShareAvailable,
  type CartShareAddedDTO,
  type CartShareCreatedDTO,
  type CartShareDTO,
  type CartShareLineDTO,
  type CartShareLineInput,
} from '@tubutree/shared-types';
import { hashIp } from '../../common/ip-hash';
import { publicProductThumb } from '../../common/public-image';
import type { Env } from '../../config/env.validation';
import { PrismaService } from '../../prisma/prisma.service';
import { CartService } from '../cart/cart.service';
import { isSellableVariation } from '../cart/sellable';
import { merchantStoreUnavailableReason } from '../checkout/checkout-split';
import { isPartnerStore } from '../merchant/partner-store';
import { MissLimiter } from '../short-links/short-link-miss-limiter';
import { generateShortCode, normalizeShortCode } from '../short-links/short-link.codec';
import { SystemConfigService } from '../system-config/system-config.service';

/** Số link mới mỗi ngày giờ Việt Nam. IP rộng hơn máy vì nhiều thuê bao di động chung một IP; deviceId do máy khách tự khai nên IP là lớp chặn thật. */
export const CART_SHARE_DEVICE_DAILY_CAP = 20;
export const CART_SHARE_IP_DAILY_CAP = 100;
/**
 * Lượt mở mã sai mỗi phút mỗi IP. Rộng hơn link ngắn vì link hết hạn đã dọn cũng thành mã sai, mà cả nhóm Zalo có thể mở dồn sau chung IP nhà mạng;
 * mã 10 ký tự nên mức này vẫn không dò được.
 */
export const CART_SHARE_MISS_CAP = 200;
export const CART_SHARE_LIMIT = 'CART_SHARE_LIMIT';
const LIMIT_MESSAGE = 'Hôm nay bạn đã tạo nhiều link giỏ hàng. Bạn thử lại vào ngày mai nhé.';
const GONE_MESSAGE = 'Link giỏ hàng này đã hết hạn hoặc không đúng.';

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;

export interface CartShareMeta {
  deviceId: string;
  /** IP đã gom như throttle (IPv4, IPv6 theo /64). */
  ip: string;
}

/** Ngày giờ Việt Nam dạng `Date` nửa đêm UTC, khớp cột DATE. */
const vnDay = (now: Date): Date => new Date(Math.floor((now.getTime() + VN_OFFSET_MS) / DAY_MS) * DAY_MS);

const LINE_SELECT = {
  id: true,
  name: true,
  isActive: true,
  retailPrice: true,
  salePrice: true,
  stock: true,
  product: {
    select: {
      id: true,
      slug: true,
      name: true,
      thumbnail: true,
      isActive: true,
      approvalStatus: true,
      fulfilment: true,
      storefront: { select: { type: true, isPartner: true, ordersPausedAt: true, owner: { select: { role: true, isBlocked: true } } } },
    },
  },
} satisfies Prisma.VariationSelect;
type LineVariation = Prisma.VariationGetPayload<{ select: typeof LINE_SELECT }>;

/** Cùng điều kiện với lúc thêm vào giỏ (`CartService.assertSellable`): đang bán, đã duyệt, gian hàng đối tác đang nhận đơn. */
function buyable(v: LineVariation): boolean {
  if (!isSellableVariation(v)) return false;
  const store = v.product.fulfilment === 'MERCHANT' ? v.product.storefront : null;
  return !(store && isPartnerStore(store) && merchantStoreUnavailableReason(store));
}

function toLine(v: LineVariation, quantity: number): CartShareLineDTO {
  const ok = buyable(v);
  const available = ok ? cartShareAvailable(v.stock, quantity) : 0;
  return {
    variationId: v.id,
    slug: v.product.slug,
    productName: v.product.name,
    variationName: v.name,
    thumbnail: publicProductThumb(v.product),
    quantity,
    available,
    price: v.salePrice ?? v.retailPrice,
    listPrice: v.retailPrice,
    status: !ok ? 'UNAVAILABLE' : available === 0 ? 'OUT_OF_STOCK' : available < quantity ? 'LOW' : 'OK',
  };
}

/**
 * Link "Gửi giỏ này" (cờ cart.share_enabled). Chỉ lưu mã phân loại và số lượng: không lưu ai gửi, không lưu giá, mã giảm hay địa chỉ, nên không có
 * gì để lộ ở trang người nhận. Tên, giá, tồn luôn đọc lại lúc mở.
 */
@Injectable()
export class CartShareService {
  private readonly misses = new MissLimiter(CART_SHARE_MISS_CAP);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly env: ConfigService<Env, true>,
    private readonly cart: CartService,
  ) {}

  private async enabled(): Promise<boolean> {
    return (await this.config.get<unknown>(CART_SHARE_ENABLED_KEY, false)) === true;
  }

  /** Cùng máy gửi lại cùng giỏ trong ngày thì nhận lại link cũ và không tốn lượt. */
  async create(meta: CartShareMeta, input: readonly CartShareLineInput[], now = new Date()): Promise<CartShareCreatedDTO> {
    if (!(await this.enabled())) throw new NotFoundException();
    const merged = new Map<string, number>();
    for (const l of input) merged.set(l.variationId, Math.min(CART_SHARE_MAX_QTY, (merged.get(l.variationId) ?? 0) + l.quantity));
    const found = await this.prisma.variation.findMany({ where: { id: { in: [...merged.keys()] } }, select: LINE_SELECT });
    const ok = new Set(found.filter(buyable).map((v) => v.id));
    const items = [...merged].filter(([id]) => ok.has(id)).map(([variationId, quantity]) => ({ variationId, quantity }));
    if (items.length === 0) throw new BadRequestException('Các món trong giỏ đã ngừng bán nên chưa gửi được.');

    const secret = this.env.get('JWT_ACCESS_SECRET', { infer: true });
    const day = vnDay(now);
    const content = items.map((i) => `${i.variationId}:${i.quantity}`).sort().join(',');
    const dedupeKey = hashIp(`${meta.deviceId}|${day.toISOString()}|${content}`, secret, 'cart-share-dedupe');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cart-share:${dedupeKey}`}))`;
      const had = await tx.cartShare.findUnique({ where: { dedupeKey }, select: { code: true, expiresAt: true } });
      if (had) return { code: had.code, expiresAt: had.expiresAt.toISOString() };
      await this.spend(tx, meta, secret, day);
      const expiresAt = new Date(now.getTime() + CART_SHARE_KEEP_DAYS * DAY_MS);
      const { code } = await tx.cartShare.create({ data: { code: generateShortCode(false), items, dedupeKey, createdAt: now, expiresAt }, select: { code: true } });
      return { code, expiresAt: expiresAt.toISOString() };
    });
  }

  /** Cộng một lượt cho IP và máy; chạm trần nào thì cả giao dịch huỷ. Luôn IP trước, máy sau để hai giao dịch không khoá chéo. */
  private async spend(tx: Prisma.TransactionClient, meta: CartShareMeta, secret: string, day: Date): Promise<void> {
    const keys = [
      { key: `ip:${hashIp(meta.ip, secret, 'cart-share-ip')}`, cap: CART_SHARE_IP_DAILY_CAP },
      { key: `dev:${hashIp(meta.deviceId, secret, 'cart-share-device')}`, cap: CART_SHARE_DEVICE_DAILY_CAP },
    ];
    for (const { key, cap } of keys) {
      const n = await tx.$executeRaw`
        INSERT INTO "cart_share_counters" ("key", "dayKey", "count") VALUES (${key}, ${day}::date, 1)
        ON CONFLICT ("key", "dayKey") DO UPDATE SET "count" = "cart_share_counters"."count" + 1
         WHERE "cart_share_counters"."count" < ${cap}`;
      if (n === 0) throw new ForbiddenException({ statusCode: 403, error: 'Forbidden', code: CART_SHARE_LIMIT, message: LIMIT_MESSAGE });
    }
  }

  /** null khi cờ tắt, mã sai, hết hạn: một kết quả chung để không lộ mã nào từng có. Mã sai bị đếm theo `clientKey`. */
  async view(rawCode: string, clientKey: string, now = new Date()): Promise<CartShareDTO | null> {
    if (!(await this.enabled())) return null;
    if (this.misses.isBlocked(clientKey)) throw new HttpException('Thử lại sau', HttpStatus.TOO_MANY_REQUESTS);
    const code = normalizeShortCode(rawCode);
    const row = code ? await this.prisma.cartShare.findUnique({ where: { code } }) : null;
    if (!row) {
      this.misses.recordMiss(clientKey);
      return null;
    }
    // Không đếm là dò mã: cả nhóm Zalo cùng mở một link cũ sau chung IP nhà mạng thì link còn hạn của họ vẫn phải mở được.
    if (row.expiresAt <= now) return null;
    const lines = row.items as unknown as CartShareLineInput[];
    const found = await this.prisma.variation.findMany({ where: { id: { in: lines.map((l) => l.variationId) } }, select: LINE_SELECT });
    const byId = new Map(found.map((v) => [v.id, v]));
    return {
      code: row.code,
      expiresAt: row.expiresAt.toISOString(),
      items: lines.flatMap((l) => {
        const v = byId.get(l.variationId);
        return v ? [toLine(v, l.quantity)] : [];
      }),
    };
  }

  async addToCart(userId: string, rawCode: string, clientKey: string): Promise<CartShareAddedDTO> {
    const share = await this.view(rawCode, clientKey);
    if (!share) throw new NotFoundException(GONE_MESSAGE);
    const inCart = await this.cart.fillItems(
      userId,
      share.items.filter((i) => i.available > 0).map((i) => ({ variationId: i.variationId, quantity: i.available })),
      'cart_share',
    );
    return { inCart, skipped: share.items.length - inCart };
  }

  /** Chạy cả khi cờ tắt: hạn 14 ngày là lời hứa với khách. */
  async purgeExpired(now = new Date()): Promise<number> {
    const { count } = await this.prisma.cartShare.deleteMany({ where: { expiresAt: { lte: now } } });
    await this.prisma.cartShareCounter.deleteMany({ where: { dayKey: { lt: new Date(vnDay(now).getTime() - DAY_MS) } } });
    return count;
  }
}
