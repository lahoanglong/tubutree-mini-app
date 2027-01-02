import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  Logger,
} from '@nestjs/common';
import { COUPON_SOURCE_MEMBER_AUTO } from './coupon-source';
import { touchCartRow } from './cart-touch';
import type { Prisma } from '@prisma/client';
import {
  CART_WAITING_ENABLED_KEY,
  FLOWER_STOREFRONT_SLUG,
  cartLineStock,
  isChodeliMuaHoSku,
  isChodeliProduct,
  strikePrice,
  type QuantityTier,
} from '@tubutree/shared-types';
import {
  applyQuantityTiers,
  effectiveQuantityTiers,
  loadDefaultQuantityTiers,
} from '../pricing/quantity-tiers';
import { PrismaService } from '../../prisma/prisma.service';
import { assertOrderingOpen, orderingPaused } from '../checkout/ordering-pause';
import { hasActiveTestGrant } from '../checkout/order-test-grant';
import {
  CouponMinOrderError,
  CouponsService,
  normalizeCouponCode,
  type CouponUserFacts,
} from '../coupons/coupons.service';
import { CouponClaimService } from '../coupons/coupon-claim.service';
import { SystemConfigService } from '../system-config/system-config.service';
import {
  calcTierDiscount,
  firstOrderFreeShipFrom,
  freeShipThreshold,
  tierDiscountPctOf,
} from '../pricing/pricing.service';
import {
  combinedRedeemCap,
  COUPON_CAP_ZERO_REASON,
  couponCapNote,
  loadRedeemPct,
} from '../pricing/redeem-cap';
import { FlashSaleService } from '../flash-sale/flash-sale.service';
import { priceFlashLine } from '../flash-sale/flash-line-price';
import { publicSoldPct } from '../flash-sale/flash-active';
import { AnalyticsEventsService } from '../analytics/analytics-events.service';
import { ComboService, goodsAfterComboOf, type ComboGroup } from '../storefront/combo.service';
import {
  applyGreenBox,
  comboKeyIds,
  greenBoxLineOf,
  greenBoxSummary,
  loadGreenBoxSettings,
  yieldGreenBoxToCoupon,
} from '../bundles/green-box';
import type { CartComboGroup } from '@tubutree/shared-types';
import { CHODELI_STOREFRONT_ID_KEY } from '../integrations/chodeli/chodeli-flags';
import { resolvePublishedStorefront } from '../storefront/resolve-storefront';
import { loadPublicVisibility } from '../storefront/public-visibility';
import { AffiliateService } from '../affiliate/affiliate.service';
import { resolveAttribution } from '../checkout/attribution';
import { prefetch } from '../../common/prefetch';
import { COUNTED_ORDER_WHERE } from '../../common/first-order';
import { AddItemDto, MAX_ITEM_QUANTITY } from './dto/cart.dto';
import { batchStockMessage, cartBatchRejected } from './cart.batch-error';
import { overStockText } from './cart.stock-message';
import { isSellableVariation, productDiscontinuedError } from './sellable';
import { isPartnerOwnedVariation } from './partner-goods';
import { zoneFreeShipFrom } from './zone-free-ship';
import { DEFAULT_MERCHANT_SHIPPING_FEE } from '../merchant/merchant-config';
import {
  COUPON_ZERO_DISCOUNT_REASON,
  couponFlashExcludedNotice,
  couponNotAppliedNotice,
  couponShortfallOf,
  couponRejectReason,
  couponRejectedWithFlash,
} from '../coupons/coupon-notice';
import {
  fulfillerOf,
  merchantStoreUnavailableReason,
  storeUnavailableOnAddMessage,
} from '../checkout/checkout-split';
import { isPartnerStore } from '../merchant/partner-store';
import { publicImage } from '../../common/public-image';
import { safeErrorText } from '../../common/prisma-log-safe';

const ADD_ITEM_INCLUDE = {
  product: {
    select: {
      isActive: true,
      approvalStatus: true,
      name: true,
      fulfilment: true,
      storefront: {
        select: {
          title: true,
          type: true,
          ordersPausedAt: true,
          isPartner: true,
          owner: { select: { role: true, isBlocked: true } },
        },
      },
    },
  },
} satisfies Prisma.VariationInclude;
/**
 * Cột giỏ, báo giá và đặt đơn đọc từ dòng giỏ. Không dùng `include` trần: nó kéo cả `description`/`images` (base64 tới ~1,5 triệu ký tự
 * mỗi ảnh) của sản phẩm và `dealerPrices`/`affiliateRate` của phân loại cho mỗi dòng, mà không đường nào của giỏ đọc đến.
 */
const CART_ITEM_SELECT = {
  id: true,
  variationId: true,
  quantity: true,
  variation: {
    select: {
      productId: true,
      name: true,
      sku: true,
      isActive: true,
      pancakeId: true,
      retailPrice: true,
      salePrice: true,
      stock: true,
      weight: true,
      product: {
        select: {
          isActive: true,
          approvalStatus: true,
          name: true,
          brand: true,
          slug: true,
          thumbnail: true,
          fulfilment: true,
          storefrontId: true,
          quantityTiers: true,
          storefront: {
            select: {
              slug: true,
              title: true,
              ownerUserId: true,
              type: true,
              ordersPausedAt: true,
              isPartner: true,
              shippingFee: true,
              freeShipFrom: true,
              owner: { select: { role: true, isBlocked: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.CartItemSelect;

type AddableVariation = Prisma.VariationGetPayload<{ include: typeof ADD_ITEM_INCLUDE }>;
export type AddItemsOutcome =
  | { ok: true; toppedUp?: number }
  | { ok: false; error: 'UNAVAILABLE' | 'STOCK' };

/** Khoá của một lần mua lại đơn. `lines` nhận kết quả đã chốt, trả kết quả từng dòng để lưu cạnh khoá: gửi lại thì khách nhận đúng kết quả lần đầu. */
export interface AddItemsClaim {
  key: string;
  content: string;
  lines: (outcomes: AddItemsOutcome[]) => object[];
}

/** `game_action_keys.action` của thêm giỏ (một món, cả bộ hay mua lại đơn). Bảng này được dọn sau 30 ngày. */
const CART_ADD_ACTION = 'cart-add';

type CartAddLine = Pick<AddItemDto, 'variationId' | 'quantity'>;

/** Nội dung lần thêm lưu cạnh khoá, để nhận ra cùng khoá mà khác món. Thứ tự dòng không tính. */
const cartAddContent = (lines: readonly CartAddLine[]): string =>
  lines
    .map((l) => `${l.variationId}:${l.quantity}`)
    .sort()
    .join('|');

@Injectable()
export class CartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly coupons: CouponsService,
    private readonly config: SystemConfigService,
    private readonly flashSale: FlashSaleService,
    private readonly analytics: AnalyticsEventsService,
    private readonly combo: ComboService,
    // @Optional: test dựng tay không truyền (không có thì không tra "chạm" giới thiệu); AffiliateModule là @Global.
    @Optional() private readonly affiliate?: AffiliateService,
    // @Optional: như trên (không có thì mã thẻ hộp hàng phải nhận qua link trước); CouponsModule là @Global.
    @Optional() private readonly claims?: CouponClaimService,
  ) {}

  /** Khoá tạm ngưng đặt hàng cũng chặn thêm vào giỏ; vai đọc từ DB. Giỏ sẵn có giữ nguyên. */
  private async assertAddOpen(userId: string): Promise<void> {
    if (!(await orderingPaused(this.config)) || (await hasActiveTestGrant(this.prisma, userId))) return;
    await assertOrderingOpen(this.config, async () => (await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } }))?.role);
  }

  private async ensureCart(userId: string): Promise<string> {
    try {
      const cart = await this.prisma.cart.upsert({
        where: { userId },
        update: {},
        create: { userId },
      });
      return cart.id;
    } catch (err) {
      // Hai lượt đầu tiên của khách chưa có giỏ (nhấn đúp, hai tab) cùng tạo dòng carts: lượt thua vi phạm unique userId (P2002).
      // Giỏ đã có do lượt kia tạo nên đọc lại thay vì trả 500.
      if ((err as { code?: string }).code !== 'P2002') throw err;
      return (await this.prisma.cart.findUniqueOrThrow({ where: { userId } })).id;
    }
  }

  /**
   * Gian hàng ghi công hiệu lực của khách: slug khách gửi, rơi về "chạm" giới thiệu còn hạn khi không gửi/không khớp — cùng hàm
   * với báo giá và đặt đơn (checkout/attribution.ts), nên cùng khách ra cùng combo ở cả ba nơi.
   */
  async attributedSlug(userId: string, storefrontSlug?: string): Promise<string | undefined> {
    if (!this.affiliate) return storefrontSlug;
    const { storefront } = await resolveAttribution(this.prisma, this.affiliate, userId, {
      storefrontSlug,
    });
    return storefront?.slug;
  }

  /**
   * `storefrontSlug`: gian hàng đang ghi công (cùng chuỗi FE gửi cho báo giá). Có thì giỏ trừ combo của gian hàng đó và tính mã trên
   * phần hàng sau combo, đúng như checkout; không có thì rơi về "chạm" giới thiệu như checkout. `null` = không tra ghi công
   * (đường nội bộ của checkout đã tự resolve).
   */
  async getCart(userId: string, storefrontSlug?: string | null) {
    // Ghi công (tra "chạm" giới thiệu) chạy song song với lúc đọc giỏ; giá giỏ chỉ cần gian hàng ở bước combo.
    return this.priceCart(
      userId,
      storefrontSlug === null ? undefined : prefetch(this.attributedSlug(userId, storefrontSlug)),
    );
  }

  /**
   * Giá của MỘT PHẦN giỏ (khách chọn vài dòng để mua): combo, mã và giảm hạng tính trên đúng các dòng đã chọn, cùng hàm và cùng
   * thứ tự với báo giá/đặt đơn có `itemIds` (combo chỉ áp khi đủ bộ trong phần chọn). Chỉ xem giá: không gỡ mã khỏi giỏ dù phần chọn
   * không đạt điều kiện của mã — mã vẫn thuộc cả giỏ.
   */
  async getCartSelection(userId: string, storefrontSlug: string | undefined, itemIds: string[]) {
    return this.priceCart(userId, prefetch(this.attributedSlug(userId, storefrontSlug)), itemIds);
  }

  /**
   * Giá giỏ cho checkout (báo giá, xem trước mã, đặt đơn): cùng dòng, subtotal, mã và combo như getCart, nhưng bỏ phần chỉ để
   * hiển thị giỏ (giảm hạng, ngưỡng freeship). Checkout tự tính lại hai thứ đó từ khách nó đã đọc, nên không đọc hạng, khách và
   * đơn cũ thêm một lần nữa.
   */
  async getCartForCheckout(
    userId: string,
    /** Khoá giới hạn Giờ vàng phụ của người mua chưa xác thực (flash-buyer-keys.ts); rỗng với khách thật. */
    flashLimitKeys: readonly string[] = [],
  ): Promise<
    Omit<Awaited<ReturnType<CartService['getCart']>>, 'tierDiscount' | 'freeshipThreshold'>
  > {
    const {
      tierDiscount: _tier,
      freeshipThreshold: _threshold,
      ...priced
    } = await this.priceCart(userId, undefined, undefined, true, flashLimitKeys);
    return priced;
  }

  private async priceCart(
    userId: string,
    /** Gian hàng ghi công; nhận cả promise để lượt tra ghi công chạy song song với lúc đọc giỏ (chỉ chờ ở bước combo). */
    storefrontSlug: string | undefined | Promise<string | undefined>,
    itemIds?: string[],
    forCheckout = false,
    flashLimitKeys: readonly string[] = [],
  ) {
    const selection = itemIds && itemIds.length > 0 ? new Set(itemIds) : null;
    // Đọc giỏ theo userId: GET không tạo giỏ (khách chưa có giỏ thì giỏ rỗng), giỏ chỉ được tạo khi ghi. Dòng giỏ đọc song song với dòng
    // `carts` thay vì `include` lồng: Prisma chạy từng tầng include nối tiếp trên một kết nối (giỏ → khách → dòng → biến thể → sản phẩm),
    // tách ra thì còn 3 vòng chờ DB thay vì 5 cho GET /cart, báo giá và đặt đơn. Hai lần đọc vốn không chung giao dịch nên không đổi gì.
    const [cartRow, cartItems] = await Promise.all([
      this.prisma.cart.findUnique({
        where: { userId },
        include: {
          user: forCheckout
            ? false
            : {
                select: {
                  tierId: true,
                  phone: true,
                  phoneVerifiedAt: true,
                  zaloId: true,
                  _count: { select: { orders: { where: COUNTED_ORDER_WHERE } } },
                },
              },
        },
      }),
      this.prisma.cartItem.findMany({
        where: { cart: { userId } },
        orderBy: { id: 'asc' },
        select: CART_ITEM_SELECT,
      }),
    ]);
    const found = cartRow ? { ...cartRow, items: cartItems } : null;
    const cart =
      found ??
      ({
        id: '',
        couponCode: null,
        items: [],
        user: forCheckout
          ? null
          : await this.prisma.user.findUnique({
              where: { id: userId },
              select: {
                tierId: true,
                phone: true,
                phoneVerifiedAt: true,
                zaloId: true,
                _count: { select: { orders: { where: COUNTED_ORDER_WHERE } } },
              },
            }),
      } as unknown as NonNullable<typeof found>);
    const cartId = cart.id;
    const cartUser =
      (
        cart as {
          user?: {
            tierId: string | null;
            phone: string | null;
            phoneVerifiedAt: Date | null;
            zaloId: string | null;
            _count?: { orders: number };
          } | null;
        }
      ).user ?? null;
    // Giỏ đã đọc khách (SĐT, Zalo, số đơn đã mua) nên xét mã không đọc lại hai thứ này.
    const userFacts = cartUser
      ? {
          phone: cartUser.phone,
          phoneVerifiedAt: cartUser.phoneVerifiedAt,
          zaloId: cartUser.zaloId,
          hasPriorOrder: cartUser._count ? cartUser._count.orders > 0 : undefined,
        }
      : undefined;

    // Q-14: dòng SP đã ngừng bán/chưa duyệt vẫn giữ trong DB (SP mở bán lại thì tự hiện lại) nhưng
    // không được tính tiền hay đặt — tách riêng để FE báo "đã ngừng bán" và cho khách xoá.
    const sellable = cart.items.filter((it) => isSellableVariation(it.variation));
    const unavailableItems = cart.items
      .filter((it) => !isSellableVariation(it.variation))
      .map((it) => ({
        id: it.id,
        variationId: it.variationId,
        productId: it.variation.productId,
        productName: it.variation.product.name,
        variationName: it.variation.name,
        slug: it.variation.product.slug,
        thumbnail: publicImage(
          'product',
          it.variation.productId,
          'thumb',
          it.variation.product.thumbnail,
        ),
        quantity: it.quantity,
      }));

    // Giá một phần giỏ phải từ chối đúng như báo giá/đặt đơn khi khách chọn đích danh dòng đã ngừng bán (checkoutLines).
    const droppedSelected = selection ? unavailableItems.filter((l) => selection.has(l.id)) : [];
    if (droppedSelected.length > 0) throw productDiscontinuedError(droppedSelected[0]!.productName);

    const now = new Date();
    const flashMap = await this.flashSale.resolveEffective(
      sellable.map((it) => it.variationId),
      now,
      userId,
      flashLimitKeys,
    );
    const selectedSellable = selection ? sellable.filter((it) => selection.has(it.id)) : sellable;
    const defaultQuantityTiers = selectedSellable.some(
      (it) => it.variation.product.quantityTiers == null,
    )
      ? await loadDefaultQuantityTiers(this.config)
      : [];
    // Gian hàng nhận hàng Chợ Deli (cấu hình `food.chodeli_storefront_id`): hàng chủ gian hàng tự thêm qua cổng đối tác mang SKU MCH- và thương hiệu = tên gian hàng,
    // nên không nhận ra bằng SKU/thương hiệu mà phải theo gian hàng thật, như dòng hoa.
    const chodeliStorefrontId = selectedSellable.some((it) => it.variation.product.storefrontId)
      ? await this.config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, '')
      : '';
    // Phí mặc định chỉ đọc khi có gian hàng đặt mốc miễn phí giao mà để trống phí riêng (cùng luật phí kiện lúc đặt).
    const defaultMerchantFee = selectedSellable.some(
      (it) =>
        it.variation.product.storefront?.freeShipFrom != null &&
        it.variation.product.storefront.shippingFee == null,
    )
      ? ((await this.config.get<number>(
          'merchant.default_shipping_fee',
          DEFAULT_MERCHANT_SHIPPING_FEE,
        )) ?? DEFAULT_MERCHANT_SHIPPING_FEE)
      : DEFAULT_MERCHANT_SHIPPING_FEE;
    const rawLines = selectedSellable.map((it) => {
      const { unitPrice, flash, flashLimitNotice } = priceFlashLine(
        it.variation.salePrice ?? it.variation.retailPrice,
        it.quantity,
        flashMap.get(it.variationId),
      );
      const quantityTiers = effectiveQuantityTiers(it.variation.product, defaultQuantityTiers);
      const fulfiller = fulfillerOf(it.variation);
      const zoneMark =
        fulfiller.kind === 'MERCHANT'
          ? zoneFreeShipFrom(it.variation.product.storefront, defaultMerchantFee)
          : null;
      return {
        id: it.id,
        variationId: it.variationId,
        sku: it.variation.sku,
        productId: it.variation.productId,
        productName: it.variation.product.name,
        variationName: it.variation.name,
        slug: it.variation.product.slug,
        thumbnail: publicImage(
          'product',
          it.variation.productId,
          'thumb',
          it.variation.product.thumbnail,
        ),
        unitPrice,
        // Giá gạch theo đúng luật của thẻ, trang Giờ vàng và PDP (strikePrice): Giờ vàng thắng thì gạch giá đang bán, còn lại gạch giá niêm yết. FE gạch giá và
        // tính "Tiết kiệm" khi lớn hơn unitPrice (bằng nhau thì không vẽ gì). Chỉ là số hiển thị: không số tiền nào của giỏ đọc trường này.
        listUnitPrice: strikePrice({
          retailPrice: it.variation.retailPrice,
          salePrice: it.variation.salePrice,
          flashPrice: flash?.flashPrice,
        }),
        quantity: it.quantity,
        // Không gửi tồn thật trên LOW_STOCK_NOTICE nhưng giữ `quantity > stock` đúng khi dòng vượt tồn (xem cartLineStock).
        stock: cartLineStock(it.variation.stock, it.quantity),
        weight: it.variation.weight ?? null,
        total: unitPrice * it.quantity,
        isFlash: !!flash,
        flashSaleItemId: flash?.itemId ?? null,
        flashEndAt: flash?.endAt ?? null,
        soldPct: flash ? publicSoldPct({ quota: flash.quota, soldCount: flash.soldCount, variation: it.variation }) : null,
        flashLimitNotice,
        // Nơi giao (docs/2026-10-14-merchant-fulfilment-design.md mục 3): giỏ chia nhóm theo đây, checkout tách đơn theo đây.
        fulfiller,
        // Hàng của gian hàng đối tác: checkout không cho trả bằng Điểm Xanh (partner-goods.ts).
        partnerOwned: isPartnerOwnedVariation(it.variation),
        // Dòng hoa theo GIAN HÀNG thật (cùng luật checkout `resolveFlowerShipment`), để web hiện ô giao hoa đúng dòng; không đoán theo slug sản phẩm.
        ...(fulfiller.kind === 'MERCHANT' &&
        it.variation.product.storefront?.slug === FLOWER_STOREFRONT_SLUG
          ? { flowerLine: true as const }
          : {}),
        // Dòng Thực phẩm Chợ Deli (SKU CDL- hoặc thương hiệu Chodeli): checkout chỉ giao TP.HCM. Máy chủ gắn, không tin client.
        ...(isChodeliProduct({ brand: it.variation.product.brand, sku: it.variation.sku }) ||
        (typeof chodeliStorefrontId === 'string' &&
          chodeliStorefrontId !== '' &&
          it.variation.product.storefrontId === chodeliStorefrontId)
          ? { foodLine: true as const }
          : {}),
        // Món đặt trước (Mua hộ): không theo giờ chốt, client và checkout không hứa ngày giao.
        ...(isChodeliMuaHoSku(it.variation.sku) ? { preorderLine: true as const } : {}),
        // Mốc miễn phí giao của kiện gian hàng tự giao (Giỏ gợi ý món cùng gian hàng khi kiện còn thiếu ít). Chỉ có khi gian hàng đặt mốc và kiện có mất phí.
        ...(zoneMark !== null ? { zoneFreeShipFrom: zoneMark } : {}),
        ...(quantityTiers.length > 0 ? { quantityTiers } : {}),
      };
    });
    const subtotal = rawLines.reduce((s, l) => s + l.total, 0);
    // Coupon base LOẠI flash item (giá flash là giá cuối, không stack coupon) và TRỪ combo (+ mua nhiều giảm sâu + Hộp Xanh) → giảm hiển thị khớp checkout.
    const {
      combo,
      greenBox,
      quantityTier,
      goodsAfterCombo: couponBase,
      couponLines,
    } = await this.couponBaseAfterCombo(rawLines, userId, await storefrontSlug, {
      code: cart.couponCode,
      userFacts,
    });
    const lines = rawLines.map((l) =>
      l.quantityTiers && l.quantityTiers.length > 0
        ? { ...l, quantityTierLineDiscount: quantityTier.perLine[l.variationId] ?? 0 }
        : l,
    );
    const hasQuantityTiers = lines.some((l) => (l.quantityTiers?.length ?? 0) > 0);
    // Lời báo mã chỉ nhắc combo khi có combo thật: `combo.total` gồm cả Hộp Xanh và Mua nhiều giảm sâu.
    const hasCombo = combo.total - (greenBox?.total ?? 0) - quantityTier.total > 0;

    let discount = 0;
    let freeship = false;
    let couponCode = cart.couponCode;
    let couponNotice: string | null = null;
    // Mã vừa bị gỡ khỏi giỏ ở lần đọc này (hết hạn, bị tắt, hết lượt): checkout nói đúng lý do khi tổng tăng vì mất mã.
    let couponRemoved: { code: string; reason: string; shortfall?: number } | null = null;
    // Mã giữ trong giỏ nhưng chưa áp vì phần hàng được tính còn thiếu đơn tối thiểu: số tiền thiếu (app nói "mua thêm …", không tự trừ từ tổng giỏ).
    let couponShortfall: number | undefined;
    // Trần giảm gộp voucher + Điểm Xanh trên tạm tính (redeem-cap.ts), cùng số với báo giá và đặt đơn.
    const redeemPct = await loadRedeemPct(this.config);
    const redeemCap = combinedRedeemCap(subtotal, redeemPct);
    let couponCapNoteText: string | null = null;
    const applyCoupon = async (code: string) => {
      const r = await this.coupons.validateAndCompute(
        code,
        userId,
        couponBase,
        couponLines,
        userFacts,
      );
      // Coupon PERCENT không tự giới hạn ở subtotal khi value>100% và không set maxDiscount
      // (coupons.service.ts) — checkout đã clamp bằng Math.min(..., goodsAfterCombo), cart
      // trước đây thiếu clamp này nên có thể hiển thị discount > couponBase.
      const full = Math.min(r.discount, couponBase);
      discount = Math.min(full, redeemCap);
      freeship = r.freeship;
      couponCapNoteText =
        discount > 0 && discount < full ? couponCapNote(discount, redeemPct) : null;
      if (lines.length > 0 && discount === 0 && !freeship) {
        couponNotice =
          full > 0
            ? couponNotAppliedNotice(COUPON_CAP_ZERO_REASON, false, false)
            : couponNotAppliedNotice(
                COUPON_ZERO_DISCOUNT_REASON,
                lines.some((l) => l.isFlash),
                hasCombo,
              );
      } else if (discount > 0 && lines.some((l) => l.isFlash)) {
        couponNotice = couponFlashExcludedNotice(couponBase);
      }
    };
    if (couponCode) {
      try {
        await applyCoupon(couponCode);
      } catch (err) {
        // Chỉ coi là "coupon không hợp lệ" khi CouponsService từ chối bằng business rule
        // (luôn ném BadRequestException — coupons.service.ts). Lỗi hạ tầng khác (DB timeout,
        // connection blip...) KHÔNG được nuốt ở đây — nếu không, một trục trặc tạm thời sẽ bị
        // hiểu nhầm thành "coupon invalid" và xoá mã hợp lệ khỏi giỏ hàng của khách.
        if (!(err instanceof BadRequestException)) throw err;
        if (selection) {
          // Phần chọn không đạt mã: báo như báo giá (giảm 0đ kèm lý do), không đụng tới mã của cả giỏ.
          discount = 0;
          freeship = false;
          couponNotice = couponNotAppliedNotice(
            couponRejectReason(err, lines),
            lines.some((l) => l.isFlash),
            hasCombo,
          );
          couponShortfall = couponShortfallOf(err);
        } else {
          // Có thể flash tạm thời kéo couponBase xuống dưới minOrder. Nếu coupon vẫn hợp lệ trên
          // TOÀN giỏ (gồm flash) → GIỮ mã (chờ flash kết thúc), tạm không giảm. Nếu hỏng cả trên
          // toàn giỏ (hết hạn/hết lượt/không đạt minOrder thật) → gỡ như cũ.
          try {
            await this.coupons.validateAndCompute(couponCode, userId, subtotal, lines, userFacts);
            discount = 0;
            freeship = false;
            couponNotice = couponNotAppliedNotice(
              couponRejectReason(err, lines),
              lines.some((l) => l.isFlash),
              hasCombo,
            );
            couponShortfall = couponShortfallOf(err);
          } catch (err2) {
            if (!(err2 instanceof BadRequestException)) throw err2;
            // Chỉ gỡ đúng mã đã đọc: giữa lúc đọc và ghi, tab khác có thể đã áp mã mới — không được xoá nhầm mã đó.
            const cleared = await this.prisma.cart.updateMany({
              where: { id: cartId, couponCode },
              data: { couponCode: null },
            });
            if (cleared.count > 0) {
              // Mã chỉ dùng lại được khi phần hàng tính mã (loại Giờ vàng, trừ combo) đạt mức: số thiếu lấy từ lần xét trên phần đó (`err`), không phải trên cả giỏ (`err2`).
              const short =
                err2 instanceof CouponMinOrderError ? couponShortfallOf(err) : undefined;
              couponRemoved = {
                code: couponCode,
                reason: err2.message,
                ...(short !== undefined ? { shortfall: short } : {}),
              };
              couponCode = null;
            } else {
              // Tab khác vừa áp mã mới: trả mã đó cùng mức giảm của chính nó (tính một lần, không gỡ, không lặp lại), để mã và số giảm khớp nhau.
              couponCode =
                (
                  await this.prisma.cart.findUnique({
                    where: { id: cartId },
                    select: { couponCode: true },
                  })
                )?.couponCode ?? null;
              discount = 0;
              freeship = false;
              couponNotice = null;
              if (couponCode) {
                try {
                  await applyCoupon(couponCode);
                } catch (err3) {
                  if (!(err3 instanceof BadRequestException)) throw err3;
                  couponNotice = couponNotAppliedNotice(
                    couponRejectReason(err3, lines),
                    lines.some((l) => l.isFlash),
                    hasCombo,
                  );
                  couponShortfall = couponShortfallOf(err3);
                }
              }
            }
          }
        }
      }
    }

    // Checkout không dùng hai số này (nó tính lại từ khách đã đọc), nên bỏ đọc hạng và đơn cũ; không ai đọc hai giá trị 0 ở đường này.
    let tierDiscount = 0;
    let freeshipThreshold = 0;
    if (!forCheckout) {
      // Giảm theo hạng đặt SAU combo và mã, trên phần còn lại, đúng thứ tự và cách làm tròn của checkout (combo → mã → hạng).
      const tierId = cartUser?.tierId;
      tierDiscount = calcTierDiscount(
        Math.max(0, couponBase - discount),
        await tierDiscountPctOf(this.prisma, tierId),
      );

      // Ngưỡng freeship theo hạng của khách — cùng ngưỡng checkout tính phí giao kho Tubu — để FE hiển thị tiến độ.
      const tierThreshold = await freeShipThreshold(this.config, tierId);
      const firstOrderFrom = await firstOrderFreeShipFrom(
        this.config,
        this.prisma,
        userId,
        userFacts,
      );
      freeshipThreshold =
        firstOrderFrom != null ? Math.min(tierThreshold, firstOrderFrom) : tierThreshold;
    }

    return {
      items: lines,
      couponCode,
      // Nguồn của mã (NULL = khách chọn, 'AUTO' = thanh toán web tự chọn, 'MEMBER_AUTO' = móc giá thành viên tự áp, 'OFF' = khách đã gỡ mã tự áp): thanh toán chỉ được thay mã AUTO.
      couponSource: (cart as { couponSource?: string | null }).couponSource ?? null,
      couponNotice,
      ...(couponShortfall !== undefined ? { couponShortfall } : {}),
      couponRemoved,
      subtotal,
      comboDiscount: combo.total,
      comboGroups: comboGroupsOf(combo.groups, lines),
      // Cờ commerce.green_box_enabled tắt thì không có hai trường này (giỏ giống hệt trước). Bật: `comboDiscount` đã gồm `greenBoxDiscount`.
      ...(greenBox
        ? { greenBoxDiscount: greenBox.total, greenBox: greenBoxSummary(greenBox) }
        : {}),
      // Mua nhiều giảm sâu (W85): nằm TRONG `comboDiscount` (cùng đường tiền với combo/Hộp Xanh). Không dòng nào có bậc: bỏ khoá.
      ...(hasQuantityTiers ? { quantityTierDiscount: quantityTier.total } : {}),
      discount,
      // Mã bị kẹp ở trần gộp voucher + Điểm Xanh: câu nói vì sao mã giảm ít hơn mệnh giá; không kẹp thì không có trường này.
      ...(couponCapNoteText ? { couponCapNote: couponCapNoteText as string } : {}),
      tierDiscount,
      freeship,
      freeshipThreshold,
      itemCount: lines.reduce((s, l) => s + l.quantity, 0),
      unavailableItems,
    };
  }

  /**
   * Phần hàng tính mã của giỏ: loại giờ vàng, trừ combo (cùng hàm với checkout). Combo gồm combo của gian hàng ghi công và bundle
   * toàn sàn; bundle áp cả khi không có gian hàng nên luôn hỏi `computeForStorefront`.
   */
  private async couponBaseAfterCombo(
    lines: {
      variationId: string;
      productId: string;
      unitPrice: number;
      total: number;
      quantity: number;
      isFlash: boolean;
      stock: number;
      fulfiller: { kind: string };
      partnerOwned: boolean;
      quantityTiers?: readonly QuantityTier[];
    }[],
    userId: string,
    storefrontSlug: string | undefined,
    coupon?: { code: string | null | undefined; userFacts?: CouponUserFacts },
  ) {
    const nonFlash = lines.filter((l) => !l.isFlash);
    const storefront = storefrontSlug
      ? await resolvePublishedStorefront(
          this.prisma,
          await loadPublicVisibility(this.config),
          storefrontSlug,
        )
      : null;
    const match = await this.combo.computeWithGroups(
      storefront?.slug ?? null,
      nonFlash.map((l) => ({
        variationId: l.variationId,
        productId: l.productId,
        total: l.total,
        quantity: l.quantity,
      })),
      userId,
    );
    const { combo: withQtyTier, quantityTier } = applyQuantityTiers(match, nonFlash);
    // Hộp Xanh đi sau combo và Mua nhiều giảm sâu trên chính các dòng không flash, cùng hàm với báo giá/đặt đơn (checkout.service `couponBase`).
    const { combo, greenBox } = applyGreenBox(
      withQtyTier,
      nonFlash.map(greenBoxLineOf),
      await loadGreenBoxSettings(this.config),
      comboKeyIds(match.groups),
    );
    const withBox = { combo, greenBox, quantityTier, ...goodsAfterComboOf(nonFlash, combo) };
    const code = coupon?.code;
    if (!greenBox?.total || !code) return withBox;
    return yieldGreenBoxToCoupon(
      withBox,
      {
        combo: withQtyTier,
        greenBox: null,
        quantityTier,
        ...goodsAfterComboOf(nonFlash, withQtyTier),
      },
      (b) =>
        this.coupons.validateAndCompute(
          code,
          userId,
          b.goodsAfterCombo,
          b.couponLines,
          coupon.userFacts,
        ),
    );
  }

  private assertSellable(variation: AddableVariation | null | undefined): AddableVariation {
    // P0 A2-03=A5-06=A6-04 (phần còn sót ngoài catalog, xem CatalogService): SP đối tác chưa
    // duyệt/bị từ chối không còn tìm thấy qua catalog/search/related/for-you, nhưng ai đã có sẵn
    // variationId (link cũ lưu trước khi bị từ chối, đơn "lên đơn hộ"...) vẫn thêm được vào giỏ
    // nếu chỉ kiểm isActive — phải kiểm cả approvalStatus của Product cha.
    if (!variation || !isSellableVariation(variation)) {
      throw new NotFoundException('Sản phẩm không khả dụng.');
    }
    // Gian hàng tạm nghỉ/ngừng bán: báo ngay thay vì để khách bỏ hàng vào giỏ rồi mới bị chặn lúc đặt (R3-MERCHANT-3).
    const store = variation.product.fulfilment === 'MERCHANT' ? variation.product.storefront : null;
    const storeReason =
      store && isPartnerStore(store) ? merchantStoreUnavailableReason(store) : null;
    if (store && storeReason) {
      throw new BadRequestException(
        storeUnavailableOnAddMessage(variation.product.name, store.title, storeReason),
      );
    }
    return variation;
  }

  /** Vượt tồn kho khi cộng thêm `addQty` vào `currentQty` đang có trong giỏ. */
  private assertStock(variation: AddableVariation, currentQty: number, addQty: number): void {
    if (currentQty + addQty > variation.stock) {
      throw new BadRequestException(overStockText(variation.stock));
    }
    // Trần mỗi món: máy chủ chặn từ lúc cộng dồn, không để dòng giỏ vượt MAX_ITEM_QUANTITY rồi mới hỏng ở thanh toán.
    if (currentQty + addQty > MAX_ITEM_QUANTITY) {
      throw new BadRequestException(
        `Mỗi món chỉ có tối đa ${MAX_ITEM_QUANTITY} sản phẩm trong giỏ.`,
      );
    }
  }

  /** Lần thêm mang khoá này đã ghi xong chưa. Cùng khoá mà khác món hay số lượng là hai yêu cầu khác nhau: báo lỗi, như đặt đơn. */
  private async alreadyAdded(
    db: Pick<Prisma.TransactionClient, 'gameActionKey'>,
    userId: string,
    key: string | undefined,
    lines: readonly CartAddLine[],
  ): Promise<boolean> {
    return key !== undefined && (await this.savedAdd(db, userId, key, cartAddContent(lines))) !== undefined;
  }

  /** `result` đã lưu của khoá, undefined khi khoá chưa ghi. Thêm giỏ lưu thẳng nội dung; mua lại đơn lưu `{ content, lines }`. */
  private async savedAdd(
    db: Pick<Prisma.TransactionClient, 'gameActionKey'>,
    userId: string,
    key: string,
    content: string,
  ): Promise<Prisma.JsonValue | undefined> {
    const row = await db.gameActionKey.findUnique({
      where: { userId_action_key: { userId, action: CART_ADD_ACTION, key } },
      select: { result: true },
    });
    if (!row) return undefined;
    const saved = typeof row.result === 'string' ? row.result : (row.result as { content?: unknown } | null)?.content;
    if (saved !== content) {
      throw new BadRequestException('Yêu cầu trước đó với món khác đã được xử lý, bạn tải lại trang nhé.');
    }
    return row.result;
  }

  /** Kết quả từng dòng của lần mua lại mang khoá này; null khi lần đó chưa ghi gì vào giỏ. */
  async savedRepurchaseLines<T>(userId: string, key: string, content: string): Promise<T[] | null> {
    const saved = await this.savedAdd(this.prisma, userId, key, content);
    return saved === undefined ? null : (saved as unknown as { lines: T[] }).lines;
  }

  /**
   * Chiếm khoá trong CÙNG giao dịch với lần cộng, là lệnh ghi ĐẦU TIÊN: yêu cầu song song cùng khoá đứng chờ ở chỉ mục duy nhất tới khi lần này
   * xong; lần này ghi xong thì yêu cầu kia nhận false (không cộng nữa), lần này huỷ thì yêu cầu kia chiếm được khoá và tự thêm.
   */
  private async claimAdd(
    tx: Pick<Prisma.TransactionClient, 'gameActionKey'>,
    userId: string,
    key: string | undefined,
    lines: readonly CartAddLine[],
  ): Promise<boolean> {
    if (!key) return true;
    const content = cartAddContent(lines);
    return this.claimKey(tx, userId, key, content, content);
  }

  private async claimKey(
    tx: Pick<Prisma.TransactionClient, 'gameActionKey'>,
    userId: string,
    key: string,
    content: string,
    result: Prisma.InputJsonValue,
  ): Promise<boolean> {
    const { count } = await tx.gameActionKey.createMany({
      data: [{ userId, action: CART_ADD_ACTION, key, result }],
      skipDuplicates: true,
    });
    return count === 1 || (await this.savedAdd(tx, userId, key, content)) === undefined;
  }

  /** `idempotencyKey` tuỳ chọn (bản khách cũ không gửi): gửi lại cùng khoá thì trả giỏ hiện tại, không cộng thêm. */
  async addItem(userId: string, dto: AddItemDto, storefrontSlug?: string, idempotencyKey?: string) {
    await this.assertAddOpen(userId);
    // Trước mọi kiểm tra tồn: lần trước đã lấy nốt hàng thì lần gửi lại phải nhận giỏ, không nhận "hết hàng".
    if (await this.alreadyAdded(this.prisma, userId, idempotencyKey, [dto])) {
      return this.getCart(userId, storefrontSlug);
    }
    try {
      await this.addOne(userId, dto, idempotencyKey);
    } catch (err) {
      // Yêu cầu song song cùng khoá ghi xong giữa lúc kiểm khoá và lúc đọc tồn: số trong giỏ đã gồm chính lần thêm này.
      if (!(err instanceof BadRequestException)) throw err;
      if (!(await this.alreadyAdded(this.prisma, userId, idempotencyKey, [dto]))) throw err;
    }
    await this.runAfterAdd(userId, storefrontSlug);
    return this.getCart(userId, storefrontSlug);
  }

  private async addOne(userId: string, dto: AddItemDto, idempotencyKey?: string): Promise<void> {
    const cartId = await this.ensureCart(userId);
    const variation = await this.prisma.variation.findUnique({
      where: { id: dto.variationId },
      include: ADD_ITEM_INCLUDE,
    });
    const sellable = this.assertSellable(variation);
    const existing = await this.prisma.cartItem.findUnique({
      where: { cartId_variationId: { cartId, variationId: dto.variationId } },
    });
    this.assertStock(sellable, existing?.quantity ?? 0, dto.quantity);

    // Tăng ATOMIC bằng increment (không set giá trị tuyệt đối newQty) — 2 request add-to-cart
    // đồng thời (double-tap/2 tab) cho cùng variation đều đọc `existing` trước khi request kia
    // ghi xong sẽ mất 1 lần cộng dồn nếu dùng `update: { quantity: newQty }`. Cùng pattern với
    // flash-sale.service.ts.
    // Bọc upsert + sự kiện add_to_cart trong CÙNG transaction nhỏ (Task 11) — ghi event ATOMIC
    // với thay đổi giỏ hàng, không dùng recordBestEffort (best-effort ngoài tx sẽ ghi sự kiện dù
    // upsert rollback nếu có lỗi hạ tầng giữa chừng).
    await this.prisma.$transaction(async (tx) => {
      if (!(await this.claimAdd(tx, userId, idempotencyKey, [dto]))) return;
      await this.touchCart(tx, cartId);
      await tx.cartItem.upsert({
        where: { cartId_variationId: { cartId, variationId: dto.variationId } },
        update: { quantity: { increment: dto.quantity } },
        create: { cartId, variationId: dto.variationId, quantity: dto.quantity },
      });
      await this.analytics.record(tx, {
        eventName: 'add_to_cart',
        userId,
        platform: 'miniapp',
        props: {
          variationId: dto.variationId,
          quantity: dto.quantity,
          addSource: dto.addSource ?? 'pdp',
        },
      });
    });
  }

  /**
   * Thêm nhiều dòng một lượt (mua lại đơn): cùng kiểm tra với addItem cho TỪNG dòng, nhưng đọc giỏ/hàng một lần, ghi các dòng đạt
   * trong MỘT transaction và KHÔNG dựng lại giỏ (người gọi tự getCart một lần). Dòng không đạt được báo lại để người gọi bỏ qua riêng
   * dòng đó; lỗi hạ tầng ném ra và cả loạt không ghi gì.
   *
   * `topUp` nhận kết quả vòng kiểm tra và trả phần bù thêm cho các dòng đã đạt (vd chỗ tồn mà dòng bị từ chối đã giữ): phần bù được kiểm
   * tồn cộng dồn rồi gộp vào dòng gốc, nên vẫn một transaction và một sự kiện add_to_cart cho mỗi dòng, không có lần ghi thứ hai để hỏng nửa chừng.
   *
   * `claim`: chiếm khoá như `claimAdd`. Yêu cầu khác đã ghi khoá này thì không ghi gì; người gọi đọc kết quả đã lưu bằng `savedRepurchaseLines`,
   * không dùng kết quả trả về ở đây.
   */
  async addItems(
    userId: string,
    lines: { variationId: string; quantity: number; addSource?: string }[],
    opts: { topUp?: (outcomes: AddItemsOutcome[]) => { index: number; quantity: number }[]; claim?: AddItemsClaim } = {},
  ): Promise<AddItemsOutcome[]> {
    if (lines.length === 0) return [];
    await this.assertAddOpen(userId);
    const cartId = await this.ensureCart(userId);
    const variationIds = [...new Set(lines.map((l) => l.variationId))];
    const [variations, existing] = await Promise.all([
      this.prisma.variation.findMany({
        where: { id: { in: variationIds } },
        include: ADD_ITEM_INCLUDE,
      }),
      this.prisma.cartItem.findMany({
        where: { cartId, variationId: { in: variationIds } },
        select: { variationId: true, quantity: true },
      }),
    ]);
    const byId = new Map(variations.map((v) => [v.id, v]));
    const qtyInCart = new Map(existing.map((e) => [e.variationId, e.quantity]));
    const outcomes: AddItemsOutcome[] = [];
    const accepted: { line: (typeof lines)[number]; index: number; quantity: number }[] = [];
    for (const [index, line] of lines.entries()) {
      const current = qtyInCart.get(line.variationId) ?? 0;
      try {
        this.assertStock(this.assertSellable(byId.get(line.variationId)), current, line.quantity);
      } catch (err) {
        if (err instanceof NotFoundException) {
          outcomes.push({ ok: false, error: 'UNAVAILABLE' });
          continue;
        }
        if (err instanceof BadRequestException) {
          outcomes.push({ ok: false, error: 'STOCK' });
          continue;
        }
        throw err;
      }
      qtyInCart.set(line.variationId, current + line.quantity);
      accepted.push({ line, index, quantity: line.quantity });
      outcomes.push({ ok: true });
    }
    if (accepted.length === 0) return outcomes;
    if (opts.topUp) {
      for (const extra of opts.topUp([...outcomes])) {
        const base = accepted.find((a) => a.index === extra.index);
        if (!base || extra.quantity <= 0) continue;
        const current = qtyInCart.get(base.line.variationId) ?? 0;
        try {
          this.assertStock(
            this.assertSellable(byId.get(base.line.variationId)),
            current,
            extra.quantity,
          );
        } catch (err) {
          if (err instanceof NotFoundException || err instanceof BadRequestException) continue;
          throw err;
        }
        qtyInCart.set(base.line.variationId, current + extra.quantity);
        base.quantity += extra.quantity;
        const prev = outcomes[base.index];
        outcomes[base.index] = {
          ok: true,
          toppedUp: (prev?.ok ? (prev.toppedUp ?? 0) : 0) + extra.quantity,
        };
      }
    }
    // Hai lượt mua lại song song của cùng khách khoá các dòng giỏ theo thứ tự upsert: cùng thứ tự variationId thì chỉ chờ nhau, không khoá chéo (deadlock).
    const byVariation = [...accepted].sort((a, b) =>
      a.line.variationId < b.line.variationId
        ? -1
        : a.line.variationId > b.line.variationId
          ? 1
          : 0,
    );
    const { claim } = opts;
    await this.prisma.$transaction(async (tx) => {
      if (claim) {
        const result = { content: claim.content, lines: claim.lines(outcomes) } as Prisma.InputJsonObject;
        if (!(await this.claimKey(tx, userId, claim.key, claim.content, result))) return;
      }
      await this.touchCart(tx, cartId);
      for (const { line, quantity } of byVariation) {
        await tx.cartItem.upsert({
          where: { cartId_variationId: { cartId, variationId: line.variationId } },
          update: { quantity: { increment: quantity } },
          create: { cartId, variationId: line.variationId, quantity },
        });
      }
      await this.analytics.recordMany(
        tx,
        accepted.map(({ line, quantity }) => ({
          eventName: 'add_to_cart',
          userId,
          platform: 'miniapp' as const,
          props: { variationId: line.variationId, quantity, addSource: line.addSource ?? 'pdp' },
        })),
      );
    });
    await this.runAfterAdd(userId);
    return outcomes;
  }

  /**
   * Đưa giỏ được gửi vào giỏ khách: BÙ CHO ĐỦ số lượng chứ không cộng dồn, nên bấm lại hay hai tab bấm cùng lúc không gấp đôi món. Món ngừng bán
   * bỏ qua, món thiếu tồn lấy phần còn lại, giỏ đang có nhiều hơn thì giữ nguyên. Trả số món đã có trong giỏ. Khoá giỏ như `addItemsBatch`.
   */
  async fillItems(
    userId: string,
    lines: { variationId: string; quantity: number }[],
    addSource: string,
  ): Promise<number> {
    if (lines.length === 0) return 0;
    await this.assertAddOpen(userId);
    const cartId = await this.ensureCart(userId);
    const variationIds = lines.map((l) => l.variationId);
    const { inCart, added } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "carts" WHERE "id" = ${cartId} FOR NO KEY UPDATE`;
      const variations = await tx.variation.findMany({
        where: { id: { in: variationIds } },
        include: ADD_ITEM_INCLUDE,
      });
      const existing = await tx.cartItem.findMany({
        where: { cartId, variationId: { in: variationIds } },
        select: { variationId: true, quantity: true },
      });
      const byId = new Map(variations.map((v) => [v.id, v]));
      const qtyInCart = new Map(existing.map((e) => [e.variationId, e.quantity]));
      const missing: { variationId: string; quantity: number; add: number }[] = [];
      let ready = 0;
      for (const line of lines) {
        let stock: number;
        try {
          stock = this.assertSellable(byId.get(line.variationId)).stock;
        } catch (err) {
          if (err instanceof NotFoundException || err instanceof BadRequestException) continue;
          throw err;
        }
        const quantity = Math.min(line.quantity, stock, MAX_ITEM_QUANTITY);
        if (quantity <= 0) continue;
        ready += 1;
        const add = quantity - (qtyInCart.get(line.variationId) ?? 0);
        if (add > 0) missing.push({ variationId: line.variationId, quantity, add });
      }
      if (missing.length > 0) {
        await this.touchCart(tx, cartId);
        missing.sort((a, b) => (a.variationId < b.variationId ? -1 : a.variationId > b.variationId ? 1 : 0));
        // `addItem` và `updateItem` không khoá dòng `carts`, nên số đã đọc ở trên có thể cũ: chỉ ghi khi số trong DB lúc ghi vẫn nhỏ hơn.
        // Xong từng món mới sang món sau, theo thứ tự variationId như `addItems`, để hai lệnh không khoá chéo.
        for (const { variationId, quantity } of missing) {
          await tx.cartItem.createMany({ data: [{ cartId, variationId, quantity }], skipDuplicates: true });
          await tx.cartItem.updateMany({ where: { cartId, variationId, quantity: { lt: quantity } }, data: { quantity } });
        }
        await this.analytics.recordMany(
          tx,
          missing.map(({ variationId, add }) => ({
            eventName: 'add_to_cart',
            userId,
            platform: 'miniapp' as const,
            props: { variationId, quantity: add, addSource },
          })),
        );
      }
      return { inCart: ready, added: missing.length > 0 };
    });
    if (added) await this.runAfterAdd(userId);
    return inCart;
  }

  /**
   * Thêm nhiều món vào giỏ một lượt ("Thêm cả combo"): TẤT CẢ hoặc không món nào. Khác `addItems` (mua lại đơn, bỏ qua dòng hỏng),
   * ở đây một dòng không bán được hoặc vượt tồn thì ném lỗi `CART_BATCH_REJECTED` kèm variationId và giỏ giữ nguyên.
   *
   * Khoá dòng `carts` của khách (cùng khoá với `lockForCheckout`) trước khi đọc tồn và số lượng đang có: hai batch song song của
   * một khách xếp hàng sau nhau, batch đến sau kiểm tồn trên số lượng của batch trước. Không khoá thì cả hai cùng đọc "giỏ chưa có
   * món này" rồi cộng dồn vượt tồn. Dòng trùng variationId được gộp để tồn tính trên tổng; upsert theo thứ tự variationId để hai
   * batch khác thứ tự dòng khoá hàng cùng thứ tự (không khoá chéo).
   */
  async addItemsBatch(
    userId: string,
    lines: { variationId: string; quantity: number }[],
    addSource: string | undefined,
    storefrontSlug?: string,
    idempotencyKey?: string,
  ) {
    await this.assertAddOpen(userId);
    const merged = new Map<string, number>();
    for (const l of lines) merged.set(l.variationId, (merged.get(l.variationId) ?? 0) + l.quantity);
    // DTO chỉ chặn từng dòng ≤ 999; dòng trùng được gộp nên trần phải tính lại trên tổng, nếu không 20 dòng × 999 ghi một dòng giỏ 19.980.
    for (const quantity of merged.values()) {
      if (quantity > MAX_ITEM_QUANTITY)
        throw new BadRequestException(
          `Mỗi món chỉ thêm tối đa ${MAX_ITEM_QUANTITY} sản phẩm một lần.`,
        );
    }
    if (merged.size > 0) {
      const cartId = await this.ensureCart(userId);
      const variationIds = [...merged.keys()];
      await this.prisma.$transaction(async (tx) => {
        if (!(await this.claimAdd(tx, userId, idempotencyKey, lines))) return;
        await tx.$queryRaw`SELECT "id" FROM "carts" WHERE "id" = ${cartId} FOR NO KEY UPDATE`;
        const variations = await tx.variation.findMany({
          where: { id: { in: variationIds } },
          include: ADD_ITEM_INCLUDE,
        });
        const existing = await tx.cartItem.findMany({
          where: { cartId, variationId: { in: variationIds } },
          select: { variationId: true, quantity: true },
        });
        const byId = new Map(variations.map((v) => [v.id, v]));
        const qtyInCart = new Map(existing.map((e) => [e.variationId, e.quantity]));
        for (const [variationId, quantity] of merged) {
          const variation = byId.get(variationId);
          const productName = variation?.product.name ?? null;
          let sellable: AddableVariation;
          try {
            sellable = this.assertSellable(variation);
          } catch (err) {
            if (err instanceof NotFoundException || err instanceof BadRequestException) {
              // Món còn tên mà bị NotFound là ngừng bán/chưa duyệt: nêu tên để khách biết món nào (FE web chỉ giữ `message`). Thiếu biến thể thì không có tên để nêu.
              const message =
                err instanceof NotFoundException && productName !== null
                  ? `${productName} đã ngừng bán.`
                  : err.message;
              throw cartBatchRejected({ reason: 'UNAVAILABLE', variationId, productName, message });
            }
            throw err;
          }
          if ((qtyInCart.get(variationId) ?? 0) + quantity > sellable.stock) {
            throw cartBatchRejected({
              reason: 'STOCK',
              variationId,
              productName,
              message: batchStockMessage(sellable.product.name, sellable.stock),
            });
          }
        }
        const byVariation = [...merged].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        await this.touchCart(tx, cartId);
        for (const [variationId, quantity] of byVariation) {
          await tx.cartItem.upsert({
            where: { cartId_variationId: { cartId, variationId } },
            update: { quantity: { increment: quantity } },
            create: { cartId, variationId, quantity },
          });
        }
        await this.analytics.recordMany(
          tx,
          [...merged].map(([variationId, quantity]) => ({
            eventName: 'add_to_cart',
            userId,
            platform: 'miniapp' as const,
            props: { variationId, quantity, addSource: addSource ?? 'pdp' },
          })),
        );
      });
      await this.runAfterAdd(userId, storefrontSlug);
    }
    return this.getCart(userId, storefrontSlug);
  }

  async updateItem(userId: string, itemId: string, quantity: number, storefrontSlug?: string) {
    const cartId = await this.ensureCart(userId);
    const item = await this.prisma.cartItem.findUnique({
      where: { id: itemId },
      include: { variation: true },
    });
    if (!item || item.cartId !== cartId)
      throw new NotFoundException('Không tìm thấy mục giỏ hàng.');
    if (quantity > item.quantity) await this.assertAddOpen(userId);
    if (quantity > 0 && quantity > item.variation.stock) {
      throw new BadRequestException(overStockText(item.variation.stock));
    }
    await this.prisma.$transaction(async (tx) => {
      if (quantity !== item.quantity) await this.touchCart(tx, cartId, quantity > item.quantity);
      if (quantity === 0) await tx.cartItem.delete({ where: { id: itemId } });
      else await tx.cartItem.update({ where: { id: itemId }, data: { quantity } });
    });
    // Đổi số lượng/xoá dòng cũng có thể làm mã tự áp không còn là mã tốt nhất (hoặc không còn dùng được): móc tự tính lại, chỉ chạm mã AUTO hoặc ô mã trống.
    await this.runAfterAdd(userId, storefrontSlug);
    return this.getCart(userId, storefrontSlug);
  }

  async removeItem(userId: string, itemId: string, storefrontSlug?: string) {
    const cartId = await this.ensureCart(userId);
    await this.prisma.$transaction(async (tx) => {
      await this.touchCart(tx, cartId, false);
      await tx.cartItem.deleteMany({ where: { id: itemId, cartId } });
    });
    await this.runAfterAdd(userId, storefrontSlug);
    return this.getCart(userId, storefrontSlug);
  }

  /**
   * Gọi khi khách đổi món, TRƯỚC khi ghi dòng giỏ trong cùng transaction: cùng thứ tự khoá (giỏ rồi dòng) với đặt đơn. `adds` (thêm hay tăng
   * số lượng) chỉ mở lại vòng nhắc khi chủ bật thẻ "giỏ đang chờ": tin trong app không có trần tần suất.
   */
  private async touchCart(db: Pick<Prisma.TransactionClient, 'cart'>, cartId: string, adds = true): Promise<void> {
    const reopen = adds && (await this.config.get<boolean>(CART_WAITING_ENABLED_KEY, false)) === true;
    await touchCartRow(db, cartId, reopen);
  }

  /** Xoá nhiều dòng (dùng sau khi đặt đơn checkout TẬP CON — chỉ dọn món đã mua, giữ phần còn lại). */
  async removeItems(
    userId: string,
    itemIds: string[],
    db: Prisma.TransactionClient = this.prisma,
    opts: { clearGiftChoice?: boolean } = {},
  ): Promise<void> {
    if (itemIds.length === 0) return;
    const cart = await db.cart.findUnique({ where: { userId } });
    if (!cart) return;
    await db.cartItem.deleteMany({ where: { cartId: cart.id, id: { in: itemIds } } });
    // Đặt xong MỘT PHẦN giỏ cũng mở lại việc tự áp mã cho các lần thêm sau (OFF chỉ thuộc về lần giỏ trước).
    const data = {
      ...(cart.couponSource === 'OFF' ? { couponSource: null } : {}),
      ...(opts.clearGiftChoice && cart.giftChoice != null ? { giftChoice: null } : {}),
    };
    // Giữ nguyên giờ của giỏ: đẩy lên sau đơn vừa đặt thì nhắc giỏ không còn thấy khách đã mua.
    if (Object.keys(data).length > 0) await db.cart.update({ where: { id: cart.id }, data: { ...data, updatedAt: cart.updatedAt } });
  }

  /**
   * Khoá giỏ của user tới hết transaction đặt đơn rồi đọc lại các dòng: mọi lần đặt của cùng một giỏ xếp hàng sau nhau, và
   * lần đến sau thấy giỏ đã được lần trước dọn (đặt đơn dọn giỏ ngay trong transaction đó), không đặt lại từ bản giỏ đã đọc.
   * NO KEY UPDATE: không chặn việc ghi dòng giỏ (khoá KEY SHARE của khoá ngoại cart_items → carts), nhưng chặn `touchCart` (UPDATE carts) của chính khách này tới hết transaction đặt đơn.
   */
  async lockForCheckout(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<{ id: string; variationId: string; quantity: number }[]> {
    await tx.$queryRaw`SELECT "id" FROM "carts" WHERE "userId" = ${userId} FOR NO KEY UPDATE`;
    return tx.cartItem.findMany({
      where: { cart: { userId } },
      select: { id: true, variationId: true, quantity: true },
    });
  }

  async applyCoupon(userId: string, code: string, storefrontSlug?: string, auto = false) {
    const slug = await this.attributedSlug(userId, storefrontSlug);
    const cart = await this.priceCart(userId, undefined);
    // Validate trên base KHÔNG flash và TRỪ combo (khớp getCart và checkout) — tránh apply rồi bị strip ngay, hoặc báo "đã áp
    // dụng" cho mã không giảm được đồng nào.
    const normalized = normalizeCouponCode(code);
    // Mã in trên thẻ hộp hàng (CLAIM) gõ tay ở giỏ: nhận vào ví trước, không thì mã ẩn bị xét như mã của người khác.
    await this.claims?.claimHiddenForCart(userId, normalized);
    const {
      combo,
      greenBox,
      goodsAfterCombo: couponBase,
      couponLines,
    } = await this.couponBaseAfterCombo(cart.items, userId, slug, { code: normalized });
    const hasCombo = combo.total - (greenBox?.total ?? 0) > 0;
    try {
      await this.coupons.validateAndCompute(normalized, userId, couponBase, couponLines);
    } catch (err) {
      // Combo chỉ áp khi giỏ đủ bộ sản phẩm của nó: mua một phần giỏ ("Mua ngay", bỏ chọn món) phần hàng tính mã có thể CAO hơn cả giỏ.
      // Mã chỉ hụt đơn tối thiểu vì combo (trước combo vẫn đạt) thì giữ lại, giỏ báo giảm 0đ kèm lời báo như mã đang giữ.
      if (
        err instanceof CouponMinOrderError &&
        hasCombo &&
        (await this.meetsMinOrderBeforeCombo(normalized, userId, cart.items))
      ) {
        await this.prisma.cart.upsert({
          where: { userId },
          update: { couponCode: normalized, couponSource: auto ? 'AUTO' : null },
          create: { userId, couponCode: normalized, couponSource: auto ? 'AUTO' : null },
        });
        return this.priceCart(userId, slug);
      }
      if (
        err instanceof CouponMinOrderError &&
        (await this.meetsMinOrderWithFlash(normalized, userId, cart, hasCombo))
      ) {
        if (hasCombo) {
          const hasFlash = cart.items.some((l) => l.isFlash);
          throw new BadRequestException(
            couponNotAppliedNotice(couponRejectReason(err, cart.items), hasFlash, true),
          );
        }
        throw new BadRequestException(couponRejectedWithFlash(err.message, err.base));
      }
      if (err instanceof BadRequestException) {
        const reason = couponRejectReason(err, cart.items);
        if (reason !== err.message) throw new BadRequestException(reason);
      }
      throw err;
    }
    await this.prisma.cart.upsert({
      where: { userId },
      update: { couponCode: normalized, couponSource: auto ? 'AUTO' : null },
      create: { userId, couponCode: normalized, couponSource: auto ? 'AUTO' : null },
    });
    return this.priceCart(userId, slug);
  }

  /** Phần hàng thường (loại giờ vàng) trước khi trừ combo đã đạt điều kiện của mã: chỉ combo làm mã hụt. */
  private async meetsMinOrderBeforeCombo(
    code: string,
    userId: string,
    items: { productId: string; total: number; isFlash: boolean }[],
  ): Promise<boolean> {
    const nonFlash = items
      .filter((l) => !l.isFlash)
      .map((l) => ({ productId: l.productId, total: l.total }));
    try {
      await this.coupons.validateAndCompute(
        code,
        userId,
        nonFlash.reduce((s, l) => s + l.total, 0),
        nonFlash,
      );
      return true;
    } catch (err) {
      if (err instanceof BadRequestException) return false;
      throw err;
    }
  }

  /** Hàng giờ vàng hoặc phần giảm combo mới là lý do chưa đạt đơn tối thiểu: tính cả hai thì mã hợp lệ. */
  private async meetsMinOrderWithFlash(
    code: string,
    userId: string,
    cart: { subtotal: number; items: { productId: string; total: number; isFlash: boolean }[] },
    hasCombo: boolean,
  ): Promise<boolean> {
    if (!hasCombo && !cart.items.some((l) => l.isFlash)) return false;
    try {
      await this.coupons.validateAndCompute(
        code,
        userId,
        cart.subtotal,
        cart.items.map((l) => ({ productId: l.productId, total: l.total })),
      );
      return true;
    } catch (err) {
      if (err instanceof BadRequestException) return false;
      throw err;
    }
  }

  /** Việc chạy sau khi khách THÊM hàng; module khác đăng ký, giỏ không biết nó làm gì. */
  private afterAdd: ((userId: string, storefrontSlug?: string) => Promise<void>) | null = null;

  setAfterAddHook(hook: (userId: string, storefrontSlug?: string) => Promise<void>): void {
    this.afterAdd = hook;
  }

  /** Lỗi của việc phụ không được làm hỏng việc thêm giỏ: hàng đã ghi xong, chỉ ghi log. */
  private async runAfterAdd(userId: string, storefrontSlug?: string): Promise<void> {
    if (!this.afterAdd) return;
    try {
      await this.afterAdd(userId, storefrontSlug);
    } catch (err) {
      new Logger(CartService.name).warn(`Việc sau khi thêm giỏ lỗi: ${safeErrorText(err)}`);
    }
  }

  /** Ô mã và các dòng giỏ, đủ để quyết có tự áp mã hay không. */
  async autoCouponState(
    userId: string,
  ): Promise<{
    code: string | null;
    source: string | null;
    lines: { productId: string; variationId: string }[];
  }> {
    const [cart, items] = await Promise.all([
      this.prisma.cart.findUnique({
        where: { userId },
        select: { couponCode: true, couponSource: true },
      }),
      this.prisma.cartItem.findMany({
        where: { cart: { userId } },
        select: { variationId: true, variation: { select: { productId: true } } },
      }),
    ]);
    return {
      code: cart?.couponCode ?? null,
      source: cart?.couponSource ?? null,
      lines: items.map((i) => ({ productId: i.variation.productId, variationId: i.variationId })),
    };
  }

  /** Ghi mã tự áp CHỈ khi ô mã vẫn y như lúc đã đọc: khách vừa chọn hoặc gỡ mã ở tab khác thì thôi. */
  /** Trả ô mã về trống CHỈ khi nó vẫn đang là đúng mã do móc thành viên ghi (MEMBER_AUTO) như đã đọc. Mã web tự chọn (AUTO), mã khách chọn, mã khác vừa ghi: không đụng. */
  async clearAutoCoupon(userId: string, previous: { code: string | null }): Promise<boolean> {
    const r = await this.prisma.cart.updateMany({
      where: { userId, couponCode: previous.code, couponSource: COUPON_SOURCE_MEMBER_AUTO },
      data: { couponCode: null, couponSource: null },
    });
    return r.count > 0;
  }

  async setAutoCoupon(
    userId: string,
    code: string,
    previous: { code: string | null; source: string | null },
  ): Promise<boolean> {
    const r = await this.prisma.cart.updateMany({
      where: { userId, couponCode: previous.code, couponSource: previous.source },
      data: { couponCode: code, couponSource: COUPON_SOURCE_MEMBER_AUTO },
    });
    return r.count > 0;
  }

  async removeCoupon(userId: string, storefrontSlug?: string) {
    // updateMany (không phải update) — user chưa từng thao tác giỏ hàng thì chưa có row Cart,
    // `update({ where: { userId } })` sẽ ném P2025 (record not found) và trả 500 cho một thao
    // tác lẽ ra vô hại (không có coupon nào để gỡ). updateMany no-op an toàn khi 0 dòng khớp.
    // Gỡ mã TỰ ÁP = khách không muốn nó: ghi 'OFF' để không áp lại. Gỡ mã khách tự chọn thì nguồn về NULL. 'OFF' chỉ xuất hiện sau khi khách gỡ một mã đã được TỰ ÁP (máy chủ hoặc thanh toán web tự áp, kể cả khi cờ giá thành viên tắt); 'OFF' được mở lại sau lần đặt đơn kế tiếp.
    // SQL: `NOT (couponSource = 'OFF')` và `{ not: 'OFF' }` đều KHÔNG khớp dòng có couponSource NULL (giỏ cũ, mã khách chọn, mã Mini), nên NULL phải được liệt kê rõ.
    await this.prisma.cart.updateMany({
      where: { userId, couponSource: 'AUTO' },
      data: { couponCode: null, couponSource: 'OFF' },
    });
    // Mã do móc giá thành viên tự áp cũng là mã tự áp: gỡ thì ghi OFF để không áp lại.
    await this.prisma.cart.updateMany({
      where: { userId, couponSource: COUPON_SOURCE_MEMBER_AUTO },
      data: { couponCode: null, couponSource: 'OFF' },
    });
    await this.prisma.cart.updateMany({
      where: { userId, OR: [{ couponSource: null }, { couponSource: { not: 'OFF' } }] },
      data: { couponCode: null, couponSource: null },
    });
    // Còn mã mà nguồn là 'OFF' (trạng thái do API cũ để lại khi triển khai/quay lui): vẫn phải bỏ được mã, giữ nguyên 'OFF'.
    await this.prisma.cart.updateMany({
      where: { userId, couponCode: { not: null } },
      data: { couponCode: null },
    });
    return this.getCart(userId, storefrontSlug);
  }

  /**
   * Dọn giỏ sau khi đặt CẢ giỏ: chỉ xoá các dòng đã vào đơn (không xoá cả giỏ) vì giỏ có thể nhận dòng mới sau lần đọc của
   * checkout (gộp phiên khách chuyển giỏ khách sang, thêm vào giỏ ở tab khác); bỏ mã giảm giá như trước.
   */
  async clearOrdered(
    userId: string,
    itemIds: string[],
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const cart = await db.cart.findUnique({ where: { userId } });
    if (!cart) return;
    await db.cartItem.deleteMany({ where: { cartId: cart.id, id: { in: itemIds } } });
    await db.cart.update({
      where: { id: cart.id },
      data: { couponCode: null, couponSource: null },
    });
  }
}

/**
 * Nhóm combo của giỏ cho client: đổi `variationId` của nhóm (do ComboService chia từ chính lần khớp tính `comboDiscount`) sang id dòng giỏ, theo thứ tự dòng.
 * Nhóm không còn dòng nào (giá trị lệch giữa hai lần đọc) bị bỏ; ComboService cũ không trả `groups` thì rỗng. Chỉ để hiển thị, không số tiền nào đọc nó.
 */
function comboGroupsOf(
  groups: ComboGroup[] | undefined,
  lines: { id: string; variationId: string }[],
): CartComboGroup[] {
  const idsOf = (variationIds: string[]) =>
    lines.filter((l) => variationIds.includes(l.variationId)).map((l) => l.id);
  return (groups ?? []).flatMap((g) => {
    const lineIds = idsOf(g.variationIds);
    return lineIds.length === 0
      ? []
      : [
          {
            id: g.id,
            kind: g.kind,
            title: g.title,
            discount: g.discount,
            lineIds,
            keyLineIds: idsOf(g.keyVariationIds),
          },
        ];
  });
}
