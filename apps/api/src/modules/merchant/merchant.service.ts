import { safeErrorText } from '../../common/prisma-log-safe';
import { randomBytes } from 'crypto';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { OrderStatus } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { merchantSku } from './merchant-sku';
import { VARIATION_ORDER_BY } from '../catalog/variation-order';
import { paginated, skipTake } from '../../common/pagination';
import { maskFullName, publicDisplayName } from '../../common/mask-name';
import { maskPhoneOrNull } from '../../common/mask-pii';
import { OrderStatusService, toHttpBadRequest } from '../orders/order-status.service';
import { VISIBLE_TO_PARTNER_WHERE } from '../orders/partner-prepaid';
import { assertManualStatusChange, manualOutcome } from '../orders/status-race';
import {
  normalizeSubdomain,
  normalizeCustomDomain,
  assertIdentifierAvailable,
  recordReleasedIdentifiers,
} from '../storefront/identifier-validation';
import { assertStorefrontImagesAllowed } from '../storefront/storefront-images';
import { NotificationsService } from '../notifications/notifications.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { notifyAdmins } from '../../common/notify-admins';
import {
  findLinkablePancakeVariation,
  toMerchantPancakeCheck,
  unlinkTubuFulfilledVariation,
  type LinkablePancakeVariation,
  type MerchantPancakeCheck,
} from './merchant-pancake-link';
import { DEFAULT_IDENTIFIER_COOLDOWN_DAYS } from './merchant-config';
import { isPartnerStore, lockSellableStoreRow, lockStoreOwner, storeHasPayouts, throwIfOwnerChanged } from './partner-store';
import { recordUserAdminEvent } from '../../common/user-admin-events';
import { isLockBusy, LOCK_BUSY_MESSAGE, throwIfLockBusy } from '../../common/lock-busy';
import { DEFAULT_STOREFRONT_SUBDOMAIN_ENABLED, isStorefrontSubdomainEnabled, MAX_ITEMS_PER_COLLECTION, withSubdomainFlag } from '../storefront/storefront-config';
import { isPartnerOwnedProduct, partnerGoodsError } from '../cart/partner-goods';
import { lockCollection, nextSortOrder } from '../storefront/storefront-collection-lock';
import { assertCanPublish, isLostToTakeDown, PUBLISH_WHERE_NOT_TAKEN_DOWN, takenDownError } from '../storefront/storefront-publish';
import { ImageRegistryStale } from '../catalog/image-registry-stale';
import { markCardPricesChanged } from '../catalog/card-price-signal';
import { isFirstImageThumb, storedThumbnailOf } from '../../common/public-image';
import { contentChangedPatch } from '../storefront/storefront-content-change';

/** Số lần thử lại tối đa khi tạo gian hàng đụng race condition (P2002) trên subdomain. */
const MAX_CREATE_STORE_RETRY = 5;

const STORE_INCLUDE = {
  collections: {
    orderBy: { sortOrder: 'asc' as const },
    include: {
      items: {
        include: {
          product: true,
        },
      },
    },
  },
} satisfies Prisma.StorefrontInclude;

function slugify(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

type MaskableShippingAddress = {
  recipient?: unknown;
  phone?: unknown;
  street?: unknown;
  ward?: unknown;
  district?: unknown;
  province?: unknown;
};

/**
 * A5-04 = A6-36 (docs/audit-2026-09): CTV/đại lý không thực sự giao hàng — MỌI đơn (kể cả đơn "SP
 * đối tác"/gian hàng MERCHANT) vẫn bị đẩy Pancake về kho Tubu xử lý vô điều kiện (xem A5-34,
 * checkout.service.ts không rẽ nhánh theo storefront/product nguồn gốc) — nên không có nhu cầu
 * chính đáng với SĐT/tên đầy đủ hay địa chỉ tới cấp số nhà/người nhận. Chỉ giữ khu vực
 * (phường/quận/tỉnh) để biết phạm vi giao, đủ cho CTV tư vấn khách mà không lộ định danh.
 */
function maskShippingAddress(
  raw: unknown,
): { ward: string | null; district: string | null; province: string | null } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const addr = raw as MaskableShippingAddress;
  return {
    ward: typeof addr.ward === 'string' ? addr.ward : null,
    district: typeof addr.district === 'string' ? addr.district : null,
    province: typeof addr.province === 'string' ? addr.province : null,
  };
}

// Whitelist field đơn trả cho cổng /merchant (CTV/đại lý/admin). Dùng select thay vì include để cột
// mới thêm vào Order không tự rò ra: invoiceRequest (MST/email), note nội bộ, userId, referrerUserId,
// endCustomerKey (SĐT người nhận đơn lên-hộ của CTV khác) KHÔNG nằm ở đây có chủ đích.
const MERCHANT_ORDER_SELECT = {
  id: true,
  code: true,
  status: true,
  subtotal: true,
  discount: true,
  shippingFee: true,
  total: true,
  paymentMethod: true,
  paymentStatus: true,
  shippingAddress: true,
  shippingPartner: true,
  shippingCode: true,
  shippingStatus: true,
  trackingLink: true,
  createdAt: true,
  updatedAt: true,
  fulfiller: true,
  fulfillerStorefrontId: true,
  items: {
    select: {
      id: true,
      variationId: true,
      productName: true,
      productSlug: true,
      variationName: true,
      unitPrice: true,
      quantity: true,
      total: true,
      backorderedQty: true,
    },
  },
  user: { select: { fullName: true, phone: true } },
} satisfies Prisma.OrderSelect;

export interface UpdateStoreDto {
  title?: string;
  headerNote?: string;
  subdomain?: string;
  customDomain?: string;
  themeColor?: string;
  bankName?: string;
  bankBin?: string;
  bankAccountNo?: string;
  bankAccountName?: string;
  warehouseAddress?: string;
  warehouseCity?: string;
  warehouseDistrict?: string;
  warehouseWard?: string;
  warehousePhone?: string;
  avatarUrl?: string;
  coverUrl?: string;
  isPublished?: boolean;
  shippingFee?: number | null;
  freeShipFrom?: number | null;
}

export interface CreateMerchantProductDto {
  name: string;
  description: string;
  shortDesc?: string;
  basePrice: number;
  salePrice?: number;
  images?: string[];
  thumbnail?: string;
  categoryIds?: string[];
  tags?: string[];
  forSegment?: string[];
  ingredients?: unknown;
  certifications?: string[];
  stock?: number;
  /** Mã biến thể Pancake xin "Tubu giao hộ" (D4); chỉ dùng khi `tubuFulfils`. */
  pancakeCode?: string;
  tubuFulfils?: boolean;
}

export interface UpdateMerchantProductDto {
  name?: string;
  description?: string;
  shortDesc?: string;
  basePrice?: number;
  salePrice?: number | null;
  images?: string[];
  thumbnail?: string;
  stock?: number;
  isActive?: boolean;
  /** Sản phẩm chưa liên kết: chuỗi = mã Pancake mới (gửi duyệt lại), null hoặc rỗng = bỏ mã, chuyển sang tự giao. */
  pancakeCode?: string | null;
}

/** Năm trường nội dung phải qua kiểm duyệt: đổi chúng ở sản phẩm đang bán thì thành bản sửa chờ duyệt (R3-MERCHANT-4). */
interface ProductContent {
  name: string;
  description: string;
  shortDesc: string | null;
  images: string[];
  thumbnail: string | null;
}

function contentOf(c: { name: string; description: string; shortDesc: string | null; images: string[]; thumbnail: string | null }): ProductContent {
  return { name: c.name, description: c.description, shortDesc: c.shortDesc, images: c.images, thumbnail: c.thumbnail };
}

/** Cùng ảnh đại diện: cùng chuỗi, hoặc cả hai đều là ảnh đầu (data URL lúc nhập và đường dẫn tới ảnh đầu lúc lưu là một ảnh). */
function sameThumbnail(a: ProductContent, b: ProductContent): boolean {
  return (a.thumbnail ?? '') === (b.thumbnail ?? '') || (isFirstImageThumb(a.thumbnail, a.images[0]) && isFirstImageThumb(b.thumbnail, b.images[0]));
}

function sameContent(a: ProductContent, b: ProductContent): boolean {
  return (
    a.name === b.name &&
    a.description === b.description &&
    (a.shortDesc ?? '') === (b.shortDesc ?? '') &&
    JSON.stringify(a.images) === JSON.stringify(b.images) &&
    sameThumbnail(a, b)
  );
}

/** Sản phẩm trả cho đối tác: nội dung đang bán ở các cột thường, bản sửa đang chờ duyệt ở `pendingEdit` (null = không có). */
function withPendingEdit<P extends { editDraft?: (ProductContent & { updatedAt: Date }) | null }>(product: P) {
  const { editDraft, ...rest } = product;
  return {
    ...rest,
    pendingEdit: editDraft ? { ...contentOf(editDraft), submittedAt: editDraft.updatedAt } : null,
  };
}

function linkModeLabel(link: LinkablePancakeVariation | null): string {
  if (!link) return 'Đối tác tự giao';
  return link.requiresAdminConfirm ? 'Tubu giao hộ — xin chuyển sản phẩm đang bán, cần admin xác nhận' : 'Tubu giao hộ';
}

/**
 * Phạm vi đơn gian hàng được xem ở "Đơn qua gian hàng": biến thể do chính gian hàng tạo (hàng tự giao) và biến thể Pancake
 * trong khoảng thời gian đang liên kết. Một dòng hàng thuộc gian hàng khi khớp một trong hai.
 */
interface MerchantOrderScope {
  storeId: string;
  isPartner: boolean;
  ownVariationIds: string[];
  links: { variationId: string; linkedAt: Date; unlinkedAt: Date | null }[];
}

function ownsLine(scope: MerchantOrderScope, line: { variationId: string }, orderCreatedAt: Date): boolean {
  if (scope.ownVariationIds.includes(line.variationId)) return true;
  return scope.links.some(
    (l) =>
      l.variationId === line.variationId &&
      orderCreatedAt >= l.linkedAt &&
      (l.unlinkedAt === null || orderCreatedAt < l.unlinkedAt),
  );
}

export const CTV_CANNOT_CREATE_PRODUCT =
  'Gian hàng CTV bán lại sản phẩm Tubu Tree, không đăng sản phẩm riêng. Muốn bán hàng của bạn, hãy đăng ký làm đại lý/đối tác.';

export const MERCHANT_SELF_SHIP_USE_FULFIL_TAB =
  'Đơn này shop tự giao: hãy đổi trạng thái bằng các nút ở tab "Đơn cần giao" (nhận đơn, đã đóng gói, bắt đầu giao, đã giao).';

/** Giá khuyến mãi bằng hoặc cao hơn giá gốc không phải khuyến mãi: khách thấy cùng một giá mà vẫn có nhãn giảm. */
export const SALE_PRICE_NOT_BELOW_BASE = 'Giá khuyến mãi phải thấp hơn giá gốc.';

@Injectable()
export class MerchantService {
  private readonly logger = new Logger(MerchantService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orderStatus: OrderStatusService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly config?: SystemConfigService,
    @Inject(ImageRegistryStale) private readonly imageStale?: ImageRegistryStale,
  ) {}

  /**
   * Chỉ gian hàng đối tác (đại lý đã duyệt) đăng sản phẩm riêng: hàng tự giao chỉ có người xử lý đơn ở gian hàng MERCHANT. CTV
   * đăng ký một chạm, không duyệt, nên chỉ bán lại hàng Tubu (SELLER-1); gian hàng của admin cũng là loại CTV.
   */
  private async assertCanSellOwnProducts(userId: string) {
    const store = await this.getOrCreateStore(userId);
    if (!isPartnerStore(store)) throw new ForbiddenException(CTV_CANNOT_CREATE_PRODUCT);
    return store;
  }

  /**
   * Bước trong transaction trước khi một sản phẩm tự giao đang bán được ghi (đăng mới, hoặc mở bán lại): khoá dòng gian hàng FOR KEY SHARE
   * rồi kiểm lại cờ đối tác (thu hồi đại lý giữ FOR UPDATE cùng dòng trước khi tắt cờ), rồi khoá dòng users của chủ FOR KEY SHARE (ẩn danh giữ
   * users FOR UPDATE nên ta đợi nó xong rồi thấy isBlocked). Thứ tự gian hàng → users như mọi đường khác; đặt đơn không đụng khoá này.
   */
  private async lockSellableStore(tx: Prisma.TransactionClient, storeId: string, ownerUserId: string): Promise<void> {
    const store = await lockSellableStoreRow(tx, storeId, ownerUserId);
    if (!store || !isPartnerStore(store)) throw new ForbiddenException(CTV_CANNOT_CREATE_PRODUCT);
    const [owner] = await tx.$queryRaw<{ isBlocked: boolean }[]>`SELECT "isBlocked" FROM "users" WHERE "id" = ${ownerUserId} FOR KEY SHARE`;
    if (!owner || owner.isBlocked) throw new ForbiddenException('Tài khoản đã bị khoá hoặc đã xoá, không thể đăng bán sản phẩm.');
  }

  /** Kiểm mã biến thể Pancake cho "Tubu giao hộ" (form đăng sản phẩm, nút "Kiểm tra"). */
  async checkPancakeVariation(userId: string, code: string): Promise<MerchantPancakeCheck> {
    await this.assertCanSellOwnProducts(userId);
    const found = await findLinkablePancakeVariation(this.prisma, code);
    if (!found) {
      throw new NotFoundException(
        'Không tìm thấy mã biến thể này trong danh mục Pancake của Tubu Tree, hoặc mã đã được gian hàng khác liên kết. Kiểm tra lại mã với kho Tubu.',
      );
    }
    return toMerchantPancakeCheck(found);
  }

  /**
   * Vai trò thật của caller — dùng để gác các quyết định "ai được tin" (P0 A5-03/A5-04/A5-05,
   * docs/audit-2026-09): tách riêng khỏi getOrCreateStore() vì hàm đó phục vụ CẢ luồng auto-tạo
   * gian hàng (không nên đổi contract trả về của nó chỉ để lấy thêm role).
   */
  private async getCallerRole(userId: string): Promise<string> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true } });
    return user.role;
  }

  /** Chủ vai trò CUSTOMER chỉ xem gian hàng đã có (không tạo mới), và chỉ khi gian hàng còn phiếu đối soát. */
  async getStoreOfPayoutOwner(userId: string) {
    const store = await this.prisma.storefront.findFirst({ where: { ownerUserId: userId }, include: STORE_INCLUDE });
    if (!store || !(await storeHasPayouts(this.prisma, store.id))) {
      throw new ForbiddenException('Chỉ tài khoản đối tác hoặc đại lý mới có quyền mở gian hàng.');
    }
    return store;
  }

  /** Bản gian hàng gửi ra cổng: cờ subdomain tắt thì không kèm subdomain/tên miền riêng (xem withSubdomainFlag). */
  async presentStore<T extends { subdomain?: string | null; customDomain?: string | null }>(store: T) {
    const enabled = this.config ? await isStorefrontSubdomainEnabled(this.config) : DEFAULT_STOREFRONT_SUBDOMAIN_ENABLED;
    return withSubdomainFlag(store, enabled);
  }

  async getOrCreateStore(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.role !== 'AFFILIATE' && user.role !== 'DEALER' && user.role !== 'ADMIN') {
      throw new ForbiddenException('Chỉ tài khoản đối tác hoặc đại lý mới có quyền mở gian hàng.');
    }

    const store = await this.prisma.storefront.findFirst({
      where: { ownerUserId: userId },
      include: STORE_INCLUDE,
    });
    if (store) {
      if (user.role === 'DEALER' && store.type === 'CTV' && !store.isPartner) {
        // Khoá dòng gian hàng rồi đọc lại vai trò chủ: thu hồi đại lý chạy song song khoá cùng dòng này trước khi ghi users, nên hoặc
        // nó thắng (chủ đã hết là DEALER, không bật cờ) hoặc nó chờ rồi thấy cờ đã bật để kiểm vướng mắc và tắt lại.
        const isPartner = await this.prisma.$transaction(async (tx) => {
          const [locked] = await tx.$queryRaw<{ isPartner: boolean }[]>`
            SELECT "isPartner" FROM "storefronts" WHERE "id" = ${store.id} FOR UPDATE`;
          if (!locked || locked.isPartner) return locked?.isPartner ?? false;
          const owner = await tx.user.findUnique({ where: { id: userId }, select: { role: true } });
          if (owner?.role !== 'DEALER') return false;
          await tx.storefront.update({ where: { id: store.id }, data: { isPartner: true } });
          await recordUserAdminEvent(tx, { userId, kind: 'STOREFRONT_PARTNER', from: 'false', to: 'true', reason: store.id, actorId: userId });
          return true;
        }).catch(throwIfLockBusy);
        // Cờ đối tác miễn bước duyệt: gian hàng CTV chưa duyệt của đại lý hiện ra, nên danh sách ảnh /img nạp lại (đánh dấu sau commit).
        if (isPartner) this.imageStale?.markStale();
        return { ...store, isPartner };
      }
      return store;
    }

    const ownerName = publicDisplayName(user.fullName, '');
    const cooldownDays =
      (await this.config?.get<number>('storefront.identifier_cooldown_days', DEFAULT_IDENTIFIER_COOLDOWN_DAYS)) ??
      DEFAULT_IDENTIFIER_COOLDOWN_DAYS;
    const baseSlug = user.referralCode ? user.referralCode.toLowerCase() : `shop-${userId.slice(-6)}`;
    // 2 request đồng thời của cùng một user (double-tap "Mở gian hàng") có thể cùng đọc "chưa có store" rồi cùng create; @@unique([ownerUserId])
    // làm request thua ăn P2002. Cột subdomain có @unique nên request khác chiếm subdomain giữa lúc kiểm và lúc ghi
    // cũng ăn P2002. Bắt P2002: user đã có store (dù rơi vào cột nào, 2 request cùng user trùng cả slug/subdomain/ownerUserId
    // vì cùng suy ra từ baseSlug) thì đọc lại và trả store request thắng vừa tạo; không phải thì chạy lại cả transaction (subdomain tính lại từ đầu).
    for (let attempt = 0; attempt <= MAX_CREATE_STORE_RETRY; attempt++) {
      try {
        // Mỗi lần thử một transaction (P2002 làm hỏng transaction của nó). Khoá tư vấn theo chủ rồi đọc lại vai trò: thu hồi đại lý
        // chạy song song giữ cùng khoá nên loại/cờ đối tác của gian hàng mới luôn khớp vai trò chủ lúc ghi.
        return await this.prisma.$transaction(async (tx) => {
          await lockStoreOwner(tx, userId);
          const fresh = await tx.user.findUnique({ where: { id: userId }, select: { role: true } });
          if (fresh?.role !== 'AFFILIATE' && fresh?.role !== 'DEALER' && fresh?.role !== 'ADMIN') {
            throw new ForbiddenException('Chỉ tài khoản đối tác hoặc đại lý mới có quyền mở gian hàng.');
          }
          // Gian hàng trống của chính người này đã được gỡ chủ khi admin giao họ gian hàng khác (StorefrontOwnerService.changeOwner): nhận lại đúng
          // gian hàng đó (slug = mã giới thiệu của họ), không tạo mới trùng slug và không mất dữ liệu đã thêm vào đó.
          const released = await tx.storefront.findFirst({ where: { slug: baseSlug, ownerUserId: null }, include: STORE_INCLUDE });
          if (released) {
            return tx.storefront.update({
              where: { id: released.id },
              // Loại và cờ đối tác theo VAI TRÒ HIỆN TẠI (như lúc tạo mới): hạ vai trò xuống CTV trong lúc gian hàng bị gỡ chủ không để lại gian hàng MERCHANT có cờ đối tác.
              data: { ownerUserId: userId, type: fresh.role === 'DEALER' ? 'MERCHANT' : 'CTV', isPartner: fresh.role === 'DEALER' },
              include: STORE_INCLUDE,
            });
          }
          // Subdomain khởi tạo phải trống ở cả ba cột và không trùng mã giới thiệu của người khác. Slug luôn là mã của chính chủ nên giữ
          // nguyên: chỗ đọc ưu tiên slug nên link /s/<mã> luôn về đúng chủ.
          let subdomain = baseSlug;
          for (let counter = 1; ; counter++) {
            const taken = await tx.storefront.findFirst({
              where: { OR: [{ slug: subdomain }, { subdomain }, { customDomain: subdomain }] },
              select: { id: true },
            });
            // Hậu tố đi qua cùng bộ kiểm với đổi subdomain (mã người khác, tên thương hiệu, thời gian chờ nhả định danh).
            const blocked =
              !!taken ||
              (subdomain !== baseSlug &&
                (await assertIdentifierAvailable(tx, subdomain, '', cooldownDays, userId).then(
                  () => false,
                  (e: unknown) => {
                    if (e instanceof BadRequestException) return true;
                    throw e;
                  },
                )));
            if (!blocked) break;
            subdomain = `${baseSlug}-${counter}`;
          }
          return tx.storefront.create({
            data: {
              type: fresh.role === 'DEALER' ? 'MERCHANT' : 'CTV',
              isPartner: fresh.role === 'DEALER',
              slug: baseSlug,
              subdomain,
              ownerUserId: userId,
              title: ownerName ? `Gian hàng của ${ownerName}` : 'Gian hàng đối tác Tubu Tree',
              themeColor: '#16a34a',
              isPublished: false,
              publishedAt: null,
              collections: {
                create: {
                  title: 'Sản phẩm nổi bật',
                  sortOrder: 0,
                },
              },
            },
            include: STORE_INCLUDE,
          });
        }, { maxWait: 15_000, timeout: 60_000 });
      } catch (err) {
        if (isLockBusy(err)) throw new ServiceUnavailableException(LOCK_BUSY_MESSAGE);
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          const existing = await this.prisma.storefront.findFirst({
            where: { ownerUserId: userId },
            include: STORE_INCLUDE,
          });
          if (existing) return existing;

          const target = Array.isArray(err.meta?.target) ? (err.meta?.target as string[]) : [];
          if (target.includes('subdomain') && attempt < MAX_CREATE_STORE_RETRY) continue;
        }
        throw err;
      }
    }

    // Không thể tới đây trong thực tế (vòng for luôn return hoặc throw) — chỉ để TypeScript
    // thấy hàm luôn có giá trị trả về.
    throw new BadRequestException('Không thể tạo gian hàng, bạn thử lại nhé.');
  }

  async updateStore(userId: string, dto: UpdateStoreDto) {
    const store = await this.getOrCreateStore(userId);
    const cooldownDays =
      (await this.config?.get<number>('storefront.identifier_cooldown_days', DEFAULT_IDENTIFIER_COOLDOWN_DAYS)) ??
      DEFAULT_IDENTIFIER_COOLDOWN_DAYS;
    assertStorefrontImagesAllowed(dto, store);
    const partner = isPartnerStore(store);
    if ((dto.shippingFee !== undefined || dto.freeShipFrom !== undefined) && !partner) {
      throw new BadRequestException('Phí giao hàng chỉ áp dụng cho gian hàng đối tác tự giao hàng.');
    }

    // Kho gửi hàng/SĐT liên hệ chỉ có nghĩa với gian hàng tự giao; gian hàng CTV không lưu (SELLER-8).
    const selfShips = partner;
    const updateData: Prisma.StorefrontUpdateInput = {
      title: dto.title,
      headerNote: dto.headerNote,
      themeColor: dto.themeColor,
      bankName: dto.bankName,
      bankBin: dto.bankBin,
      bankAccountNo: dto.bankAccountNo,
      bankAccountName: dto.bankAccountName,
      ...(selfShips
        ? {
            warehouseAddress: dto.warehouseAddress,
            warehouseCity: dto.warehouseCity,
            warehouseDistrict: dto.warehouseDistrict,
            warehouseWard: dto.warehouseWard,
            warehousePhone: dto.warehousePhone,
          }
        : {}),
      avatarUrl: dto.avatarUrl,
      coverUrl: dto.coverUrl,
      ...(dto.shippingFee !== undefined ? { shippingFee: dto.shippingFee } : {}),
      ...(dto.freeShipFrom !== undefined ? { freeShipFrom: dto.freeShipFrom } : {}),
    };
    // Chuỗi rỗng = xoá (ví dụ gỡ tài khoản nhận đối soát), không lưu ''. Tên gian hàng là cột bắt buộc: không xoá được.
    for (const [key, v] of Object.entries(updateData)) {
      if (key !== 'title' && typeof v === 'string' && v.trim() === '') (updateData as Record<string, unknown>)[key] = null;
    }
    // Cổng này sửa cùng gian hàng với builder của CTV nên cũng phải để lại dấu cho admin xem lại.
    Object.assign(updateData, contentChangedPatch(store, updateData));

    // Cổng /merchant luôn gửi lại isPublished kèm mọi lần lưu: chỉ lúc đổi trạng thái mới kiểm điều kiện đăng và đụng tới mốc đăng,
    // không thì gian hàng cũ chưa có sản phẩm không lưu nổi tên, và gian hàng đang bị gỡ mất mốc đăng mà admin cần để đăng lại.
    const publishing = dto.isPublished === true && !store.isPublished;
    const unpublishing = dto.isPublished === false && store.isPublished;
    if (publishing) {
      await assertCanPublish(this.prisma, store);
      updateData.isPublished = true;
      updateData.publishedAt = new Date();
    } else if (unpublishing) {
      updateData.isPublished = false;
      updateData.publishedAt = null;
    }

    // Kiểm trùng chéo cột + mã giới thiệu chạy trong transaction ghi bên dưới (xem assertIdentifierAvailable).
    const identifiersToCheck: string[] = [];
    // Cổng gửi lại cả subdomain đang lưu mỗi lần bấm Lưu: giá trị không đổi thì không kiểm lại, kẻo gian hàng cũ có subdomain nay
    // thuộc từ khoá cấm không lưu nổi trường khác.
    if (dto.subdomain !== undefined && dto.subdomain.trim().toLowerCase() !== store.subdomain) {
      const cleanSub = normalizeSubdomain(dto.subdomain);
      identifiersToCheck.push(cleanSub);
      updateData.subdomain = cleanSub;
    }

    // Chưa dùng ở đường đọc: web chỉ xử lý subdomain, chưa ai phục vụ gian hàng theo customDomain. Vẫn lưu và kiểm trùng để tên miền không bị chiếm.
    if (dto.customDomain !== undefined) {
      if (dto.customDomain.trim() === '') {
        updateData.customDomain = null; // xoá tên miền riêng
      } else if (dto.customDomain.trim().toLowerCase() !== store.customDomain) {
        // Trước đây KHÔNG có validate/kiểm trùng nào cho customDomain — ghi thẳng chuỗi bất kỳ,
        // kể cả trùng subdomain/slug của gian hàng khác (P0-1).
        const cleanDomain = normalizeCustomDomain(dto.customDomain);
        identifiersToCheck.push(cleanDomain);
        updateData.customDomain = cleanDomain;
      }
    }

    // Ảnh đại diện/bìa https mới, hay đăng/ẩn gian hàng, đổi tập ảnh /img được đổi cỡ. Đánh dấu SAU mỗi lần ghi thành công: đánh dấu trước thì lần nạp lại
    // có thể chạy trước lúc ghi xong, xoá cờ rồi bỏ lỡ thay đổi.
    const registryChanged =
      (dto.avatarUrl !== undefined && dto.avatarUrl !== store.avatarUrl) ||
      (dto.coverUrl !== undefined && dto.coverUrl !== store.coverUrl) ||
      dto.isPublished !== undefined;
    const written = <T>(result: T): T => {
      if (registryChanged) this.imageStale?.markStale();
      return result;
    };
    const releasedPrevious = [store.subdomain, store.customDomain];
    const releasedNext = [
      updateData.subdomain === undefined ? store.subdomain : (updateData.subdomain as string | null),
      updateData.customDomain === undefined ? store.customDomain : (updateData.customDomain as string | null),
    ];
    if (identifiersToCheck.length > 0) {
      const newTitleLocked = typeof updateData.title === 'string' ? updateData.title : null;
      const whereLocked = { id: store.id, ownerUserId: userId, ...(dto.isPublished ? PUBLISH_WHERE_NOT_TAKEN_DOWN : {}) };
      try {
        return await this.prisma.$transaction(async (tx) => {
          for (const value of identifiersToCheck) {
            await assertIdentifierAvailable(tx, value, store.id, cooldownDays, store.ownerUserId);
          }
          await recordReleasedIdentifiers(tx, store.id, releasedPrevious, releasedNext);
          const updated = await tx.storefront.update({ where: whereLocked, data: updateData });
          if (newTitleLocked && newTitleLocked !== store.title) {
            await tx.product.updateMany({ where: { storefrontId: store.id, brand: store.title }, data: { brand: newTitleLocked } });
          }
          return updated;
        }).then(written);
      } catch (err) {
        await throwIfOwnerChanged(this.prisma, err, store.id, userId);
        if (dto.isPublished && isLostToTakeDown(err)) throw takenDownError(null);
        throw err;
      }
    }
    await recordReleasedIdentifiers(this.prisma, store.id, releasedPrevious, releasedNext);

    const newTitle = typeof updateData.title === 'string' ? updateData.title : null;
    const where = { id: store.id, ownerUserId: userId, ...(dto.isPublished ? PUBLISH_WHERE_NOT_TAKEN_DOWN : {}) };
    try {
      if (!newTitle || newTitle === store.title) {
        return written(await this.prisma.storefront.update({ where, data: updateData }));
      }
      // Tên nhãn của sản phẩm tự đăng chép từ tên gian hàng lúc đăng: đổi tên gian hàng thì đổi theo (R2-MERCHANT-7).
      const [updated] = await this.prisma.$transaction([
        this.prisma.storefront.update({ where, data: updateData }),
        this.prisma.product.updateMany({ where: { storefrontId: store.id, brand: store.title }, data: { brand: newTitle } }),
      ]);
      return written(updated);
    } catch (err) {
      await throwIfOwnerChanged(this.prisma, err, store.id, userId);
      if (dto.isPublished && isLostToTakeDown(err)) throw takenDownError(null);
      throw err;
    }
  }

  async publishStore(userId: string, isPublished: boolean) {
    const store = await this.getOrCreateStore(userId);
    if (Boolean(store.isPublished) === isPublished) return store;
    if (isPublished) await assertCanPublish(this.prisma, store);
    try {
      const updated = await this.prisma.storefront.update({
        where: { id: store.id, ...(isPublished ? PUBLISH_WHERE_NOT_TAKEN_DOWN : {}) },
        data: { isPublished, publishedAt: isPublished ? new Date() : null },
      });
      this.imageStale?.markStale();
      return updated;
    } catch (err) {
      if (isPublished && isLostToTakeDown(err)) throw takenDownError(null);
      throw err;
    }
  }

  /**
   * "Tạm nghỉ" (R2-MERCHANT-13): hàng tự giao của gian hàng không đặt được tới khi đối tác tắt; hàng "Tubu giao hộ" vẫn bán vì
   * kho Tubu giao. Khác "Xuất bản gian hàng" (chỉ ẩn trang gian hàng).
   */
  async setOrdersPaused(userId: string, paused: boolean) {
    const store = await this.assertCanSellOwnProducts(userId);
    return this.prisma.storefront.update({
      where: { id: store.id },
      data: { ordersPausedAt: paused ? (store.ordersPausedAt ?? new Date()) : null },
    });
  }

  async createProduct(userId: string, dto: CreateMerchantProductDto) {
    const store = await this.assertCanSellOwnProducts(userId);
    if (dto.salePrice != null && dto.salePrice >= dto.basePrice) {
      throw new BadRequestException(SALE_PRICE_NOT_BELOW_BASE);
    }
    // "Tubu giao hộ": giá và tồn theo biến thể Pancake; admin duyệt mới chuyển biến thể đó sang sản phẩm này.
    let link: LinkablePancakeVariation | null = null;
    if (dto.tubuFulfils) {
      if (!dto.pancakeCode?.trim()) throw new BadRequestException('Nhập mã biến thể Pancake để chọn "Tubu giao hộ".');
      link = await findLinkablePancakeVariation(this.prisma, dto.pancakeCode);
      if (!link) {
        throw new BadRequestException(
          'Mã biến thể Pancake không có trong danh mục của Tubu Tree hoặc đã được gian hàng khác liên kết. Bỏ chọn "Tubu giao hộ" để tự giao hàng.',
        );
      }
    }

    const baseSlug = slugify(dto.name) || 'san-pham';
    // Mã thời gian (8–9 ký tự) + 6 hex ngẫu nhiên (dùng chung cho slug và sku): hai sản phẩm đăng cùng một mili giây không đụng unique slug hay sku. Tối đa 200 + 1 + 9 + 6 = 216 ký tự, vừa PRODUCT_SLUG_MAX.
    const now = Date.now();
    const randomCode = randomBytes(3).toString('hex');
    const uniqueSlug = `${baseSlug}-${now.toString(36)}${randomCode}`;
    const sku = merchantSku(randomCode, now);
    const retailPrice = link ? link.retailPrice : dto.basePrice;
    const salePrice = link ? link.salePrice : (dto.salePrice ?? null);

    // PENDING_REVIEW: chưa bán được cho tới khi admin duyệt. Sản phẩm đối tác không mang mã Pancake nào (D4): hàng tự giao đi
    // hàng chờ của đối tác; hàng "Tubu giao hộ" nhận biến thể Pancake thật lúc duyệt.
    // Chèn dưới FOR KEY SHARE của dòng gian hàng rồi kiểm lại cờ (như checkout.assertPartnerStoresUnderLock): thu hồi đại lý giữ FOR UPDATE
    // cùng dòng này trước khi tắt cờ, nên hoặc sản phẩm bị từ chối, hoặc thu hồi thấy sản phẩm này và 409, không bao giờ cả hai cùng qua.
    // Thumbnail giữ nguyên data URL: sản phẩm chưa từng được duyệt thì endpoint ảnh chưa phát, màn duyệt của admin cần ảnh thật.
    // Đổi sang đường dẫn tới ảnh đầu là việc của lúc admin duyệt lần đầu (reviewMerchantProduct).
    const product = await this.prisma.$transaction(async (tx) => {
      await this.lockSellableStore(tx, store.id, userId);
      return tx.product.create({
        data: {
          name: dto.name,
          slug: uniqueSlug,
          pancakeId: null,
          fulfilment: 'MERCHANT',
          pancakeLinkCode: link?.pancakeId ?? null,
          brand: store.title,
          description: dto.description,
          shortDesc: dto.shortDesc,
          basePrice: retailPrice,
          salePrice,
          images: dto.images ?? [],
          thumbnail: dto.thumbnail ?? dto.images?.[0] ?? null,
          categoryIds: dto.categoryIds ?? [],
          tags: dto.tags ?? [],
          forSegment: dto.forSegment ?? [],
          ingredients: (dto.ingredients as Prisma.InputJsonValue) ?? undefined,
          certifications: dto.certifications ?? [],
          storefrontId: store.id,
          approvalStatus: 'PENDING_REVIEW',
          isActive: true,
          variations: {
            create: {
              pancakeId: null,
              sku,
              name: 'Mặc định',
              attributes: {},
              retailPrice,
              salePrice,
              stock: link ? 0 : (dto.stock ?? 0),
              isActive: true,
            },
          },
        },
        include: {
          variations: true,
        },
      });
    }, { maxWait: 15_000, timeout: 60_000 }).catch(throwIfLockBusy);
    if (product.images.length > 0 || product.thumbnail) this.imageStale?.markStale();

    await notifyAdmins(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      {
        template: 'OPS_MERCHANT_PRODUCT_PENDING',
        subject: `sản phẩm đối tác ${product.id} chờ duyệt`,
        data: () => ({ store: store.title, product_name: product.name, mode: linkModeLabel(link) }),
      },
    ).catch((e) => this.logger.warn(`Báo admin sản phẩm đối tác ${product.id} lỗi: ${safeErrorText(e)}`));

    // Tự động gắn vào bộ sưu tập thường đầu tiên của gian hàng (bộ COMBO không làm mặc định); bộ đã đủ MAX_ITEMS_PER_COLLECTION thì bỏ qua gắn,
    // sản phẩm vẫn được tạo (khách thêm tay vào bộ khác sau). Cùng khoá với đường thêm tay để không vượt trần khi hai lệnh chạy cùng lúc.
    const defaultCollection = store.collections.find((c) => c.kind !== 'COMBO');
    if (defaultCollection) {
      // Gắn mặc định là việc phụ: lỗi ở đây (kết nối, khoá) không được làm mất sản phẩm đã tạo; ghi cảnh báo, khách thêm tay vào bộ sau.
      await this.prisma
        .$transaction(async (tx) => {
          await lockCollection(tx, defaultCollection.id);
          const count = await tx.storefrontItem.count({ where: { collectionId: defaultCollection.id } });
          if (count >= MAX_ITEMS_PER_COLLECTION) return;
          await tx.storefrontItem.create({ data: { collectionId: defaultCollection.id, productId: product.id, sortOrder: await nextSortOrder(tx, defaultCollection.id) } });
        })
        .catch((e) => this.logger.warn(`Tự gắn sản phẩm đối tác ${product.id} vào bộ sưu tập lỗi (${e instanceof Error ? e.name : 'unknown'}; không in nội dung lỗi vì có thể mang giá trị cột).`));
    }

    return product;
  }

  /**
   * Sửa sản phẩm tự đăng. Giá, tồn kho, ngừng/mở bán có hiệu lực ngay. Đổi tên, mô tả, ảnh của sản phẩm ĐANG BÁN lưu thành bản
   * sửa chờ duyệt (`ProductEditDraft`): trang bán, giỏ khách và mã Pancake giữ nguyên nội dung đã duyệt cho tới khi admin duyệt
   * bản mới (R3-MERCHANT-4). Sản phẩm chưa bán được (chờ duyệt, bị từ chối, vừa gỡ liên kết) sửa thẳng và về/ở lại chờ duyệt.
   * Sản phẩm "Tubu giao hộ" lấy giá và tồn theo Pancake.
   */
  async updateProduct(userId: string, productId: string, dto: UpdateMerchantProductDto) {
    const store = await this.assertCanSellOwnProducts(userId);
    const product = await this.prisma.product.findFirst({
      where: { id: productId, storefrontId: store.id },
      include: { variations: { orderBy: { id: 'asc' } }, editDraft: true },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm của gian hàng bạn.');
    const tubuFulfilled = product.fulfilment === 'TUBU';
    const { codeChange, codeChanged, codeLink } = await this.resolvePancakeCodeChange(product, dto.pancakeCode);
    // Sản phẩm xin "Tubu giao hộ" chưa (hoặc không còn) liên kết: chờ admin duyệt để nhận biến thể Pancake. Bỏ mã (chuyển sang
    // tự giao) trong cùng lần sửa thì không còn chờ liên kết nên giá và tồn kho sửa được ngay.
    const effectiveCode = codeChange === undefined ? product.pancakeLinkCode : codeChange;
    const awaitingLink = !tubuFulfilled && !!effectiveCode;
    if ((tubuFulfilled || awaitingLink) && (dto.basePrice !== undefined || dto.salePrice !== undefined || dto.stock !== undefined)) {
      throw new BadRequestException('Sản phẩm Tubu giao hộ lấy giá và tồn kho theo kho Tubu (Pancake), không sửa tại đây.');
    }
    // Xin mã Pancake mới thì giá theo biến thể Pancake của mã đó, như lúc đăng (R5-PARTNER-2): thẻ duyệt của admin và danh sách
    // của đối tác không còn hiện giá của mã cũ cho tới khi duyệt.
    const pancakePrice = codeChanged && codeLink ? { base: codeLink.retailPrice, sale: codeLink.salePrice } : null;
    const basePrice = pancakePrice ? pancakePrice.base : (dto.basePrice ?? product.basePrice);
    // Bỏ mã Pancake (tự giao) kèm giá mới: giá khuyến mãi mang từ Pancake sang không còn giá trị, giá đối tác nhập là giá bán duy nhất.
    // Giữ nó thì khách bị tính giá khuyến mãi cũ trong khi danh sách của đối tác hiện giá mới, hoặc gặp 400 mà form không có ô sửa.
    const dropsPancakeSale = codeChange === null && dto.basePrice !== undefined && dto.salePrice === undefined;
    const salePrice = pancakePrice ? pancakePrice.sale : dto.salePrice === undefined ? (dropsPancakeSale ? null : product.salePrice) : dto.salePrice;
    // Lần sửa đụng tới giá (gửi giá gốc hoặc giá khuyến mãi) phải để giá khuyến mãi thấp hơn hẳn giá gốc, kể cả giá khuyến mãi cũ mang sang.
    // Lần sửa không đụng tới giá (đổi tên, mô tả) chỉ bị chặn khi giá khuyến mãi đã lưu cao hơn giá gốc: bằng nhau từ trước thì vẫn lưu được.
    const touchesPrice = typeof dto.salePrice === 'number' || dto.basePrice !== undefined;
    if (!pancakePrice && salePrice != null && (touchesPrice ? salePrice >= basePrice : salePrice > basePrice)) {
      throw new BadRequestException(SALE_PRICE_NOT_BELOW_BASE);
    }
    // Món đang hoặc sắp có suất Giờ vàng: đổi giá đang bán làm lệch mức giảm admin đã duyệt (giá nền tăng thì suất giảm quá sâu, hạ thì hết rẻ hơn).
    // Chỉ chặn khi giá thật sự đổi; gửi lại đúng giá cũ cùng tồn kho thì vẫn lưu.
    if (!tubuFulfilled && (basePrice !== product.basePrice || salePrice !== product.salePrice)) {
      const flash = await this.prisma.flashSaleItem.findFirst({
        where: { variation: { productId: product.id }, flashSale: { isActive: true, endAt: { gt: new Date() } } },
        select: { id: true, flashSale: { select: { title: true } } },
      });
      if (flash) {
        throw new BadRequestException(
          `Món này đang nằm trong Giờ vàng "${flash.flashSale.title}" nên chưa đổi giá được. Chờ Giờ vàng kết thúc, hoặc nhờ Tubu gỡ món khỏi Giờ vàng rồi đổi giá.`,
        );
      }
    }
    // Nội dung so sánh là bản sửa đang chờ (nếu có): sửa tiếp thì gộp vào bản chờ chứ không bắt đầu lại từ nội dung đang bán.
    const draft = product.editDraft;
    const baseline = contentOf(draft ?? product);
    const merged: ProductContent = {
      name: dto.name ?? baseline.name,
      description: dto.description ?? baseline.description,
      shortDesc: dto.shortDesc === undefined ? baseline.shortDesc : dto.shortDesc,
      images: dto.images ?? baseline.images,
      thumbnail: dto.thumbnail === undefined ? baseline.thumbnail : dto.thumbnail,
    };
    const contentChanged = !sameContent(merged, baseline);
    const imagesChanged = JSON.stringify(merged.images) !== JSON.stringify(product.images) || !sameThumbnail(merged, contentOf(product));
    // Mở bán lại sản phẩm đã gỡ liên kết, hoặc xin mã Pancake khác, thì admin duyệt lại để liên kết biến thể Pancake. Bỏ mã (tự
    // giao) giữ nguyên trạng thái duyệt: nội dung đã được duyệt, giá và tồn do gian hàng tự đặt như mọi sản phẩm tự giao.
    const requestsLink = awaitingLink && codeChanged && !!codeChange;
    // Duyệt xong là sản phẩm Tubu giao hộ nhận biến thể Pancake (và sản phẩm gốc có thể bị tắt): để sản phẩm còn ẩn từ lúc gỡ liên
    // kết thì SKU không còn bán ở đâu, nên xin mã mới đồng thời là mở bán lại (sản phẩm vẫn ẩn với khách cho tới khi được duyệt).
    if (requestsLink && dto.isActive === false) {
      throw new BadRequestException('Không thể vừa ngừng bán vừa xin mã Pancake mới: đổi mã sẽ gửi sản phẩm đi duyệt và mở bán lại.');
    }
    const relink = awaitingLink && product.approvalStatus === 'APPROVED' && (dto.isActive === true || requestsLink);
    const liveEdit = product.approvalStatus === 'APPROVED' && !relink;
    const revertsToLive = liveEdit && contentChanged && sameContent(merged, contentOf(product));
    const startsDraft = liveEdit && contentChanged && !revertsToLive && !draft;
    const reReview = !liveEdit && (contentChanged || relink || codeChanged) && product.approvalStatus !== 'PENDING_REVIEW';
    // Sau lần ghi này endpoint ảnh còn phát ảnh của sản phẩm không: đổi ảnh xoá `approvedAt` (xem ghi bên dưới) nên ảnh mới chưa phát.
    const publicAfterWrite = !imagesChanged && (product.approvalStatus === 'APPROVED' || product.approvedAt !== null);

    await this.prisma.$transaction(async (tx) => {
      if (codeChanged) {
        // Đổi mã có điều kiện theo mã đã đọc và chưa liên kết: admin duyệt (liên kết) cùng lúc thì không ghi đè mã lên sản phẩm
        // đã nhận biến thể Pancake khác.
        const swapped = await tx.product.updateMany({
          where: { id: product.id, fulfilment: { not: 'TUBU' }, pancakeLinkCode: product.pancakeLinkCode },
          data: { pancakeLinkCode: codeChange },
        });
        if (swapped.count === 0) throw new ConflictException('Sản phẩm vừa được duyệt hoặc đổi mã ở nơi khác. Tải lại rồi thử lại.');
      }
      // Ngừng bán sản phẩm đã liên kết: trả biến thể Pancake về sản phẩm gốc (R2-MERCHANT-1).
      if (tubuFulfilled && dto.isActive === false) {
        await unlinkTubuFulfilledVariation(tx, product.id, {
          actorId: userId,
          reason: 'Đối tác ngừng bán',
          deactivate: true,
        });
      }
      if (liveEdit && contentChanged) {
        if (revertsToLive) await tx.productEditDraft.deleteMany({ where: { productId: product.id } });
        else await tx.productEditDraft.upsert({ where: { productId: product.id }, create: { productId: product.id, ...merged }, update: { ...merged } });
      } else if (!liveEdit && draft) {
        await tx.productEditDraft.deleteMany({ where: { productId: product.id } });
      }
      // Ghi có điều kiện theo trạng thái duyệt đã đọc: admin duyệt giữa lúc đối tác đọc và ghi thì nội dung mới không được ghi thẳng
      // lên sản phẩm đã lên sàn mà chưa ai xem (R5-PARTNER-1) — đối tác tải lại rồi sửa, bản sửa khi đó vào bản chờ duyệt.
      try {
        await tx.product.update({
          where: { id: product.id, approvalStatus: product.approvalStatus },
          data: {
            isActive: requestsLink ? true : dto.isActive,
            ...(tubuFulfilled ? {} : { basePrice, salePrice }),
            // Sản phẩm đang bán: nội dung đang bán không đổi cho tới khi duyệt; lời từ chối bản sửa cũ hết nghĩa khi gửi bản mới.
            ...(liveEdit ? (contentChanged ? { rejectReason: null } : {}) : contentChanged || draft ? { ...merged, thumbnail: storedThumbnailOf(product.id, merged.thumbnail, merged.images[0], publicAfterWrite) } : {}),
            ...(reReview
              ? {
                  approvalStatus: 'PENDING_REVIEW' as const,
                  rejectReason: null,
                  ...(product.approvalStatus === 'APPROVED' && !product.approvedAt ? { approvedAt: new Date() } : {}),
                }
              : {}),
            ...(!liveEdit && imagesChanged ? { approvedAt: null } : {}),
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
          throw new ConflictException('Sản phẩm vừa được duyệt hoặc đổi trạng thái ở nơi khác. Tải lại rồi sửa lại.');
        }
        throw err;
      }
      const first = product.variations[0];
      if (!tubuFulfilled && first) {
        await tx.variation.update({
          where: { id: first.id },
          data: {
            retailPrice: basePrice,
            salePrice,
            ...(dto.stock !== undefined ? { stock: dto.stock } : {}),
            ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          },
        });
      }
    });
    // Sản phẩm đang bán chỉ đổi ảnh trong bản chờ duyệt (không vào danh sách ảnh); các trường hợp còn lại ảnh mới đã ghi vào sản phẩm.
    // Giá tự giao, bật/tắt bán và gỡ liên kết vừa ghi thẳng lên sản phẩm đang bán: bộ lọc "Đang ưu đãi" đọc lại ngay.
    markCardPricesChanged();
    if (!liveEdit && imagesChanged) this.imageStale?.markStale();
    if (reReview || startsDraft) {
      await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        {
          template: startsDraft ? 'OPS_MERCHANT_PRODUCT_EDIT_PENDING' : 'OPS_MERCHANT_PRODUCT_PENDING',
          subject: `sản phẩm đối tác ${product.id} sửa nội dung`,
          data: () => ({
            store: store.title,
            product_name: merged.name,
            mode: tubuFulfilled || awaitingLink ? 'Tubu giao hộ' : 'Đối tác tự giao',
          }),
        },
      ).catch((e) => this.logger.warn(`Báo admin sản phẩm đối tác ${product.id} lỗi: ${safeErrorText(e)}`));
    }
    return withPendingEdit(
      await this.prisma.product.findUniqueOrThrow({ where: { id: product.id }, include: { variations: { orderBy: VARIATION_ORDER_BY }, editDraft: true } }),
    );
  }

  /**
   * Đổi hoặc bỏ mã Pancake của sản phẩm chưa liên kết (đã gỡ liên kết, chờ duyệt hoặc bị từ chối vì mã đã có chủ): trước đây mã chỉ
   * đặt được lúc đăng nên sản phẩm kẹt ở "chờ liên kết" mãi. `codeChange`: undefined = không đụng tới mã, null = bỏ mã (tự giao),
   * chuỗi = mã mới đã kiểm còn liên kết được. Sản phẩm đang liên kết phải ngừng bán (gỡ liên kết) trước. Sản phẩm tự giao chưa có
   * mã không đổi sang giao hộ bằng cách thêm mã: duyệt liên kết sẽ xoá biến thể của sản phẩm, mà biến thể đó có thể đã có đơn.
   */
  private async resolvePancakeCodeChange(
    product: { id: string; fulfilment: string; pancakeLinkCode: string | null },
    requested: string | null | undefined,
  ): Promise<{ codeChange: string | null | undefined; codeChanged: boolean; codeLink: LinkablePancakeVariation | null }> {
    if (requested === undefined) return { codeChange: undefined, codeChanged: false, codeLink: null };
    const wanted = requested?.trim() || null;
    if (wanted === (product.pancakeLinkCode ?? null)) return { codeChange: undefined, codeChanged: false, codeLink: null };
    if (product.fulfilment === 'TUBU') {
      throw new BadRequestException('Sản phẩm đang được Tubu giao hộ. Ngừng bán sản phẩm để gỡ liên kết trước khi đổi hoặc bỏ mã Pancake.');
    }
    if (wanted === null) return { codeChange: null, codeChanged: true, codeLink: null };
    if (!product.pancakeLinkCode) {
      throw new BadRequestException('Sản phẩm tự giao không đổi sang Tubu giao hộ được. Đăng sản phẩm mới và chọn "Tubu giao hộ" kèm mã Pancake.');
    }
    const link = await findLinkablePancakeVariation(this.prisma, wanted, product.id);
    if (!link) {
      throw new BadRequestException(
        'Mã biến thể Pancake không có trong danh mục của Tubu Tree hoặc đã được gian hàng khác liên kết. Bỏ mã để chuyển sang tự giao hàng.',
      );
    }
    return { codeChange: link.pancakeId, codeChanged: link.pancakeId !== product.pancakeLinkCode, codeLink: link };
  }

  /** Ngừng bán (không xoá: đơn cũ, đánh giá, đối soát vẫn trỏ tới sản phẩm). */
  async stopSellingProduct(userId: string, productId: string) {
    return this.updateProduct(userId, productId, { isActive: false });
  }

  // Bug 3: trước đây không có take/skip — merchant đăng quá `limit` mặc định của DB không bao
  // giờ xem hết được sản phẩm của chính mình (và danh sách bán lại). Nay phân trang thật, dùng
  // chung page/limit cho cả 2 danh sách (own + resell) vì cả 2 đến từ 1 request/1 màn hình.
  async listMyProducts(userId: string, page = 1, limit = 20) {
    const [store, role] = await Promise.all([this.getOrCreateStore(userId), this.getCallerRole(userId)]);
    const { skip, take } = skipTake(page, limit);

    const ownWhere: Prisma.ProductWhereInput = { storefrontId: store.id };
    const resellWhere: Prisma.StorefrontItemWhereInput = {
      collection: { storefrontId: store.id },
      // `storefrontId <> id` ra NULL với món Tubu (storefrontId NULL) nên phải cho NULL qua rõ ràng.
      product: { OR: [{ storefrontId: null }, { storefrontId: { not: store.id } }] },
    };

    // 1. Sản phẩm do merchant tự đăng
    // 2. Sản phẩm Tubu Tree chọn bán lại (thông qua StorefrontItem)
    const [ownTotal, ownProducts, resellTotal, resellItems] = await Promise.all([
      this.prisma.product.count({ where: ownWhere }),
      this.prisma.product.findMany({
        where: ownWhere,
        // Cùng createdAt (nhập lô, createMany) thì id phân định: nếu không trang sau lặp hoặc sót.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { variations: { orderBy: VARIATION_ORDER_BY }, editDraft: true },
        skip,
        take,
      }),
      // Món nằm ở hai bộ sưu tập chỉ tính và hiện một lần: đếm và lấy theo productId, không theo dòng.
      this.prisma.storefrontItem.findMany({ where: resellWhere, distinct: ['productId'], select: { productId: true } }).then((rows) => rows.length),
      this.prisma.storefrontItem.findMany({
        where: resellWhere,
        distinct: ['productId'],
        // Có skip/take thì phải có thứ tự ổn định, nếu không trang sau lặp hoặc sót món.
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        include: {
          product: {
            include: { variations: { orderBy: VARIATION_ORDER_BY } },
          },
        },
        skip,
        take,
      }),
    ]);

    const resellProducts = resellItems.map((item) => item.product);
    const held = await this.heldForUnshipped(store.id, ownProducts.flatMap((p) => p.variations.map((v) => v.id)));
    const ownShaped = ownProducts.map((p) => ({
      ...withPendingEdit(p),
      // Ô "Tồn kho" là số còn bán được: đơn tự giao chưa gửi đã trừ khỏi đó (R2-MERCHANT-9).
      heldQty: p.variations.reduce((sum, v) => sum + (held.get(v.id) ?? 0), 0),
      linkState: p.fulfilment === 'TUBU' && p.pancakeLinkCode ? 'LINKED' : p.pancakeLinkCode ? 'AWAITING' : null,
    }));
    // P0 A5-05 (docs/audit-2026-09): đăng ký CTV (AFFILIATE) chỉ 1 chạm, không duyệt — không được
    // đọc dealerPrices (giá sỉ theo bậc đại lý) hay affiliateRate (%) của BẤT KỲ sản phẩm nào.
    // DEALER (hồ sơ admin duyệt) và ADMIN vẫn cần các trường này (đại lý xem giá sỉ là tính năng
    // có chủ đích ở /dealer) nên chỉ ẩn với đúng role AFFILIATE.
    const shouldHidePricingInternals = role === 'AFFILIATE';

    return {
      ownProducts: shouldHidePricingInternals ? this.stripPricingInternals(ownShaped) : ownShaped,
      resellProducts: shouldHidePricingInternals ? this.stripPricingInternals(resellProducts) : resellProducts,
      meta: { page, limit, ownTotal, resellTotal },
    };
  }

  /** Số đơn vị của đơn gian hàng tự giao đã đặt mà chưa gửi đi, theo biến thể. */
  private async heldForUnshipped(storefrontId: string, variationIds: string[]): Promise<Map<string, number>> {
    if (variationIds.length === 0) return new Map();
    const rows = await this.prisma.orderItem.groupBy({
      by: ['variationId'],
      where: {
        variationId: { in: variationIds },
        order: {
          fulfiller: 'MERCHANT',
          fulfillerStorefrontId: storefrontId,
          status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED'] },
        },
      },
      _sum: { quantity: true },
    });
    return new Map(rows.map((r) => [r.variationId, r._sum.quantity ?? 0]));
  }

  /** Bỏ hẳn key dealerPrices/affiliateRate (không chỉ set null) khỏi variations — xem A5-05. */
  private stripPricingInternals<P extends { variations: Array<Record<string, unknown>> }>(products: P[]) {
    return products.map((p) => ({
      ...p,
      variations: p.variations.map(({ dealerPrices: _dealerPrices, affiliateRate: _affiliateRate, ...safe }) => safe),
    }));
  }

  async addResellProduct(userId: string, productId: string, collectionId?: string) {
    const store = await this.getOrCreateStore(userId);
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, name: true, isActive: true, approvalStatus: true, affiliateBlocked: true, storefrontId: true },
    });
    // Cùng luật với đường CTV (storefront.service addItem): món admin chặn bán qua gian hàng không bán lại được.
    if (!product || !product.isActive || product.affiliateBlocked || product.approvalStatus !== 'APPROVED') {
      throw new BadRequestException('Sản phẩm không khả dụng để bán lại.');
    }

    // Không chọn bộ sưu tập thì lấy bộ thường đầu tiên: bộ COMBO không nhận hàng đối tác nên không làm mặc định.
    const targetColId = collectionId ?? store.collections.find((c) => c.kind !== 'COMBO')?.id ?? store.collections[0]?.id;
    if (!targetColId) {
      throw new BadRequestException('Gian hàng chưa có bộ sưu tập sản phẩm.');
    }
    // IDOR (P1-1, docs/2026-09-08-review-progress.md): collectionId đến từ body — trước đây
    // KHÔNG kiểm nó thuộc CHÍNH gian hàng của caller. Id collection của gian hàng khác lộ qua
    // trang public (GET /storefront/public/:slug trả collections[].id), đủ để chèn sản phẩm
    // thẳng vào gian hàng người khác. store.collections đã include sẵn ở getOrCreateStore.
    if (collectionId && !store.collections.some((c) => c.id === collectionId)) {
      throw new BadRequestException('Bộ sưu tập không thuộc gian hàng của bạn.');
    }

    const targetCol = store.collections.find((c) => c.id === targetColId);
    if (targetCol?.kind === 'COMBO' && isPartnerOwnedProduct(product)) throw partnerGoodsError('COMBO', product.name);

    // Không có unique (collectionId, productId) và không muốn thêm migration: khoá advisory theo bộ sưu tập để kiểm trùng, đếm và tạo
    // thành một khối. Bấm đúp thì lệnh sau thấy dòng của lệnh trước và trả đúng dòng đó (không tạo trùng, không trùng sortOrder).
    return this.prisma.$transaction(async (tx) => {
      await lockCollection(tx, targetColId);
      const existing = await tx.storefrontItem.findFirst({ where: { collectionId: targetColId, productId } });
      if (existing) return existing;
      const count = await tx.storefrontItem.count({ where: { collectionId: targetColId } });
      if (count >= MAX_ITEMS_PER_COLLECTION) {
        throw new BadRequestException(`Mỗi bộ sưu tập chỉ được thêm tối đa ${MAX_ITEMS_PER_COLLECTION} sản phẩm.`);
      }
      return tx.storefrontItem.create({ data: { collectionId: targetColId, productId, sortOrder: await nextSortOrder(tx, targetColId) } });
    });
  }

  async removeResellProduct(userId: string, productId: string) {
    const store = await this.getOrCreateStore(userId);
    await this.prisma.storefrontItem.deleteMany({
      where: {
        collection: { storefrontId: store.id },
        productId,
      },
    });
    return { ok: true };
  }

  private async merchantOrderScope(userId: string): Promise<MerchantOrderScope> {
    const store = await this.getOrCreateStore(userId);
    const [variations, links] = await Promise.all([
      this.prisma.variation.findMany({ where: { product: { storefrontId: store.id } }, select: { id: true } }),
      this.prisma.merchantPancakeLink.findMany({
        where: { storefrontId: store.id },
        select: { variationId: true, linkedAt: true, unlinkedAt: true },
      }),
    ]);
    const linked = new Set(links.map((l) => l.variationId));
    return {
      storeId: store.id,
      isPartner: isPartnerStore(store),
      ownVariationIds: variations.map((v) => v.id).filter((id) => !linked.has(id)),
      links,
    };
  }

  /**
   * Bug 4: một hàm dùng chung cho listMerchantOrders và updateMerchantOrderStatus (biến kiểm soát truy cập).
   *
   * Gian hàng đối tác (MERCHANT) chỉ thấy đơn có dòng hàng của mình: biến thể tự tạo, hoặc biến thể Pancake "Tubu giao hộ"
   * trong khoảng [linkedAt, unlinkedAt) — đơn của SKU đó trước khi liên kết là đơn của Tubu/nhãn cũ (R2-MERCHANT-5). Gian hàng
   * CTV giữ cách cũ: đơn khách đặt qua gian hàng (khoá ngoại chốt lúc đặt, SELLER-5) để CTV theo dõi hoa hồng.
   *
   * OR rỗng = điều kiện luôn sai trong Prisma, nên gian hàng chưa có gì tự nhiên ra danh sách rỗng.
   *
   * Đơn gian hàng này tự giao mà khách chuyển khoản trước chưa trả thì ẩn; CTV có đơn qua gian hàng mình vẫn thấy.
   */
  private orderWhereOf(scope: MerchantOrderScope): Prisma.OrderWhereInput {
    const or: Prisma.OrderWhereInput[] = [];
    if (!scope.isPartner) or.push({ storefrontId: scope.storeId });
    if (scope.ownVariationIds.length > 0) or.push({ items: { some: { variationId: { in: scope.ownVariationIds } } } });
    for (const l of scope.links) {
      or.push({
        createdAt: { gte: l.linkedAt, ...(l.unlinkedAt ? { lt: l.unlinkedAt } : {}) },
        items: { some: { variationId: l.variationId } },
      });
    }
    return { OR: or, NOT: { ...VISIBLE_TO_PARTNER_WHERE.NOT, fulfillerStorefrontId: scope.storeId } };
  }

  private async resolveMerchantOrderFilter(userId: string): Promise<Prisma.OrderWhereInput> {
    return this.orderWhereOf(await this.merchantOrderScope(userId));
  }

  // Bug 3: `take: 50` không kèm `skip` — merchant có trên 50 đơn không bao giờ xem được đơn cũ
  // hơn. Nay phân trang thật kèm meta {total, page, limit}.
  async listMerchantOrders(userId: string, status?: string, page = 1, limit = 20) {
    const [scope, role] = await Promise.all([this.merchantOrderScope(userId), this.getCallerRole(userId)]);
    const where: Prisma.OrderWhereInput = {
      ...this.orderWhereOf(scope),
      ...(status ? { status: status as never } : {}),
    };

    const [total, data] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        select: MERCHANT_ORDER_SELECT,
        ...skipTake(page, limit),
      }),
    ]);

    // Gian hàng đối tác: chỉ dòng hàng của mình, không tổng đơn hay dòng của nhãn khác — trừ đơn chính gian hàng tự giao
    // (cả đơn là hàng của gian hàng). `selfFulfilled` để màn hình chỉ sang tab Đơn cần giao thay vì ghi "Do kho Tubu xử lý".
    const scoped = data.map(({ fulfiller, fulfillerStorefrontId, ...order }) => {
      const selfFulfilled = fulfiller === 'MERCHANT' && fulfillerStorefrontId === scope.storeId;
      if (!scope.isPartner || selfFulfilled) {
        return { ...order, items: order.items.map(({ variationId: _v, ...it }) => it), selfFulfilled, partial: false };
      }
      const own = order.items.filter((it) => ownsLine(scope, it, order.createdAt));
      return {
        ...order,
        subtotal: null,
        discount: null,
        shippingFee: null,
        total: null,
        ownTotal: own.reduce((sum, it) => sum + it.total, 0),
        items: own.map(({ variationId: _v, ...it }) => it),
        selfFulfilled,
        partial: own.length < order.items.length,
      };
    });

    // P0 A5-04 = A6-36 (docs/audit-2026-09): chỉ ADMIN mới thấy tên/SĐT/địa chỉ đầy đủ của khách —
    // xem lý do đầy đủ ở maskShippingAddress(). DEALER/AFFILIATE đều bị che như nhau. Gian hàng đối tác (MERCHANT) không nhận
    // tài khoản người mua dưới bất kỳ dạng nào: người nhận cần để giao hàng nằm ở tab Đơn cần giao (R5-PARTNER-6).
    type ScopedOrder = (typeof scoped)[number];
    const shaped: Array<Omit<ScopedOrder, 'user'> & { user?: ScopedOrder['user'] }> =
      role === 'ADMIN'
        ? scoped
        : scoped.map(({ user, ...order }) => ({
            ...order,
            ...(scope.isPartner
              ? {}
              : { user: user ? { ...user, fullName: maskFullName(user.fullName), phone: maskPhoneOrNull(user.phone) } : user }),
            shippingAddress: maskShippingAddress(order.shippingAddress),
          }));

    return paginated(shaped, page, limit, total);
  }

  async updateMerchantOrderStatus(userId: string, orderId: string, status: string) {
    // P0 A5-03 = A6-02 (docs/audit-2026-09/05-ctv-dealer-staff.md, 06-web.md): CTV/đại lý tự bấm
    // chuyển đơn "Đã đóng gói→Đang giao→Đã giao" (cả CANCELLED/RETURNED) cho MỌI đơn gắn gian hàng
    // của mình — kể cả đơn do kho Tubu thật sự xử lý (mọi đơn đều bị đẩy Pancake vô điều kiện, xem
    // A5-34: checkout.service.ts không rẽ nhánh theo storefront/product nguồn gốc), khoá hoa hồng +
    // cộng điểm Xanh dựa trên lời tự khai "đã giao" có thể giả. Không có cờ "tự giao hàng đã xác
    // minh" nào trong schema hiện tại để phân biệt "đối tác thật sự tự đóng gói & giao" khỏi "đơn
    // CTV referral, kho Tubu giao" — mặc định AN TOÀN là chặn hẳn tự chuyển trạng thái qua cổng
    // /merchant cho DEALER lẫn AFFILIATE. ADMIN vẫn được (đã có toàn quyền qua /admin sẵn, không
    // phải bên tự-báo-cáo có lợi ích tài chính trong đơn).
    // TODO(nghiệp vụ, cần thiết kế riêng — KHÔNG tự thêm cờ/migration trong bản vá khẩn cấp này):
    // nếu sau này có nhãn/đại lý THẬT SỰ tự giao hàng, cần một cờ do admin bật rõ ràng (ví dụ trên
    // Storefront hoặc Brand) rồi thay điều kiện dưới đây bằng kiểm tra cờ đó.
    const role = await this.getCallerRole(userId);
    if (role !== 'ADMIN') {
      // Đơn không thuộc gian hàng của người gọi (kể cả đơn tự giao của gian hàng khác) thì không được biết nó có tồn tại.
      const scope = await this.merchantOrderScope(userId);
      const own = await this.prisma.order.findFirst({
        where: { id: orderId, ...this.orderWhereOf(scope) },
        select: { id: true, fulfiller: true, fulfillerStorefrontId: true },
      });
      if (!own) throw new NotFoundException('Không tìm thấy đơn của gian hàng bạn.');
      if (own.fulfiller === 'MERCHANT' && scope.storeId && own.fulfillerStorefrontId === scope.storeId) {
        throw new ForbiddenException(MERCHANT_SELF_SHIP_USE_FULFIL_TAB);
      }
      throw new ForbiddenException(
        'Đơn hàng do kho Tubu Tree xử lý giao nhận; đối tác không thể tự chuyển trạng thái tại đây.',
      );
    }

    const ALLOWED = ['CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED', 'RETURNED', 'CANCELLED'];
    if (!ALLOWED.includes(status)) {
      throw new BadRequestException(`Trạng thái "${status}" không hợp lệ.`);
    }

    const filter = await this.resolveMerchantOrderFilter(userId);

    const order = await this.prisma.order.findFirst({
      where: {
        id: orderId,
        ...filter,
      },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng thuộc quyền quản lý của bạn.');

    // Trước đây ghi status trực tiếp — không guard transition (DELIVERED có thể bị lùi về
    // CONFIRMED rồi khách tự hủy lại, hoàn tiền/restock lần 2 trên đơn đã giao — P0-1) VÀ
    // không cộng/đảo điểm Xanh + hoa hồng CTV (đơn CTV tự đổi DELIVERED/CANCELLED không bao
    // giờ credit/reverse — mất vĩnh viễn, P1-1). Ủy quyền cho OrderStatusService — cùng nguồn
    // ghi status với admin/pancake. Xem docs/2026-09-08-review-progress.md.
    let updated;
    const outcome = manualOutcome();
    try {
      updated = await this.orderStatus.setStatus(order.id, status as OrderStatus, {
        actorType: 'MERCHANT',
        actorId: userId,
        outcome,
      });
    } catch (err) {
      toHttpBadRequest(err);
    }
    await assertManualStatusChange(this.prisma, order, status, outcome);
    return updated;
  }
}
