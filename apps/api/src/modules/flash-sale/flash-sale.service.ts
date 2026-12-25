import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { channelAnd } from '../catalog/miniapp-restricted';
import { channelCacheKey } from '../../common/client-channel';
import { Prisma } from '@prisma/client';
import { variationPriceAnomalies } from '@tubutree/shared-types';
import {
  FLASH_SALE_ABOVE_LIST_PRICE_MESSAGE,
  FLASH_SALE_INACTIVE_MESSAGE,
  FLASH_SALE_LOW_PRICE_MESSAGE,
  FLASH_SALE_REJECTED_MESSAGE,
  flashAddBlock,
} from './flash-sale-messages';
import { randomUUID } from 'node:crypto';
import { FLASH_IP_KEY_PREFIX, FLASH_IP_LIMIT_FACTOR, FLASH_PHONE_KEY_PREFIX, flashKeyLimit, isLegacyFlashKey } from './flash-buyer-keys';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LifecycleService } from '../lifecycle/lifecycle.service';
import { CRON_TZ } from '../../common/cron-tz';
import { safeErrorText } from '../../common/prisma-log-safe';
import { isSellableVariation, SELLABLE_VARIATION_WHERE } from '../cart/sellable';
import { FLASH_STARTING_GROUP_ENABLED_KEY, flashStartingData } from './flash-starting-group';
import { assertStaffDailyBudget, loadStaffCouponCaps, type CouponActor } from '../admin/coupon-input-rules';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { productThumbs } from '../catalog/card-select';
import { ACTIVE_FLASH_ORDER_BY, activeFlashWhere, flashStockLeft, publicFlashQuota } from './flash-active';
import { notifyAdmins } from '../../common/notify-admins';
import { FLASH_MAX_DISCOUNT_DEFAULT, FLASH_MAX_DISCOUNT_KEY, flashHiddenReason, readFlashBounds, type FlashBounds } from './flash-hidden';
import { markCardPricesChanged } from '../catalog/card-price-signal';
import {
  FLASH_ALREADY_STARTED_MSG,
  FLASH_ITEM_NOT_FOUND_MSG,
  FLASH_LIMIT,
  FLASH_OVER_LIMIT_MSG,
  FLASH_SLOT_NOT_FOUND_MSG,
  FLASH_SOLD_OUT_MSG,
  flashOverLimitMessage,
} from './flash-sale-notice';
import {
  DEFAULT_SLOT_CLOCKS,
  FLASH_SLOTS_KEY,
  FLASH_SLOT_MINUTES,
  SLOT_ITEM_ORDER_BY,
  parseSlotClocks,
  slotStartsFor,
  slotStatus,
  vnClock,
  vnHorizonEnd,
  type FlashSlotStatus,
} from './flash-slots';

// Câu khách đọc nằm ở flash-sale-notice.ts; xuất lại để mọi chỗ import từ service còn chạy.
export { FLASH_SOLD_OUT_MSG, FLASH_OVER_LIMIT_MSG, FLASH_LIMIT, flashOverLimitMessage, FLASH_ALREADY_STARTED_MSG };
export const FLASH_START_LOCKED_MSG = 'Đợt flash sale đã bắt đầu, không đổi được giờ bắt đầu. Chỉ sửa được tên, giờ kết thúc hoặc tắt đợt.';
export const FLASH_ITEM_CLASH_MSG = 'Sản phẩm đã có trong đợt flash khác.';
export const FLASH_ADMIN_SALE_MSG = 'Đợt flash sale do quản trị viên hoặc hệ thống tạo — nhân viên không sửa được, nhờ quản trị viên.';
const REMOVE_SOLD_ITEM_MSG = 'Không thể xoá sản phẩm đã phát sinh đơn giờ vàng. Hãy tắt đợt flash thay vì xoá.';

export interface FlashSlotDTO {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  status: FlashSlotStatus;
  itemCount: number;
}

export interface FlashSlotItemDTO {
  itemId: string;
  variationId: string;
  variationName: string | null;
  productId: string;
  productSlug: string;
  productName: string;
  thumbnail: string | null;
  categoryIds: string[];
  flashPrice: number;
  retailPrice: number;
  salePrice: number | null;
  soldCount: number;
  quota: number;
  /** Tồn thật 1..LOW_STOCK_NOTICE khi chính tồn là giới hạn (`flashStockLeft`); còn lại không gửi. */
  stockLeft?: number;
  soldOut: boolean;
  perUserLimit: number;
}

// Nhắc "đã bắt đầu": mỗi trang 500, lặp trang trong một lượt cron tới khi hết người hoặc hết ngân sách thời gian. Ngân sách chỉ để
// một lượt không kéo dài mãi (kiểm sau mỗi trang, không khoá); lượt chồng lên vẫn an toàn nhờ claim `updateMany where notifiedAt: null`
// và CronLeader chỉ cho một instance chạy.
/** Trần số món trả về của /flash-sales/upcoming (và khối trong /home): 2 ngày × ~6 khung × vài chục món vẫn nằm gọn, trước đây không có trần. */
const UPCOMING_MAX_ITEMS = 200;
/**
 * Trần an toàn số suất bị ẩn xử lý mỗi lượt quét. Suất đã báo bị bỏ qua ở bước chống trùng nhưng vẫn tính vào trần, nên trần phải
 * lớn hơn nhiều số suất bị ẩn cùng lúc có thể có (vài chục) để suất mới không bị bỏ đói.
 */
const HIDDEN_ALERT_MAX_PER_RUN = 200;
/** Chặn số trang đọc khi nhiều món hết giảm liên tiếp: 10 × 200 = 2000 dòng đã vượt xa dữ liệu thật. */
const UPCOMING_MAX_PAGES = 10;
const STARTED_REMINDER_PAGE = 500;
const STARTED_REMINDER_MAX_PAGES = 200;
const STARTED_REMINDER_BUDGET_MS = 50_000;
/** Quota giảm theo từng đơn và khung bắt đầu/kết thúc đúng mốc: cache RAM chỉ đủ gom request đồng thời (cùng TTL với khối Giờ vàng của /home). */
const SLOT_CACHE_TTL_MS = 3_000;
const SLOT_CACHE_MAX_KEYS = 50;

interface SlotCacheEntry {
  expiresAt: number;
  data: unknown;
}

export interface FlashQuotaLine {
  flashSaleItemId: string;
  quantity: number;
}

/** Kết quả trừ suất của một dòng: SOLD_OUT = hết suất hoặc hết giờ, OVER_LIMIT = vượt giới hạn mua của khách. */
export type FlashQuotaOutcome = 'OK' | 'SOLD_OUT' | 'OVER_LIMIT';

/** Lỗi hạ tầng khi trừ suất (DB, tranh khoá), kèm vị trí trong `lines` của dòng đang xử lý. */
export class FlashQuotaLineError extends Error {
  constructor(
    readonly lineIndex: number,
    readonly original: unknown,
  ) {
    super(safeErrorText(original));
    this.name = 'FlashQuotaLineError';
  }
}

export { FLASH_MAX_DISCOUNT_KEY, FLASH_MAX_DISCOUNT_DEFAULT };
export const FLASH_MAX_DURATION_KEY = 'flashsale.max_duration_days';
export const FLASH_MAX_DURATION_DEFAULT_DAYS = 31;

export interface EffectivePrice {
  flashPrice: number;
  itemId: string;
  endAt: Date;
  soldCount: number;
  quota: number;
  /** Chỉ có khi tra theo khách: số suất giờ vàng khách còn mua được = min(quotaLeft, perUserLeft). */
  allowance?: number;
  quotaLeft?: number;
  perUserLeft?: number;
  /** Người mua là người tạo đợt (không phải ADMIN): allowance = 0 và giá thường, giữ dòng này để giỏ nói lý do thay vì lặng lẽ bỏ giá. */
  ownSale?: boolean;
}

/**
 * Khung giờ đợt flash: đọc được, bắt đầu trước kết thúc, không dài quá `maxDays` ngày và (khi đặt endAt mới) chưa kết
 * thúc.
 */
function assertSaleWindow(startAt: Date, endAt: Date, maxDays: number, checkEndInFuture = true): void {
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
    throw new BadRequestException('Thời gian bắt đầu/kết thúc không hợp lệ.');
  }
  if (!(startAt < endAt)) throw new BadRequestException('Thời gian bắt đầu phải trước thời gian kết thúc.');
  if (endAt.getTime() - startAt.getTime() > maxDays * 86_400_000) {
    throw new BadRequestException(
      `Đợt flash sale dài tối đa ${maxDays} ngày — kiểm tra lại năm/tháng của thời gian kết thúc. ` +
        `Cần đợt dài hơn thì nâng "${FLASH_MAX_DURATION_KEY}" ở trang Cấu hình.`,
    );
  }
  if (checkEndInFuture && endAt.getTime() <= Date.now()) throw new BadRequestException('Thời gian kết thúc phải ở tương lai.');
}

const vnd = (n: number) => `${Math.round(n).toLocaleString('vi-VN')}đ`;

const FLASH_ADMIN_PAGE_DEFAULT = 20;
const FLASH_ADMIN_PAGE_MAX = 50;
/** Con trỏ do chính API sinh (`ISO|id`); chỉ nhận đúng dạng đó để không đẩy năm ≥ 10000 hay NUL xuống Prisma/Postgres (500). */
export const FLASH_ADMIN_CURSOR_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\|[A-Za-z0-9_-]{1,64}$/;
const ADMIN_ITEM_SELECT = {
  id: true,
  variationId: true,
  flashPrice: true,
  quota: true,
  soldCount: true,
  perUserLimit: true,
  sortOrder: true,
  variation: { select: { retailPrice: true, salePrice: true } },
} as const;

export { FLASH_SALE_ABOVE_LIST_PRICE_MESSAGE, FLASH_SALE_INACTIVE_MESSAGE, FLASH_SALE_LOW_PRICE_MESSAGE, FLASH_SALE_REJECTED_MESSAGE };

/** Phân loại không còn bán được (tắt, sản phẩm ẩn/chưa duyệt, giá bất thường) hoặc của đối tác: không đưa vào Giờ vàng (ghi cả đợt từ xem trước hàng loạt). */
export const FLASH_SALE_NOT_SOLD_MESSAGE = 'Phân loại không còn bán (đã tắt, sản phẩm bị ẩn, chưa duyệt hoặc của đối tác)';

// Thêm tay (`addItem`) chỉ dùng `flashAddBlock`: chặn giá bất thường, phân loại TẮT và sản phẩm bị TỪ CHỐI duyệt. Sản phẩm ẩn/chưa duyệt và hàng đối tác không bị chặn
// (admin chuẩn bị Giờ vàng trước ngày mở bán, docs/2026-10-14-merchant-fulfilment-design.md:153-175); danh sách và giỏ vẫn lọc SELLABLE_VARIATION_WHERE nên khách không thấy tới khi sản phẩm mở.
/** Điều kiện của ghi cả đợt (`createSaleWithItems`, hàng đối tác không vào Giờ vàng hàng loạt). Thêm tay (`addItem`) dùng `flashAddBlock`. */
export function isFlashSellable(v: Parameters<typeof isSellableVariation>[0] & { product: { storefrontId: string | null; fulfilment: string } }): boolean {
  return isSellableVariation(v) && v.product.storefrontId === null && v.product.fulfilment === 'TUBU';
}

@Injectable()
export class FlashSaleService {
  private readonly logger = new Logger(FlashSaleService.name);
  // Per-instance như cache của HomeService: chạy từ 2 replica trở lên thì chuyển sang Redis.
  private readonly slotCache = new Map<string, SlotCacheEntry>();
  private readonly slotInflight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
    private readonly lifecycle: LifecycleService,
  ) {}

  /**
   * Trả giá flash hiệu lực cho các variation ĐANG có FlashSale active + còn quota.
   * Chỉ chứa variation có flash; caller tự fallback salePrice ?? retailPrice cho phần còn lại.
   * Lưu ý: Prisma không so 2 cột trong where (soldCount<quota) → lọc bằng JS sau khi lấy item active.
   */
  async resolveEffective(
    variationIds: string[],
    now: Date = new Date(),
    userId?: string,
    /** Khoá giới hạn phụ của người mua chưa xác thực (flash-buyer-keys.ts): số đã mua là số lớn nhất giữa tài khoản và từng khoá. */
    limitKeys: readonly string[] = [],
  ): Promise<Map<string, EffectivePrice>> {
    const map = new Map<string, EffectivePrice>();
    if (variationIds.length === 0) return map;
    // Một câu JOIN (không tra đợt flash bằng câu thứ hai): giỏ và báo giá gọi hàm này mỗi lần xem giá.
    // Lượt đã mua của khách nối luôn vào câu này (unique theo item + khách nên mỗi item tối đa một dòng).
    // Khoá phụ quy về cùng thang với dòng của tài khoản: khoá IP trần gấp FLASH_IP_LIMIT_FACTOR lần nên trừ phần nới thêm trước khi so.
    // Khoá còn lại là của SĐT nhận hàng: khoá HMAC và bí danh sha256 cũ (chỉ đọc) của cùng một số được CỘNG, vì lượt mua trước và sau
    // khi đổi sang HMAC nằm ở hai dòng khác nhau.
    const keyBought =
      userId && limitKeys.length > 0
        ? Prisma.sql`, (SELECT GREATEST(
                 MAX(CASE WHEN k."userId" LIKE ${`${FLASH_IP_KEY_PREFIX}%`} THEN k."quantity" - ${FLASH_IP_LIMIT_FACTOR - 1} * i."perUserLimit" END),
                 SUM(CASE WHEN k."userId" NOT LIKE ${`${FLASH_IP_KEY_PREFIX}%`} THEN k."quantity" END))
             FROM flash_sale_purchases k
             WHERE k."flashSaleItemId" = i."id" AND k."userId" IN (${Prisma.join([...limitKeys])}))`
        : Prisma.empty;
    const boughtCol = userId ? Prisma.sql`GREATEST(COALESCE(p."quantity", 0)${keyBought}, 0)::int` : Prisma.sql`0`;
    const boughtJoin = userId
      ? Prisma.sql`LEFT JOIN flash_sale_purchases p ON p."flashSaleItemId" = i."id" AND p."userId" = ${userId}`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      { id: string; variationId: string; flashPrice: number; quota: number; soldCount: number; perUserLimit: number; endAt: Date; createdBy: string; bought: number; retailPrice: number; salePrice: number | null }[]
    >(Prisma.sql`
      SELECT i."id", i."variationId", i."flashPrice", i."quota", i."soldCount", i."perUserLimit", s."endAt", s."createdBy",
        v."retailPrice", v."salePrice",
        ${boughtCol} AS "bought"
      FROM flash_sale_items i
      JOIN flash_sales s ON s."id" = i."flashSaleId"
      JOIN variations v ON v."id" = i."variationId"
      ${boughtJoin}
      WHERE i."variationId" IN (${Prisma.join(variationIds)})
        AND v."isActive" = true
        AND s."isActive" = true AND s."startAt" <= ${now} AND s."endAt" > ${now}`);
    // Suất ngoài khung giảm cấu hình hoặc không còn rẻ hơn giá đang bán coi như không chạy: giỏ, đơn và đơn CTV tính giá thường, không trừ suất (W418c).
    const bounds = await this.discountBounds();
    const items = rows
      .filter((it) => flashHiddenReason({ flashPrice: it.flashPrice, variation: { retailPrice: it.retailPrice, salePrice: it.salePrice } }, bounds) === null)
      .map(({ endAt, createdBy, retailPrice: _r, salePrice: _s, ...it }) => ({ ...it, flashSale: { endAt, createdBy } }));
    // Người tạo đợt không mua giá flash của đợt mình (cùng luật mã giảm giá, isOwnStaffCoupon): nhân viên tự đặt giá rồi tự mua.
    // ADMIN được miễn như với mã giảm giá; chỉ tra vai trò khi người mua thật sự là người tạo một đợt đang xét.
    let ownSalesBlocked = false;
    if (userId && items.some((it) => it.flashSale.createdBy === userId)) {
      ownSalesBlocked = (await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } }))?.role !== 'ADMIN';
    }
    const isOwn = (it: (typeof items)[number]) => ownSalesBlocked && it.flashSale.createdBy === userId;
    const open = items.filter((it) => it.soldCount < it.quota && !isOwn(it));
    // Cùng hai giới hạn consumeQuotas kiểm lúc đặt đơn: giỏ/báo giá tính trước để khách không bị chặn ở bước cuối
    // với một giá giỏ không bao giờ đặt được (ENGAGE-4).
    for (const it of open) {
      const entry: EffectivePrice = {
        flashPrice: it.flashPrice,
        itemId: it.id,
        endAt: it.flashSale.endAt,
        soldCount: it.soldCount,
        quota: it.quota,
      };
      if (userId) {
        entry.quotaLeft = it.quota - it.soldCount;
        entry.perUserLeft = Math.max(0, it.perUserLimit - it.bought);
        entry.allowance = Math.min(entry.quotaLeft, entry.perUserLeft);
      }
      map.set(it.variationId, entry);
    }
    for (const it of items) {
      if (it.soldCount >= it.quota || !isOwn(it)) continue;
      map.set(it.variationId, {
        flashPrice: it.flashPrice,
        itemId: it.id,
        endAt: it.flashSale.endAt,
        soldCount: it.soldCount,
        quota: it.quota,
        quotaLeft: it.quota - it.soldCount,
        perUserLeft: 0,
        allowance: 0,
        ownSale: true,
      });
    }
    return map;
  }

  /**
   * Danh sách item flash đang active còn quota — cho FE trang chủ. `limit` chỉ cắt SAU khi đã loại món hết suất; khối gộp /home
   * không truyền nó vì cache này còn nuôi giá Giờ vàng trên mọi thẻ sản phẩm.
   */
  async listActive(now: Date = new Date(), limit?: number) {
    const items = await this.prisma.flashSaleItem.findMany({
      where: channelAnd<Prisma.FlashSaleItemWhereInput>(activeFlashWhere(now), (p) => ({ variation: { product: p } })),
      include: {
        flashSale: { select: { endAt: true, startAt: true, title: true } },
        variation: {
          include: { product: { select: { slug: true, name: true, thumbnail: true } } },
        },
      },
      orderBy: ACTIVE_FLASH_ORDER_BY,
    });
    const bounds = await this.discountBounds();
    const live = items.filter((it) => it.soldCount < publicFlashQuota(it) && flashHiddenReason(it, bounds) === null);
    // `limit` cắt sau khi lọc nên chỉ đếm phân loại cho các món thật sự trả ra, không cho cả đợt.
    const shown = limit === undefined ? live : live.slice(0, limit);
    const multi = await this.multiVariationProducts(shown.map((it) => it.variation.productId));
    const thumbs = await this.thumbsOf(shown);
    const rows = shown
      .map((it) => ({
        itemId: it.id,
        saleId: it.flashSaleId,
        title: it.flashSale.title,
        startAt: it.flashSale.startAt,
        variationId: it.variationId,
        // Chỉ có khi sản phẩm bán nhiều phân loại: dải Giờ vàng ghi rõ suất giảm là của phân loại nào.
        variationName: multi.has(it.variation.productId) ? it.variation.name : null,
        productSlug: it.variation.product.slug,
        productName: it.variation.product.name,
        thumbnail: thumbs.get(it.variation.productId) ?? null,
        flashPrice: it.flashPrice,
        retailPrice: it.variation.retailPrice,
        salePrice: it.variation.salePrice,
        soldCount: it.soldCount,
        quota: publicFlashQuota(it),
        stockLeft: flashStockLeft(it),
        perUserLimit: it.perUserLimit,
        endAt: it.flashSale.endAt,
        // App đếm ngược theo giờ máy chủ chứ không theo đồng hồ điện thoại (điện thoại khách hay lệch vài phút).
        serverNow: now.toISOString(),
      }));
    return rows;
  }

  private thumbsOf(items: readonly { variation: { productId: string; product: { thumbnail: string | null } } }[]): Promise<Map<string, string | null>> {
    return productThumbs(
      this.prisma,
      items.map((it) => ({ id: it.variation.productId, thumbnail: it.variation.product.thumbnail })),
      (err) => this.logger.warn(`Đọc ảnh dự phòng của món Giờ vàng lỗi: ${safeErrorText(err)}`),
    );
  }

  /**
   * Id sản phẩm (trong `productIds`) có hơn một phân loại đang bật: chỉ các sản phẩm đó mới ghi tên phân loại trên dải Giờ vàng.
   * Một câu đếm theo đúng các id của trang (index productId); `_count` lồng trong include thì Prisma gom cả bảng phân loại rồi mới nối.
   */
  private async multiVariationProducts(productIds: readonly string[]): Promise<Set<string>> {
    const ids = [...new Set(productIds)];
    if (ids.length === 0) return new Set();
    const counts = await this.prisma.variation.groupBy({
      by: ['productId'],
      where: { productId: { in: ids }, isActive: true },
      _count: { _all: true },
    });
    return new Set(counts.filter((c) => c._count._all > 1).map((c) => c.productId));
  }

  /**
   * Cache RAM theo khoá, gom request đồng thời, kẹp tối đa SLOT_CACHE_MAX_KEYS khoá (khoá theo id từ URL nên không để khách làm đầy bộ nhớ).
   * `build` trả null cho "không có" để 404 cũng được nhớ trong TTL; lỗi thì không nhớ.
   */
  private async cachedSlot<T>(key: string, nowMs: number, build: () => Promise<T>): Promise<T> {
    const hit = this.slotCache.get(key);
    if (hit && hit.expiresAt > nowMs) return hit.data as T;
    let inflight = this.slotInflight.get(key) as Promise<T> | undefined;
    if (!inflight) {
      inflight = build().finally(() => this.slotInflight.delete(key));
      this.slotInflight.set(key, inflight);
    }
    const data = await inflight;
    this.slotCache.delete(key);
    this.slotCache.set(key, { expiresAt: nowMs + SLOT_CACHE_TTL_MS, data });
    while (this.slotCache.size > SLOT_CACHE_MAX_KEYS) this.slotCache.delete(this.slotCache.keys().next().value as string);
    return data;
  }

  private slotDTO(
    sale: { id: string; title: string; startAt: Date; endAt: Date },
    now: Date,
    itemCount: number,
  ): FlashSlotDTO {
    const status = slotStatus(sale, now);
    return {
      id: sale.id,
      title: sale.title,
      startAt: sale.startAt.toISOString(),
      endAt: sale.endAt.toISOString(),
      status,
      itemCount: status === 'ENDED' ? 0 : itemCount,
    };
  }

  /**
   * Các khung Giờ vàng cho trang /flash-sale: mọi đợt đang bật, chưa kết thúc, bắt đầu trước 00:00 giờ VN của ngày kia, có ít nhất một món
   * bán được. Khung là chính `FlashSale` (đợt nhập tay giờ lạ vẫn lên trang), không lọc theo `flashsale.slots`. Trạng thái tính lại theo
   * giờ của lần gọi, không theo bản cache, để khung vừa hết giờ biến mất ngay.
   */
  async listSlots(now: Date = new Date()): Promise<{ serverNow: string; slots: FlashSlotDTO[] }> {
    const sales = await this.cachedSlot(`${channelCacheKey()}:slots`, now.getTime(), async () => {
      const bounds = await this.discountBounds();
      const rows = await this.prisma.flashSale.findMany({
        where: { isActive: true, endAt: { gt: now }, startAt: { lt: vnHorizonEnd(now) } },
        orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
        include: {
          items: {
            where: channelAnd({ variation: SELLABLE_VARIATION_WHERE }, (p) => ({ variation: { product: p } })),
            select: { flashPrice: true, variation: { select: { salePrice: true, retailPrice: true } } },
          },
        },
      });
      return rows.map((r) => ({ id: r.id, title: r.title, startAt: r.startAt, endAt: r.endAt, itemCount: r.items.filter((it) => flashHiddenReason(it, bounds) === null).length }));
    });
    const slots = sales
      .map((s) => this.slotDTO(s, now, s.itemCount))
      .filter((s) => s.status !== 'ENDED' && s.itemCount > 0);
    return { serverNow: now.toISOString(), slots };
  }

  /**
   * Món của một khung. Món hết suất hoặc hết hàng thật vẫn trả với `soldOut: true` (trang làm mờ và đẩy xuống cuối); món không còn rẻ hơn
   * giá đang bán bị loại như `listActive`. Khung đã kết thúc vẫn 200 với `items: []` (mở từ thông báo cũ); id lạ hoặc đợt tắt thì 404.
   */
  async listSlotItems(slotId: string, now: Date = new Date()): Promise<{ serverNow: string; slot: FlashSlotDTO; items: FlashSlotItemDTO[] }> {
    const built = await this.cachedSlot(`${channelCacheKey()}:slot:${slotId}`, now.getTime(), async () => {
      const sale = await this.prisma.flashSale.findFirst({
        where: { id: slotId, isActive: true },
        include: {
          items: {
            where: channelAnd({ variation: SELLABLE_VARIATION_WHERE }, (p) => ({ variation: { product: p } })),
            orderBy: SLOT_ITEM_ORDER_BY,
            include: {
              variation: {
                include: { product: { select: { slug: true, name: true, thumbnail: true, categoryIds: true } } },
              },
            },
          },
        },
      });
      if (!sale) return null;
      const bounds = await this.discountBounds();
      const discounted = sale.items.filter((it) => flashHiddenReason(it, bounds) === null);
      const multi = await this.multiVariationProducts(discounted.map((it) => it.variation.productId));
      const thumbs = await this.thumbsOf(discounted);
      const items: FlashSlotItemDTO[] = discounted.map((it) => ({
        itemId: it.id,
        variationId: it.variationId,
        variationName: multi.has(it.variation.productId) ? it.variation.name : null,
        productId: it.variation.productId,
        productSlug: it.variation.product.slug,
        productName: it.variation.product.name,
        thumbnail: thumbs.get(it.variation.productId) ?? null,
        categoryIds: it.variation.product.categoryIds,
        flashPrice: it.flashPrice,
        retailPrice: it.variation.retailPrice,
        salePrice: it.variation.salePrice,
        soldCount: it.soldCount,
        quota: publicFlashQuota(it),
        stockLeft: flashStockLeft(it),
        soldOut: it.soldCount >= publicFlashQuota(it),
        perUserLimit: it.perUserLimit,
      }));
      return { sale: { id: sale.id, title: sale.title, startAt: sale.startAt, endAt: sale.endAt }, items };
    });
    if (!built) throw new NotFoundException(FLASH_SLOT_NOT_FOUND_MSG);
    const slot = this.slotDTO(built.sale, now, built.items.length);
    return { serverNow: now.toISOString(), slot, items: slot.status === 'ENDED' ? [] : built.items };
  }

  /**
   * Lỗi "vượt giới hạn mua" của một dòng, chạy trên tx đang mở (đơn sắp bị huỷ cả giao dịch): đọc giới hạn của chính suất đó để câu trả lời
   * nêu đúng con số. Mã `FLASH_LIMIT` + `limit` cho app biết đây là lỗi sửa được ở giỏ (giảm số lượng), không phải lỗi hệ thống.
   */
  async overLimitError(tx: Prisma.TransactionClient, flashSaleItemId: string): Promise<BadRequestException> {
    const item = await tx.flashSaleItem.findUnique({ where: { id: flashSaleItemId }, select: { perUserLimit: true } });
    if (!item) return new BadRequestException(FLASH_OVER_LIMIT_MSG);
    return new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      code: FLASH_LIMIT,
      limit: item.perUserLimit,
      message: flashOverLimitMessage(item.perUserLimit),
    });
  }

  /**
   * Trừ suất giờ vàng của mọi dòng một lần đặt, trong tx đặt đơn. Mỗi dòng có guard kép:
   *  (a) soldCount+qty<=quota + flash còn active → raw SQL (Prisma không so 2 cột); rows=0 → SOLD_OUT.
   *  (b) FlashSalePurchase.quantity+qty<=perUserLimit → OVER_LIMIT, hoàn lại soldCount vừa trừ để không "khoá" suất.
   * Trả kết quả theo đúng thứ tự `lines`; caller báo lỗi của dòng hỏng đầu tiên (tx rollback cả đơn). Lỗi hạ tầng ném
   * FlashQuotaLineError kèm dòng đang xử lý.
   *
   * Khoá theo pha, không theo dòng: (1) mọi dòng suất flash_sale_items theo id, (2) mọi dòng suất của khách đã có theo
   * flashSaleItemId, (3) chỉ khi còn dòng chưa có: một lần KEY SHARE users rồi đọc lại và chèn. Duyệt trả hoàn suất (khoá
   * flash_sale_items) rồi khoá người mời FOR UPDATE, gộp phiên khách khoá dòng suất rồi mới khoá users: lấy users giữa chừng
   * (khi một dòng trước cần chèn) rồi mới khoá suất của dòng sau là vòng chờ ⇒ 40P01 (r13-flash-existing-row-lock,
   * r13-merge-checkout-lock). KEY SHARE users trước khi chèn vì gộp chuyển dòng suất của khách sang (suất, đích) dưới khoá
   * FOR UPDATE users của đích: chèn trước rồi mới chờ users (khoá ngoại của đơn) là giữ mục chỉ mục unique gộp đang chờ.
   */
  async consumeQuotas(
    tx: Prisma.TransactionClient,
    userId: string,
    lines: readonly FlashQuotaLine[],
    now: Date = new Date(),
    /** Khoá giới hạn phụ của người mua chưa xác thực (flash-buyer-keys.ts): mỗi khoá không vượt trần của nó (`flashKeyLimit`). */
    limitKeys: readonly string[] = [],
  ): Promise<FlashQuotaOutcome[]> {
    const outcomes: FlashQuotaOutcome[] = lines.map(() => 'OK');
    if (lines.length === 0) return outcomes;
    const byItem = lines
      .map((_, i) => i)
      .sort((a, b) => {
        const x = lines[a]!.flashSaleItemId;
        const y = lines[b]!.flashSaleItemId;
        return x < y ? -1 : x > y ? 1 : a - b;
      });
    let at = byItem[0]!;
    try {
      for (const i of byItem) {
        at = i;
        const { flashSaleItemId: itemId, quantity: qty } = lines[i]!;
        const sold = await tx.$executeRaw`
          UPDATE flash_sale_items AS fsi
          SET "soldCount" = fsi."soldCount" + ${qty}
          WHERE fsi.id = ${itemId}
            AND fsi."soldCount" + ${qty} <= fsi."quota"
            AND EXISTS (
              SELECT 1 FROM flash_sales fs
              WHERE fs.id = fsi."flashSaleId"
                AND fs."isActive" = true
                AND fs."startAt" <= ${now}
                AND fs."endAt" > ${now}
            )`;
        if (sold === 0) outcomes[i] = 'SOLD_OUT';
      }
      const live = byItem.filter((i) => outcomes[i] === 'OK');
      if (live.length === 0) return outcomes;
      at = live[0]!;
      const ids = [...new Set(live.map((i) => lines[i]!.flashSaleItemId))];
      const items = await tx.flashSaleItem.findMany({ where: { id: { in: ids } }, select: { id: true, perUserLimit: true } });
      const limits = new Map(items.map((it) => [it.id, it.perUserLimit]));
      const lockOwn = async (itemIds: string[]) => {
        const rows = await tx.$queryRaw<{ flashSaleItemId: string }[]>`
          SELECT "flashSaleItemId" FROM "flash_sale_purchases"
           WHERE "userId" = ${userId} AND "flashSaleItemId" IN (${Prisma.join(itemIds)})
           ORDER BY "flashSaleItemId"
           FOR NO KEY UPDATE`;
        return new Set(rows.map((r) => r.flashSaleItemId));
      };
      const overLimit = async (i: number) => {
        const { flashSaleItemId: itemId, quantity: qty } = lines[i]!;
        await tx.flashSaleItem.updateMany({ where: { id: itemId }, data: { soldCount: { decrement: qty } } });
        outcomes[i] = 'OVER_LIMIT';
      };
      const bump = async (i: number) => {
        const { flashSaleItemId: itemId, quantity: qty } = lines[i]!;
        const limit = limits.get(itemId) ?? 0;
        const bumped = await tx.flashSalePurchase.updateMany({
          where: { flashSaleItemId: itemId, userId, quantity: { lte: limit - qty } },
          data: { quantity: { increment: qty } },
        });
        if (bumped.count === 0) await overLimit(i);
      };

      const own = await lockOwn(ids);
      const missing: number[] = [];
      for (const i of live) {
        at = i;
        if (own.has(lines[i]!.flashSaleItemId)) await bump(i);
        else missing.push(i);
      }
      if (missing.length > 0) {
        at = missing[0]!;
        await tx.$queryRaw`SELECT 1 FROM "users" WHERE "id" = ${userId} FOR KEY SHARE`;
        for (const id of await lockOwn([...new Set(missing.map((i) => lines[i]!.flashSaleItemId))])) own.add(id);
        for (const i of missing) {
          at = i;
          const { flashSaleItemId: itemId, quantity: qty } = lines[i]!;
          if (own.has(itemId)) await bump(i);
          else if (qty > (limits.get(itemId) ?? 0)) await overLimit(i);
          else {
            await tx.flashSalePurchase.create({ data: { flashSaleItemId: itemId, userId, quantity: qty } });
            own.add(itemId);
          }
        }
      }
      // Khoá phụ sau cùng, theo suất rồi theo khoá: dòng suất (flash_sale_items) đã bị khoá ở pha (1) nên hai lần đặt cùng SĐT/IP vào cùng
      // suất đã nối tiếp nhau từ đó; ON CONFLICT cộng dồn có điều kiện nên không có khe "đọc rồi ghi". Một khoá vượt trần thì dòng đó
      // OVER_LIMIT và mọi phần vừa trừ của dòng (suất, dòng của tài khoản, các khoá trước) được trả lại.
      // Bí danh SĐT cũ (isLegacyFlashKey) không bao giờ được cộng: lượt đã mua dưới nó trừ vào trần của khoá SĐT mới. Dòng cũ chỉ còn
      // giảm (huỷ đơn cũ) nên đọc không khoá cũng chỉ làm trần chặt hơn, không lỏng hơn.
      const writable = limitKeys.filter((k) => !isLegacyFlashKey(k));
      const legacy = limitKeys.filter(isLegacyFlashKey);
      if (writable.length > 0) {
        for (const i of byItem) {
          if (outcomes[i] !== 'OK') continue;
          at = i;
          const { flashSaleItemId: itemId, quantity: qty } = lines[i]!;
          const limit = limits.get(itemId) ?? 0;
          const legacyBought = legacy.length > 0 ? await this.legacyKeyBought(tx, itemId, legacy) : 0;
          const claimed: string[] = [];
          for (const key of writable) {
            const cap = flashKeyLimit(key, limit) - (key.startsWith(FLASH_PHONE_KEY_PREFIX) ? legacyBought : 0);
            const ok =
              qty <= cap &&
              (await tx.$executeRaw`
                INSERT INTO "flash_sale_purchases" ("id", "flashSaleItemId", "userId", "quantity", "updatedAt")
                VALUES (${randomUUID()}, ${itemId}, ${key}, ${qty}, (now() AT TIME ZONE 'UTC'))
                ON CONFLICT ("flashSaleItemId", "userId") DO UPDATE
                  SET "quantity" = "flash_sale_purchases"."quantity" + EXCLUDED."quantity", "updatedAt" = (now() AT TIME ZONE 'UTC')
                  WHERE "flash_sale_purchases"."quantity" + EXCLUDED."quantity" <= ${cap}`) > 0;
            if (ok) {
              claimed.push(key);
              continue;
            }
            for (const holder of [userId, ...claimed]) {
              await tx.flashSalePurchase.updateMany({
                where: { flashSaleItemId: itemId, userId: holder, quantity: { gte: qty } },
                data: { quantity: { decrement: qty } },
              });
            }
            await overLimit(i);
            break;
          }
        }
      }
      return outcomes;
    } catch (e) {
      throw new FlashQuotaLineError(at, e);
    }
  }

  /** Lượt đã mua của suất `itemId` dưới các bí danh SĐT cũ (chỉ đọc). */
  private async legacyKeyBought(tx: Prisma.TransactionClient, itemId: string, keys: readonly string[]): Promise<number> {
    const [row] = await tx.$queryRaw<{ legacy: number }[]>`
      SELECT COALESCE(SUM("quantity"), 0)::int AS "legacy" FROM "flash_sale_purchases"
       WHERE "flashSaleItemId" = ${itemId} AND "userId" IN (${Prisma.join([...keys])})`;
    return Number(row?.legacy ?? 0);
  }

  /**
   * Hoàn suất flash khi huỷ/hoàn đơn (mirror khôi phục stock). Guard gte để không âm. `limitKeys`: khoá phụ đơn đã trừ lúc đặt
   * (orderFlashLimitKeys), hoàn cùng số, sau dòng của tài khoản như thứ tự lúc trừ.
   */
  async restore(tx: Prisma.TransactionClient, itemId: string, userId: string, qty: number, limitKeys: readonly string[] = []): Promise<void> {
    // Khoá dòng suất trước như consumeQuotas, kể cả khi soldCount đã lệch (lệnh trừ dưới không khớp thì không khoá dòng nào): giữ đúng
    // thứ tự suất → dòng mua, không tạo vòng chờ với một lần đặt cùng SĐT/IP.
    await tx.$queryRaw`SELECT 1 FROM "flash_sale_items" WHERE "id" = ${itemId} FOR NO KEY UPDATE`;
    await tx.flashSaleItem.updateMany({
      where: { id: itemId, soldCount: { gte: qty } },
      data: { soldCount: { decrement: qty } },
    });
    for (const holder of [userId, ...limitKeys]) {
      await tx.flashSalePurchase.updateMany({
        where: { flashSaleItemId: itemId, userId: holder, quantity: { gte: qty } },
        data: { quantity: { decrement: qty } },
      });
    }
  }

  /** Tạo đợt flash sale mới (admin). */
  async createSale(adminId: string, dto: { title: string; startAt: string; endAt: string }) {
    const startAt = new Date(dto.startAt),
      endAt = new Date(dto.endAt);
    assertSaleWindow(startAt, endAt, await this.maxSaleDays());
    return this.prisma.flashSale.create({ data: { title: dto.title, startAt, endAt, createdBy: adminId } });
  }

  /**
   * Sinh đợt rỗng cho các khung mặc định (`flashsale.slots`, giờ VN) trong `days` ngày kể từ hôm nay (admin). Mốc đã kết thúc bị bỏ;
   * mốc chồng giờ với một đợt đã có (kể cả đợt tắt, đợt tạo tay lệch giờ) bị bỏ qua nên bấm hai lần không tạo trùng. Món thêm sau bằng addItem như đợt tạo tay.
   */
  async generateSlots(adminId: string, days: number, now: Date = new Date()): Promise<{ created: number; skipped: number }> {
    if (!Number.isInteger(days) || days < 1 || days > 7) throw new BadRequestException('Số ngày tạo khung giờ phải từ 1 đến 7.');
    const clocks = parseSlotClocks(await this.config.get<unknown>(FLASH_SLOTS_KEY, [...DEFAULT_SLOT_CLOCKS]));
    const starts = slotStartsFor(now, clocks, days);
    const maxDays = await this.maxSaleDays();
    return this.prisma.$transaction(async (tx) => {
      // Hai admin bấm cùng lúc: mỗi bên chỉ thấy bản chưa có đợt của bên kia nên cùng tạo; khoá để bên sau thấy đợt của bên trước.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'flash.generate_slots'}))`;
      const lengthMs = FLASH_SLOT_MINUTES * 60e3;
      const windows: { start: number; end: number }[] = [];
      if (starts.length > 0) {
        // Đợt chồng giờ với khung (kể cả đợt tạo tay lệch vài phút, đợt tắt) thì khung đó bị bỏ, không chỉ trùng giờ bắt đầu tuyệt đối.
        const lo = Math.min(...starts.map((s) => s.getTime()));
        const hi = Math.max(...starts.map((s) => s.getTime())) + lengthMs;
        const existing = await tx.flashSale.findMany({
          where: { startAt: { lt: new Date(hi) }, endAt: { gt: new Date(lo) } },
          select: { startAt: true, endAt: true },
        });
        windows.push(...existing.map((e) => ({ start: e.startAt.getTime(), end: e.endAt.getTime() })));
      }
      const fresh: Date[] = [];
      for (const s of starts) {
        const start = s.getTime();
        const end = start + lengthMs;
        if (windows.some((w) => w.start < end && w.end > start)) continue;
        windows.push({ start, end });
        fresh.push(s);
      }
      const rows = fresh.map((startAt) => {
        const endAt = new Date(startAt.getTime() + lengthMs);
        assertSaleWindow(startAt, endAt, maxDays, false);
        return { title: `Giờ vàng ${vnClock(startAt)}`, startAt, endAt, createdBy: adminId };
      });
      if (rows.length > 0) await tx.flashSale.createMany({ data: rows });
      return { created: rows.length, skipped: starts.length - rows.length };
    });
  }

  /**
   * Cập nhật đợt flash sale (admin). Đợt đã bắt đầu không đổi được giờ bắt đầu: đẩy sang tương lai thì giá flash biến mất
   * khỏi khách đang xem rồi đợt xoá được như đợt chưa bắt đầu (R3-UI-5). Đổi khung giờ cũng không được làm một biến thể
   * nằm trong hai đợt trùng giờ — addItem chặn điều đó lúc thêm, ở đây chặn lúc dời giờ.
   */
  async updateSale(id: string, dto: { title?: string; startAt?: string; endAt?: string; isActive?: boolean }, actor?: CouponActor) {
    if (actor?.staff) {
      const sale = await this.prisma.flashSale.findUnique({ where: { id }, select: { createdBy: true } });
      if (!sale) throw new BadRequestException('Không tìm thấy đợt flash sale.');
      await this.assertStaffCreated(sale.createdBy);
    }
    const timeChanged = dto.startAt !== undefined || dto.endAt !== undefined;
    const data = {
      title: dto.title,
      startAt: dto.startAt ? new Date(dto.startAt) : undefined,
      endAt: dto.endAt ? new Date(dto.endAt) : undefined,
      isActive: dto.isActive,
    };
    if (!timeChanged) return this.afterPriceWrite(this.prisma.flashSale.update({ where: { id }, data }));

    const current = await this.prisma.flashSale.findUniqueOrThrow({ where: { id }, include: { items: { select: { variationId: true } } } });
    const start = dto.startAt ? new Date(dto.startAt) : current.startAt;
    const end = dto.endAt ? new Date(dto.endAt) : current.endAt;
    assertSaleWindow(start, end, await this.maxSaleDays(), dto.endAt !== undefined);
    if (current.startAt.getTime() <= Date.now() && start.getTime() !== current.startAt.getTime()) {
      throw new BadRequestException(FLASH_START_LOCKED_MSG);
    }
    const staffCreated = await this.isStaffCreator(current.createdBy);
    const maxAmount = staffCreated ? (await loadStaffCouponCaps(this.config)).maxAmount : 0;
    // Tra trùng biến thể và ghi giờ mới cùng giao dịch, dưới khoá của addItem: không thì addItem chen một dòng vào giữa lúc tra và lúc ghi.
    const write = this.prisma.$transaction(async (tx) => {
      await this.lockItemClash(tx);
      const fresh = await tx.flashSale.findUniqueOrThrow({ where: { id }, include: { items: { select: { variationId: true } } } });
      await this.assertNoItemClash(tx, id, fresh.items?.map((it) => it.variationId) ?? [], start, end);
      if (staffCreated) {
        // Dời giờ có thể làm hai đợt của cùng nhân viên chồng giờ, nên trần đơn (addItem chỉ kiểm lúc thêm dòng) phải kiểm lại ở đây, dưới cùng
        // khoá với addItem. Chỉ khung mới nằm gọn trong khung cũ (thu hẹp, đợt chưa kết thúc) mới được qua khi đã vượt trần, để đợt admin thêm
        // dòng vượt trần vẫn gỡ được bằng cách thu hẹp. So với mức "trước" thì không được: mức đó cộng cả các đợt rời nhau trong khung dài
        // nên bị thổi phồng, dời sang khung khác với tổng thấp hơn nó vẫn lách được trần.
        const creator = fresh.createdBy!;
        await this.lockStaffOrderCap(tx, creator);
        const total = await this.staffOrderExposure(tx, creator, start, end, id);
        const shrinks = start.getTime() >= fresh.startAt.getTime() && end.getTime() <= fresh.endAt.getTime() && fresh.endAt.getTime() > Date.now();
        if (total > maxAmount && !shrinks) {
          throw new BadRequestException(
            `Một đơn mua đủ các sản phẩm flash của nhân viên này cùng khung giờ chỉ được giảm tối đa ${vnd(maxAmount)}: ` +
              `sau khi dời giờ, các đợt chồng nhau giảm tới ${vnd(total)}.` +
              (actor?.staff ? ' Cần mức cao hơn thì nhờ quản trị viên tạo đợt.' : ''),
          );
        }
      }
      return tx.flashSale.update({ where: { id }, data });
    });
    return this.afterPriceWrite(write);
  }

  /**
   * Đợt và món Giờ vàng vừa ghi xong: báo bộ lọc "Đang ưu đãi" (CatalogService) bỏ danh sách đã nhớ. Chỉ báo sau khi giao dịch commit, để
   * lượt nạp chạy trước lúc commit không được nhớ thành bản mới. Đợt rỗng (`createSale`, `generateSlots`) và thứ tự món không đổi giá thẻ
   * nên không báo.
   */
  private async afterPriceWrite<T>(write: Promise<T>): Promise<T> {
    const result = await write;
    markCardPricesChanged();
    return result;
  }

  private async isStaffCreator(createdBy: string | null): Promise<boolean> {
    if (!createdBy) return false;
    const creator = await this.prisma.user.findUnique({ where: { id: createdBy }, select: { role: true } });
    return creator?.role === 'STAFF';
  }

  /** Nhân viên chỉ đụng đợt do nhân viên tạo; đợt của quản trị viên, hệ thống hay không rõ người tạo giữ cho quản trị viên. */
  private async assertStaffCreated(createdBy: string | null): Promise<void> {
    const creator = createdBy ? await this.prisma.user.findUnique({ where: { id: createdBy }, select: { role: true } }) : null;
    if (creator?.role !== 'STAFF') throw new ForbiddenException(FLASH_ADMIN_SALE_MSG);
  }

  private maxSaleDays(): Promise<number> {
    return this.config.get<number>(FLASH_MAX_DURATION_KEY, FLASH_MAX_DURATION_DEFAULT_DAYS);
  }

  /**
   * Khoá chung cho mọi đường ghi có thể làm một biến thể nằm trong hai đợt trùng giờ (addItem, dời giờ): hai đường chạy song song
   * mỗi bên chỉ thấy bản chưa có dòng của bên kia nên cùng lọt kiểm tra. Luôn lấy TRƯỚC khoá trần của nhân viên để không khoá chéo.
   */
  private async lockItemClash(tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'flash.item_clash'}))`;
  }

  /** Không biến thể nào của đợt `saleId` nằm trong đợt khác trùng khung giờ [start, end). */
  private async assertNoItemClash(tx: Prisma.TransactionClient, saleId: string, variationIds: string[], start: Date, end: Date): Promise<void> {
    if (variationIds.length === 0) return;
    const from = new Date(Math.max(start.getTime(), Date.now()));
    const clash = await tx.flashSaleItem.findFirst({
      where: { variationId: { in: variationIds }, flashSale: { id: { not: saleId }, startAt: { lt: end }, endAt: { gt: from } } },
      select: { id: true },
    });
    if (clash) throw new BadRequestException(FLASH_ITEM_CLASH_MSG);
  }

  /**
   * Xoá đợt flash sale CHƯA bắt đầu (admin): gõ nhầm tên/giờ thì tạo lại được. Đợt đã bắt đầu có thể đã có người xem giá
   * và đặt hàng nên chỉ cho tắt. Item, lượt mua và nhắc tôi xoá theo cascade.
   */
  async deleteSale(id: string, actor?: CouponActor) {
    const sale = await this.prisma.flashSale.findUnique({ where: { id }, include: { items: { select: { soldCount: true } } } });
    if (!sale) throw new BadRequestException('Không tìm thấy đợt flash sale.');
    if (actor?.staff) await this.assertStaffCreated(sale.createdBy);
    if (sale.startAt.getTime() <= Date.now()) {
      throw new BadRequestException('Đợt flash sale đã bắt đầu, chỉ có thể tắt chứ không xoá.');
    }
    if (sale.items.some((it) => it.soldCount > 0)) {
      throw new BadRequestException('Đợt flash sale đã phát sinh đơn, chỉ có thể tắt chứ không xoá.');
    }
    await this.afterPriceWrite(this.prisma.flashSale.delete({ where: { id } }));
    return { ok: true };
  }

  /**
   * Một trang đợt flash sale cho tab Giờ vàng (admin), keyset theo (startAt, id) (tăng dần cho `open`, giảm dần cho còn lại), không kèm item: item chỉ
   * tải khi mở một đợt (`getSale`). `open` = chưa quá giờ kết thúc, khớp cách tab phân loại "đã kết thúc".
   */
  async listSalesPage(q: { status?: 'open' | 'ended' | 'all'; take?: string; cursor?: string }) {
    const take = Math.min(Math.max(Number(q.take) || FLASH_ADMIN_PAGE_DEFAULT, 1), FLASH_ADMIN_PAGE_MAX);
    // `open` đi từ đợt sớm nhất: đợt đang chạy hay sắp chạy nằm trang đầu dù đã tạo sẵn nhiều khung xa (generate-slots).
    const dir = q.status === 'open' ? 'asc' : 'desc';
    const cmp = dir === 'asc' ? 'gt' : 'lt';
    const and: Prisma.FlashSaleWhereInput[] = [];
    if (q.status === 'open') and.push({ endAt: { gte: new Date() } });
    if (q.status === 'ended') and.push({ endAt: { lt: new Date() } });
    if (q.cursor) {
      if (!FLASH_ADMIN_CURSOR_RE.test(q.cursor)) throw new BadRequestException('Con trỏ trang không hợp lệ.');
      const [iso, id] = q.cursor.split('|') as [string, string];
      const at = new Date(iso);
      if (Number.isNaN(at.getTime())) throw new BadRequestException('Con trỏ trang không hợp lệ.');
      and.push({ OR: [{ startAt: { [cmp]: at } }, { startAt: at, id: { [cmp]: id } }] });
    }
    const rows = await this.prisma.flashSale.findMany({
      where: { AND: and },
      orderBy: [{ startAt: dir }, { id: dir }],
      take: take + 1,
      select: { id: true, title: true, startAt: true, endAt: true, isActive: true, _count: { select: { items: true } } },
    });
    const page = rows.slice(0, take);
    const last = page[page.length - 1];
    return {
      items: page.map(({ _count, ...sale }) => ({ ...sale, itemCount: _count.items })),
      nextCursor: rows.length > take && last ? `${last.startAt.toISOString()}|${last.id}` : null,
    };
  }

  /** Một đợt kèm item (admin), tải khi mở đợt trong tab Giờ vàng. */
  async getSale(id: string) {
    const sale = await this.prisma.flashSale.findUnique({
      where: { id },
      include: { items: { select: ADMIN_ITEM_SELECT } },
    });
    if (!sale) throw new NotFoundException('Không tìm thấy đợt flash sale.');
    return this.withHiddenReasons(sale, await this.discountBounds());
  }

  /** Gắn `customerHiddenReason` (null = khách đang thấy) vào từng suất và bỏ cột giá nền khỏi kết quả admin. */
  private withHiddenReasons<I extends { flashPrice: number; variation: { salePrice: number | null; retailPrice: number } }, S extends { items: I[] }>(
    sale: S,
    bounds: FlashBounds,
  ): Omit<S, 'items'> & { items: Array<Omit<I, 'variation'> & { customerHiddenReason: string | null }> } {
    return {
      ...sale,
      items: sale.items.map(({ variation, ...it }) => ({ ...it, customerHiddenReason: flashHiddenReason({ flashPrice: it.flashPrice, variation }, bounds) })),
    };
  }

  /** Danh sách toàn bộ đợt flash sale kèm item (admin). Giữ cho lời gọi không phân trang. */
  async listSales() {
    const sales = await this.prisma.flashSale.findMany({
      orderBy: { startAt: 'desc' },
      include: {
        items: { select: ADMIN_ITEM_SELECT },
      },
    });
    const bounds = await this.discountBounds();
    return sales.map((s) => this.withHiddenReasons(s, bounds));
  }

  /**
   * Lỗi của một dòng giá flash theo đúng luật của `addItem` (giá phải thấp hơn giá đang bán, mức giảm tối thiểu và tối đa theo cấu hình, số lượng không
   * vượt tồn kho); null = hợp lệ. Dùng chung cho ghi thật và cho xem trước hàng loạt để hai bên không lệch luật.
   */
  async itemProblem(variation: { salePrice: number | null; retailPrice: number; stock: number }, flashPrice: number, quota: number): Promise<string | null> {
    if (variationPriceAnomalies(variation).includes('invalid_discount')) return FLASH_SALE_ABOVE_LIST_PRICE_MESSAGE;
    const standing = variation.salePrice ?? variation.retailPrice;
    if (flashPrice >= standing) return 'Giá flash phải thấp hơn giá đang bán.';
    const minPct = await this.config.get<number>('flashsale.min_discount_pct', 0);
    if (minPct > 0 && flashPrice > standing * (1 - minPct) + 1e-6) return `Mức giảm phải ≥ ${Math.round(minPct * 100)}%.`;
    const maxPct = await this.config.get<number>(FLASH_MAX_DISCOUNT_KEY, FLASH_MAX_DISCOUNT_DEFAULT);
    const floor = Math.ceil(standing * (1 - maxPct) - 1e-6);
    if (maxPct < 1 && flashPrice < floor) {
      return (
        `Giá flash ${vnd(flashPrice)} giảm quá ${Math.round(maxPct * 100)}% so với giá đang bán ${vnd(standing)} — ` +
        `giá flash thấp nhất là ${vnd(floor)}. Kiểm tra lại số 0; muốn bán sâu hơn thì nâng "${FLASH_MAX_DISCOUNT_KEY}" ở trang Cấu hình.`
      );
    }
    if (quota > variation.stock) return `Số lượng bán vượt tồn kho của biến thể (còn ${variation.stock}).`;
    return null;
  }

  /** Mức giảm tối thiểu/tối đa cấu hình của đợt flash (cùng khoá với `itemProblem`), để xem trước dựng giá vừa luật. */
  async discountBounds(): Promise<FlashBounds> {
    return readFlashBounds(this.config);
  }

  /** Khung giờ đợt flash theo luật của `createSale` (đọc được, đúng thứ tự, không quá dài, chưa kết thúc); ném BadRequest nếu sai. */
  async assertWindow(startAt: Date, endAt: Date): Promise<void> {
    assertSaleWindow(startAt, endAt, await this.maxSaleDays());
  }

  /** Biến thể đã nằm trong một đợt flash khác TRÙNG khung giờ (đọc không khoá, chỉ để xem trước; ghi thật vẫn kiểm lại dưới khoá). */
  async clashingVariationIds(variationIds: readonly string[], startAt: Date, endAt: Date): Promise<Set<string>> {
    if (variationIds.length === 0) return new Set();
    const from = new Date(Math.max(startAt.getTime(), Date.now()));
    const rows = await this.prisma.flashSaleItem.findMany({
      where: { variationId: { in: [...variationIds] }, flashSale: { startAt: { lt: endAt }, endAt: { gt: from } } },
      select: { variationId: true },
    });
    return new Set(rows.map((r) => r.variationId));
  }

  /**
   * Thêm variation vào đợt flash sale (admin). Validate:
   *  - đợt flash tồn tại; variation tồn tại; flashPrice < giá đang bán (salePrice ?? retailPrice)
   *    (kèm % giảm tối thiểu theo config).
   *  - quota không vượt tồn kho.
   *  - variation chưa nằm trong đợt flash khác trùng khung giờ.
   */
  async addItem(
    saleId: string,
    dto: { variationId: string; flashPrice: number; quota: number; perUserLimit?: number; sortOrder?: number },
    actor?: CouponActor,
  ) {
    const sale = await this.prisma.flashSale.findUnique({ where: { id: saleId } });
    if (!sale) throw new BadRequestException('Đợt flash không tồn tại.');
    if (actor?.staff) await this.assertStaffCreated(sale.createdBy);
    const variation = await this.prisma.variation.findUnique({
      where: { id: dto.variationId },
      include: { product: { select: { approvalStatus: true } } },
    });
    if (!variation) throw new BadRequestException('Biến thể không tồn tại.');
    // Một hàm chặn chung với ô chọn của admin (cùng thứ tự, cùng chữ): giá thấp, đã tắt, bị từ chối, rồi KM >= niêm yết.
    const block = flashAddBlock(variation);
    if (block) throw new BadRequestException(block);
    const standing = variation.salePrice ?? variation.retailPrice;
    const problem = await this.itemProblem(variation, dto.flashPrice, dto.quota);
    if (problem) throw new BadRequestException(problem);
    const perUserLimit = dto.perUserLimit ?? (await this.config.get<number>('flashsale.default_per_user_limit', 5));
    const data = {
      flashSaleId: saleId,
      variationId: dto.variationId,
      flashPrice: dto.flashPrice,
      quota: dto.quota,
      perUserLimit,
      ...(dto.sortOrder === undefined ? {} : { sortOrder: dto.sortOrder }),
    };

    // Cùng ba trần với mã do nhân viên tạo (coupon.staff_*): % mỗi đơn vị, tiền mỗi khách, tổng tiền cả ngày.
    const caps = actor?.staff ? await loadStaffCouponCaps(this.config) : null;
    const perUnit = standing - dto.flashPrice;
    if (caps) {
      const deny = (msg: string) => new BadRequestException(`${msg} Cần mức cao hơn thì nhờ quản trị viên tạo đợt.`);
      if (perUnit * 100 > caps.maxPercent * standing) throw deny(`Nhân viên đặt giá flash giảm tối đa ${caps.maxPercent}%.`);
      if (perUnit * perUserLimit > caps.maxAmount) {
        throw deny(`Mỗi khách được giảm tối đa ${vnd(caps.maxAmount)} (giảm mỗi sản phẩm ${vnd(perUnit)} × ${perUserLimit} suất mỗi khách).`);
      }
    }
    const write = this.prisma.$transaction(async (tx) => {
      await this.lockItemClash(tx);
      // Chỉ chặn đợt TRÙNG khung giờ (hai giá flash cùng lúc cho một SKU); đợt kế tiếp không trùng giờ thì xếp được. Tra dưới khoá và đọc
      // lại khung giờ của đợt: updateSale có thể vừa dời giờ giữa lúc đọc đợt ở trên và lúc giữ khoá.
      const fresh = await tx.flashSale.findUnique({ where: { id: saleId }, select: { startAt: true, endAt: true } });
      if (!fresh) throw new BadRequestException('Đợt flash không tồn tại.');
      const from = new Date(Math.max(fresh.startAt.getTime(), Date.now()));
      const clash = await tx.flashSaleItem.findFirst({
        where: { variationId: dto.variationId, flashSale: { startAt: { lt: fresh.endAt }, endAt: { gt: from } } },
      });
      if (clash) throw new BadRequestException(FLASH_ITEM_CLASH_MSG);
      if (caps) {
        // Trừ vào ngân sách của người tạo đợt, không của người thêm: nhân viên được sửa đợt của nhau (assertStaffCreated) nên tính
        // theo người thêm thì đổ item vào đợt của người khác là qua mặt trần ngày. assertStaffCreated đã bảo đảm createdBy là STAFF.
        await assertStaffDailyBudget(tx, sale.createdBy!, sale.createdAt, perUnit * dto.quota, caps);
        await this.assertStaffOrderCap(tx, { ...sale, createdBy: sale.createdBy! }, perUnit * perUserLimit, caps.maxAmount);
      }
      return tx.flashSaleItem.create({ data });
    });
    return this.afterPriceWrite(write);
  }

  /**
   * Tạo đợt kèm toàn bộ món trong MỘT giao dịch (sửa hàng loạt của admin): đợt, mọi dòng và việc `inTx` (ghi audit) cùng commit hoặc cùng huỷ.
   * Khác gọi `createSale` rồi `addItem` từng dòng: (1) hai admin áp cùng lúc không để lại đợt rỗng đang bật, vì khoá `flash.item_clash` được giữ rồi
   * kiểm trùng khung giờ lại ngay trong giao dịch, bên sau thấy dòng của bên trước và bị từ chối cả đợt; (2) số truy vấn không tăng theo số dòng
   * (không còn vòng lặp từng `addItem` quá giới hạn 20 giây của web); (3) không còn trạng thái đợt dở dang. Luật từng dòng GIỐNG `addItem`
   * (`itemProblem` trên giá đang bán đọc lại lúc ghi, trùng khung giờ dưới khoá). Một dòng sai thì từ chối cả đợt (400 kèm tên dòng đầu tiên): kế hoạch
   * vừa xem trước hợp lệ, nên dòng sai nghĩa là dữ liệu đã đổi, admin xem trước lại. Chỉ quản trị viên gọi (không có trần nhân viên).
   */
  async createSaleWithItems(
    adminId: string,
    dto: { title: string; startAt: string; endAt: string },
    items: readonly { variationId: string; flashPrice: number; quota: number; perUserLimit?: number; sortOrder?: number }[],
    inTx?: (tx: Prisma.TransactionClient, sale: { id: string }, effective: { variationId: string; flashPrice: number; quota: number; perUserLimit: number }[]) => Promise<void>,
  ) {
    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);
    assertSaleWindow(startAt, endAt, await this.maxSaleDays());
    if (items.length === 0) throw new BadRequestException('Không có dòng nào để đưa vào đợt.');
    const ids = [...new Set(items.map((it) => it.variationId))];
    if (ids.length !== items.length) throw new BadRequestException('Một phân loại xuất hiện hai lần trong đợt.');
    const defaultLimit = await this.config.get<number>('flashsale.default_per_user_limit', 5);
    const write = this.prisma.$transaction(
      async (tx) => {
        await this.lockItemClash(tx);
        // Giá và tồn đọc SAU khi giữ khoá và khoá chia sẻ các phân loại tới lúc commit: đồng bộ Pancake đổi giá giữa lúc đọc và lúc ghi (kể cả lúc đang đợi
        // khoá) sẽ phải chờ, không để giá flash đã xem trước rơi vào mức giảm quá trần trên giá mới.
        await tx.$queryRaw`SELECT "id" FROM "variations" WHERE "id" IN (${Prisma.join(ids)}) FOR SHARE`;
        const variations = await tx.variation.findMany({
          where: { id: { in: ids } },
          select: { id: true, salePrice: true, retailPrice: true, stock: true, isActive: true, product: { select: { isActive: true, approvalStatus: true, storefrontId: true, fulfilment: true } } },
        });
        const byId = new Map(variations.map((v) => [v.id, v]));
        const effective: { variationId: string; flashPrice: number; quota: number; perUserLimit: number }[] = [];
        for (const it of items) {
          const v = byId.get(it.variationId);
          if (!v) throw new BadRequestException('Biến thể không tồn tại.');
          // Bản xem trước đã loại hàng ẩn, hàng đối tác và phân loại tắt, nhưng đồng bộ Pancake hay admin có thể tắt/ẩn giữa lúc xem trước và lúc ghi: kiểm lại dưới khoá.
          if (!isFlashSellable(v)) throw new BadRequestException(`${FLASH_SALE_NOT_SOLD_MESSAGE} (phân loại ${it.variationId}). Xem trước lại rồi áp dụng.`);
          const problem = await this.itemProblem(v, it.flashPrice, it.quota);
          if (problem) throw new BadRequestException(`${problem} (phân loại ${it.variationId}). Xem trước lại rồi áp dụng.`);
          effective.push({ variationId: it.variationId, flashPrice: it.flashPrice, quota: it.quota, perUserLimit: it.perUserLimit ?? defaultLimit });
        }
        const sale = await tx.flashSale.create({ data: { title: dto.title, startAt, endAt, createdBy: adminId } });
        // Dưới khoá: dòng của đợt bên kia vừa commit đã thấy được. Ném BadRequest làm huỷ cả đợt vừa tạo.
        await this.assertNoItemClash(tx, sale.id, ids, startAt, endAt);
        await tx.flashSaleItem.createMany({ data: effective.map((e, i) => ({ flashSaleId: sale.id, variationId: e.variationId, flashPrice: e.flashPrice, quota: e.quota, perUserLimit: e.perUserLimit, ...(items[i]!.sortOrder === undefined ? {} : { sortOrder: items[i]!.sortOrder }) })) });
        if (inTx) await inTx(tx, sale, effective);
        return sale;
      },
      { timeout: 15_000 },
    );
    return this.afterPriceWrite(write);
  }

  /**
   * Trần mỗi đơn của nhân viên (coupon.staff_max_amount_vnd) áp cho CẢ ĐƠN, không cho từng dòng: một khách mua đủ mọi sản
   * phẩm flash của các đợt cùng người tạo đang chạy cùng lúc, mỗi sản phẩm đủ số suất mỗi khách, được giảm bằng tổng của
   * (giá gốc − giá flash) × suất mỗi khách. Tính cả dòng quản trị viên thêm vào đợt của nhân viên vì chưa lưu được người thêm
   * dòng; đợt đã tắt vẫn tính vì nhân viên bật lại được. Gộp theo người tạo (không toàn hệ thống) để nhân viên này không
   * chiếm hết trần của nhân viên khác; khoá theo người tạo để hai lần thêm song song không cùng lọt.
   */
  private async assertStaffOrderCap(
    tx: Prisma.TransactionClient,
    sale: { id: string; createdBy: string },
    added: number,
    maxAmount: number,
  ): Promise<void> {
    await this.lockStaffOrderCap(tx, sale.createdBy);
    // Đọc lại khung giờ dưới khoá: updateSale có thể vừa dời giờ đợt này giữa lúc addItem đọc đợt và lúc giữ khoá.
    const fresh = await tx.flashSale.findUnique({ where: { id: sale.id }, select: { startAt: true, endAt: true } });
    if (!fresh) throw new BadRequestException('Đợt flash không tồn tại.');
    const existing = await this.staffOrderExposure(tx, sale.createdBy, fresh.startAt, fresh.endAt);
    if (existing + added > maxAmount) {
      throw new BadRequestException(
        `Một đơn mua đủ các sản phẩm flash của nhân viên này cùng khung giờ chỉ được giảm tối đa ${vnd(maxAmount)}: ` +
          `các sản phẩm đang có đã giảm tới ${vnd(existing)}, sản phẩm này thêm ${vnd(added)}. Cần mức cao hơn thì nhờ quản trị viên tạo đợt.`,
      );
    }
  }

  private async lockStaffOrderCap(tx: Prisma.TransactionClient, createdBy: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`flash.staff_order_cap:${createdBy}`}))`;
  }

  /**
   * Tổng (giá gốc − giá flash) × suất mỗi khách của mọi dòng thuộc đợt của `createdBy` chồng khung [start, end), cộng cả đợt `alsoSaleId`.
   * Khung đã hết giờ (end <= bây giờ) rỗng: không đếm đợt nào khác, không thì mức "trước" của một đợt đã kết thúc bị thổi phồng bởi các đợt
   * đang chạy và kéo dài đợt đó sẽ lách được trần.
   */
  private async staffOrderExposure(tx: Prisma.TransactionClient, createdBy: string, start: Date, end: Date, alsoSaleId?: string): Promise<number> {
    const from = new Date(Math.max(start.getTime(), Date.now()));
    const rows = await tx.$queryRaw<{ exposure: bigint | number | null }[]>`
      SELECT COALESCE(SUM(GREATEST(COALESCE(v."salePrice", v."retailPrice") - fsi."flashPrice", 0)::bigint * fsi."perUserLimit"), 0)::bigint AS exposure
      FROM "flash_sale_items" fsi
      JOIN "flash_sales" fs ON fs."id" = fsi."flashSaleId"
      JOIN "variations" v ON v."id" = fsi."variationId"
      WHERE fs."createdBy" = ${createdBy} AND ((fs."startAt" < ${end} AND fs."endAt" > ${from} AND ${from} < ${end}) OR fs."id" = ${alsoSaleId ?? null})`;
    return Number(rows[0]?.exposure ?? 0);
  }

  /** Xoá item khỏi đợt flash sale (admin). Chặn xoá nếu đã phát sinh đơn (soldCount>0). */
  async removeItem(itemId: string, actor?: CouponActor) {
    const item = await this.prisma.flashSaleItem.findUnique({
      where: { id: itemId },
      select: { soldCount: true, flashSale: { select: { createdBy: true } } },
    });
    if (!item) throw new BadRequestException('Không tìm thấy sản phẩm flash.');
    if (actor?.staff) await this.assertStaffCreated(item.flashSale.createdBy);
    if (item.soldCount > 0) throw new BadRequestException(REMOVE_SOLD_ITEM_MSG);
    // soldCount đã đọc ở trên có thể cũ: khách đặt xong giữa hai câu thì DELETE theo id sẽ cuốn luôn dòng lượt mua (CASCADE). Điều kiện soldCount nằm trong chính câu DELETE.
    const removed = await this.afterPriceWrite(this.prisma.flashSaleItem.deleteMany({ where: { id: itemId, soldCount: 0 } }));
    if (removed.count === 0) {
      const still = await this.prisma.flashSaleItem.findUnique({ where: { id: itemId }, select: { id: true } });
      throw new BadRequestException(still ? REMOVE_SOLD_ITEM_MSG : 'Không tìm thấy sản phẩm flash.');
    }
    return { ok: true };
  }

  /** Ghim thứ tự món trong khung (admin): số nhỏ lên trước, mặc định 0; cùng số thì rẻ trước. */
  async setItemSortOrder(itemId: string, sortOrder: number, actor?: CouponActor) {
    const item = await this.prisma.flashSaleItem.findUnique({ where: { id: itemId }, select: { id: true, flashSale: { select: { createdBy: true } } } });
    if (!item) throw new BadRequestException('Không tìm thấy sản phẩm flash.');
    if (actor?.staff) await this.assertStaffCreated(item.flashSale.createdBy);
    return this.prisma.flashSaleItem.update({ where: { id: itemId }, data: { sortOrder } });
  }

  /** Danh sách item flash SẮP diễn ra (chưa bắt đầu) — cho FE mục "Sắp diễn ra" + nút Nhắc tôi. Không `userId` (khách): không đọc nhắc, `reminded=false`. */
  async listUpcoming(userId?: string, now: Date = new Date()) {
    const args = {
      where: channelAnd<Prisma.FlashSaleItemWhereInput>(
        {
          variation: SELLABLE_VARIATION_WHERE,
          // Cùng cửa sổ với listSlots: mọi món trên trang Giờ vàng vẫn có cờ `reminded`; đợt xa hơn chưa có gì để nhắc.
          flashSale: { isActive: true, startAt: { gt: now, lt: vnHorizonEnd(now) }, endAt: { gt: now } },
        },
        (p) => ({ variation: { product: p } }),
      ),
      include: {
        flashSale: { select: { startAt: true } },
        variation: { include: { product: { select: { slug: true, name: true, thumbnail: true } } } },
        ...(userId ? { reminders: { where: { userId }, select: { id: true } } } : {}),
      },
      orderBy: [{ flashSale: { startAt: 'asc' } }, { id: 'asc' }],
      take: UPCOMING_MAX_ITEMS,
    } satisfies Prisma.FlashSaleItemFindManyArgs;
    // isStillDiscounted so hai cột của hai bảng (flashPrice với giá đang bán) nên không đưa được vào `where`: đọc từng trang tới khi
    // đủ món còn giảm, để món hết giảm không chiếm chỗ của món còn giảm phía sau.
    const bounds = await this.discountBounds();
    const items: Awaited<ReturnType<typeof this.prisma.flashSaleItem.findMany<typeof args>>> = [];
    let cursor: string | undefined;
    for (let page = 0; page < UPCOMING_MAX_PAGES && items.length < UPCOMING_MAX_ITEMS; page++) {
      const rows = await this.prisma.flashSaleItem.findMany({ ...args, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
      items.push(...rows.filter((it) => flashHiddenReason(it, bounds) === null).slice(0, UPCOMING_MAX_ITEMS - items.length));
      if (rows.length < UPCOMING_MAX_ITEMS) break;
      cursor = rows[rows.length - 1]!.id;
    }
    const thumbs = await this.thumbsOf(items);
    return items.map((it) => ({
      itemId: it.id,
      variationId: it.variationId,
      productSlug: it.variation.product.slug,
      productName: it.variation.product.name,
      thumbnail: thumbs.get(it.variation.productId) ?? null,
      flashPrice: it.flashPrice,
      retailPrice: it.variation.retailPrice,
      salePrice: it.variation.salePrice,
      startAt: it.flashSale.startAt,
      reminded: (it.reminders?.length ?? 0) > 0,
    }));
  }

  /** Đặt nhắc khi flash sale sắp mở bán. Chỉ cho phép khi sale CHƯA bắt đầu. */
  async setReminder(userId: string, itemId: string, now: Date = new Date()) {
    const item = await this.prisma.flashSaleItem.findUnique({
      where: { id: itemId },
      select: {
        flashSale: { select: { startAt: true } },
        variation: { select: { isActive: true, product: { select: { isActive: true, approvalStatus: true } } } },
      },
    });
    if (!item || !isSellableVariation(item.variation)) throw new BadRequestException(FLASH_ITEM_NOT_FOUND_MSG);
    if (item.flashSale.startAt <= now) throw new BadRequestException(FLASH_ALREADY_STARTED_MSG);
    return this.prisma.flashSaleReminder.upsert({
      where: { userId_flashSaleItemId: { userId, flashSaleItemId: itemId } },
      update: {},
      create: { userId, flashSaleItemId: itemId },
    });
  }

  /** Huỷ nhắc flash sale. */
  async cancelReminder(userId: string, itemId: string): Promise<{ ok: boolean }> {
    await this.prisma.flashSaleReminder.deleteMany({ where: { userId, flashSaleItemId: itemId } });
    return { ok: true };
  }

  /**
   * Cron mỗi phút (nhắc "đã bắt đầu" phải tới ngay đầu giờ vàng, không đợi giờ tròn): quét reminder chưa notify,
   * item nào sale ĐÃ bắt đầu (startAt<=now<endAt, isActive)
   * thì claim atomic (updateMany guard notifiedAt: null) rồi notify FLASH_STARTING. notify() nuốt lỗi
   * để 1 lần gửi hỏng không chặn cả lô.
   */
  @Cron('* * * * *', { timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 2 })
  async notifyStartedFlashSales(now: Date = new Date()): Promise<void> {
    try {
      // Lượt chạy kéo dài tới 50 giây trên cron mỗi phút nên hai lượt dễ chồng nhau (và nhiều replica): chỉ một lượt làm việc.
      // Claim từng dòng bên dưới vẫn là chốt chặn gửi đôi.
      const run = await runExclusive(this.prisma, 'flash-sale-started-reminders', () => this.sendStartedReminders(now), { ttlMs: STARTED_REMINDER_BUDGET_MS * 2 });
      if (!run.acquired) markCronSkipped('LOCKED');
    } catch (err) {
      this.logger.error(err);
    }
  }

  private async sendStartedReminders(now: Date): Promise<void> {
    // Lọc cửa sổ sale NGAY TRONG TRUY VẤN. Trước đây chỉ lọc `notifiedAt: null` rồi mới xét
    // trong JS: nhắc của những sale đã kết thúc/đã tắt nằm lại vĩnh viễn ở notifiedAt = null
    // (không có đường dọn), tích tụ dần cho tới khi lấp hết hạn mức 500 — mà truy vấn lại
    // không có orderBy, nên 500 dòng lấy ra có thể không chứa dòng nào thuộc sale đang chạy.
    // Kết quả: không ai được nhắc, không lỗi, không log.
    const baseWhere: Prisma.FlashSaleReminderWhereInput = {
      notifiedAt: null,
      // Hàng ngừng bán giữa chừng: không nhắc; dòng nhắc nằm lại tới khi đợt kết thúc rồi được đóng sổ bên dưới.
      item: { variation: SELLABLE_VARIATION_WHERE, flashSale: { isActive: true, startAt: { lte: now }, endAt: { gt: now } } },
    };
    // Lặp trang trong cùng lượt (có hạn thời gian): mỗi phút chỉ 500 người thì 5000 người đăng ký nhắc sẽ bị trễ 10 phút.
    // Con trỏ theo id để dòng vừa trả cờ về null (gửi lỗi) không bị lấy lại ngay trong lượt này.
    const group = (await this.config.get<unknown>(FLASH_STARTING_GROUP_ENABLED_KEY, false)) === true;
    const handled = new Set<string>();
    const deadline = Date.now() + STARTED_REMINDER_BUDGET_MS;
    let sent = 0;
    let cursor: string | undefined;
    let outOfTime = false;
    for (let page = 0; page < STARTED_REMINDER_MAX_PAGES; page++) {
      const reminders = await this.prisma.flashSaleReminder.findMany({
        where: cursor ? { ...baseWhere, id: { gt: cursor } } : baseWhere,
        include: {
          item: {
            include: {
              flashSale: { select: { isActive: true, startAt: true, endAt: true } },
              variation: { include: { product: { select: { name: true, slug: true } } } },
            },
          },
        },
        orderBy: { id: 'asc' },
        take: STARTED_REMINDER_PAGE,
      });
      if (reminders.length === 0) break;
      cursor = reminders[reminders.length - 1]!.id;
      for (const r of reminders) {
        // Xét hạn theo từng dòng: một trang 500 người mà mỗi lần gửi chậm vài trăm ms thì cả trang vượt xa ngân sách (và vượt TTL khoá lượt chạy).
        if (Date.now() >= deadline) {
          outOfTime = true;
          break;
        }
        const sale = r.item.flashSale;
        const started = sale.isActive && sale.startAt <= now && sale.endAt > now;
        if (!started) continue;

        if (group) {
          const key = `${r.userId}|${r.item.flashSaleId}`;
          if (handled.has(key)) continue;
          handled.add(key);
          if (await this.sendGroupedReminder(r.userId, r.item.flashSaleId, now)) sent++;
          continue;
        }

        // Atomic claim chống double-send khi cron chạy chồng.
        const claimed = await this.prisma.flashSaleReminder.updateMany({
          where: { id: r.id, notifiedAt: null },
          data: { notifiedAt: now },
        });
        if (claimed.count === 0) continue;

        try {
          const { name, slug } = r.item.variation.product;
          const data: Record<string, string> = { product: name };
          if (slug) data.product_slug = slug;
          await this.notifications.notify(r.userId, 'FLASH_STARTING', data);
          sent++;
        } catch (err) {
          // Claim đã ghi trước khi gửi: nuốt lỗi ở đây là mất luôn cơ hội giờ vàng của khách đó,
          // và không có dấu vết nào. Trả cờ về để lượt cron sau thử lại.
          this.logger.error(`Nhắc giờ vàng lỗi (reminder=${r.id}): ${safeErrorText(err)}`);
          await this.prisma.flashSaleReminder
            .updateMany({ where: { id: r.id, notifiedAt: now }, data: { notifiedAt: null } })
            .catch((releaseErr: unknown) =>
              this.logger.error(`Trả cờ nhắc giờ vàng lỗi (reminder=${r.id}), khách có thể không được nhắc nữa: ${safeErrorText(releaseErr)}`),
            );
        }
      }
      if (outOfTime || reminders.length < STARTED_REMINDER_PAGE || Date.now() >= deadline) break;
    }
    if (sent) this.logger.log(`Flash-starting reminders sent: ${sent}`);

    // Đóng sổ những nhắc KHÔNG CÒN CƠ HỘI nào — chỉ theo `endAt` đã qua.
    //
    // Cố ý KHÔNG đóng theo `isActive: false`: đó là cờ bật/tắt admin sửa bất cứ lúc nào. Sale
    // chạy 20:00, 18:30 admin tắt để sửa giá, cron 19:00 sẽ đánh dấu TOÀN BỘ nhắc là đã-nhắc,
    // 19:30 admin bật lại — tới giờ vàng thì không một ai được nhắc, và log chỉ có dòng "đã đóng
    // sổ N nhắc hết hạn". Sale đang tắt thì điều kiện truy vấn bên trên đã tự lọc rồi.
    const stale = await this.prisma.flashSaleReminder.updateMany({
      where: { notifiedAt: null, item: { flashSale: { endAt: { lte: now } } } },
      data: { notifiedAt: now },
    });
    if (stale.count > 0) this.logger.log(`Đóng sổ ${stale.count} nhắc giờ vàng đã hết hạn.`);
  }

  /**
   * Cờ `notify.flash_starting_group_enabled` bật: gom MỌI nhắc chưa báo của một khách trong cùng khung (kể cả dòng ở trang sau của lượt quét) thành một tin.
   * Claim cả nhóm bằng một câu UPDATE có guard `notifiedAt: null`; gửi lỗi thì trả cờ cả nhóm về null như đường từng món.
   */
  private async sendGroupedReminder(userId: string, flashSaleId: string, now: Date): Promise<boolean> {
    const rows = await this.prisma.flashSaleReminder.findMany({
      where: { userId, notifiedAt: null, item: { flashSaleId, variation: SELLABLE_VARIATION_WHERE } },
      include: { item: { include: { variation: { include: { product: { select: { name: true, slug: true } } } } } } },
      orderBy: { id: 'asc' },
    });
    if (rows.length === 0) return false;
    const claimed = await this.prisma.flashSaleReminder.updateMany({ where: { id: { in: rows.map((x) => x.id) }, notifiedAt: null }, data: { notifiedAt: now } });
    if (claimed.count === 0) return false;
    // Dòng THỰC SỰ vừa claim (lượt khác có thể đã báo một phần): tên trong tin và phần trả cờ khi lỗi đều theo đúng tập này.
    const mine = claimed.count === rows.length ? rows : await this.prisma.flashSaleReminder.findMany({
      where: { id: { in: rows.map((x) => x.id) }, notifiedAt: now },
      include: { item: { include: { variation: { include: { product: { select: { name: true, slug: true } } } } } } },
      orderBy: { id: 'asc' },
    });
    const ids = mine.map((x) => x.id);
    try {
      const used = mine.map((x) => ({ name: x.item.variation.product.name, slug: x.item.variation.product.slug }));
      await this.notifications.notify(userId, 'FLASH_STARTING', flashStartingData(used));
      return true;
    } catch (err) {
      this.logger.error(`Nhắc giờ vàng gộp lỗi (user=${userId}, ${ids.length} nhắc): ${safeErrorText(err)}`);
      await this.prisma.flashSaleReminder
        .updateMany({ where: { id: { in: ids }, notifiedAt: now }, data: { notifiedAt: null } })
        .catch((releaseErr: unknown) =>
          this.logger.error(`Trả cờ nhắc giờ vàng gộp lỗi (user=${userId}, ${ids.length} nhắc), khách có thể không được nhắc nữa: ${safeErrorText(releaseErr)}`),
        );
      return false;
    }
  }

  /**
   * Cron mỗi 15 phút: suất của đợt đang bật, chưa kết thúc, mà giá đang bán đổi làm mức giảm ngoài khung cấu hình hoặc không còn rẻ hơn
   * (giá nền đổi do đồng bộ Pancake, sửa tay, hoặc khung cấu hình đổi) bị ẩn khỏi khách ở mọi chỗ (W418c): báo admin, mỗi suất một lần
   * (`dedupeKey` theo suất). Lỗi gửi của một suất không chặn suất sau.
   */
  @Cron('*/15 * * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async notifyHiddenFlashItems(now: Date = new Date()): Promise<void> {
    const bounds = await this.discountBounds();
    const items = await this.prisma.flashSaleItem.findMany({
      where: { variation: { isActive: true }, flashSale: { isActive: true, endAt: { gt: now } } },
      select: {
        id: true,
        flashPrice: true,
        quota: true,
        soldCount: true,
        variation: { select: { retailPrice: true, salePrice: true, product: { select: { name: true } } } },
        flashSale: { select: { title: true } },
      },
      orderBy: { id: 'asc' },
      take: 2000,
    });
    let sent = 0;
    for (const it of items) {
      // Hết suất hoặc phân loại đã tắt: khách không mua được vì lý do khác, không cần báo "bị ẩn vì giá".
      if (it.soldCount >= it.quota) continue;
      const reason = flashHiddenReason(it, bounds);
      if (reason === null) continue;
      if (sent >= HIDDEN_ALERT_MAX_PER_RUN) break;
      sent++;
      const standing = it.variation.salePrice ?? it.variation.retailPrice;
      await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        {
          template: 'OPS_HEALTH_ALERT',
          subject: `suất Giờ vàng ${it.id} bị ẩn`,
          dedupeKey: `flash-hidden:${it.id}`,
          data: () => ({
            title: 'Suất Giờ vàng đang bị ẩn khỏi khách',
            summary: `"${it.variation.product.name}" trong "${it.flashSale.title}": giá Giờ vàng ${vnd(it.flashPrice)} so với giá đang bán ${vnd(standing)}. ${reason} Sửa giá Giờ vàng hoặc gỡ suất.`,
          }),
        },
      ).catch((err: unknown) => this.logger.warn(`Báo suất Giờ vàng bị ẩn ${it.id} lỗi: ${safeErrorText(err)}`));
    }
  }

  /**
   * Cron :10 mỗi giờ: sale vừa bắt đầu (trong 2 giờ qua, còn chạy) → báo user đã ❤️ wishlist sản phẩm, như khi giá
   * Pancake giảm. Mỗi sản phẩm một lần, theo biến thể giảm sâu nhất. Cửa sổ 2 giờ để một lượt cron lỡ không làm mất báo;
   * lượt thứ hai trong cửa sổ không gửi lại vì notifyWishlistPriceDrop có cooldown theo user × sản phẩm.
   */
  @Cron('10 * * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async notifyWishlistOfStartedSales(now: Date = new Date()): Promise<void> {
    try {
      const sales = await this.prisma.flashSale.findMany({
        where: { isActive: true, startAt: { gt: new Date(now.getTime() - 2 * 3600e3), lte: now }, endAt: { gt: now } },
        include: {
          items: {
            where: { variation: SELLABLE_VARIATION_WHERE },
            select: {
              id: true,
              flashPrice: true,
              quota: true,
              soldCount: true,
              variation: { select: { retailPrice: true, salePrice: true, product: { select: { id: true, name: true } } } },
            },
          },
        },
        orderBy: { startAt: 'asc' },
        take: 20,
      });
      const bounds = await this.discountBounds();
      for (const sale of sales) {
        const best = new Map<string, { name: string; oldPrice: number; newPrice: number }>();
        for (const it of sale.items) {
          const base = it.variation.salePrice ?? it.variation.retailPrice;
          if (it.soldCount >= it.quota || flashHiddenReason(it, bounds) !== null) continue;
          const cur = best.get(it.variation.product.id);
          if (!cur || (base - it.flashPrice) / base > (cur.oldPrice - cur.newPrice) / cur.oldPrice) {
            best.set(it.variation.product.id, { name: it.variation.product.name, oldPrice: base, newPrice: it.flashPrice });
          }
        }
        for (const [productId, b] of best) {
          await this.lifecycle
            .notifyWishlistPriceDrop(productId, b.name, { oldPrice: b.oldPrice, newPrice: b.newPrice })
            .catch((err) =>
              this.logger.error(`Báo wishlist flash sale lỗi (product=${productId}): ${safeErrorText(err)}`),
            );
        }
      }
    } catch (err) {
      this.logger.error(err);
    }
  }
}
