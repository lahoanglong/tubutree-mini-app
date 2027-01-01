import {
  canonicalCatalogBrand,
  catalogBrandSpellings,
  exposedStock,
  GENERIC_CATALOG_BRANDS,
  INFERRABLE_CATALOG_BRANDS,
  inferCatalogBrandFromTitle,
  isGenericCatalogBrand,
  isPreorderVariations,
  isZoneCategory,
  zoneGroupOf,
  type JwtPayload, PRODUCT_SLUGS_LIST_MAX, FLOWER_STOREFRONT_SLUG, PRODUCT_FACETS, parseFacetList, productFacetKeys, type ProductFacetKeys, type ProductFacetKind,
  VIEWED_PICKS_SLUGS_MAX, VIEWED_PICKS_TAKE, type DiscoverRail, type DiscoverResult, ecoSwapByVariation, withProductCopyFallback, otherProductSlug } from '@tubutree/shared-types';
import {
  MERCHANT_FEED_ENABLED_KEY,
  MERCHANT_FEED_FLASH_AHEAD_MS,
  MERCHANT_FEED_MAX,
  MERCHANT_FEED_WHERE,
  hasAgeRestrictedName,
  hasFermentedName,
  isFoodZoneProduct,
  type MerchantFeedFlash,
  type MerchantFeedProduct,
} from './merchant-feed';
import { orderingPaused } from '../checkout/ordering-pause';
import { zoneOfProduct } from '../analytics/zone-checkout-funnel';
import { CHODELI_STOREFRONT_ID_KEY } from '../integrations/chodeli/chodeli-flags';
import { HOME_PERSONAL_FEED_ENABLED_KEY, VIEWED_PICKS_POOL, normalizeViewedSlugs, rankViewedPicks } from './viewed-picks';
import { DISCOVER_SEARCH_FLAG, discoverPlan, isSubstringOnlyHit, mapLimit, nameHasTerm, pickRails, type DiscoverOpenZone, type DiscoverPlan } from './cross-zone-discover';
import { LAUNCH_STOREFRONT_SLUG } from './pilot/verticals-launch-plan';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, type Category } from '@prisma/client';
import { CARD_PRODUCT_SELECT, CARD_VARIATION_SELECT, cardInStock, withCoverImages } from './card-select';
import { returnedByVariation, type DeliveredItemRow } from './sold-returns';
import { SOLD_EXTERNAL_AUDIT_ACTION, SOLD_EXTERNAL_MAX, jumpOf, type HeldSoldChange, type SoldJump, type SoldSourceRow } from './sold-external-guard';
import { shopKey, unknownShops, type ShopRef } from '../reviews/shop-names';
import { VARIATION_ORDER_BY, cardPriceWithFlash, cardPrices, pinnedCardPrices, sortVariationsByPrice, type FlashOffer } from './variation-order';
import { ACTIVE_FLASH_ORDER_BY, activeFlashWhere } from '../flash-sale/flash-active';
import { flashHiddenReason, readFlashBoundsOrDefault } from '../flash-sale/flash-hidden';
import { PrismaService } from '../../prisma/prisma.service';
import { paginated, skipTake } from '../../common/pagination';
import { safeErrorText } from '../../common/prisma-log-safe';
import { ProductQuery, type ProductSort } from './dto/product-query.dto';
import { loadCollectionItems } from './storefront-collection-items';
import type { BrandProductsQuery } from './dto/brand-products-query.dto';
import { brandProductsWhere, publicBrandSlug } from '../brand/brand-link';
import { foldVietnamese, likeContainsPattern, likePrefixPattern, likeTermPatterns } from './search-text';
import { NO_EXPANSION, relevanceMatchSql, type SearchExpansion } from './search-relevance';
import { SearchMatchService } from './search-match.service';
import { exactMatch, type TextMatch } from './search-fuzzy';
import { CRON_TZ } from '../../common/cron-tz';
import { PUBLIC_PRODUCT_WHERE, isPublicProduct } from './public-product';
import { INTERNAL_PREVIEW_ZONES, canSeeInternalPreview, closedZoneOf, closedZones, closedZonesExclusionWhere, internalPreviewStorefrontIds, ZONE_PUBLIC_FLAG_KEY, type InternalPreviewStatus, type InternalPreviewZone } from './zone-internal-preview';
import { programOfStorefrontSlug } from '../subscriptions/partner-programs';
import { ZONES_ENABLED_KEY, ZONE_FLOWER_ENABLED_KEY, ZONE_STOREFRONTS_KEY, zoneExclusionWhere, zoneIdsOfZone, zoneStorefrontIds } from './zone-storefronts';
import { PUBLIC_VARIATION_WHERE } from './price-hygiene';
import {
  RESTRICTION_FACTS_SELECT,
  andChannelProductSql,
  channelMssFactsSelect,
  channelProductWhere,
  isChannelVisible,
  isMiniappRestrictedCategory,
} from './miniapp-restricted';
import { channelCacheKey } from '../../common/client-channel';
import { loadRefillPairTable, refillPairProductIds } from './refill/refill-pair-table';
import { cardPriceEpoch } from './card-price-signal';
import { rankCacheKey } from './rank-cache-key';
import { SystemConfigService } from '../system-config/system-config.service';
import { merchantStoreUnavailableReason, TUBU_FULFILLER_NAME, type UnavailableReason } from '../checkout/checkout-split';
import { isPartnerStore } from '../merchant/partner-store';
import { DEFAULT_MERCHANT_SHIPPING_FEE } from '../merchant/merchant-config';
import { isPartnerOwnedProduct } from '../cart/partner-goods';
import { effectiveQuantityTiers, loadDefaultQuantityTiers } from '../pricing/quantity-tiers';
import { TrackCron } from '../../common/cron-run/track-cron';
import { publicImages, publicProductThumb, shownVariationImage } from '../../common/public-image';
import { publicImage } from '../../common/public-image';
import { seedHash, seededOrder } from './catalog-seed';
import { MERCH_RANK_SELECT, arrangeByMerchTier, merchTier, stockTier, withImageFlags, type MerchRankFields } from './merch-rank';
import { childrenByParent, deepestCategoryTrail, expandCategoryScope } from './category-scope';
import { CATALOG_LOVED_KEYS, DEFAULT_LOVED_THRESHOLDS, LOVED_THRESHOLD_MAX, isLoved, sanitizeLovedThreshold, type LovedThresholds } from './catalog-loved';
import { MssFlagsService } from '../integrations/mss/mss-flags';
import { EcoFactsReader } from '../eco-impact/eco-facts.reader';
import {
  effectiveCategoryIds,
  enrichedCategoryWhere,
  mergeCardOverride,
  mergeEnrichment,
  readStoredPayload,
  type MssCardOverride,
  type MssEnrichmentPayload,
} from './mss-enrichment';
import { MerchShelfReader } from '../merch-shelves/merch-shelf-reader';
import { freeShipThreshold } from '../pricing/pricing.service';
import { fbtAnchorPrice, smartAddonPriceCap } from '@tubutree/shared-types';
import { COMBO_FILL_POOL, COMBO_SUGGESTION_MAX, cardKien, cardRegularPrice, rankComboFillers } from './combo-suggestions';
import { prefetch } from '../../common/prefetch';
import { BEST_SELLERS_SHELF, HOME_FEATURED_SHELF, REFILL_SHELF, categoryShelfKey, leadPins, pinFirst } from '../merch-shelves/merch-shelf';
import { REFILL_SHELF_ENABLED_KEY, REFILL_SHELF_LIMIT, orderRefillShelf } from '../merch-shelves/refill-shelf';
import { REFILL_PRODUCT_WHERE } from './refill/refill-pairs';
import { cardsWithoutSold, hideCardSold, isMixedSize, soldBySizeOn } from './sold-by-size';
import { ECO_HOME_QUIZ_KEY, ECO_QUIZ_POOL, ecoQuizCandidates, ecoQuizSegments, ecoQuizSettle, type EcoQuizAnswers } from './eco-home-quiz';

/**
 * Ghép món ghim của Xếp kệ vào một lần gọi `/products` (cờ `merch.shelves_enabled`): `lead` đặt món ghim lên đầu thứ tự mặc định; với bảng Bán chạy nhất
 * (kệ `best_sellers`) món ghim luôn đứng đầu: `curated` khi chưa đủ số bán (thẻ đánh dấu, kệ chỉ vẽ món ghim), `ranked` khi đã có xếp hạng thật (thẻ không
 * đánh dấu, phần sau là bảng thường). Không có ghim thì không có kế hoạch, danh sách như cũ.
 */
type MerchPlan = { mode: 'lead' | 'curated' | 'ranked'; pins: string[] };

/**
 * Ai giao sản phẩm (D4), cho trang chi tiết: hàng gian hàng tự giao đi kiện riêng với phí giao/ngưỡng miễn phí của gian
 * hàng (giống lúc checkout), không theo luật freeship của Tubu, và không đặt định kỳ/mua chung được. UNAVAILABLE: gian hàng đang
 * tạm nghỉ hoặc đã ngừng bán nên chưa nhận đơn (R3-MERCHANT-3) — trang vẫn hiện, nút mua tắt.
 */
export interface ProductFulfiller {
  kind: 'TUBU' | 'MERCHANT' | 'UNAVAILABLE';
  name: string;
  shippingFee: number | null;
  freeShipFrom: number | null;
  reason?: UnavailableReason;
}

type FulfillerStore = {
  title: string;
  type: string;
  isPartner?: boolean;
  shippingFee: number | null;
  freeShipFrom: number | null;
  ordersPausedAt: Date | null;
  owner: { role: string; isBlocked: boolean } | null;
};

/**
 * Trang chi tiết (Mini App và web): thẻ "Đổi xanh" (nhựa bớt được theo sự thật đã duyệt, thành phần chính); mặc định tắt, chữ chờ PO duyệt, không
 * cần migration. Bật thì `getBySlug` gửi `ecoSwap` đã tính sẵn; client không đọc cờ này.
 */
export const PDP_ECO_SWAP_KEY = 'catalog.pdp_eco_swap_enabled';

/** Trần số id trả về từ SQL tìm không dấu — catalog hiện vài trăm SP; chặn trường hợp từ khoá quá chung. */
const TEXT_MATCH_LIMIT = 2000;
/** Số slug tối đa một lần lấy theo `slugs` (khớp số mục của dải "Đã xem gần đây" trên Mini App). */
const MAX_LIST_SLUGS = PRODUCT_SLUGS_LIST_MAX;
/** Số sản phẩm của dải "Có thể bạn cũng thích" (cùng nhãn). */
const RELATED_LIMIT = 8;
const RELATED_NEXT_SLOTS = 4;
/** Số sản phẩm ghi trong một transaction khi tính lại số đã bán: khoá dòng ngắn, không giữ cả catalog. */
const RECOMPUTE_SOLD_BATCH = 500;
/** Cửa sổ của `soldApp30d` ("Bán chạy nhất"), tính theo ngày giao. */
const SOLD_WINDOW_DAYS = 30;
/** Món chỉ vào khối "Thường mua kèm" khi có ít nhất ngần này đơn (không huỷ, hoàn, lỗi thanh toán) mua chung với món đang xem: một đơn lẻ không phải xu hướng. */
export const BOUGHT_TOGETHER_MIN_ORDERS = 2;

/** Gợi ý khi gõ: từ khoá (đã gấp dấu) ngắn hơn thế khớp gần như mọi SP và trigram không lọc được. */
export const SUGGEST_MIN_CHARS = 2;
/** Số id đầu của danh sách khớp mà ô gợi ý đọc trước khi lọc khu đang đóng và cắt còn 8. */
const SUGGEST_POOL = 24;

/**
 * SQL lấy id SP khớp từ khoá (không dấu, không phân biệt hoa thường — spec 4b §2): so trên cột
 * `"nameSearch"` mà trigger DB giữ bằng `foldVietnamese(name)` (migration
 * 20261010053812_catalog_name_search_index) nên dùng được index trigram, thay vì gấp dấu từng dòng.
 * Tag vẫn khớp đúng nguyên văn (chữ thường); `@>` thay `= ANY` để đi được GIN `products_tags_gin`.
 *
 * An toàn SQL: mọi giá trị đi qua tham số ràng buộc. `ESCAPE '!'` PHẢI là chữ trong câu lệnh
 * (`${...}` luôn thành tham số) và bằng `LIKE_ESCAPE`. ORDER BY cho phần cắt `LIMIT` ổn định và giữ
 * lại SP nổi bật/bán chạy khi từ khoá quá chung; điều kiện isActive/approvalStatus lặp lại
 * `listWhere` để SP ẩn không chiếm chỗ trong phần cắt.
 */
export function textMatchSql(raw: string): Prisma.Sql {
  const tag = raw.toLowerCase();
  const terms = likeTermPatterns(raw).map((t) => Prisma.sql`p."nameSearch" LIKE ${t} ESCAPE '!'`);
  return Prisma.sql`
    SELECT p.id FROM products p
    WHERE p."isActive" = true
      AND p."approvalStatus" = 'APPROVED'
      ${andChannelProductSql('p')}
      AND ((${Prisma.join(terms, ' AND ')}) OR p.tags @> ARRAY[${tag}]::text[])
    ORDER BY (p."nameSearch" LIKE ${likePrefixPattern(raw)} ESCAPE '!') DESC,
      (p."nameSearch" LIKE ${likeContainsPattern(raw)} ESCAPE '!') DESC,
      p."isFeatured" DESC, (p."soldExternal" + p."soldApp") DESC, p.id ASC
    LIMIT ${TEXT_MATCH_LIMIT}`;
}

/** Khoảng giá cho filter Prisma; min > max thì đổi chỗ (client không gửi vậy, nhưng không 400). */
type PriceBounds = { gte?: number; lte?: number };

function priceRange(min?: number, max?: number): PriceBounds | undefined {
  if (min == null && max == null) return undefined;
  let lo = min;
  let hi = max;
  if (lo != null && hi != null && lo > hi) [lo, hi] = [hi, lo];
  return { ...(lo != null ? { gte: lo } : {}), ...(hi != null ? { lte: hi } : {}) };
}

const inPriceRange = (value: number, r: PriceBounds) => (r.gte == null || value >= r.gte) && (r.lte == null || value <= r.lte);

type CardVariation = { id: string; sku: string; retailPrice: number; salePrice: number | null; stock: number };

/** Giá khách thấy trên thẻ: giá đang bán của phân loại đại diện, hoặc giá Giờ vàng thắng (xem `cardPriceWithFlash`). */
function standingOf(p: { id: string; basePrice: number; salePrice: number | null; variations: CardVariation[] }, offers: ReadonlyMap<string, FlashOffer[]>): number {
  return cardPriceWithFlash(p, p.variations, offers.get(p.id));
}

type CategoryIndex = { children: Map<string, string[]>; byId: Map<string, { id: string; parentId: string | null; slug: string; name: string }>; expiresAt: number };

/** Sản phẩm chưa có nhãn thật: `brand` đang lưu và nhãn suy từ tên (null khi tên không nói rõ một nhãn). */
type GenericBrandEntry = { id: string; brand: string; inferred: string | null; slug: string; categoryIds: string[]; mssEnrichment: { categoryIds: string[] } | null };

/**
 * Điều kiện cột `products.brand` cho một nhãn. Nhãn còn chính tả cũ trong DB ("Sokfram" của "Sokfarm") khớp mọi cách ghi, không phân biệt hoa thường,
 * để dòng cũ và link `?brand=Sokfram` vẫn ra đúng sản phẩm; nhãn khác lọc đúng chuỗi như trước.
 */
function brandColumnWhere(brand: string): Prisma.ProductWhereInput {
  const spellings = catalogBrandSpellings(brand);
  if (spellings.length === 1) return { brand: spellings[0]! };
  return { OR: spellings.map((s) => ({ brand: { equals: s, mode: 'insensitive' as const } })) };
}

/** Danh mục kèm số SP đang bán — miniapp chỉ hiện danh mục có hàng (plan 4b Ruling 4). */
export type CategoryWithCount = Category & { productCount: number };
/** Nút của cây danh mục: `productCount` của cha đã cộng cả con (mỗi sản phẩm một lần). */
export type CategoryNode = CategoryWithCount & { children: CategoryNode[] };

type CollectionRow = { id: string; createdAt: Date; soldApp: number; soldExternal: number; ratingAvg: number };
type PricedFields = { basePrice: number; salePrice: number | null; variations: CardVariation[] };

/** Cột Product thẻ cần; `fulfilment`/`storefrontId` thiếu (mẫu cũ, dữ liệu trước cột) thì coi như hàng Tubu giao. */
type CardRow = {
  id: string;
  categoryIds?: string[];
  slug: string;
  brand: string;
  name: string;
  thumbnail: string | null;
  /** Thiếu thì `toCards` tự nạp ảnh đầu cho thẻ không có thumbnail (xem `withCoverImages`). */
  images?: readonly string[];
  basePrice: number;
  salePrice: number | null;
  isFeatured: boolean;
  ratingAvg: number;
  reviewCount: number;
  soldExternal: number;
  soldApp: number;
  createdAt?: Date;
  fulfilment?: string;
  storefrontId?: string | null;
  /** Thiếu (đường dựng thẻ tự chọn cột, mẫu cũ) thì coi như ảnh thật: không ghi nhãn thay vì đoán. */
  imageIllustrative?: boolean;
  variations: { id: string; sku: string; retailPrice: number; salePrice: number | null; stock: number }[];
};

/** Ném trong giao dịch ghi số đã bán khi có dòng không ghi được, để Postgres huỷ cả lô (kể cả dòng sổ). */
class SoldExternalLostError extends Error {
  constructor(readonly lost: number) {
    super('sold-external-lost');
  }
}

/** Thẻ của kệ liên khu: cùng khuôn thẻ của `/products` (client vẽ bằng ProductCard có sẵn). */
type DiscoverCard = Awaited<ReturnType<CatalogService['toCards']>>[number];
type DiscoverZones = { open: Set<DiscoverOpenZone>; zoneOf: Map<string, DiscoverOpenZone>; slugOf: Map<DiscoverOpenZone, string>; hidden: Set<string> };
/** Hàng của mọi gian hàng khu; `key` là danh sách gian hàng (đổi cấu hình khu thì đệm theo từ khoá cũng đổi khoá). */
type DiscoverZoneRows = { key: string; rows: Map<string, { storefrontId: string; name: string }> };

@Injectable()
export class CatalogService {
  private readonly logger = new Logger(CatalogService.name);
  /** Id gian hàng hoa nhớ 60 giây: đường danh sách mặc định (cờ hoa tắt) không thêm một truy vấn mỗi lần. */
  private flowerStorefrontMemo: { id: string | null; at: number } | null = null;

  // Brands/categories đổi 15 phút/lần qua sync Pancake nhưng đang query DB mỗi request
  // (brands() groupBy toàn bảng products). Cache 60s là đủ tươi mà giảm tải đáng kể.
  //
  // !!! HẠN CHẾ — KHÔNG AN TOÀN KHI SCALE:
  // - Cache PER-INSTANCE (field RAM) → khi tăng số replica API ≥ 2, mỗi replica có cache
  //   riêng + skew tới 60s giữa các replica → khách thấy dữ liệu khác nhau giữa request.
  // - Sync Pancake job KHÔNG gọi invalidate → brand mới trễ tới 60s; admin đổi cây danh mục thì gọi
  //   `invalidateCategoryCache()` (chỉ instance nhận lệnh). Tăng TTL ở đây mà không có invalidate sẽ làm vấn đề rõ hơn.
  // Khi scale → chuyển sang Redis (đã có trong compose), hoặc emit event từ sync job
  // để gọi invalidate trên TẤT CẢ instance.
  // Khoá theo kênh (`channelCacheKey`): Mini App đang ẩn nhóm hàng hạn chế có số đếm riêng.
  private readonly brandsCache = new Map<string, { value: unknown; expiresAt: number }>();
  // Sản phẩm công khai chưa có nhãn thật ("Tubu Tree"/rỗng) kèm nhãn suy từ tên (xem catalog-brand.ts ở shared-types). Cùng hạn chế per-instance như brandsCache.
  private genericBrandCache: { value: GenericBrandEntry[]; expiresAt: number } | null = null;
  private readonly categoriesCache = new Map<string, { tree: CategoryNode[]; flat: CategoryWithCount[]; expiresAt: number; enriched: boolean }>();
  // Cho lọc `?category=<cha>` gồm cả con và vệt nhóm của trang sản phẩm. Cùng hạn chế per-instance như categoriesCache.
  private categoryIndexCache: CategoryIndex | null = null;
  private readonly TTL_MS = 60_000;

  // "Thường mua kèm" quét order_items 90 ngày; chi phí tăng theo doanh số của sản phẩm nên cache phần co-occurrence (id sản phẩm),
  // còn thẻ sản phẩm vẫn đọc tươi để giá/tồn/ẩn hiện luôn đúng. Cùng hạn chế per-instance như brandsCache; có trần số khoá vì
  // slug do khách gửi.
  private readonly boughtTogetherCache = new Map<string, { ids: string[]; expiresAt: number }>();
  private readonly BOUGHT_TOGETHER_TTL_MS = 10 * 60_000;
  private readonly BOUGHT_TOGETHER_MAX_KEYS = 500;

  // Mapper public-safe cho getBySlug() — endpoint /products/:slug là @Public() (không cần đăng
  // nhập). KHÔNG được `include` trần cho variations/reviews: `include` kéo TOÀN BỘ cột của
  // Prisma, gồm dealerPrices/affiliateRate (giá sỉ đại lý + % hoa hồng CTV) và reservedStock/
  // pancakeStock/pancakeId (nội bộ đồng bộ) ở Variation, cùng userId/orderId (định danh khách +
  // đơn hàng thật) ở Review — bất kỳ ai gọi API này đều lấy được. `stock` đã là tồn kho BÁN ĐƯỢC
  // (xem comment tại Variation.stock trong schema) nên không cần trừ reservedStock lại ở đây.
  /**
   * Cột scalar của Product ra PDP công khai. Không có `pancakeId`/`pancakeLinkCode` (khoá nội bộ Pancake: mã liên kết bằng đúng
   * `pancakeId` của biến thể mà `publicVariationSelect` cố giấu), `rejectReason` (lời nhắn của admin cho đối tác; sản phẩm đang bán
   * vẫn mang lý do từ chối bản sửa gần nhất), và các cột chỉ phục vụ nội bộ (`affiliateBlocked`, `nameSearch`, `pancakeHold`,
   * `soldApp30d`, `approvedAt`): controller đã whitelist nên không client nào đọc, khỏi kéo khỏi DB.
   * Liệt kê tường minh để cột mới thêm vào Product không tự lộ ra.
   */
  private readonly publicProductScalars = {
    id: true,
    fulfilment: true,
    brand: true,
    brandId: true,
    slug: true,
    name: true,
    description: true,
    shortDesc: true,
    images: true,
    videos: true,
    thumbnail: true,
    categoryIds: true,
    tags: true,
    isActive: true,
    isFeatured: true,
    isCombo: true,
    ratingAvg: true,
    reviewCount: true,
    soldExternal: true,
    soldApp: true,
    basePrice: true,
    salePrice: true,
    metaTitle: true,
    metaDesc: true,
    forSegment: true,
    ingredients: true,
    storyConfig: true,
    quantityTiers: true,
    quickSpecs: true,
    imageIllustrative: true,
    certifications: true,
    storefrontId: true,
    approvalStatus: true,
    createdAt: true,
    updatedAt: true,
  } satisfies Prisma.ProductSelect;

  private readonly publicVariationSelect = {
    id: true,
    sku: true,
    name: true,
    attributes: true,
    retailPrice: true,
    salePrice: true,
    stock: true,
    weight: true,
    imageUrl: true,
  } satisfies Prisma.VariationSelect;

  // Không có images: ảnh đánh giá có thể là base64 tới ~700 nghìn ký tự/ảnh, app đọc đánh giá qua GET /products/:slug/reviews.
  private readonly publicReviewSelect = {
    rating: true,
    comment: true,
    videoUrl: true,
    isVerified: true,
    createdAt: true,
  } satisfies Prisma.ReviewSelect;

  private readonly merch: MerchShelfReader;
  private readonly merchListeners = new Set<() => void>();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: SystemConfigService,
    @Optional() private readonly mssFlags?: MssFlagsService,
    @Optional() private readonly eco?: EcoFactsReader,
    @Optional() private readonly searchMatch?: SearchMatchService,
  ) {
    this.merch = new MerchShelfReader(prisma, config);
  }

  /** Nơi giữ bản nhớ có món của kệ (khối Trang chủ) đăng ký để bị xoá cùng lúc khi admin lưu kệ. */
  onMerchShelvesChanged(listener: () => void): void {
    this.merchListeners.add(listener);
  }

  /** Admin vừa lưu kệ: bỏ món ghim và thứ hạng đã nhớ (gồm bảng Bán chạy nhất 60 giây) trên instance này, rồi báo nơi đã đăng ký. */
  invalidateMerchShelves(): void {
    this.merch.invalidate();
    this.rankCache.clear();
    for (const listener of this.merchListeners) listener();
  }

  /** Trạng thái Xếp kệ cho tab admin: cờ và bảng Bán chạy nhất đang theo số bán thật hay chưa. */
  async merchStatus(): Promise<{ enabled: boolean; curated: boolean }> {
    const [enabled, curated] = await Promise.all([this.merch.enabled(), this.merch.isCurated()]);
    return { enabled, curated };
  }

  /**
   * Kệ áp cho một lần gọi `/products`: chỉ thứ tự mặc định (không `sort`, không tìm chữ) không lọc nhãn/đối tượng/điểm/slug (`home_featured`, hay
   * `category:<slug>` khi lọc danh mục), và `best_seller_30d` (`best_sellers`, cả khi đã đủ số bán). Bộ lọc giá và còn hàng vẫn áp lên món ghim ở bước ghép.
   */
  private async merchPlan(query: ProductQuery): Promise<MerchPlan | null> {
    if (query.q?.trim() || query.tags || query.slugs !== undefined || query.brand || query.segment || query.minRating != null) return null;
    if (query.sort !== undefined && query.sort !== 'best_seller_30d') return null;
    if (!(await this.merch.enabled())) return null;
    if (query.sort === 'best_seller_30d') {
      const pins = await this.merch.livePins(BEST_SELLERS_SHELF);
      if (pins.length === 0) return null;
      return { mode: (await this.merch.isCurated()) ? 'curated' : 'ranked', pins };
    }
    let key: string = HOME_FEATURED_SHELF;
    if (query.category) {
      const slug = (await this.categoriesFlat()).find((c) => c.id === query.category)?.slug;
      if (!slug) return null;
      key = categoryShelfKey(slug);
    }
    const pins = await this.merch.livePins(key);
    return pins.length > 0 ? { mode: 'lead', pins } : null;
  }

  /**
   * Cờ `mss.catalog_enrichment_enabled` (và đủ biến MSS): bật thì nội dung bổ sung MSS đã xuất bản thay trường tương ứng lúc đọc. Không
   * xét năng lực MSS ở đây: MSS ngừng trả lời thì vẫn phục vụ bản đã lưu (hợp đồng mục 0.2). Tắt thì không đọc bảng mới, đầu ra như cũ.
   */
  private async enrichmentOn(): Promise<boolean> {
    if (!this.mssFlags) return false;
    try {
      return await this.mssFlags.isEnabled('catalogEnrichment');
    } catch {
      return false;
    }
  }

  async merchantFeedEnabled(): Promise<boolean> {
    // Đang đóng giỏ thì không khai món nào là mua được trên web.
    return (await this.config?.get<unknown>(MERCHANT_FEED_ENABLED_KEY, false)) === true && !(await orderingPaused(this.config));
  }

  /**
   * Mọi món vào feed quảng cáo, mỗi trường bằng đúng `getBySlug` (Google và Meta so feed với trang chi tiết), kèm các khung Giờ vàng của từng phân loại. Một câu cho
   * sản phẩm, một câu cho bản MSS đã xuất bản và một câu cho Giờ vàng, không đọc từng món.
   */
  async merchantFeed(now: Date = new Date()): Promise<{ items: MerchantFeedProduct[] }> {
    const rows = await this.prisma.product.findMany({
      where: channelProductWhere(MERCHANT_FEED_WHERE),
      orderBy: { id: 'asc' },
      take: MERCHANT_FEED_MAX,
      select: {
        ...this.publicProductScalars,
        variations: { where: PUBLIC_VARIATION_WHERE, orderBy: VARIATION_ORDER_BY, select: this.publicVariationSelect },
      },
    });
    if (rows.length === MERCHANT_FEED_MAX) this.logger.warn(`Feed sản phẩm chạm trần ${MERCHANT_FEED_MAX} món, phần sau bị bỏ.`);
    const enrichments = await this.publishedEnrichments(rows.map((r) => r.id));
    const flash = new Map<string, MerchantFeedFlash[]>();
    for (const f of await this.shownFlashItems(now, new Date(now.getTime() + MERCHANT_FEED_FLASH_AHEAD_MS))) {
      const list = flash.get(f.variationId) ?? [];
      list.push({ flashPrice: f.flashPrice, startAt: f.flashSale.startAt.toISOString(), endAt: f.flashSale.endAt.toISOString() });
      flash.set(f.variationId, list);
    }
    const items: MerchantFeedProduct[] = [];
    for (const row of rows) {
      const enrichment = enrichments.get(row.id);
      const p = withProductCopyFallback((enrichment ? mergeEnrichment(row, enrichment) : row) as Parameters<typeof withProductCopyFallback>[0]) as typeof row;
      const names = [row.name, p.name, ...p.variations.map((v) => v.name)];
      if (p.variations.length === 0 || isFoodZoneProduct(row) || hasAgeRestrictedName(names) || hasFermentedName(names)) continue;
      items.push({
        id: p.id,
        slug: p.slug,
        name: p.name,
        brand: canonicalCatalogBrand(p.brand),
        shortDesc: p.shortDesc,
        description: p.description,
        thumbnail: publicProductThumb(p),
        images: publicImages('product', p.id, p.images ?? []),
        variations: sortVariationsByPrice(p.variations).map((v) => ({
          id: v.id,
          sku: v.sku,
          name: v.name,
          retailPrice: v.retailPrice,
          salePrice: v.salePrice,
          stock: exposedStock(v.stock),
          imageUrl: shownVariationImage(v.imageUrl, row.images),
          flash: flash.get(v.id) ?? [],
        })),
      });
    }
    return { items };
  }

  /** Như `publishedEnrichment` cho nhiều sản phẩm trong một truy vấn. Lỗi thì ném: feed giữ bản cũ thay vì đổi tên và ảnh hàng loạt món. */
  private async publishedEnrichments(ids: readonly string[]): Promise<Map<string, MssEnrichmentPayload>> {
    if (ids.length === 0 || !(await this.enrichmentOn())) return new Map();
    const rows = await this.prisma.productMssEnrichment.findMany({ where: { productId: { in: [...ids] }, state: 'published' }, select: { productId: true, payload: true } });
    const out = new Map<string, MssEnrichmentPayload>();
    for (const r of rows) {
      const payload = readStoredPayload(r.payload);
      if (payload) out.set(r.productId, payload);
    }
    return out;
  }

  /** Payload đã xuất bản của một sản phẩm khi cờ bật; lỗi đọc thì phục vụ nội dung Tubu, không làm hỏng trang sản phẩm. */
  private async publishedEnrichment(productId: string): Promise<MssEnrichmentPayload | null> {
    if (!(await this.enrichmentOn())) return null;
    try {
      const row = await this.prisma.productMssEnrichment.findUnique({ where: { productId }, select: { state: true, payload: true } });
      return row?.state === 'published' ? readStoredPayload(row.payload) : null;
    } catch (err) {
      this.logger.warn(`Không đọc được nội dung MSS của ${productId}: ${err instanceof Error ? err.message : err}`);
      return null;
    }
  }

  /** Tên và ảnh đại diện MSS cho các thẻ, một truy vấn theo lô; cờ tắt thì không truy vấn. */
  private async cardOverrides(ids: readonly string[]): Promise<Map<string, MssCardOverride>> {
    if (ids.length === 0 || !(await this.enrichmentOn())) return new Map();
    try {
      const rows = await this.prisma.productMssEnrichment.findMany({
        where: { productId: { in: [...new Set(ids)] }, state: 'published' },
        select: { productId: true, title: true, imagesOverride: true, coverImage: true },
      });
      return new Map(rows.map((r) => [r.productId, r]));
    } catch (err) {
      this.logger.warn(`Không đọc được nội dung MSS cho thẻ sản phẩm: ${err instanceof Error ? err.message : err}`);
      return new Map();
    }
  }

  /** Kệ "Can 10L và Refill" của Trang chủ: cùng bộ lọc công khai với `/products`, chỉ giữ món Refill. */
  async refillShelf() {
    if ((await this.config?.get<unknown>(REFILL_SHELF_ENABLED_KEY, true)) === false) return { items: [] };
    const where = await this.listWhere({} as ProductQuery);
    const rows = await this.prisma.product.findMany({
      where: { AND: [where, REFILL_PRODUCT_WHERE] },
      orderBy: [{ soldApp: 'desc' }, { id: 'asc' }],
      take: REFILL_SHELF_LIMIT,
      select: CARD_PRODUCT_SELECT,
    });
    const pins = (await this.merch.enabled()) ? await this.merch.livePins(REFILL_SHELF) : [];
    return { items: await this.hideSizedSold(orderRefillShelf(await this.toCards(rows, undefined, true), pins)) };
  }

  /**
   * `corrected`/`didYouMean` chỉ có mặt khi bước chịu gõ sai (cờ `catalog.search_fuzzy_enabled`) đã sửa từ khoá: cờ tắt thì phản hồi giữ
   * nguyên từng khoá như trước. Client cũ bỏ qua hai trường này.
   */
  async list(query: ProductQuery) {
    if (query.collection !== undefined) return this.listStorefrontCollection(query, query.collection);
    const relevance: string[][] = [];
    const text: { match?: TextMatch } = {};
    const where = await this.listWhere(query, relevance, text);
    const page = await this.listPage(where, query, relevance[0], await this.merchPlan(query));
    return text.match?.corrected ? { ...page, corrected: true, didYouMean: text.match.didYouMean } : page;
  }

  /**
   * Món chủ gian hàng đã bày (`?storefront=&collection=`), phân trang cho tab Sản phẩm của `/s/:slug`. Cách xếp là của trang gian hàng chứ không phải của
   * catalog chung: mặc định theo thứ tự bày, "Bán chạy" theo tổng đã bán, giá theo giá trên thẻ của gian hàng (phân loại chủ ghim); hoà thì theo thứ tự
   * bày. Các bộ lọc khác của `/products` vẫn áp, trừ `use`/`scent` không thấy hàng khu (chỉ mục của chúng dựng theo danh sách chung).
   */
  private async listStorefrontCollection(query: ProductQuery, collection: string) {
    const { page, limit, sort } = query;
    const pins = query.storefront ? await loadCollectionItems(this.prisma, this.config, query.storefront, collection) : new Map<string, string | null>();
    if (pins.size === 0) return paginated([], page, limit, 0);
    const pos = new Map([...pins.keys()].map((id, i) => [id, i]));
    const where: Prisma.ProductWhereInput = { AND: [await this.listWhere(query), { id: { in: [...pins.keys()] }, affiliateBlocked: false }] };
    const range = priceRange(query.minPrice, query.maxPrice);
    const byPrice = sort === 'price_asc' || sort === 'price_desc';
    const rows = (await this.prisma.product.findMany({
      where,
      select: {
        id: true, createdAt: true, soldApp: true, soldExternal: true, ratingAvg: true,
        ...(byPrice || range ? { basePrice: true, salePrice: true, variations: { where: PUBLIC_VARIATION_WHERE, select: CARD_VARIATION_SELECT } } : {}),
      },
    })) as unknown as (CollectionRow & PricedFields)[];
    const priceOf = new Map<string, number>();
    if (byPrice || range) {
      for (const r of rows) {
        const card = pinnedCardPrices(r, r.variations, pins.get(r.id));
        priceOf.set(r.id, card.salePrice ?? card.basePrice);
      }
    }
    const price = (r: CollectionRow) => priceOf.get(r.id) ?? 0;
    const bySold = (x: CollectionRow, y: CollectionRow) => y.soldApp + y.soldExternal - (x.soldApp + x.soldExternal);
    const compare: Record<ProductSort, (x: CollectionRow, y: CollectionRow) => number> = {
      price_asc: (x, y) => price(x) - price(y),
      price_desc: (x, y) => price(y) - price(x),
      newest: (x, y) => y.createdAt.getTime() - x.createdAt.getTime(),
      best_seller: bySold,
      best_seller_30d: bySold,
      rating: (x, y) => y.ratingAvg - x.ratingAvg,
    };
    const ids = rows
      .filter((r) => !range || inPriceRange(price(r), range))
      .sort((x, y) => (sort ? compare[sort](x, y) : 0) || pos.get(x.id)! - pos.get(y.id)!)
      .map((r) => r.id);
    return paginated(await this.pageCards(where, ids, page, limit, pins), page, limit, ids.length);
  }

  /**
   * Trang sản phẩm công khai cho một điều kiện lọc có sẵn: `/products` (bộ lọc của query) và trang thương hiệu (theo nhãn) dùng chung
   * cách xếp, phân trang và dựng thẻ, không có đường thứ hai.
   */
  private async listPage(
    where: Prisma.ProductWhereInput,
    query: Pick<ProductQuery, 'page' | 'limit' | 'sort' | 'minPrice' | 'maxPrice' | 'q' | 'seed'>,
    relevance?: string[],
    merch?: MerchPlan | null,
  ) {
    const { page, limit, sort } = query;
    const price = priceRange(query.minPrice, query.maxPrice);
    if (relevance && !sort) return this.listByRelevance(where, page, limit, relevance, price);
    const pins = merch?.mode === 'lead' ? merch.pins : [];
    // Seed ngày chỉ xoay thứ tự mặc định: khách đã chọn cách sắp hay đang tìm chữ thì giữ đúng thứ tự họ yêu cầu.
    if (query.seed && !sort && !query.q?.trim()) return this.listSeeded(where, page, limit, query.seed, price, pins);
    if (sort === 'best_seller') return this.listBestSellers(where, page, limit, price);
    if (sort === 'best_seller_30d') {
      if (merch?.mode === 'curated') return this.listCurated(where, page, limit, merch.pins, price);
      return this.listBestSellers30d(where, page, limit, price, merch?.mode === 'ranked' ? merch.pins : []);
    }
    if (sort === 'price_asc' || sort === 'price_desc') return this.listByStandingPrice(where, page, limit, sort === 'price_asc' ? 'asc' : 'desc', price);
    if (!sort) return this.listFeatured(where, page, limit, price, pins);
    if (price) return this.listRanked<{ id: string }>(where, page, limit, { id: true }, null, price, [this.orderBy(sort), { id: 'asc' }]);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        // `id` làm tiêu chí phụ: chỉ sắp theo isFeatured/createdAt/giá thì các SP hoà nhau đổi thứ
        // tự giữa hai lần query → cuộn vô hạn ở Browse hiện trùng hoặc sót SP giữa các trang.
        orderBy: [this.orderBy(sort), { id: 'asc' }],
        ...skipTake(page, limit),
        select: CARD_PRODUCT_SELECT,
      }),
      this.prisma.product.count({ where }),
    ]);
    return paginated(await this.toCards(items), page, limit, total);
  }

  /**
   * Thứ tự mặc định khi không xoay theo ngày: tầng trưng bày (`merch-rank.ts`: có ảnh và còn hàng trước, chưa ảnh sau, hết hàng cuối),
   * trong tầng thì nổi bật trước, hoà thì id tăng dần như trước. Tầng là biểu thức nên đi đường xếp hạng (nhớ 60 giây) thay vì `orderBy` của DB.
   */
  private listFeatured(where: Prisma.ProductWhereInput, page: number, limit: number, price?: PriceBounds, pins: readonly string[] = []) {
    return this.listRanked<{ id: string; isFeatured: boolean } & MerchRankFields>(
      where,
      page,
      limit,
      { id: true, isFeatured: true, ...MERCH_RANK_SELECT },
      (x, y) => merchTier(x) - merchTier(y) || Number(y.isFeatured) - Number(x.isFeatured),
      price,
      undefined,
      false,
      undefined,
      '',
      true,
      true,
      pins,
    );
  }

  /**
   * Thứ tự mặc định xoay theo ngày (`seededOrder`): cùng đường xếp hạng và bộ nhớ 60 giây với Bán chạy, nên cuộn nhiều trang trong ngày
   * không quét lại catalog. Khoá nhớ mang theo `seed` để ngày mới không dùng nhầm thứ tự hôm qua. Xoay trong từng tầng trưng bày.
   */
  private listSeeded(where: Prisma.ProductWhereInput, page: number, limit: number, seed: string, price?: PriceBounds, pins: readonly string[] = []) {
    return this.listRanked<{ id: string; brandId: string | null } & MerchRankFields>(
      where,
      page,
      limit,
      { id: true, brandId: true, ...MERCH_RANK_SELECT },
      null,
      price,
      [{ id: 'asc' }],
      Boolean(price),
      (rows) => arrangeByMerchTier(rows, (tier) => seededOrder(tier, seed)),
      `seed:${seed}`,
      true,
      true,
      pins,
    );
  }

  /**
   * Tab "Liên quan" khi đang tìm chữ: thứ tự là thứ tự `textMatchSql` đã xếp (khớp đầu tên, khớp cả cụm, nổi bật, bán chạy). Dùng chung
   * đường xếp hạng với Bán chạy; không cần giá nên không đọc phân loại (trừ khi có lọc giá).
   */
  private listByRelevance(where: Prisma.ProductWhereInput, page: number, limit: number, ids: string[], price?: PriceBounds) {
    const pos = new Map(ids.map((id, i) => [id, i]));
    return this.listRanked<{ id: string }>(
      where,
      page,
      limit,
      { id: true },
      (x, y) => (pos.get(x.id) ?? 0) - (pos.get(y.id) ?? 0),
      price,
      undefined,
      false,
      undefined,
      '',
      false,
    );
  }

  /**
   * "Bán chạy" = còn hàng trước (`stockTier`), rồi soldApp + soldExternal giảm dần, hoà thì id tăng dần (spec 5b.2, plan 4b Ruling 2).
   * Prisma không orderBy được theo biểu thức → xếp hạng ở đây: lấy vài cột nhỏ của MỌI SP khớp, sắp,
   * cắt trang, rồi lấy thẻ đầy đủ đúng các id của trang (giữ thứ tự). total = số SP khớp.
   * Chỉ đọc tồn kho của phân loại (không giá, không Giờ vàng) và danh sách id đã xếp được nhớ 60 giây (xem listRanked):
   * một lần tải trang là 3 câu SQL, các lần sau trong 60 giây là 2. Vượt ~5k SP → chuyển sang cột soldTotal có index.
   */
  private listBestSellers(where: Prisma.ProductWhereInput, page: number, limit: number, price?: PriceBounds) {
    return this.listRanked<{ id: string; soldApp: number; soldExternal: number } & MerchRankFields>(
      where,
      page,
      limit,
      { id: true, soldApp: true, soldExternal: true, ...MERCH_RANK_SELECT },
      (x, y) => stockTier(x) - stockTier(y) || y.soldApp + y.soldExternal - (x.soldApp + x.soldExternal),
      price,
      undefined,
      false,
    );
  }

  /**
   * "Bán chạy nhất" theo cửa sổ 30 ngày (Q18): còn hàng trước (hàng hết sạch không chiếm đầu bảng dù bán nhiều), rồi `soldApp30d` giảm dần, hoà thì tổng
   * đã bán (gồm số nhập tay) giảm dần, hoà nữa id tăng dần. Món ghim của kệ `best_sellers` (`pins`) đứng trước cả bảng.
   * Cùng đường xếp hạng và bộ nhớ 60 giây với `listBestSellers`; thứ hạng không phụ thuộc giá nên chỉ đọc tồn kho, không đọc giá hay Giờ vàng.
   */
  private listBestSellers30d(where: Prisma.ProductWhereInput, page: number, limit: number, price?: PriceBounds, pins: readonly string[] = []) {
    return this.listRanked<{ id: string; soldApp30d: number; soldApp: number; soldExternal: number } & MerchRankFields>(
      where,
      page,
      limit,
      { id: true, soldApp30d: true, soldApp: true, soldExternal: true, ...MERCH_RANK_SELECT },
      (x, y) => stockTier(x) - stockTier(y) || y.soldApp30d - x.soldApp30d || y.soldApp + y.soldExternal - (x.soldApp + x.soldExternal),
      price,
      undefined,
      false,
      undefined,
      '',
      true,
      false,
      pins,
    );
  }

  /**
   * "Giá tăng/giảm" theo giá khách thấy trên thẻ: giá đang bán của phân loại đại diện hoặc giá Giờ vàng đang thắng
   * (`cardPriceWithFlash`), không phải cột của Product (Pancake chỉ ghi giá bán vào phân loại).
   */
  private listByStandingPrice(where: Prisma.ProductWhereInput, page: number, limit: number, dir: 'asc' | 'desc', price?: PriceBounds) {
    type Row = { id: string; basePrice: number; salePrice: number | null; variations: CardVariation[] };
    return this.listRanked<Row>(
      where,
      page,
      limit,
      { id: true },
      (x, y, offers) => (dir === 'asc' ? standingOf(x, offers) - standingOf(y, offers) : standingOf(y, offers) - standingOf(x, offers)),
      price,
    );
  }

  /**
   * Nạp mọi SP khớp kèm giá phân loại, lọc khoảng giá và xếp thứ tự ở TS (giá thẻ là biểu thức nên Prisma không lọc/sắp được),
   * cắt trang rồi lấy thẻ đầy đủ đúng các id của trang. `total` là số SP còn lại sau khi lọc giá. `compare` rỗng thì giữ thứ tự `orderBy` của DB.
   * `needsPrice` false (thứ hạng không phụ thuộc giá, vd Bán chạy) thì bỏ qua phân loại và Giờ vàng. Danh sách id đã xếp được nhớ
   * RANK_TTL_MS theo bộ lọc: tải liên tiếp không quét lại cả catalog (per-instance, cùng hạn chế như brandsCache; hàng ẩn/gỡ vẫn bị
   * loại vì thẻ của trang luôn đọc lại với `where`, chỉ `total` và thứ tự có thể cũ tới 60 giây).
   */
  private async listRanked<T extends { id: string }>(
    where: Prisma.ProductWhereInput,
    page: number,
    limit: number,
    select: Prisma.ProductSelect,
    compare: ((x: T & { basePrice: number; salePrice: number | null; variations: CardVariation[] }, y: T & { basePrice: number; salePrice: number | null; variations: CardVariation[] }, offers: ReadonlyMap<string, FlashOffer[]>) => number) | null,
    price?: PriceBounds,
    orderBy?: Prisma.ProductOrderByWithRelationInput[],
    needsPrice = true,
    arrange?: (rows: (T & PricedFields)[]) => (T & PricedFields)[],
    cacheTag = '',
    cacheable = true,
    merch = false,
    pins: readonly string[] = [],
  ) {
    const rankedIds = await this.rankedIds<T>(where, select, compare, price, orderBy, needsPrice, arrange, cacheTag, cacheable, merch);
    // Món ghim (Xếp kệ) chỉ chiếm đầu trang 1; phần còn lại giữ nguyên thứ tự đã xếp và đã nhớ, tổng số món không đổi.
    const lead = pins.length > 0 ? leadPins(rankedIds, pins, limit) : [];
    const ids = lead.length > 0 ? pinFirst(rankedIds, lead, limit) : rankedIds;
    const res = paginated(await this.pageCards(where, ids, page, limit), page, limit, ids.length);
    // Mọi trang đều mang khối ghim: trang sau cần số món ghim để đánh hạng tiếp, không đếm món ghim là hạng.
    return lead.length > 0 ? { ...res, pinnedIds: lead } : res;
  }

  /** Thẻ của trang `page` trong danh sách id đã xếp, giữ thứ tự; sản phẩm vừa ẩn/gỡ bị loại vì thẻ luôn đọc lại với `where`. */
  private async pageCards(where: Prisma.ProductWhereInput, ids: readonly string[], page: number, limit: number, pins?: ReadonlyMap<string, string | null>) {
    const { skip, take } = skipTake(page, limit);
    const pageIds = ids.slice(skip, skip + take);
    if (pageIds.length === 0) return [];
    const rows = await this.prisma.product.findMany({
      where: { AND: [where, { id: { in: pageIds } }] },
      select: CARD_PRODUCT_SELECT,
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return this.toCards(pageIds.map((id) => byId.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p)), pins);
  }

  /**
   * "Tubu chọn cho bạn" khi chưa đủ số bán: các món ghim của kệ `best_sellers` còn qua bộ lọc của khách (danh mục, giá, còn hàng) đứng đầu trang 1 theo thứ tự ghim,
   * mỗi thẻ mang `curated: true`; sau đó là bảng Bán chạy nhất thường, không dấu. Kệ Trang chủ, kệ Danh mục và trang Bán chạy nhất chỉ vẽ thẻ có dấu; nơi khác dùng
   * chung danh sách này (Mua xoay vòng, Story, dải freeship, sắp xếp Bán chạy ở Danh mục) và bản app cũ chỉ thấy thứ tự đổi, không bị thu về vài món ghim.
   */
  private async listCurated(where: Prisma.ProductWhereInput, page: number, limit: number, pins: readonly string[], price?: PriceBounds) {
    const res = await this.listBestSellers30d(where, page, limit, price, pins);
    const pinned = new Set(pins);
    // `pinFirst` chỉ đặt món ghim thành một khối liền ở đầu trang 1: món ghim gặp lại sau khối đó là thứ hạng thường, không đánh dấu.
    let leading = page === 1;
    return {
      ...res,
      data: res.data.map((c) => {
        leading = leading && pinned.has(c.id);
        return leading ? { ...c, curated: true as const } : c;
      }),
    };
  }

  private readonly rankCache = new Map<string, { ids: string[]; expiresAt: number }>();
  private readonly RANK_TTL_MS = 60_000;
  private readonly RANK_MAX_KEYS = 100;

  /** Id đã lọc giá và xếp thứ tự, mới nhất theo bộ lọc trong RANK_TTL_MS. */
  private async rankedIds<T extends { id: string }>(
    where: Prisma.ProductWhereInput,
    select: Prisma.ProductSelect,
    compare: ((x: T & PricedFields, y: T & PricedFields, offers: ReadonlyMap<string, FlashOffer[]>) => number) | null,
    price: PriceBounds | undefined,
    orderBy: Prisma.ProductOrderByWithRelationInput[] | undefined,
    needsPrice: boolean,
    arrange?: (rows: (T & PricedFields)[]) => (T & PricedFields)[],
    cacheTag = '',
    allowCache = true,
    merch = false,
  ): Promise<string[]> {
    // Thứ hạng phụ thuộc giá (xếp giá, lọc giá) đổi ngay khi Giờ vàng bắt đầu/hết hoặc giá sửa nên không nhớ.
    const cacheable = allowCache && !needsPrice && !price;
    const key = cacheable ? rankCacheKey(JSON.stringify({ where, select, price, orderBy, needsPrice, cacheTag, merch })) : '';
    const now = Date.now();
    const hit = cacheable ? this.rankCache.get(key) : undefined;
    if (hit && hit.expiresAt > now) return hit.ids;
    type Priced = T & PricedFields;
    const priced = needsPrice || price;
    let ranked = (await this.prisma.product.findMany({
      where,
      ...(orderBy ? { orderBy } : {}),
      select: priced ? { ...select, basePrice: true, salePrice: true, variations: { where: PUBLIC_VARIATION_WHERE, select: CARD_VARIATION_SELECT } } : select,
    })) as unknown as Priced[];
    // Tầng trưng bày (`merch-rank.ts`) cần biết hàng có ảnh: hỏi DB riêng thay vì chọn cột ảnh nặng của cả catalog.
    if (merch) ranked = await withImageFlags(this.prisma, ranked);
    const offers = priced ? await this.activeFlashOffers() : new Map<string, FlashOffer[]>();
    if (price) ranked = ranked.filter((r) => inPriceRange(standingOf(r, offers), price));
    if (compare) {
      ranked.sort((x, y) => {
        const diff = compare(x, y, offers);
        if (diff !== 0) return diff;
        return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
      });
    }
    if (arrange) ranked = arrange(ranked);
    const ids = ranked.map((r) => r.id);
    if (cacheable) {
      if (this.rankCache.size >= this.RANK_MAX_KEYS) this.rankCache.delete(this.rankCache.keys().next().value as string);
      this.rankCache.set(key, { ids, expiresAt: now + this.RANK_TTL_MS });
    }
    return ids;
  }

  /** Suất Giờ vàng khách thấy: đang chạy ở `now`, hoặc mở trước `startBy`; còn suất, còn hàng và còn rẻ hơn. Thứ tự như danh sách Giờ vàng công khai. */
  private async shownFlashItems(now: Date, startBy: Date = now) {
    const rows = await this.prisma.flashSaleItem.findMany({
      where: activeFlashWhere(now, startBy),
      orderBy: ACTIVE_FLASH_ORDER_BY,
      select: {
        flashPrice: true,
        soldCount: true,
        quota: true,
        variationId: true,
        flashSale: { select: { startAt: true, endAt: true } },
        variation: { select: { productId: true, retailPrice: true, salePrice: true } },
      },
    });
    const bounds = await readFlashBoundsOrDefault(this.config);
    return rows.filter((r) => r.soldCount < r.quota && flashHiddenReason(r, bounds) === null);
  }

  /** Suất Giờ vàng đang chạy gom theo sản phẩm: một truy vấn, cùng điều kiện và cùng luật "còn rẻ hơn" với dải Giờ vàng. Dải bù đơn ở Giỏ (`FreeshipUpsellService`) cũng đọc. */
  async activeFlashOffers(now: Date = new Date()): Promise<Map<string, FlashOffer[]>> {
    const byProduct = new Map<string, FlashOffer[]>();
    for (const r of await this.shownFlashItems(now)) {
      const list = byProduct.get(r.variation.productId) ?? [];
      list.push({ variationId: r.variationId, flashPrice: r.flashPrice, retailPrice: r.variation.retailPrice, salePrice: r.variation.salePrice });
      byProduct.set(r.variation.productId, list);
    }
    return byProduct;
  }

  /**
   * Bộ lọc công khai của catalog — MỘT nơi duy nhất (list + best_seller dùng chung).
   * P0 A2-03 = A5-06 = A6-04 (docs/audit-2026-09): SP đối tác được tạo với isActive:true ngay cả
   * khi approvalStatus:'PENDING_REVIEW' và bị REJECTED cũng không tự tắt isActive → mọi truy vấn
   * công khai gác thêm approvalStatus, giữ isActive là cờ vòng đời riêng.
   * Điều kiện cần `OR` (giá, từ khoá) đi vào `AND` để không đè nhau.
   */
  private async listWhere(query: ProductQuery, relevance?: string[][], textOut?: { match?: TextMatch }): Promise<Prisma.ProductWhereInput> {
    const { brand, category, segment, inStock, minRating, slugs } = query;
    const where: Prisma.ProductWhereInput = { ...PUBLIC_PRODUCT_WHERE };
    const and: Prisma.ProductWhereInput[] = [];
    // Có tham số `slugs` mà rỗng thì không trả gì (không rơi về cả catalog).
    if (slugs !== undefined) {
      where.slug = { in: slugs.split(',').map((x) => x.trim()).filter(Boolean).slice(0, MAX_LIST_SLUGS) };
    }
    if (brand) {
      // Chính tả cũ ("Sokfram") về tên chuẩn trước khi lọc: link đã chia sẻ không gãy.
      const brandList = brand.split(',').map((b) => canonicalCatalogBrand(b.trim())).filter(Boolean);
      const byInference = await this.brandInferenceWhere(brandList);
      const hasLegacySpelling = brandList.some((b) => catalogBrandSpellings(b).length > 1);
      if (byInference) {
        and.push(byInference);
      } else if (!hasLegacySpelling && brandList.length === 1) {
        where.brand = brandList[0];
      } else if (!hasLegacySpelling && brandList.length > 1) {
        where.brand = { in: brandList };
      } else if (brandList.length > 0) {
        and.push({ OR: brandList.map(brandColumnWhere) });
      }
    }
    if (category) {
      // Cha gồm cả con (BG-13): sản phẩm thường gán vào lá, nên lọc theo cha phải khớp cả id của các con cháu.
      const scope = await this.categoryScope(category);
      const match = scope.length > 1 ? { hasSome: scope } : { has: category };
      // Cờ MSS bật: sản phẩm có danh mục MSS đã xuất bản lọc theo danh mục MSS, còn lại theo danh mục Tubu.
      if (await this.enrichmentOn()) and.push(enrichedCategoryWhere(match));
      else where.categoryIds = match;
    }
    if (segment) where.forSegment = { has: segment };
    if (query.tags) and.push({ tags: { hasSome: query.tags.split(',') } });
    const text = await this.textWhere(query.q, Boolean(relevance) && !query.sort, (query.page ?? 1) > 1);
    if (text) and.push(text.where);
    if (text?.ids) relevance?.push(text.ids);
    if (text?.match && textOut) textOut.match = text.match;
    // Cùng quy tắc với `inStock` của thẻ (toCard): có phân loại đang bán còn tồn.
    if (inStock) where.variations = { some: { ...PUBLIC_VARIATION_WHERE, stock: { gt: 0 } } };
    // ratingAvg mặc định 0 → SP chưa có đánh giá không lọt "Từ 4★" (đúng ý bộ lọc).
    if (minRating != null) where.ratingAvg = { gte: minRating };
    if (query.hasRefill) and.push({ id: { in: await this.refillPairIds() } });
    if (query.onSale) and.push({ id: { in: await this.onSaleIds() } });
    // "Công dụng" / "Mùi hương" suy từ tên (shared-types `PRODUCT_FACETS`): nhiều khoá trong một nhóm là "hoặc", hai nhóm là "và".
    for (const kind of ['use', 'scent'] as const) {
      const keys = parseFacetList(kind, query[kind]);
      if (keys.length > 0) and.push({ id: { in: await this.facetIds(kind, keys) } });
    }
    // Gian hàng khu (TB-82): lọc đúng một gian hàng thì chỉ hàng của gian hàng đó; không lọc thì các gian hàng khu bị ẩn.
    // Cấu hình rỗng hoặc cờ tắt: `zoneExclusionWhere` trả null, không thêm điều kiện nào, kết quả y hệt trước.
    let filteredStorefront: string | null = null;
    if (query.storefront && query.collection === undefined) {
      filteredStorefront = await this.storefrontIdOf(query.storefront);
      where.storefrontId = filteredStorefront ?? { in: [] };
    }
    if (slugs !== undefined || query.collection !== undefined) {
      // Món đã bày ở một gian hàng (`collection`) cũng theo luật này: khách đang ở đúng gian hàng đó nên khu đang mở không bị ẩn.
      // Tra đúng món theo slug (dải "Đã xem gần đây" lấy giá hiện hành của món khách đã mở): theo luật của trang sản phẩm, chỉ loại hàng khu đang đóng.
      // Ẩn cả khu đã mở như danh sách chung thì dải không thấy món khu và còn xoá nó khỏi lịch sử trên máy khách (pruneRecentlyViewed).
      const closed = this.config ? closedZonesExclusionWhere(await closedZones(this.config)) : null;
      if (closed) and.push(closed);
    } else {
      const hidden = await this.zoneExcluded();
      const flowerOff = await this.flowerOffId();
      // Khu Hoa khi cờ tắt ẩn kể cả lúc lọc đúng gian hàng đó: Mini và khách vãng lai chưa có ô người nhận nên đặt hoa sẽ bị 400.
      const zone = zoneExclusionWhere(hidden, filteredStorefront === flowerOff ? null : filteredStorefront);
      if (zone) and.push(zone);
    }
    if (and.length > 0) where.AND = and;
    return channelProductWhere(where);
  }

  /**
   * Khu thử nghiệm nội bộ: người xem có quyền và khu nào đã có gian hàng khai báo. Người không có quyền nhận `eligible: false` và danh sách rỗng,
   * không lộ khu có tồn tại hay không.
   */
  async internalPreviewStatus(viewer: Pick<JwtPayload, 'sub' | 'role'> | undefined): Promise<InternalPreviewStatus> {
    if (!this.config || !(await canSeeInternalPreview(this.config, viewer))) return { eligible: false, zones: [] };
    const zones: InternalPreviewZone[] = [];
    for (const z of INTERNAL_PREVIEW_ZONES) if ((await internalPreviewStorefrontIds(this.config, z)).length > 0) zones.push(z);
    return { eligible: true, zones };
  }

  /**
   * Hàng của một khu cho người có quyền thử nghiệm nội bộ. Không có quyền, khu lạ hay khu chưa khai gian hàng đều ra 404 như nhau.
   * Chỉ lấy hàng của đúng gian hàng khu (qua điều kiện công khai thường), không dùng đường ẩn khu của danh sách chung, và không đi qua cache chung.
   */
  async internalPreviewProducts(viewer: Pick<JwtPayload, 'sub' | 'role'> | undefined, zone: string, query: Partial<Pick<ProductQuery, 'page' | 'limit'>>) {
    const ids = this.config && (await canSeeInternalPreview(this.config, viewer)) && INTERNAL_PREVIEW_ZONES.includes(zone as InternalPreviewZone) ? await internalPreviewStorefrontIds(this.config, zone as InternalPreviewZone) : [];
    if (ids.length === 0) throw new NotFoundException('Không tìm thấy');
    const where = channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, storefrontId: { in: ids } });
    return this.listPage(where, { page: query.page ?? 1, limit: Math.min(query.limit ?? 20, 50) });
  }

  /** Gian hàng khu cần ẩn khỏi danh sách chung: cờ `zones.enabled` là boolean true VÀ `catalog.zone_storefronts` có mã. Còn lại: không ẩn gì. */
  private async zoneExcluded(): Promise<string[]> {
    if (!this.config) return [];
    const flowerOff = await this.flowerOffId();
    const base = (await this.config.get<unknown>(ZONES_ENABLED_KEY, false)) !== true ? [] : zoneStorefrontIds(await this.config.get<unknown>(ZONE_STOREFRONTS_KEY, {}));
    return flowerOff && !base.includes(flowerOff) ? [...base, flowerOff] : base;
  }

  /** Id gian hàng hoa khi `zones.flower_enabled` chưa là boolean true (đang phải ẩn), ngược lại null. Cờ bật thì không đọc DB. */
  private async flowerOffId(): Promise<string | null> {
    if (!this.config) return null;
    if ((await this.config.get<unknown>(ZONE_FLOWER_ENABLED_KEY, false)) === true) return null;
    const now = Date.now();
    if (this.flowerStorefrontMemo && now - this.flowerStorefrontMemo.at < 60_000) return this.flowerStorefrontMemo.id;
    try {
      const row = await this.prisma.storefront.findFirst({ where: { slug: FLOWER_STOREFRONT_SLUG }, select: { id: true } });
      this.flowerStorefrontMemo = { id: row?.id ?? null, at: now };
      return row?.id ?? null;
    } catch (err) {
      this.logger.warn(`Không đọc được gian hàng hoa để ẩn: ${safeErrorText(err)}`);
      return null;
    }
  }

  /** Điều kiện của danh sách chung (ẩn gian hàng khu theo cờ), cho mô-đun khác tự truy vấn sản phẩm; `{}` khi không ẩn gì. */
  async generalShelfWhere(): Promise<Prisma.ProductWhereInput> {
    return (await this.zoneHide()).where ?? {};
  }

  /** Điều kiện ẩn gian hàng khu cho các đường đếm/gợi ý không có bộ lọc gian hàng, kèm hậu tố khoá cache ('' khi không ẩn gì, nên khoá cũ không đổi). */
  private async zoneHide(): Promise<{ hide: string[]; where: Prisma.ProductWhereInput | null; tag: string }> {
    const hide = await this.zoneExcluded();
    return { hide, where: zoneExclusionWhere(hide), tag: hide.length > 0 ? `|z:${[...hide].sort().join(',')}` : '' };
  }

  /** Mã hoặc slug gian hàng → id; không có thì null (danh sách lọc theo gian hàng lạ ra rỗng, không rơi về cả catalog). */
  private async storefrontIdOf(ref: string): Promise<string | null> {
    const row = await this.prisma.storefront.findFirst({ where: { OR: [{ id: ref }, { slug: ref }] }, select: { id: true } });
    return row?.id ?? null;
  }

  private readonly facetIndexes = new Map<string, { index: Map<string, ProductFacetKeys>; expiresAt: number }>();
  private readonly FACET_TTL_MS = 60_000;

  /** Công dụng và mùi hương của từng sản phẩm công khai TRONG KÊNH đang gọi (Mini App ẩn nhóm hàng hạn chế), nhớ 60 giây theo kênh. */
  private async facetIndex(): Promise<Map<string, ProductFacetKeys>> {
    const zone = await this.zoneHide();
    const key = channelCacheKey() + zone.tag;
    const hit = this.facetIndexes.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.index;
    const rows = await this.prisma.product.findMany({
      where: channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, ...(zone.where ? { AND: [zone.where] } : {}) }),
      select: { id: true, name: true, variations: { where: PUBLIC_VARIATION_WHERE, select: { name: true } } },
    });
    const index = new Map(rows.map((p) => [p.id, productFacetKeys([p.name, ...p.variations.map((v) => v.name)].join(' '))]));
    this.facetIndexes.set(key, { index, expiresAt: Date.now() + this.FACET_TTL_MS });
    return index;
  }

  private async facetIds(kind: ProductFacetKind, keys: readonly string[]): Promise<string[]> {
    const wanted = new Set(keys);
    return [...(await this.facetIndex())].filter(([, f]) => f[kind].some((k) => wanted.has(k))).map(([id]) => id);
  }

  /** Các lựa chọn "Công dụng" và "Mùi hương" đang có sản phẩm (đếm theo kênh): ô lọc chỉ mời những khoá không dẫn tới danh sách rỗng. */
  async facets(): Promise<{ facets: { kind: ProductFacetKind; key: string; label: string; count: number }[] }> {
    const index = await this.facetIndex();
    const counts = new Map<string, number>();
    for (const f of index.values()) for (const kind of ['use', 'scent'] as const) for (const k of f[kind]) counts.set(`${kind}:${k}`, (counts.get(`${kind}:${k}`) ?? 0) + 1);
    return {
      facets: PRODUCT_FACETS.flatMap((f) => {
        const count = counts.get(`${f.kind}:${f.key}`) ?? 0;
        return count > 0 ? [{ kind: f.kind, key: f.key, label: f.label, count }] : [];
      }),
    };
  }

  private refillIds: { ids: string[]; expiresAt: number } | null = null;
  private refillIdsLoading: Promise<string[]> | null = null;
  private refillIdsGeneration = 0;
  private readonly REFILL_IDS_TTL_MS = 60_000;

  /** Admin vừa lưu bảng cặp (`RefillPairsService.adminSave`): bỏ bản nhớ để "Có bản Refill" đổi cùng lúc với trang Tiết kiệm với Refill. */
  clearRefillPairIds(): void {
    this.refillIdsGeneration += 1;
    this.refillIds = null;
    this.refillIdsLoading = null;
  }

  /**
   * Bộ lọc "Có bản Refill": sản phẩm của bảng cặp hiện hành (`loadRefillPairTable`, cùng nguồn với trang Tiết kiệm với Refill), nhớ 60 giây như
   * bảng cặp của `RefillPairsService` (dịch vụ đó cần CatalogService nên không tiêm ngược được; nó gọi `clearRefillPairIds` khi admin lưu).
   * Lượt đọc bắt đầu trước lần lưu thì không ghi vào bộ nhớ. Không xét cờ `catalog.refill_first_enabled`: cặp là dữ kiện của danh mục; cờ chỉ
   * quyết định app có mời chọn bộ lọc này hay không.
   */
  private async refillPairIds(): Promise<string[]> {
    const now = Date.now();
    if (this.refillIds && this.refillIds.expiresAt > now) return this.refillIds.ids;
    if (!this.refillIdsLoading) {
      const generation = this.refillIdsGeneration;
      const loading = loadRefillPairTable(this.prisma, this.config)
        .then((pairs) => {
          const ids = refillPairProductIds(pairs);
          if (generation === this.refillIdsGeneration) this.refillIds = { ids, expiresAt: Date.now() + this.REFILL_IDS_TTL_MS };
          return ids;
        })
        .finally(() => {
          if (this.refillIdsLoading === loading) this.refillIdsLoading = null;
        });
      this.refillIdsLoading = loading;
    }
    return this.refillIdsLoading;
  }

  private onSale: { ids: string[]; expiresAt: number; epoch: number } | null = null;
  private onSaleLoading: { epoch: number; ids: Promise<string[]> } | null = null;
  private readonly ON_SALE_TTL_MS = 30_000;

  /**
   * Bộ lọc "Đang ưu đãi": sản phẩm công khai có giá trên thẻ (gồm Giờ vàng, `cardPriceWithFlash`) thấp hơn giá niêm yết của thẻ, tức đúng
   * những thẻ hiện giá gạch. Danh sách được nhớ tối đa ON_SALE_TTL_MS để mỗi lượt lọc không quét lại cả danh mục. Bản nhớ hết hạn sớm hơn ở
   * mốc Giờ vàng kế tiếp (một suất đang chạy kết thúc, hoặc một đợt đã bật bắt đầu), nên suất mở hay hết vẫn đổi danh sách ngay. Nơi ghi
   * giá và Giờ vàng bỏ bản nhớ qua `markCardPricesChanged` (danh sách ở card-price-signal.ts). Lượt nạp bắt đầu trước lần lưu thì không được
   * ghi vào bộ nhớ. Các thay đổi sau vẫn có thể hiện chậm tới ON_SALE_TTL_MS: suất vừa bán hết, phân loại vừa hết hàng, sản phẩm vừa bị
   * admin ẩn hoặc đổi trạng thái duyệt ở màn Sản phẩm.
   */
  private async onSaleIds(): Promise<string[]> {
    const epoch = cardPriceEpoch();
    const now = Date.now();
    if (this.onSale && this.onSale.epoch === epoch && this.onSale.expiresAt > now) return this.onSale.ids;
    if (this.onSaleLoading?.epoch !== epoch) {
      const ids = this.loadOnSaleIds(new Date(now))
        .then(({ ids, until }) => {
          if (epoch === cardPriceEpoch()) this.onSale = { ids, epoch, expiresAt: Math.min(now + this.ON_SALE_TTL_MS, until) };
          return ids;
        })
        .finally(() => {
          if (this.onSaleLoading?.ids === ids) this.onSaleLoading = null;
        });
      this.onSaleLoading = { epoch, ids };
    }
    return this.onSaleLoading.ids;
  }

  /** Một lượt quét giá thẻ, kèm `until` là mốc Giờ vàng kế tiếp (ms; Infinity nếu không có đợt nào đang chạy hay sắp chạy). */
  private async loadOnSaleIds(now: Date): Promise<{ ids: string[]; until: number }> {
    const [rows, offers, running, upcoming] = await Promise.all([
      this.prisma.product.findMany({
        where: { ...PUBLIC_PRODUCT_WHERE },
        select: { id: true, basePrice: true, salePrice: true, variations: { where: PUBLIC_VARIATION_WHERE, select: CARD_VARIATION_SELECT } },
      }),
      this.activeFlashOffers(now),
      this.prisma.flashSale.aggregate({ where: { isActive: true, startAt: { lte: now }, endAt: { gt: now } }, _min: { endAt: true } }),
      this.prisma.flashSale.aggregate({ where: { isActive: true, startAt: { gt: now } }, _min: { startAt: true } }),
    ]);
    const ids = rows
      .filter((p) => cardPriceWithFlash(p, p.variations, offers.get(p.id)) < cardPrices(p, p.variations).basePrice)
      .map((p) => p.id)
      .sort();
    const until = Math.min(running._min.endAt?.getTime() ?? Infinity, upcoming._min.startAt?.getTime() ?? Infinity);
    return { ids, until };
  }

  /**
   * Thứ tự khớp của một từ khoá được giữ MATCH_TTL_MS (khoá ngắn là chính từ khoá, tách khỏi rankCache): trang 2 của "Liên quan" xếp theo
   * đúng thứ tự trang 1 dù số đã bán đổi giữa hai lượt tải, nên không sản phẩm nào nhảy trang rồi bị sót. Chỉ trang > 1 đọc lại bộ nhớ;
   * trang 1 luôn chạy SQL rồi ghi đè, nên sản phẩm mới duyệt/đổi tên hiện ngay ở lượt tìm mới.
   */
  private readonly matchCache = new Map<string, { match: TextMatch; expiresAt: number }>();
  private readonly MATCH_TTL_MS = 60_000;
  private readonly MATCH_MAX_KEYS = 50;

  /** Kết quả khớp của Mini App đã bỏ nhóm hàng hạn chế (`textMatchSql`), nên đệm riêng theo kênh. */
  private matchKey(raw: string): string {
    return `${channelCacheKey()}:${raw.toLowerCase()}`;
  }

  private recallMatch(raw: string): TextMatch | undefined {
    const hit = this.matchCache.get(this.matchKey(raw));
    return hit && hit.expiresAt > Date.now() ? hit.match : undefined;
  }

  /** `exp` null (cờ gõ sai tắt): SQL cũ. Có `exp`: xếp hạng mới, kèm biến thể vùng miền và thẻ dịp của nó. */
  private async exactIds(raw: string, exp: SearchExpansion | null): Promise<string[]> {
    const sql = exp ? relevanceMatchSql(raw, exp, TEXT_MATCH_LIMIT) : textMatchSql(raw);
    const rows = await this.prisma.$queryRaw<{ id: string }[]>(sql);
    return rows.map((r) => r.id);
  }

  private async rememberMatch(raw: string, remember: boolean): Promise<TextMatch> {
    const exp = this.searchMatch ? await this.searchMatch.expansion(raw) : null;
    const exact = await this.exactIds(raw, exp);
    // Cụm đồng nghĩa/đã sửa chính tả của refine xếp như từ khoá gốc nhưng không mở rộng lại: biến thể đã tính cho từ khoá khách gõ.
    const match = this.searchMatch ? await this.searchMatch.refine(raw, exact, (q) => this.exactIds(q, exp && NO_EXPANSION)) : exactMatch(exact);
    if (remember) {
      const key = this.matchKey(raw);
      // Xoá trước khi ghi: Map giữ vị trí cũ của khoá có sẵn, nên khoá vừa làm mới sẽ bị coi là cũ nhất và bỏ đầu tiên.
      this.matchCache.delete(key);
      if (this.matchCache.size >= this.MATCH_MAX_KEYS) this.matchCache.delete(this.matchCache.keys().next().value as string);
      this.matchCache.set(key, { match, expiresAt: Date.now() + this.MATCH_TTL_MS });
    }
    return match;
  }

  /**
   * Khớp từ khoá qua `textMatchSql`. SQL lỗi (vd DB chưa chạy migration cột nameSearch) → lùi về
   * `contains` cũ cho request đó, không tắt cờ vĩnh viễn (lỗi tạm thời không làm hỏng cả phiên).
   */
  private async textWhere(
    q: string | undefined,
    remember = false,
    reuse = false,
  ): Promise<{ where: Prisma.ProductWhereInput; ids?: string[]; match?: TextMatch } | undefined> {
    const raw = (q ?? '').trim();
    if (!foldVietnamese(raw)) return undefined;
    try {
      const match = (remember && reuse && this.recallMatch(raw)) || (await this.rememberMatch(raw, remember));
      return { where: { id: { in: match.ids } }, ids: match.ids, match };
    } catch (err) {
      this.logger.warn(`Tìm không dấu lỗi, dùng contains: ${err instanceof Error ? err.message : String(err)}`);
      return { where: { OR: [{ name: { contains: raw, mode: 'insensitive' } }, { tags: { has: raw.toLowerCase() } }] } };
    }
  }

  /**
   * Sản phẩm công khai của một nhãn đã đăng (`GET /brand/public/:slug/products`), phân trang thật: trang nhãn không còn bị cắt cứng
   * ở 30 món của `getPublicBySlug`. Nhãn chưa đăng thì 404 như trang nhãn.
   */
  async listBrandProducts(slug: string, query: BrandProductsQuery) {
    const brand = await this.prisma.brand.findFirst({ where: { slug, isPublished: true }, select: { id: true, name: true } });
    if (!brand) throw new NotFoundException('Thương hiệu không tồn tại hoặc chưa đăng.');
    return this.listPage(channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, AND: [await brandProductsWhere(this.prisma, brand)] }), query);
  }

  /**
   * `opts.enrichment`: payload MSS dùng thay bản đã xuất bản (bản nháp của trang xem trước, không lưu). Không truyền thì ghép bản đã
   * xuất bản khi cờ `mss.catalog_enrichment_enabled` bật.
   *
   * `opts.viewer`: người xem đã đăng nhập (nếu có). Hàng của khu Thực phẩm/Hoa đang đóng công khai ra 404 cho mọi người, trừ người có quyền thử nghiệm nội bộ
   * (`canSeeInternalPreview`); khi đó kết quả mang `internalPreviewOnly: true` để controller KHÔNG gắn cache công khai (CDN giữ bản 200 sẽ lộ cho khách).
   */
  /** Đường dẫn cũ đã đổi (liên kết đã chia sẻ, Mini App bản đang mở) vẫn mở được; chưa đổi trong DB thì giữ nguyên. */
  private async currentSlug(slug: string): Promise<string> {
    const other = otherProductSlug(slug);
    if (!other) return slug;
    return (await this.prisma.product.findUnique({ where: { slug }, select: { id: true } })) ? slug : other;
  }

  async getBySlug(requested: string, opts: { enrichment?: MssEnrichmentPayload; viewer?: Pick<JwtPayload, 'sub' | 'role'> | null } = {}) {
    const slug = await this.currentSlug(requested);
    const product = await this.prisma.product.findUnique({
      where: { slug },
      select: {
        ...this.publicProductScalars,
        variations: { where: PUBLIC_VARIATION_WHERE, orderBy: VARIATION_ORDER_BY, select: this.publicVariationSelect },
        // Chỉ slug + cờ công khai của nhãn (không kéo cả bản ghi Brand: có ownerUserId): để tên nhãn ở PDP dẫn sang /brand/:slug.
        brandRef: { select: { slug: true, isPublished: true, name: true } },
        // Danh mục MSS chỉ để kiểm nhóm hàng Mini App ẩn, bỏ khỏi phản hồi ngay dưới.
        mssEnrichment: channelMssFactsSelect(),
        // take:20 — trang chi tiết không phân trang review; sản phẩm nhiều review sẽ load hết
        // nếu không giới hạn. FE cần xem thêm thì gọi endpoint /products/:slug/reviews riêng.
        reviews: {
          where: { isVisible: true },
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: this.publicReviewSelect,
        },
        // ordersPausedAt + owner chỉ để suy ra "gian hàng chưa nhận đơn" (R3-MERCHANT-3); cả storefront bị bỏ khỏi phản hồi.
        storefront: {
          select: {
            id: true,
            slug: true,
            title: true,
            type: true,
            shippingFee: true,
            freeShipFrom: true,
            ordersPausedAt: true,
            isPartner: true,
            owner: { select: { role: true, isBlocked: true } },
          },
        },
      },
    });
    // P0 A2-03=A5-06=A6-04: SP chưa duyệt (PENDING_REVIEW) hoặc bị từ chối (REJECTED, kể cả từng
    // APPROVED rồi bị duyệt lại thành từ chối) không được lộ qua PDP công khai.
    // Mini App đang ẩn nhóm hàng hạn chế: liên kết cũ hay chia sẻ tới sản phẩm đó trả 404 như sản phẩm đã gỡ, web vẫn 200.
    if (!product || !isPublicProduct(product) || !isChannelVisible(product)) {
      throw new NotFoundException('Không tìm thấy sản phẩm.');
    }
    // Cùng chữ 404 như sản phẩm không tồn tại: không lộ slug của khu chưa mở.
    const internalPreviewOnly = closedZoneOf(await closedZones(this.config), product.storefront) !== null;
    if (internalPreviewOnly && !(await canSeeInternalPreview(this.config, opts.viewer))) throw new NotFoundException('Không tìm thấy sản phẩm.');
    const { brandRef, storefront, mssEnrichment: _restrictionFacts, ...tubuProduct } = product;
    const enrichment = opts.enrichment ?? (await this.publishedEnrichment(product.id));
    const publicProduct = enrichment ? mergeEnrichment(tubuProduct, enrichment) : tubuProduct;
    // Nhãn chưa công khai thì /brand/:slug trả 404: không đưa slug ra để FE không dựng liên kết chết.
    const brandSlug = await publicBrandSlug(this.prisma, product, brandRef);
    // Cờ `eco.product_badges_enabled` tắt: null, trang sản phẩm không có khoá `ecoFacts` (như trước cờ).
    const ecoFacts = this.eco ? await this.eco.productFacts(product.id) : null;
    // Thẻ "Đổi xanh" tính ở máy chủ cho từng phân loại (Zalo cân tổng dung lượng thô của gói Mini); chỉ khi có sự thật đã duyệt và cờ là boolean true.
    const ecoSwapMap =
      ecoFacts && (await this.config?.get<unknown>(PDP_ECO_SWAP_KEY, false)) === true
        ? ecoSwapByVariation(ecoFacts, (publicProduct.variations ?? []).map((v) => v.id), publicProduct.ingredients)
        : {};
    const ecoSwap = Object.keys(ecoSwapMap).length > 0 ? ecoSwapMap : null;
    // Điểm cho Google (JSON-LD AggregateRating): chỉ đánh giá khách viết trong app. Đánh giá nhập từ sàn vẫn hiện trên trang (nhãn "Từ sàn") nhưng
    // hướng dẫn dữ liệu có cấu trúc của Google không cho khai đánh giá lấy từ trang khác làm sao của trang này.
    const appAgg = await this.prisma.review.aggregate({
      where: { productId: product.id, isVisible: true, source: 'APP' },
      _avg: { rating: true },
      _count: { _all: true },
    });
    // Món đặt trước (Mua hộ) không có lịch D+1 mà đơn định kỳ hứa, nên không mời.
    const subscribeProgram =
      product.fulfilment === 'MERCHANT' && !isPreorderVariations(product.variations) ? programOfStorefrontSlug(storefront?.slug) : null;
    const defaultQuantityTiers = product.quantityTiers == null ? await loadDefaultQuantityTiers(this.config) : [];
    const quantityTiers = effectiveQuantityTiers(product, defaultQuantityTiers);
    const categoryTrail = internalPreviewOnly ? [] : await this.categoryTrailOf(publicProduct.categoryIds, storefront?.id);
    const allVariations = (await soldBySizeOn(this.config))
      ? await this.prisma.variation.findMany({ where: { productId: product.id }, select: { id: true, name: true, soldApp: true, soldExternal: true } })
      : [];
    const sizeSold = isMixedSize(allVariations) ? new Map(allVariations.map((v) => [v.id, v.soldApp + v.soldExternal])) : null;
    return {
      ...publicProduct,
      ...(categoryTrail.length > 0 ? { categoryTrail } : {}),
      quantityTiers,
      brand: canonicalCatalogBrand(publicProduct.brand),
      images: publicImages('product', product.id, publicProduct.images ?? []),
      thumbnail: publicProductThumb(publicProduct),
      // Tồn ảo của hàng không quản kho (Pancake 99.999.988) không ra khỏi trang chi tiết; dưới ngưỡng giữ nguyên số cho bảng chọn "Chỉ còn n".
      variations: sortVariationsByPrice(publicProduct.variations).map((v) => ({
        ...v,
        stock: exposedStock(v.stock),
        imageUrl: shownVariationImage(v.imageUrl, product.images),
        ...(sizeSold ? { sold: sizeSold.get(v.id) ?? 0 } : {}),
      })),
      brandSlug,
      // Món trộn dung tích (cờ bật): số đi theo phân loại; để 0 ở cấp món thì bản Mini App cũ cũng không đọc số gộp.
      sold: sizeSold ? 0 : product.soldExternal + product.soldApp,
      appRating: { average: Math.round((appAgg._avg.rating ?? 0) * 10) / 10, count: appAgg._count._all },
      fulfiller: await this.fulfillerOf(product.fulfilment, storefront),
      // Hàng của gian hàng đối tác chỉ bán giá lẻ: trang chi tiết ẩn đặt định kỳ và mua chung (partner-goods.ts).
      partnerOwned: isPartnerOwnedProduct(product),
      // Gian hàng tự giao thuộc chương trình Đặt định kỳ (Thực phẩm/Hoa): client ghép với `subscribePrograms` của cấu hình công khai để mời.
      ...(subscribeProgram ? { subscribeProgram } : {}),
      // Có thẻ thì sự thật Giảm nhựa chỉ nói qua thẻ: phân loại nào có sự thật Giảm nhựa cũng có dòng thẻ (riêng hoặc cả sản phẩm), nên Điểm nổi
      // bật và dải câu chuyện của client không phải tự lọc để một con số không hiện hai lần.
      ...(ecoFacts ? { ecoFacts: ecoSwap ? ecoFacts.filter((f) => f.kind !== 'PLASTIC_AVOIDED') : ecoFacts } : {}),
      ...(ecoSwap ? { ecoSwap } : {}),
      ...(internalPreviewOnly ? { internalPreviewOnly: true as const } : {}),
    };
  }

  /**
   * Bộ 3 món của bài hỏi "Chọn đồ sạch cho nhà bạn" (luật chọn ở `eco-home-quiz.ts`). Hai truy vấn cố định, không phụ thuộc người xem (controller cache
   * chung theo kênh và câu trả lời). Chỉ món Tubu giao, còn hàng, không phải hàng đặt trước, có phân loại để thêm: "Thêm cả bộ" là một lệnh lô
   * tất cả-hoặc-không và cả bộ đi chung một kiện. Cờ tắt thì trả rỗng, không truy vấn.
   */
  async ecoHomeQuiz(answers: EcoQuizAnswers) {
    if ((await this.config?.get<unknown>(ECO_HOME_QUIZ_KEY, false)) !== true) return [];
    const zone = zoneExclusionWhere(await this.zoneExcluded());
    const base = await this.withoutClosedZones(
      channelProductWhere({
        ...PUBLIC_PRODUCT_WHERE,
        fulfilment: 'TUBU',
        forSegment: { hasSome: ecoQuizSegments(answers) },
        variations: { some: { ...PUBLIC_VARIATION_WHERE, stock: { gt: 0 } } },
      }),
    );
    const where: Prisma.ProductWhereInput = zone ? { AND: [base, zone] } : base;
    const pool = await this.prisma.product.findMany({
      where,
      select: { id: true, name: true, forSegment: true },
      orderBy: [{ soldApp30d: 'desc' }, { soldApp: 'desc' }, { soldExternal: 'desc' }, { id: 'asc' }],
      take: ECO_QUIZ_POOL,
    });
    const candidates = ecoQuizCandidates(pool, answers);
    const ids = [...new Set(candidates.flat())];
    if (ids.length === 0) return [];
    const rows = await this.prisma.product.findMany({ where: { AND: [where, { id: { in: ids } }] }, select: CARD_PRODUCT_SELECT });
    const cards = new Map((await this.toCards(rows)).map((c) => [c.id, c]));
    const sellable = (id: string) => {
      const c = cards.get(id);
      return !!c && c.inStock && c.fulfiller.kind === 'TUBU' && !c.preorder && !!c.repVariationId;
    };
    return ecoQuizSettle(candidates, sellable).map((id) => cards.get(id)!);
  }

  /** Sản phẩm thuộc khu đang đóng công khai: các khối gợi ý công khai (không biết người xem, có cache chung) coi như không tồn tại. */
  private async assertPubliclyOpen(storefront: { id: string; slug: string } | null): Promise<void> {
    if (closedZoneOf(await closedZones(this.config), storefront) !== null) throw new NotFoundException('Không tìm thấy sản phẩm.');
  }

  /** `where` gốc kèm điều kiện bỏ hàng của khu đang đóng (không khu nào đóng thì giữ nguyên). */
  private async withoutClosedZones(where: Prisma.ProductWhereInput): Promise<Prisma.ProductWhereInput> {
    const hide = closedZonesExclusionWhere(await closedZones(this.config));
    return hide ? { AND: [where, hide] } : where;
  }

  private async fulfillerOf(fulfilment: string, store: FulfillerStore | null): Promise<ProductFulfiller> {
    if (fulfilment !== 'MERCHANT') return { kind: 'TUBU', name: TUBU_FULFILLER_NAME, shippingFee: null, freeShipFrom: null };
    const partner = store ? isPartnerStore(store) : false;
    const reason = store && partner ? merchantStoreUnavailableReason(store) : null;
    if (store && reason) return { kind: 'UNAVAILABLE', reason, name: store.title, shippingFee: null, freeShipFrom: null };
    const defaultFee =
      (await this.config?.get<number>('merchant.default_shipping_fee', DEFAULT_MERCHANT_SHIPPING_FEE)) ??
      DEFAULT_MERCHANT_SHIPPING_FEE;
    return {
      kind: 'MERCHANT',
      name: store && partner ? store.title : 'Nhà cung cấp',
      shippingFee: store?.shippingFee ?? defaultFee,
      freeShipFrom: store?.freeShipFrom ?? null,
    };
  }

  /**
   * Sản phẩm cùng nhãn, tối đa RELATED_LIMIT, xếp theo tổng đã bán (soldApp + soldExternal) giảm dần. Prisma không
   * orderBy được theo biểu thức nên xếp ở TS trên vài cột nhỏ của mọi SP cùng nhãn (vài chục, gian khu tới gần 800), rồi lấy thẻ đầy đủ đúng các id.
   * Hoà thì lấy các món đứng ngay sau món đang xem theo id rồi vòng lại đầu: gian khu có mọi món cùng số đã bán là 0, nên "id nhỏ trước" làm mọi trang
   * gợi ý đúng 8 món đầu, các món còn lại không trang nào dẫn tới. Id theo thứ tự nhập nên món đứng cạnh thường cùng loại.
   * Món của gian đối tác luôn dành RELATED_NEXT_SLOTS ô cho món đứng ngay sau: không có ô này thì gian vừa có 8 món bán được là mọi trang lại dồn về 8 món đó.
   * Không dùng `rankCache`: khoá theo từng slug sẽ đẩy khoá Bán chạy ra khỏi bộ nhớ có trần.
   * Món khu đối tác đã phân loại: cùng nhóm lên trước. Mỗi gian là một nhãn vài trăm món, nên chỉ theo nhãn thì tôm sú gợi ý cà chua.
   */
  async related(requested: string) {
    const slug = await this.currentSlug(requested);
    const product = await this.prisma.product.findUnique({ where: { slug }, select: { id: true, brand: true, categoryIds: true, storefront: { select: { id: true, slug: true } } } });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');
    await this.assertPubliclyOpen(product.storefront);
    const where = await this.withoutClosedZones(channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, ...brandColumnWhere(product.brand), id: { not: product.id } }));
    const group = zoneGroupOf(product.categoryIds);
    const siblings: { id: string; soldApp: number; soldExternal: number; categoryIds?: string[] }[] = await this.prisma.product.findMany({
      where,
      select: { id: true, soldApp: true, soldExternal: true, ...(group ? { categoryIds: true } : {}) },
    });
    const sameGroup = (r: { categoryIds?: string[] }) => (group && zoneGroupOf(r.categoryIds) === group ? 1 : 0);
    const after = (r: { id: string }) => (r.id > product.id ? 1 : 0);
    type Sibling = (typeof siblings)[number];
    const byNext = (x: Sibling, y: Sibling) => sameGroup(y) - sameGroup(x) || after(y) - after(x) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
    const bySold = (x: Sibling, y: Sibling) => sameGroup(y) - sameGroup(x) || y.soldApp + y.soldExternal - (x.soldApp + x.soldExternal) || byNext(x, y);
    const best = [...siblings].sort(bySold).slice(0, product.storefront ? RELATED_LIMIT - RELATED_NEXT_SLOTS : RELATED_LIMIT);
    const next = product.storefront ? siblings.filter((r) => !best.includes(r)).sort(byNext).slice(0, RELATED_LIMIT - best.length) : [];
    const ids = [...best, ...next].map((r) => r.id);
    if (ids.length === 0) return [];
    const rows = await this.prisma.product.findMany({
      where: { AND: [where, { id: { in: ids } }] },
      select: CARD_PRODUCT_SELECT,
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    // Trả cùng shape card với /products để FE dùng chung ProductCard.
    return this.toCards(ids.map((id) => byId.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p)));
  }

  /**
   * "Thường mua kèm" (§6.12): co-occurrence trên đơn 90 ngày gần nhất. `fill` bù cho đủ `COMBO_SUGGESTION_MAX` (gắn `fill: true`) cho hàng "Mua kèm"
   * của trang chi tiết: món Tubu giao cùng danh mục khi món đang xem do Tubu giao, hàng của chính gian hàng khi món đang xem do gian hàng tự giao
   * (`storeFillers`). Không `fill` thì chỉ có món thật sự được mua chung.
   */
  async boughtTogether(requested: string, fill = false) {
    const slug = await this.currentSlug(requested);
    const product = await this.prisma.product.findUnique({
      where: { slug },
      select: {
        id: true,
        categoryIds: true,
        storefront: { select: { id: true, slug: true } },
        ...(fill ? { variations: { where: PUBLIC_VARIATION_WHERE, select: { retailPrice: true, salePrice: true } } } : {}),
      },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');
    await this.assertPubliclyOpen(product.storefront);
    const hit = this.boughtTogetherCache.get(product.id);
    let ids = hit && hit.expiresAt > Date.now() ? hit.ids : null;
    if (!ids) {
      const since = new Date(Date.now() - 90 * 864e5);
      const rows = await this.prisma.$queryRaw<{ productId: string }[]>`
        WITH target_orders AS (
          SELECT DISTINCT oi."orderId"
          FROM order_items oi
          JOIN variations v ON v.id = oi."variationId"
          JOIN orders o ON o.id = oi."orderId"
          WHERE v."productId" = ${product.id} AND o."createdAt" >= ${since} AND oi."isGift" = false
            AND o.status NOT IN ('CANCELLED', 'RETURNED') AND o."paymentStatus" NOT IN ('REFUNDED', 'FAILED')
        )
        SELECT v2."productId" AS "productId", COUNT(DISTINCT oi2."orderId") AS cnt
        FROM order_items oi2
        JOIN variations v2 ON v2.id = oi2."variationId"
        WHERE oi2."orderId" IN (SELECT "orderId" FROM target_orders)
          AND oi2."isGift" = false
          AND v2."productId" <> ${product.id}
        GROUP BY v2."productId"
        HAVING COUNT(DISTINCT oi2."orderId") >= ${BOUGHT_TOGETHER_MIN_ORDERS}
        ORDER BY cnt DESC
        LIMIT 6`;
      ids = rows.map((r) => r.productId);
      // Làm mới đúng khoá đang có (hết hạn) thì không thêm khoá mới, nên không có lý do bỏ khoá của sản phẩm khác.
      if (!this.boughtTogetherCache.has(product.id) && this.boughtTogetherCache.size >= this.BOUGHT_TOGETHER_MAX_KEYS) {
        this.boughtTogetherCache.delete(this.boughtTogetherCache.keys().next().value as string);
      }
      this.boughtTogetherCache.set(product.id, { ids, expiresAt: Date.now() + this.BOUGHT_TOGETHER_TTL_MS });
    }
    const cards = await this.boughtTogetherCards(ids);
    if (!fill) return cards;
    return [...cards, ...(await this.comboFillers(product, cards))];
  }

  /**
   * Chỉ món mua chung cùng kiện và trong trần món kèm mới giữ chỗ: hàng "Mua kèm" ở app bỏ các món còn lại, nên nếu chúng chiếm hết `COMBO_SUGGESTION_MAX`
   * thì sản phẩm bán chạy (nhiều món mua chung khác kiện hay đắt) mất hẳn hàng. Món bù cũng lọc theo cùng trần trước khi xếp.
   */
  private async comboFillers(
    product: {
      id: string;
      categoryIds: string[];
      storefront: { id: string } | null;
      variations?: readonly { retailPrice: number; salePrice: number | null }[];
    },
    bought: Awaited<ReturnType<CatalogService['cardsByIds']>>,
  ) {
    const [current] = await this.cardsByIds([product.id]);
    if (!current) return [];
    // Neo trần theo mọi phân loại công khai như app (`fbtAnchorPrice`), không theo phân loại đại diện của thẻ (rẻ nhất còn hàng, đổi theo tồn kho).
    const cap = smartAddonPriceCap(fbtAnchorPrice(product.variations) || cardRegularPrice(current));
    const kien = cardKien(current);
    const usable = bought.filter((c) => c.inStock && cardKien(c) === kien && cardRegularPrice(c) <= cap).length;
    const want = COMBO_SUGGESTION_MAX - usable;
    if (want <= 0) return [];
    const taken = bought.map((c) => c.id);
    if (current.fulfiller?.kind === 'MERCHANT') return this.storeFillers(product, current, taken, want, cap);
    if (current.fulfiller?.kind !== 'TUBU' || !product.categoryIds?.length) return [];
    const zone = zoneExclusionWhere(await this.zoneExcluded());
    const rows = await this.prisma.product.findMany({
      where: {
        AND: [
          await this.withoutClosedZones(channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, categoryIds: { hasSome: product.categoryIds }, id: { notIn: [product.id, ...taken] } })),
          ...(zone ? [zone] : []),
        ],
      },
      select: CARD_PRODUCT_SELECT,
      orderBy: [{ soldApp: 'desc' }, { id: 'asc' }],
      take: COMBO_FILL_POOL,
    });
    const pool = (await this.toCards(rows, undefined, true)).filter((c) => c.inStock && c.fulfiller?.kind === 'TUBU' && cardRegularPrice(c) <= cap);
    if (pool.length === 0) return [];
    const threshold = this.config ? await freeShipThreshold(this.config, null) : 0;
    const picked = rankComboFillers(pool, current, threshold).slice(0, want);
    return (await this.hideSizedSold(picked)).map((c) => ({ ...c, fill: true as const }));
  }

  /**
   * Món bù của hàng gian hàng tự giao (Thực phẩm, Hoa): chỉ hàng của chính gian hàng đó, nên đi chung kiện và cộng vào đúng mốc miễn phí giao của gian hàng.
   * Không lọc danh mục: thiệp, bình, gấu của tiệm hoa khác danh mục với bó hoa mà vẫn là món kèm đúng nhu cầu. Không áp loại trừ khu (`zoneExcluded`)
   * vì đó là luật giữ hàng khu khỏi danh mục chung của Tubu, còn đây là chính gian hàng khu; khu đóng vẫn bị ẩn qua `withoutClosedZones`.
   * Dùng chỉ mục `products(storefrontId)`, lấy tối đa `COMBO_FILL_POOL` dòng như nhánh Tubu.
   */
  private async storeFillers(
    product: { id: string; storefront: { id: string } | null },
    current: Awaited<ReturnType<CatalogService['cardsByIds']>>[number],
    taken: readonly string[],
    want: number,
    cap: number,
  ) {
    const storefrontId = product.storefront?.id;
    const storeName = current.fulfiller?.name;
    if (!storefrontId || !storeName) return [];
    const rows = await this.prisma.product.findMany({
      where: await this.withoutClosedZones(
        channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, storefrontId, fulfilment: 'MERCHANT', id: { notIn: [product.id, ...taken] } }),
      ),
      select: CARD_PRODUCT_SELECT,
      orderBy: [{ soldApp: 'desc' }, { id: 'asc' }],
      take: COMBO_FILL_POOL,
    });
    const pool = (await this.toCards(rows, undefined, true)).filter(
      (c) => c.inStock && c.fulfiller?.kind === 'MERCHANT' && c.fulfiller.name === storeName && cardRegularPrice(c) <= cap,
    );
    if (pool.length === 0) return [];
    const picked = rankComboFillers(pool, current, current.fulfiller?.freeShipFrom ?? 0).slice(0, want);
    return (await this.hideSizedSold(picked)).map((c) => ({ ...c, fill: true as const }));
  }

  private async boughtTogetherCards(ids: readonly string[]) {
    if (ids.length === 0) return [];
    // Người thử nghiệm nội bộ đặt chung hàng khu với hàng Tubu: đơn thật của họ không được kéo hàng khu chưa mở vào thẻ "Thường mua kèm" công khai.
    const products = await this.prisma.product.findMany({
      where: await this.withoutClosedZones(channelProductWhere({ id: { in: [...ids] }, ...PUBLIC_PRODUCT_WHERE })),
      select: CARD_PRODUCT_SELECT,
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    return this.toCards(ids.map((id) => byId.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p)));
  }

  /** Thẻ công khai của đúng các id, giữ thứ tự `ids`; sản phẩm ẩn hay chưa duyệt (`PUBLIC_PRODUCT_WHERE`) bị bỏ. Trang chiến dịch xếp tay nên không dùng đường xếp của `/products`. */
  async cardsByIds(ids: readonly string[]) {
    if (ids.length === 0) return [];
    const products = await this.prisma.product.findMany({
      where: channelProductWhere({ id: { in: [...ids] }, ...PUBLIC_PRODUCT_WHERE }),
      select: CARD_PRODUCT_SELECT,
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    return this.toCards(ids.map((id) => byId.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p)));
  }

  /**
   * Feed "Dành cho bạn" — gợi ý cá nhân hoá rule-based (không ML):
   * 1) Lấy danh mục từ lịch sử mua gần đây (20 order item cuối) + nhãn đang theo dõi.
   * 2) Gợi ý sản phẩm active trùng danh mục HOẶC thuộc nhãn theo dõi; sản phẩm ĐÃ MUA vẫn có thể
   *    xuất hiện nhưng luôn xếp sau sản phẩm chưa mua (spec 4a.3), trong mỗi nhóm sắp theo tổng đã bán
   *    (soldApp + soldExternal) giảm dần.
   * 3) Không có lịch sử/không match → fallback sản phẩm isFeatured (sắp theo đã bán).
   *
   * `known.hasOrders === false` = người gọi đã biết khách chưa có đơn nào (Home đếm sẵn): khỏi đọc lịch sử mua.
   */
  async getForYou(userId: string, known: { hasOrders?: boolean; seed?: string } = {}) {
    const TAKE = 10;
    const RECENT_ITEMS = 20;

    // Nhãn đang theo dõi không phụ thuộc lịch sử mua: đọc cùng lúc thay vì chờ hai câu đơn hàng/sản phẩm phía dưới.
    const followsRead = prefetch(this.prisma.brandFollow.findMany({ where: { userId }, select: { brandId: true } }));
    const orderItems =
      known.hasOrders === false
        ? []
        : await this.prisma.orderItem.findMany({
            where: { order: { userId, deletedAt: null } },
            orderBy: { order: { createdAt: 'desc' } },
            take: RECENT_ITEMS,
            select: { variationId: true },
          });

    const variationIds = [...new Set(orderItems.map((oi) => oi.variationId))];
    // Sản phẩm của các biến thể đã mua, một câu thay vì tra biến thể rồi tra sản phẩm.
    const purchasedProducts = variationIds.length
      ? await this.prisma.product.findMany({
          where: { variations: { some: { id: { in: variationIds } } } },
          select: { id: true, categoryIds: true },
        })
      : [];
    const purchasedProductIds = purchasedProducts.map((p) => p.id);
    const categorySet = [...new Set(purchasedProducts.flatMap((p) => p.categoryIds))];

    const follows = await followsRead;
    const followedBrandIds = follows.map((f) => f.brandId);

    // Hai bước: chọn ứng viên chỉ với cột xếp hạng, rồi nạp thẻ (kèm phân loại) cho đúng các món được chọn.
    const RANK_SELECT = { id: true, soldExternal: true, soldApp: true } satisfies Prisma.ProductSelect;
    const zoneAnd = (await this.zoneHide()).where;
    let items: { id: string; soldExternal: number; soldApp: number }[] = [];
    if (categorySet.length > 0 || followedBrandIds.length > 0) {
      const or: Prisma.ProductWhereInput[] = [];
      if (categorySet.length > 0) or.push({ categoryIds: { hasSome: categorySet } });
      if (followedBrandIds.length > 0) or.push({ brandId: { in: followedBrandIds } });
      const where = channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, OR: or, ...(zoneAnd ? { AND: [zoneAnd] } : {}) });
      items = await this.prisma.product.findMany({
        where,
        // take:200 — trước đây không giới hạn nên load HẾT sản phẩm khớp rồi mới sort+cắt 10
        // trong JS; catalog càng lớn càng nặng. 200 ứng viên là đủ dư để sort lấy top 10.
        take: 200,
        select: RANK_SELECT,
      });
    }

    if (items.length === 0) {
      items = await this.prisma.product.findMany({
        where: channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, isFeatured: true, ...(zoneAnd ? { AND: [zoneAnd] } : {}) }),
        take: 200,
        select: RANK_SELECT,
      });
    }

    const purchased = new Set(purchasedProductIds);
    const sold = (p: { soldExternal: number; soldApp: number }) => p.soldExternal + p.soldApp;
    const sorted = [...items].sort((a, b) => {
      const pa = purchased.has(a.id) ? 1 : 0;
      const pb = purchased.has(b.id) ? 1 : 0;
      return pa !== pb ? pa - pb : sold(b) - sold(a);
    });
    // Có seed ngày thì chọn TAKE món từ 2×TAKE ứng viên đầu bằng hạt giống: gợi ý đổi theo ngày mà vẫn ổn định trong ngày; không seed giữ đúng như cũ.
    const picked = known.seed
      ? sorted
          .slice(0, TAKE * 2)
          .sort((a, b) => seedHash(known.seed!, a.id) - seedHash(known.seed!, b.id))
          .slice(0, TAKE)
      : sorted.slice(0, TAKE);
    if (picked.length === 0) return [];
    const rows = await this.prisma.product.findMany({
      where: channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, id: { in: picked.map((p) => p.id) } }),
      select: CARD_PRODUCT_SELECT,
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return this.toCards(picked.map((p) => byId.get(p.id)).filter((p): p is NonNullable<typeof p> => Boolean(p)));
  }

  /**
   * "Gợi ý theo món vừa xem" (`GET /products/viewed-picks`): `slugs` là lịch sử xem trên máy khách, mới nhất trước. Chỉ dữ liệu công khai, không mã
   * khách, nên controller cache chung theo kênh + slug. Ba câu có chỉ mục: món đã xem theo slug (unique), ứng viên cùng danh mục (GIN `categoryIds`,
   * chỉ cột xếp hạng, tối đa `VIEWED_PICKS_POOL`), rồi thẻ của đúng các món được chọn. Cờ `home.personal_feed_enabled` tắt hoặc không món nào còn
   * công khai: mảng rỗng.
   */
  async viewedPicks(rawSlugs: string | undefined): Promise<Awaited<ReturnType<CatalogService['toCards']>>> {
    const slugs = normalizeViewedSlugs(rawSlugs, VIEWED_PICKS_SLUGS_MAX);
    if (slugs.length === 0 || !this.config) return [];
    if ((await this.config.get<unknown>(HOME_PERSONAL_FEED_ENABLED_KEY, false)) !== true) return [];
    const [closed, chodeliRaw, zonesOn, zoneCfg] = await Promise.all([
      closedZones(this.config),
      this.config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, ''),
      this.config.get<unknown>(ZONES_ENABLED_KEY, false),
      this.config.get<unknown>(ZONE_STOREFRONTS_KEY, {}),
    ]);
    const chodeli = typeof chodeliRaw === 'string' ? chodeliRaw : '';
    // Bỏ hàng của khu đang đóng công khai (trang chi tiết của chúng trả 404). KHÔNG dùng `zoneHide`: khi khu đã mở nó ẩn mọi gian khu khỏi kệ chung
    // Homecare, còn gợi ý này chia chỗ theo khu khách đã xem nên phải thấy cả món đã xem lẫn ứng viên của khu Thực phẩm và Hoa. Gian khu Quà không có
    // cờ mở công khai và không thuộc ba khu chia chỗ, nên vẫn ẩn như ở kệ chung.
    const gifts = zonesOn === true ? zoneExclusionWhere(zoneIdsOfZone(zoneCfg, 'gifts')) : null;
    const hide = [closedZonesExclusionWhere(closed), gifts].filter((w): w is Prisma.ProductWhereInput => w !== null);
    const visible = (extra: Prisma.ProductWhereInput) => channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, ...extra, ...(hide.length > 0 ? { AND: hide } : {}) });
    const ZONE_SELECT = {
      id: true,
      slug: true,
      brand: true,
      categoryIds: true,
      storefrontId: true,
      storefront: { select: { slug: true } },
      variations: { where: PUBLIC_VARIATION_WHERE, select: { id: true, sku: true, stock: true } },
    } satisfies Prisma.ProductSelect;

    const viewedRows = await this.prisma.product.findMany({ where: visible({ slug: { in: slugs } }), select: ZONE_SELECT });
    const bySlug = new Map(viewedRows.map((r) => [r.slug, r]));
    const viewed = slugs.flatMap((s) => {
      const r = bySlug.get(s);
      return r ? [{ zone: zoneOfProduct(r, chodeli), categoryIds: r.categoryIds }] : [];
    });
    // Mỗi món đã xem (bỏ nhóm danh mục trùng) một câu riêng, tối đa 8 câu song song: một câu gộp mọi danh mục cắt theo bán chạy nên danh mục nhỏ của
    // món mới nhất có thể bị danh mục lớn của món cũ chiếm hết chỗ.
    const groups = [...new Map(viewed.filter((v) => v.categoryIds.length > 0).map((v) => [[...v.categoryIds].sort().join('\u0000'), v.categoryIds])).values()];
    if (groups.length === 0) return [];
    const viewedIds = viewedRows.map((r) => r.id);
    const perGroup = Math.max(1, Math.floor(VIEWED_PICKS_POOL / groups.length));
    const pool = (
      await Promise.all(
        groups.map((categoryIds) =>
          this.prisma.product.findMany({
            where: visible({
              categoryIds: { hasSome: [...categoryIds] },
              id: { notIn: viewedIds },
              variations: { some: { ...PUBLIC_VARIATION_WHERE, stock: { gt: 0 } } },
            }),
            orderBy: [{ soldApp30d: 'desc' }, { id: 'asc' }],
            take: perGroup,
            select: { ...ZONE_SELECT, soldExternal: true, soldApp: true },
          }),
        ),
      )
    ).flat();
    const picked = rankViewedPicks(
      viewed,
      pool.map((p) => ({ id: p.id, zone: zoneOfProduct(p, chodeli), categoryIds: p.categoryIds, sold: p.soldExternal + p.soldApp, inStock: cardInStock(p.variations) })),
      VIEWED_PICKS_TAKE,
    );
    if (picked.length === 0) return [];
    const rows = await this.prisma.product.findMany({ where: visible({ id: { in: picked } }), select: CARD_PRODUCT_SELECT });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return this.toCards(picked.map((id) => byId.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p)));
  }

  async brands() {
    const zone = await this.zoneHide();
    const cacheKey = channelCacheKey() + zone.tag;
    const cached = this.brandsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    const rows = await this.prisma.product.groupBy({
      by: ['brand'],
      where: channelProductWhere(zone.where ? { ...PUBLIC_PRODUCT_WHERE, AND: [zone.where] } : PUBLIC_PRODUCT_WHERE),
      _count: { _all: true },
    });
    const counts = await this.countByEffectiveBrand(rows, zone.hide);
    // Slug của nhãn đã công khai (khớp theo tên) để trang chủ dẫn tới /brand/:slug; nhãn chưa có trang thì null.
    // Bản ghi Brand tạo từ chính tả cũ ("Sokfram") vẫn gắn được vào nhãn chuẩn ("Sokfarm"): tên cũ đặt trước để bản ghi tên chuẩn ghi đè khi có cả hai.
    // `tagline` là dòng giới thiệu admin nhập ở trang nhãn; trống thì null và client tự lấy câu dự phòng từ bản đồ xuất xứ (`brand-origins.ts`).
    const published = await this.prisma.brand.findMany({
      where: { isPublished: true, name: { in: [...new Set([...counts.keys()].flatMap(catalogBrandSpellings))] } },
      select: { id: true, name: true, slug: true, tagline: true, logoUrl: true },
    });
    const isLegacyName = (name: string) => canonicalCatalogBrand(name) !== name;
    const slugByName = new Map<string, string>();
    const taglineByName = new Map<string, string>();
    const logoByName = new Map<string, string>();
    for (const b of [...published].sort((x, y) => Number(isLegacyName(y.name)) - Number(isLegacyName(x.name)))) {
      const canonical = canonicalCatalogBrand(b.name);
      slugByName.set(canonical, b.slug);
      const tagline = b.tagline?.trim();
      if (tagline) taglineByName.set(canonical, tagline);
      const logo = publicImage('brand', b.id, 'logo', b.logoUrl);
      if (logo) logoByName.set(canonical, logo);
    }
    const value = [...counts].map(([brand, count]) => ({ brand, count, slug: slugByName.get(brand) ?? null, tagline: taglineByName.get(brand) ?? null, logoUrl: logoByName.get(brand) ?? null }));
    this.brandsCache.set(cacheKey, { value, expiresAt: Date.now() + this.TTL_MS });
    return value;
  }

  /**
   * Số sản phẩm theo nhãn hiệu lực: cột `brand` khi đã là nhãn thật, còn "Tubu Tree"/rỗng thì nhãn suy từ tên. Đồng bộ Pancake ghi "Tubu Tree"
   * cho mọi sản phẩm, nên trước khi `brand` được ghi lại thì đây là chỗ duy nhất tách được từng nhãn. Chỉ đọc thêm khi thật sự có hàng chưa gán nhãn.
   */
  private async countByEffectiveBrand(rows: { brand: string; _count: { _all: number } }[], hide: readonly string[] = []): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    const add = (brand: string, n: number) => counts.set(brand, (counts.get(brand) ?? 0) + n);
    const genericRows = rows.filter((r) => isGenericCatalogBrand(r.brand));
    for (const r of rows) if (!isGenericCatalogBrand(r.brand)) add(canonicalCatalogBrand(r.brand), r._count._all);
    if (genericRows.length > 0) {
      const generic = new Set(genericRows.map((r) => r.brand));
      // Chỉ mục nhãn suy từ tên dùng chung với bộ lọc `?brand=` nên không loại gian hàng khu ở đó: trừ riêng các id thuộc gian hàng khu (không truy vấn thêm khi không ẩn gì).
      const hidden = hide.length > 0
        ? new Set((await this.prisma.product.findMany({ where: { ...PUBLIC_PRODUCT_WHERE, brand: { in: [...generic] }, storefrontId: { in: [...hide] } }, select: { id: true } })).map((p) => p.id))
        : null;
      for (const e of await this.genericBrandIndex()) if (generic.has(e.brand) && isChannelVisible(e) && !hidden?.has(e.id)) add(e.inferred ?? e.brand, 1);
    }
    return counts;
  }

  private async genericBrandIndex(): Promise<GenericBrandEntry[]> {
    if (this.genericBrandCache && this.genericBrandCache.expiresAt > Date.now()) return this.genericBrandCache.value;
    const rows = await this.prisma.product.findMany({
      where: { ...PUBLIC_PRODUCT_WHERE, brand: { in: [...GENERIC_CATALOG_BRANDS] } },
      select: { id: true, name: true, ...RESTRICTION_FACTS_SELECT },
      orderBy: { id: 'asc' },
    });
    const value = rows.map((r) => ({
      id: r.id,
      brand: r.brand,
      inferred: inferCatalogBrandFromTitle(r.name, r.slug, r.brand),
      slug: r.slug,
      categoryIds: r.categoryIds,
      mssEnrichment: r.mssEnrichment,
    }));
    this.genericBrandCache = { value, expiresAt: Date.now() + this.TTL_MS };
    return value;
  }

  /**
   * Điều kiện lọc `?brand=` theo nhãn hiệu lực, hoặc null khi cột `brand` đủ dùng (không nhãn nào được hỏi là nhãn suy được/mặc định, hoặc
   * không sản phẩm nào đang được suy nhãn). Hỏi nhãn suy được ("Fuwa3e") thì lấy thêm sản phẩm "Tubu Tree" có tên nhãn đó; hỏi "Tubu Tree" thì
   * loại các sản phẩm đã suy ra nhãn khác, để bộ lọc khớp với số đếm của `/brands`.
   */
  private async brandInferenceWhere(brandList: string[]): Promise<Prisma.ProductWhereInput | null> {
    const asked = brandList.filter((b) => INFERRABLE_CATALOG_BRANDS.includes(b) || isGenericCatalogBrand(b));
    if (asked.length === 0) return null;
    const inferred = (await this.genericBrandIndex()).filter((e): e is GenericBrandEntry & { inferred: string } => e.inferred !== null);
    if (inferred.length === 0) return null;
    const idsOf = (b: string) => inferred.filter((e) => e.inferred === b).map((e) => e.id);
    return {
      OR: brandList.map((b): Prisma.ProductWhereInput => {
        if (isGenericCatalogBrand(b)) return { brand: b, id: { notIn: inferred.map((e) => e.id) } };
        return INFERRABLE_CATALOG_BRANDS.includes(b) ? { OR: [brandColumnWhere(b), { id: { in: idsOf(b) } }] } : brandColumnWhere(b);
      }),
    };
  }

  /** Cây danh mục rút gọn (id, cha, slug, tên), nhớ 60 giây: phạm vi lọc `?category=` và vệt nhóm của trang sản phẩm đọc chung một bản. */
  private async categoryIndex(): Promise<CategoryIndex> {
    if (!this.categoryIndexCache || this.categoryIndexCache.expiresAt <= Date.now()) {
      const rows = await this.prisma.category.findMany({ select: { id: true, parentId: true, slug: true, name: true } });
      this.categoryIndexCache = { children: childrenByParent(rows), byId: new Map(rows.map((r) => [r.id, r])), expiresAt: Date.now() + this.TTL_MS };
    }
    return this.categoryIndexCache;
  }

  /** `[id, ...mọi con cháu]` của một danh mục (xem `expandCategoryScope`). */
  private async categoryScope(id: string): Promise<string[]> {
    return expandCategoryScope((await this.categoryIndex()).children, id);
  }

  /**
   * Vệt nhóm hàng của trang sản phẩm. `categoryIds` là danh mục hiệu lực (đã theo bản MSS khi cờ bật), như bộ lọc `?category=`. Rỗng khi trang của nhóm
   * không có món này: hàng gian hàng khu bị ẩn khỏi danh sách chung, hay nhóm Mini App đang ẩn. Phần phụ nên lỗi đọc cây không làm hỏng trang.
   */
  private async categoryTrailOf(categoryIds: readonly string[] | null | undefined, storefrontId: string | undefined): Promise<{ id: string; slug: string; name: string }[]> {
    if (!categoryIds?.length) return [];
    try {
      if (storefrontId && (await this.zoneExcluded()).includes(storefrontId)) return [];
      const trail = deepestCategoryTrail((await this.categoryIndex()).byId, categoryIds);
      // Danh mục khu không có trong `/categories` nên không có trang `/danh-muc/<slug>` để dẫn tới.
      if (trail.some(isZoneCategory)) return [];
      if (channelCacheKey() === 'mini' && trail.some((c) => isMiniappRestrictedCategory(c.id))) return [];
      return trail.map(({ id, slug, name }) => ({ id, slug, name }));
    } catch (err) {
      this.logger.warn(`Không đọc được nhóm hàng của trang sản phẩm: ${safeErrorText(err)}`);
      return [];
    }
  }

  /** Admin đổi cây danh mục: `/categories`, `?flat=1` và phạm vi lọc theo cha đọc lại ngay thay vì chờ hết 60 giây. */
  invalidateCategoryCache(): void {
    this.categoriesCache.clear();
    this.categoryIndexCache = null;
    // Thứ tự đã nhớ của `?category=` (danh sách mặc định, Bán chạy) vừa lệch với danh mục mới gán.
    this.rankCache.clear();
  }

  /**
   * Cây danh mục hai tầng: gốc là danh mục không cha (hoặc cha không còn), con lồng trong `children`.
   * Đồng bộ Pancake KHÔNG ghi `categoryIds` (chỉ SP seed/đối tác có) → danh mục seed có thể trống
   * trên prod. `productCount` (field cộng thêm, client cũ bỏ qua) để miniapp ẩn danh mục
   * trống và lùi về 4 phân khúc khi không còn danh mục nào có hàng; của cha cộng cả con, mỗi sản phẩm đếm một lần
   * dù gán cả cha lẫn con.
   */
  async categories(): Promise<CategoryNode[]> {
    return (await this.loadCategories()).tree;
  }

  /**
   * Cùng dữ liệu với `categories()` nhưng phẳng, mọi danh mục một dòng (không `children`, không bỏ danh mục nằm trong vòng
   * `parentId`): cho bộ chọn của admin và gian hàng CTV, nơi danh mục con phải chọn được như danh mục gốc. Dạng dòng giữ
   * như API trước khi có cây nên bản client cũ vẫn đọc được.
   */
  async categoriesFlat(): Promise<CategoryWithCount[]> {
    return (await this.loadCategories()).flat;
  }

  private async loadCategories() {
    const enriched = await this.enrichmentOn();
    const zone = await this.zoneHide();
    const cacheKey = channelCacheKey() + zone.tag;
    const cached = this.categoriesCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() && cached.enriched === enriched) {
      return cached;
    }
    const productWhere = channelProductWhere(zone.where ? { ...PUBLIC_PRODUCT_WHERE, AND: [zone.where] } : PUBLIC_PRODUCT_WHERE);
    const [allRows, products] = await Promise.all([
      this.prisma.category.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
      enriched
        ? this.prisma.product
            .findMany({
              where: productWhere,
              select: { categoryIds: true, mssEnrichment: { select: { state: true, categoryOverride: true, categoryIds: true } } },
            })
            .then((ps) => ps.map((p) => ({ categoryIds: effectiveCategoryIds(p) })))
        : this.prisma.product.findMany({
            where: productWhere,
            select: { categoryIds: true },
          }),
    ]);
    // Mini App đang ẩn nhóm hàng hạn chế: bỏ luôn danh mục của nhóm đó khỏi cây và danh sách phẳng, không chỉ đếm về 0.
    // Danh mục của khu đối tác (`ZONE_CATEGORY_TREE`) cũng không ở đây: khu có trang và bộ lọc riêng.
    const mini = channelCacheKey() === 'mini';
    const rows = allRows.filter((c) => !isZoneCategory(c) && !(mini && isMiniappRestrictedCategory(c.id)));
    const parentOf = new Map(rows.map((c) => [c.id, c.parentId]));
    const counts = new Map<string, number>();
    for (const p of products) {
      // Mỗi danh mục của sản phẩm và mọi tổ tiên của nó, một lần cho sản phẩm này.
      const covered = new Set<string>();
      for (const id of p.categoryIds) {
        for (let cur: string | null | undefined = id; cur && !covered.has(cur); cur = parentOf.get(cur)) covered.add(cur);
      }
      for (const id of covered) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const flat: CategoryWithCount[] = rows.map((c) => ({ ...c, productCount: counts.get(c.id) ?? 0 }));
    const nodes = new Map<string, CategoryNode>(flat.map((c) => [c.id, { ...c, children: [] }]));
    const tree: CategoryNode[] = [];
    for (const c of rows) {
      const node = nodes.get(c.id)!;
      const parent = c.parentId && c.parentId !== c.id ? nodes.get(c.parentId) : undefined;
      if (parent) parent.children.push(node);
      else tree.push(node);
    }
    const entry = { tree, flat, expiresAt: Date.now() + this.TTL_MS, enriched };
    this.categoriesCache.set(cacheKey, entry);
    return entry;
  }

  async suggest(q: string) {
    return (await this.suggestItems(q)).rows;
  }

  /** `?meta=1`: `{ items, corrected, didYouMean }` thay cho mảng, để client cũ (đọc mảng) không vỡ. */
  async suggestWithMeta(q: string) {
    const { rows, match } = await this.suggestItems(q);
    return { items: rows, corrected: match?.corrected ?? false, didYouMean: match?.didYouMean ?? null };
  }

  private async suggestItems(q: string) {
    if (foldVietnamese(q).length < SUGGEST_MIN_CHARS) return { rows: [], match: undefined };
    const text = await this.textWhere(q);
    if (!text) return { rows: [], match: undefined };
    // Theo thứ tự liên quan của textMatchSql: lấy nhóm id đầu, lọc khu đang đóng, rồi xếp lại đúng thứ tự đó và cắt 8 (findMany không giữ thứ
    // tự của `in`). Lấy dư vì món khu đóng (hoa của "sinh nhật") có thể đứng đầu danh sách khớp: cắt 8 trước khi lọc thì ô gợi ý trống.
    const top = text.ids ? text.ids.slice(0, SUGGEST_POOL) : undefined;
    const zone = zoneExclusionWhere(await this.zoneExcluded());
    const found = await this.prisma.product.findMany({
      where: channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, AND: [top ? { id: { in: top } } : text.where, ...(zone ? [zone] : [])] }),
      take: top ? SUGGEST_POOL : 8,
      select: {
        id: true, slug: true, name: true, thumbnail: true, basePrice: true, salePrice: true, storefrontId: true, fulfilment: true,
        variations: { where: PUBLIC_VARIATION_WHERE, select: { id: true, sku: true, retailPrice: true, salePrice: true, stock: true } },
      },
    });
    const rank = new Map((top ?? []).map((id, i) => [id, i]));
    const sorted = top ? [...found].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)).slice(0, 8) : found;
    const overrides = await this.cardOverrides(sorted.map((r) => r.id));
    const rows = overrides.size ? sorted.map((r) => (overrides.has(r.id) ? mergeCardOverride(r, overrides.get(r.id)!) : r)) : sorted;
    return {
      match: text.match,
      rows: rows.map(({ id, variations, storefrontId, fulfilment, ...r }) => {
        // Thêm giỏ một chạm ngay trong gợi ý: chỉ khi khách không phải chọn gì (đúng một phân loại còn hàng) và là hàng Tubu giao (hàng đối tác cần gian hàng ở giỏ).
        const buyable = (variations ?? []).filter((x) => x.stock > 0);
        const partner = storefrontId != null || fulfilment === 'MERCHANT';
        return {
          ...r,
          ...cardPrices(r, variations),
          thumbnail: publicImage('product', id, 'thumb', r.thumbnail),
          ...(buyable.length === 1 && !partner ? { quickAddVariationId: buyable[0]!.id } : {}),
        };
      }),
    };
  }

  /**
   * Kệ liên khu cho ô tìm chung (`GET /search/discover`): nhu cầu ("quà sinh nhật") hay tên món ra kệ Hoa, Thực phẩm, Hộp quà xanh. Hàng khu bị ẩn khỏi
   * `/products` chung, nên đây là lối để ô tìm chung thấy chúng mà không đổi kết quả của lưới. Cờ `catalog.discover_search_enabled` tắt thì rỗng, không đọc DB.
   *
   * Chi phí mỗi lượt (bộ đệm 30 giây theo kênh + khu đang mở + từ khoá; lượt trùng đang chạy dùng chung một lời hứa):
   * - một câu khớp chữ cho mỗi từ khoá, tối đa 2 câu cùng lúc, đệm 60 giây theo kênh + từ khoá. Từ khoá của bảng nhu cầu là cố định nên thêm đuôi
   *   ngẫu nhiên vào câu tìm không né được đệm. Chỉ chữ khách gõ không có nhu cầu mới đi `rememberMatch` (chịu gõ sai); còn lại khớp chính xác.
   * - hàng của gian hàng khu (id, gian hàng, tên) đọc một lần, đệm 60 giây theo kênh: lọc khu trên toàn bộ danh sách khớp, không cắt trước.
   * - một câu đọc ứng viên Hộp quà xanh (chỉ khi nhu cầu có kệ quà), một câu dựng ≤ 18 thẻ.
   */
  async discover(q: string): Promise<DiscoverResult<DiscoverCard>> {
    const raw = (q ?? '').trim();
    const folded = foldVietnamese(raw);
    if (!this.config || folded.length < 2 || (await this.config.get<unknown>(DISCOVER_SEARCH_FLAG, false)) !== true) return { intent: null, rails: [] };
    const zones = await this.discoverZones();
    // Khu đang mở nằm trong khoá: đóng khu thì lượt sau tính lại ngay, không giữ hàng khu tới hết hạn đệm.
    const key = `${channelCacheKey()}:${[...zones.open].sort().join('+')}:${raw.toLowerCase()}`;
    const hit = this.discoverCache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.value;
    const pending = this.discoverInflight.get(key);
    if (pending) return pending;
    const run = (async () => {
      const plan = discoverPlan(raw, zones.open);
      const value: DiscoverResult<DiscoverCard> = { intent: plan.intent, rails: plan.groups.length === 0 ? [] : await this.discoverRails(plan, zones) };
      this.discoverCache.delete(key);
      if (this.discoverCache.size >= this.DISCOVER_MAX_KEYS) this.discoverCache.delete(this.discoverCache.keys().next().value as string);
      this.discoverCache.set(key, { value, expiresAt: Date.now() + this.DISCOVER_TTL_MS });
      return value;
    })().finally(() => this.discoverInflight.delete(key));
    this.discoverInflight.set(key, run);
    return run;
  }

  private readonly discoverCache = new Map<string, { value: DiscoverResult<DiscoverCard>; expiresAt: number }>();
  private readonly discoverInflight = new Map<string, Promise<DiscoverResult<DiscoverCard>>>();
  private readonly discoverTermCache = new Map<string, { ids: string[]; expiresAt: number }>();
  /** Theo kênh (web, Mini): mỗi kênh một bản và một lượt đọc đang chạy, để lượt web và Mini xen kẽ không đọc lại cả bảng hàng khu. */
  private readonly discoverZoneProductMemo = new Map<string, { key: string; rows: Promise<DiscoverZoneRows>; at: number }>();
  private readonly DISCOVER_TTL_MS = 30_000;
  private readonly DISCOVER_MAX_KEYS = 200;
  private readonly DISCOVER_TERM_TTL_MS = 60_000;
  private readonly DISCOVER_TERM_MAX_KEYS = 200;
  private readonly DISCOVER_TERM_CONCURRENCY = 2;
  private readonly DISCOVER_GIFT_CANDIDATES = 60;

  /**
   * Id khớp một từ khoá (đã xếp theo độ liên quan), chỉ giữ phần kệ dùng tới: hàng của gian hàng khu cộng DISCOVER_GIFT_CANDIDATES id đầu ngoài khu.
   * Danh sách khớp đầy đủ tới 2000 id, đệm nguyên thì 200 khoá ngắn khác nhau đã giữ hàng chục MB. Lỗi thì rỗng và không đệm.
   */
  private async discoverTermIds(term: string, tolerant: boolean, zone: DiscoverZoneRows): Promise<string[]> {
    const key = `${channelCacheKey()}:${zone.key}:${tolerant ? 'fuzzy' : 'exact'}:${term.toLowerCase()}`;
    const hit = this.discoverTermCache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.ids;
    let ids: string[];
    try {
      const all = tolerant ? (await this.rememberMatch(term, false)).ids : await this.exactIds(term, null);
      let outside = 0;
      ids = all.filter((id) => zone.rows.has(id) || outside++ < this.DISCOVER_GIFT_CANDIDATES);
    } catch (err) {
      this.logger.warn(`Tìm liên khu lỗi ở một từ khoá: ${safeErrorText(err)}`);
      return [];
    }
    this.discoverTermCache.delete(key);
    if (this.discoverTermCache.size >= this.DISCOVER_TERM_MAX_KEYS) this.discoverTermCache.delete(this.discoverTermCache.keys().next().value as string);
    this.discoverTermCache.set(key, { ids, expiresAt: Date.now() + this.DISCOVER_TERM_TTL_MS });
    return ids;
  }

  /** Hàng công khai (theo kênh) của mọi gian hàng khu, kể cả khu đang đóng hay đang ẩn: vài trăm tới vài nghìn dòng, chỉ id, gian hàng, tên. */
  private discoverZoneProducts(zones: DiscoverZones): Promise<DiscoverZoneRows> {
    const storefrontIds = [...new Set([...zones.zoneOf.keys(), ...zones.hidden])].sort();
    const key = storefrontIds.join(',');
    if (storefrontIds.length === 0) return Promise.resolve({ key, rows: new Map() });
    const channel = channelCacheKey();
    const memo = this.discoverZoneProductMemo.get(channel);
    if (memo && memo.key === key && Date.now() - memo.at < this.DISCOVER_TERM_TTL_MS) return memo.rows;
    const rows = this.prisma.product
      .findMany({
        where: channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, storefrontId: { in: storefrontIds } }),
        select: { id: true, storefrontId: true, name: true },
      })
      .then((found) => ({ key, rows: new Map(found.filter((r) => r.storefrontId !== null).map((r) => [r.id, { storefrontId: r.storefrontId as string, name: r.name }])) }));
    this.discoverZoneProductMemo.set(channel, { key, rows, at: Date.now() });
    // Lỗi đọc thì bỏ bản đệm, lượt sau đọc lại thay vì giữ lời hứa hỏng tới hết hạn.
    rows.catch(() => {
      if (this.discoverZoneProductMemo.get(channel)?.rows === rows) this.discoverZoneProductMemo.delete(channel);
    });
    return rows;
  }

  private async discoverRails(plan: DiscoverPlan, zones: DiscoverZones): Promise<DiscoverRail<DiscoverCard>[]> {
    const { groups } = plan;
    const terms = [...new Set(groups.flatMap((g) => g.terms))];
    // Chữ khách gõ không có nhu cầu là tên món: chịu gõ sai. Có nhu cầu thì chữ khách gõ chỉ khớp chính xác (tìm gần đúng "quà sinh nhật" trong khu
    // Thực phẩm chỉ ra món lạc đề).
    const zone = await this.discoverZoneProducts(zones);
    const zoneRows = zone.rows;
    const idsByTerm = new Map(
      await mapLimit(terms, this.DISCOVER_TERM_CONCURRENCY, async (t): Promise<[string, string[]]> => [t, await this.discoverTermIds(t, t === plan.raw && plan.intent === null, zone)]),
    );
    if ([...idsByTerm.values()].every((ids) => ids.length === 0)) return [];
    const giftTerms = groups.find((g) => g.zone === 'gift')?.terms ?? [];
    const giftIds = [...new Set(giftTerms.flatMap((t) => (idsByTerm.get(t) ?? []).filter((id) => !zoneRows.has(id)).slice(0, this.DISCOVER_GIFT_CANDIDATES)))];
    const giftRows =
      giftIds.length === 0
        ? []
        : await this.prisma.product.findMany({ where: channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, id: { in: giftIds } }), select: { id: true, storefrontId: true, name: true } });
    const storefrontOf = new Map<string, string | null>();
    const nameOf = new Map<string, string>();
    for (const ids of idsByTerm.values())
      for (const id of ids) {
        const z = zoneRows.get(id);
        if (z) {
          storefrontOf.set(id, z.storefrontId);
          nameOf.set(id, z.name);
        }
      }
    for (const r of giftRows) {
      storefrontOf.set(r.id, r.storefrontId);
      nameOf.set(r.id, r.name);
    }
    // Từ khoá của bảng phải có nguyên từ trong tên ("cá" không ra "cà rốt"); chữ khách gõ giữ kết quả khớp, trừ từ ngắn chỉ trùng chuỗi con.
    const keeps = (t: string, name: string) => (t === plan.raw ? !isSubstringOnlyHit(name, t) : nameHasTerm(name, t));
    const accepted = new Map([...idsByTerm].map(([t, ids]) => [t, ids.filter((id) => keeps(t, nameOf.get(id) ?? ''))]));
    const picked = pickRails(groups, accepted, storefrontOf, zones.zoneOf, zones.hidden);
    // Chữ khách gõ là từ khoá đầu của mọi khu, nên có món khớp trong khu thì món đó chắc chắn nằm trên kệ.
    const typedIds = new Set(accepted.get(plan.raw));
    const ids = picked.flatMap((r) => r.ids);
    if (ids.length === 0) return [];
    const rows = await this.prisma.product.findMany({ where: channelProductWhere({ ...PUBLIC_PRODUCT_WHERE, id: { in: ids } }), select: CARD_PRODUCT_SELECT });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const cards = await this.toCards(ids.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => Boolean(r)));
    const cardOf = new Map(cards.map((c) => [c.id, c]));
    return picked
      .map((r) => {
        const items = r.ids.map((id) => cardOf.get(id)).filter((c): c is DiscoverCard => Boolean(c));
        // Còn hàng trước, giữ thứ tự liên quan trong từng nhóm (sort ổn định).
        const storefrontSlug = r.zone === 'gift' ? null : (zones.slugOf.get(r.zone) ?? null);
        return { zone: r.zone, storefrontSlug, queryHit: items.some((c) => typedIds.has(c.id)), items: [...items].sort((a, b) => Number(b.inStock) - Number(a.inStock)) };
      })
      .filter((r) => r.items.length > 0);
  }

  /**
   * Gian hàng của khu Hoa/Thực phẩm: mã khai trong `catalog.zone_storefronts` CỘNG gian hàng theo slug cố định (`cho-deli`, slug hoa), giống cách
   * `closedZones` nhận diện, để kệ vẫn đúng khi người vận hành chưa khai mã. Khu mở khi cờ công khai của khu là boolean true. `hidden` là mọi gian hàng
   * khu khai trong cấu hình hoặc đang ẩn khỏi danh mục chung (kể cả khu quà "gifts"): kệ Hộp quà xanh không nhận hàng của chúng.
   */
  private async discoverZones(): Promise<DiscoverZones> {
    const config = this.config!;
    const configured = await config.get<unknown>(ZONE_STOREFRONTS_KEY, {});
    const configuredIds = INTERNAL_PREVIEW_ZONES.flatMap((zone) => zoneIdsOfZone(configured, zone));
    const memoKey = configuredIds.join(',');
    const now = Date.now();
    if (!this.zoneStorefrontMemo || this.zoneStorefrontMemo.key !== memoKey || now - this.zoneStorefrontMemo.at >= 60_000) {
      const rows = await this.prisma.storefront.findMany({
        where: { OR: [{ slug: { in: Object.values(LAUNCH_STOREFRONT_SLUG) } }, ...(configuredIds.length > 0 ? [{ id: { in: configuredIds } }] : [])] },
        select: { id: true, slug: true, isPublished: true, takenDownAt: true },
      });
      this.zoneStorefrontMemo = { key: memoKey, rows, at: now };
    }
    const rows = this.zoneStorefrontMemo.rows;
    const open = new Set<DiscoverOpenZone>();
    const zoneOf = new Map<string, DiscoverOpenZone>();
    const slugOf = new Map<DiscoverOpenZone, string>();
    for (const zone of INTERNAL_PREVIEW_ZONES) {
      if ((await config.get<unknown>(ZONE_PUBLIC_FLAG_KEY[zone], false)) === true) open.add(zone);
      const ids = new Set(zoneIdsOfZone(configured, zone));
      for (const r of rows) if (r.slug === LAUNCH_STOREFRONT_SLUG[zone]) ids.add(r.id);
      for (const id of ids) zoneOf.set(id, zone);
      // "Xem tất cả" của Mini: ưu tiên gian hàng slug cố định, chỉ gian hàng đang mở (đã đăng, chưa gỡ) để không dẫn khách vào trang 404.
      const openRows = rows.filter((r) => ids.has(r.id) && r.isPublished && r.takenDownAt === null);
      const slug = (openRows.find((r) => r.slug === LAUNCH_STOREFRONT_SLUG[zone]) ?? openRows[0])?.slug;
      if (slug) slugOf.set(zone, slug);
    }
    return { open, zoneOf, slugOf, hidden: new Set([...(await this.zoneExcluded()), ...zoneStorefrontIds(configured)]) };
  }

  private zoneStorefrontMemo: { key: string; rows: { id: string; slug: string; isPublished: boolean; takenDownAt: Date | null }[]; at: number } | null = null;

  private orderBy(sort?: string): Prisma.ProductOrderByWithRelationInput {
    switch (sort) {
      case 'newest':
        return { createdAt: 'desc' };
      case 'rating':
        return { ratingAvg: 'desc' };
      default:
        return { isFeatured: 'desc' };
    }
  }

  /** Ngưỡng nhãn "Được yêu thích" từ cấu hình; thiếu hoặc hỏng thì dùng mặc định (xem `sanitizeLovedThreshold`). */
  private async lovedThresholds(): Promise<LovedThresholds> {
    const d = DEFAULT_LOVED_THRESHOLDS;
    if (!this.config) return d;
    const [minRating, minReviews, minSold] = await Promise.all([
      this.config.get<unknown>(CATALOG_LOVED_KEYS.minRating, d.minRating),
      this.config.get<unknown>(CATALOG_LOVED_KEYS.minReviews, d.minReviews),
      this.config.get<unknown>(CATALOG_LOVED_KEYS.minSold, d.minSold),
    ]);
    return {
      minRating: sanitizeLovedThreshold(minRating, d.minRating, LOVED_THRESHOLD_MAX.minRating),
      minReviews: sanitizeLovedThreshold(minReviews, d.minReviews, LOVED_THRESHOLD_MAX.minReviews),
      minSold: sanitizeLovedThreshold(minSold, d.minSold, LOVED_THRESHOLD_MAX.minSold),
    };
  }

  /**
   * Gian hàng của các thẻ hàng đối tác, một truy vấn theo lô. Thẻ hàng Tubu (đa số) không có `storefrontId` cần tra nên trang toàn
   * hàng Tubu không tốn thêm truy vấn nào.
   */
  private async storesOfCards(rows: readonly CardRow[]): Promise<Map<string, FulfillerStore>> {
    const ids = [...new Set(rows.filter((p) => p.fulfilment === 'MERCHANT' && p.storefrontId).map((p) => p.storefrontId as string))];
    if (ids.length === 0) return new Map();
    const stores = await this.prisma.storefront.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        title: true,
        type: true,
        isPartner: true,
        shippingFee: true,
        freeShipFrom: true,
        ordersPausedAt: true,
        owner: { select: { role: true, isBlocked: true } },
      },
    });
    return new Map(stores.map((s) => [s.id, s]));
  }

  /**
   * Thẻ sản phẩm công khai. `fulfiller` (cùng dạng với trang chi tiết) cho nhãn "Miễn phí giao hàng", `isLoved` cho nhãn "Được yêu thích":
   * tính ở máy chủ để ngưỡng chỉnh được ở cấu hình và hai app không chép luật.
   */
  /** `pins`: phân loại chủ gian hàng ghim cho từng món; còn hàng thì thẻ ghi giá phân loại đó (`pinnedCardPrices`). */
  /** `keepSold`: nơi gọi còn xếp hạng theo `sold` trên thẻ thì lấy tổng, xếp xong tự `hideSizedSold`. */
  private async toCards(rows: readonly CardRow[], pins?: ReadonlyMap<string, string | null>, keepSold = false) {
    if (rows.length === 0) return [];
    const [loved, stores, withImages, overrides] = await Promise.all([
      this.lovedThresholds(),
      this.storesOfCards(rows),
      withCoverImages(this.prisma, rows),
      this.cardOverrides(rows.map((r) => r.id)),
    ]);
    const cards = overrides.size ? withImages.map((p) => (overrides.has(p.id) ? mergeCardOverride(p, overrides.get(p.id)!) : p)) : withImages;
    const prices = new Map(cards.map((p) => [p.id, pinnedCardPrices(p, p.variations, pins?.get(p.id))]));
    // Cờ `eco.product_badges_enabled` tắt: Map rỗng, không truy vấn, thẻ không có khoá `ecoFacts` (như trước cờ).
    const eco = this.eco ? await this.eco.cardFactsFor(cards.map((p) => ({ id: p.id, repVariationId: prices.get(p.id)?.repVariationId }))) : new Map();
    const built = await Promise.all(
      cards.map(async (p) => {
        const sold = (p.soldExternal ?? 0) + (p.soldApp ?? 0); // tổng "đã bán" (sàn ngoài + app)
        const ecoFacts = eco.get(p.id);
        const zoneGroup = zoneGroupOf(p.categoryIds);
        return {
          id: p.id,
          slug: p.slug,
          brand: canonicalCatalogBrand(p.brand),
          name: p.name,
          thumbnail: publicProductThumb(p),
          ...prices.get(p.id)!,
          isFeatured: p.isFeatured,
          ratingAvg: p.ratingAvg,
          reviewCount: p.reviewCount,
          sold,
          inStock: cardInStock(p.variations),
          createdAt: p.createdAt?.toISOString(),
          isLoved: isLoved({ ratingAvg: p.ratingAvg, reviewCount: p.reviewCount, sold }, loved),
          fulfiller: await this.fulfillerOf(p.fulfilment ?? 'TUBU', p.storefrontId ? (stores.get(p.storefrontId) ?? null) : null),
          ...(ecoFacts ? { ecoFacts } : {}),
          // Khoá chỉ có khi đúng: thẻ thường không nặng thêm byte nào.
          ...(p.imageIllustrative === true ? { illustrative: true } : {}),
          ...(isPreorderVariations(p.variations) ? { preorder: true } : {}),
          ...(zoneGroup ? { zoneGroup } : {}),
        };
      }),
    );
    return keepSold ? built : this.hideSizedSold(built);
  }

  private async hideSizedSold<T extends { id: string; sold: number }>(cards: readonly T[]): Promise<T[]> {
    return hideCardSold(cards, await cardsWithoutSold(this.prisma, this.config, cards.map((c) => c.id)));
  }

  /**
   * Tính lại `soldApp` (đơn DELIVERED, cộng dồn theo product) và `soldApp30d` (cùng đơn nhưng giao trong 30 ngày gần nhất,
   * để xếp "Bán chạy nhất") — idempotent: ghi đè cả hai, nên tự GIẢM khi đơn bị RETURNED và khi đơn trôi khỏi cửa sổ 30 ngày.
   * Hiển thị "đã bán" = soldExternal + soldApp; `soldApp30d` không hiển thị và không gồm `soldExternal`.
   * Đơn DELIVERED chưa có `deliveredAt` (dữ liệu trước khi có cột này) không vào cửa sổ 30 ngày: chấp nhận được vì
   * cửa sổ ngắn hơn tuổi của dữ liệu đó.
   */
  async recomputeSoldCounts(): Promise<{ updated: number; zeroed: number; scanned: number }> {
    const since = new Date(Date.now() - SOLD_WINDOW_DAYS * 864e5);
    const [grouped, grouped30d] = await Promise.all([
      this.prisma.orderItem.groupBy({
        by: ['variationId'],
        // Quà tặng dùng thử 0đ không phải hàng bán ra: không tính vào "đã bán" và "Bán chạy nhất".
        where: { isGift: false, order: { status: 'DELIVERED' } },
        _sum: { quantity: true },
      }),
      this.prisma.orderItem.groupBy({
        by: ['variationId'],
        where: { isGift: false, order: { status: 'DELIVERED', deliveredAt: { gte: since } } },
        _sum: { quantity: true },
      }),
    ]);
    // Trả hàng MỘT PHẦN: đơn vẫn DELIVERED nên vẫn nằm trong tổng; trừ đúng số lượng đã duyệt trả (đơn trả cả đơn → RETURNED, đã loại ở trên).
    const returned = await this.loadReturnedQuantities(since);
    const sumByVariation = (rows: typeof grouped, minus: ReadonlyMap<string, number>) => {
      const m = new Map<string, number>();
      for (const g of rows) m.set(g.variationId, (m.get(g.variationId) ?? 0) + (g._sum.quantity ?? 0));
      for (const [vid, q] of minus) if (m.has(vid)) m.set(vid, Math.max(0, m.get(vid)! - q));
      return m;
    };
    const totalByVariation = sumByVariation(grouped, returned.total);
    const recentByVariation = sumByVariation(grouped30d, returned.recent);
    const variationIds = [...new Set([...totalByVariation.keys(), ...recentByVariation.keys()])];
    const vars = variationIds.length
      ? await this.prisma.variation.findMany({
          where: { id: { in: variationIds } },
          select: { id: true, productId: true },
        })
      : [];
    const vmap = new Map(vars.map((v) => [v.id, v.productId]));
    const sumByProduct = (rows: ReadonlyMap<string, number>) => {
      const perProduct = new Map<string, number>();
      for (const [variationId, qty] of rows) {
        const pid = vmap.get(variationId);
        if (!pid) continue;
        perProduct.set(pid, (perProduct.get(pid) ?? 0) + qty);
      }
      return perProduct;
    };
    const perProduct = sumByProduct(totalByVariation);
    const perProduct30d = sumByProduct(recentByVariation);
    // Reset phải nguyên tử cùng với lần ghi lại — nhưng KHÔNG được reset toàn bảng bên trong
    // transaction: `updateMany` không điều kiện khoá MỌI dòng `products` cho tới khi N lệnh
    // update chạy xong, đủ để chặn đứng cron đồng bộ Pancake (cũng nổ lúc 03:00) và mọi thao tác
    // sửa sản phẩm của admin/đối tác. Trước đó nữa thì reset commit riêng, nên một sản phẩm bị
    // xoá giữa chừng làm transaction rollback trong khi reset đã commit — cả catalog hiện "đã
    // bán 0" suốt 24 giờ.
    //
    // Cách hiện tại: chỉ chạm đúng những dòng CẦN đổi.
    //  - Dòng có số bán mới: đọc số đang lưu theo lô rồi chỉ update dòng LỆCH (cron đêm phần lớn sản phẩm không đổi, trước đây
    //    mọi sản phẩm có đơn đều bị ghi lại), mỗi lô ≤ RECOMPUTE_SOLD_BATCH dòng trong một transaction nên khoá dòng
    //    ngắn. Hai `groupBy` và lần đọc số trả đọc ở ba thời điểm nên đơn
    //    giao xen giữa có thể chỉ hiện ở số 30 ngày: lấy hợp hai tập sản phẩm và `soldApp` không thấp hơn
    //    `soldApp30d`, để sản phẩm đó không bị bỏ sót hay bị đưa về 0 oan (lần chạy 03:00 sau tự chỉnh về đúng).
    //    Sản phẩm bị xoá trước lần đọc lô thì không còn dòng nên bị bỏ qua; bị xoá giữa lần đọc và lần ghi thì `updateMany` trả
    //    count 0 (không ném P2025 làm hỏng cả lô và bỏ bước đưa về 0), dòng đó không tính vào `updated`.
    //  - Dòng đang khác 0 mà không còn đơn nào → đưa về 0, một câu lệnh, phạm vi hẹp.
    const ids = [...new Set([...perProduct.keys(), ...perProduct30d.keys()])];
    let written = 0;
    for (let i = 0; i < ids.length; i += RECOMPUTE_SOLD_BATCH) {
      const slice = ids.slice(i, i + RECOMPUTE_SOLD_BATCH);
      const current = await this.prisma.product.findMany({
        where: { id: { in: slice } },
        select: { id: true, soldApp: true, soldApp30d: true },
      });
      const ops = current.flatMap((row) => {
        const recent = perProduct30d.get(row.id) ?? 0;
        const total = Math.max(perProduct.get(row.id) ?? 0, recent);
        if (row.soldApp === total && row.soldApp30d === recent) return [];
        return [this.prisma.product.updateMany({ where: { id: row.id }, data: { soldApp: total, soldApp30d: recent } })];
      });
      if (ops.length === 0) continue;
      const results = await this.prisma.$transaction(ops);
      written += results.filter((r) => r.count === 1).length;
    }
    const zeroed = await this.prisma.product.updateMany({
      where: { OR: [{ soldApp: { not: 0 } }, { soldApp30d: { not: 0 } }], ...(ids.length ? { id: { notIn: ids } } : {}) },
      data: { soldApp: 0, soldApp30d: 0 },
    });
    await this.writeVariationSold(totalByVariation, recentByVariation);
    // `updated` chỉ đếm dòng đổi số theo đơn; dòng đưa về 0 và số sản phẩm có đơn đã xét trả riêng để màn admin phân biệt
    // "đã đúng, không cần đổi" với "job không chạy được".
    return { updated: written, zeroed: zeroed.count, scanned: ids.length };
  }

  /** `soldApp` theo phân loại, cùng luật với cấp món: chỉ ghi dòng lệch, dòng hết đơn về 0. */
  private async writeVariationSold(total: ReadonlyMap<string, number>, recent: ReadonlyMap<string, number>): Promise<void> {
    const ids = [...new Set([...total.keys(), ...recent.keys()])];
    const current = await this.prisma.variation.findMany({
      where: { OR: [{ id: { in: ids } }, { soldApp: { not: 0 } }] },
      // Khoá theo thứ tự id như đường giữ kho (`lockVariationsInIdOrder`): khác thứ tự thì chờ chéo với thanh toán (40P01).
      orderBy: { id: 'asc' },
      select: { id: true, soldApp: true },
    });
    const stale = current.flatMap((v) => {
      const next = Math.max(total.get(v.id) ?? 0, recent.get(v.id) ?? 0);
      return v.soldApp === next ? [] : [{ id: v.id, soldApp: next }];
    });
    for (let i = 0; i < stale.length; i += RECOMPUTE_SOLD_BATCH) {
      await this.prisma.$transaction(
        stale.slice(i, i + RECOMPUTE_SOLD_BATCH).map(({ id, soldApp }) => this.prisma.variation.updateMany({ where: { id }, data: { soldApp } })),
      );
    }
  }

  /**
   * Số lượng đã được duyệt trả (ReturnRequest APPROVED) theo biến thể, chỉ cho dòng không phải quà của đơn còn DELIVERED.
   * Không có yêu cầu trả nào thì không đọc thêm bảng nào khác.
   */
  private async loadReturnedQuantities(since: Date) {
    const sums = await this.prisma.returnRequestItem.groupBy({
      by: ['orderItemId'],
      where: { returnRequest: { status: 'APPROVED' } },
      _sum: { quantity: true },
    });
    const returnedQty = new Map(sums.map((r) => [r.orderItemId, r._sum.quantity ?? 0]));
    const ids = [...returnedQty.keys()];
    const rows: DeliveredItemRow[] = [];
    for (let i = 0; i < ids.length; i += 1000) {
      const items = await this.prisma.orderItem.findMany({
        where: { id: { in: ids.slice(i, i + 1000) }, isGift: false, order: { status: 'DELIVERED' } },
        select: { id: true, variationId: true, quantity: true, order: { select: { deliveredAt: true } } },
      });
      for (const it of items) rows.push({ id: it.id, variationId: it.variationId, quantity: it.quantity, deliveredAt: it.order.deliveredAt });
    }
    return returnedByVariation(rows, returnedQty, since);
  }

  /** Cron 03:00 hằng ngày — tính lại số đã bán (social proof không cần realtime). */
  @Cron('0 3 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async recomputeSoldCron(): Promise<void> {
    // Nuốt lỗi im lặng ở đây từng khiến hỏng mà không ai biết — số "đã bán" sai cả ngày và
    // không có một dòng log nào để lần ra.
    await this.recomputeSoldCounts().catch((err) =>
      this.logger.error(`Tính lại số đã bán lỗi: ${err instanceof Error ? err.message : err}`),
    );
  }

  /**
   * Admin nhập tổng đã bán từ sàn ngoài theo SKU (variation.sku → product.soldExternal).
   * Gom 1 findMany SKU + 1 findMany số đang lưu rồi cập nhật theo lô qua $transaction (~50 dòng/lô).
   *
   * Số này do người nhập tay và không ai đối chiếu, nên:
   *  - số âm / không hữu hạn → 400 (không bỏ im lặng một dòng có dữ liệu);
   *  - bước nhảy so với số đang lưu (xem sold-external-guard) bị GIỮ, không ghi dòng nào, trả `held` để admin xem rồi gửi lại
   *    với `confirmJump: true`;
   *  - mỗi lô ghi một dòng `admin_audit_logs` (SOLD_EXTERNAL_SET: ai, lúc nào, từng sản phẩm từ → thành) CÙNG transaction với
   *    lần ghi số, nên không có số đổi mà thiếu dấu vết. Dòng không đổi số không ghi gì.
   */
  async setSoldExternal(
    rows: { sku: string; count: number }[],
    opts: {
      actorId: string;
      confirmJump?: boolean;
      expectHeld?: { productId: string; from: number; to: number }[];
      /**
       * Số của MỘT gian trên sàn, lấy ngày `takenAt`: lưu riêng theo gian và phân loại, `soldExternal` = tổng. Nhập lại cùng gian là thay số
       * của phân loại có trong tệp, không cộng; phân loại vắng trong tệp (dán làm hai lượt, gõ sai SKU) giữ số đã lấy trước.
       */
      shop?: { source: string; shopName: string; takenAt: Date };
      /** Gian chưa từng nhập thì trả `newShops` và không ghi gì. */
      askNewShop?: boolean;
    },
  ): Promise<{ updated: number; unchanged: number; held: HeldSoldChange[]; unknownSkus: string[]; staleSkus?: string[]; newShops?: ShopRef[] }> {
    const BATCH_SIZE = 50;
    const bad = rows.filter((r) => !r.sku || !Number.isFinite(r.count) || r.count < 0 || r.count > SOLD_EXTERNAL_MAX);
    if (bad.length > 0) {
      const shown = bad.slice(0, 10).map((r) => r.sku || '(thiếu SKU)').join(', ');
      throw new BadRequestException(`Số đã bán phải là số từ 0 đến ${SOLD_EXTERNAL_MAX.toLocaleString('en-US')} và có SKU: kiểm ${shown}${bad.length > 10 ? '…' : ''}. Chưa ghi dòng nào.`);
    }
    const valid = rows;
    if (valid.length === 0) return { updated: 0, unchanged: 0, held: [], unknownSkus: [] };
    if (opts.shop && opts.askNewShop) {
      const newShops = await unknownShops(this.prisma, [opts.shop]);
      if (newShops.length > 0) return { updated: 0, unchanged: 0, held: [], unknownSkus: [], newShops };
    }

    // Cùng một SKU hai dòng là nhập nhầm (dán đôi): cộng dồn sẽ nhân đôi số đã bán. Chỉ SKU khác nhau của cùng sản phẩm mới cộng dồn.
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const r of valid) (seen.has(r.sku) ? repeated : seen).add(r.sku);
    if (repeated.size > 0) {
      const shown = [...repeated].slice(0, 10).join(', ');
      throw new BadRequestException(`SKU lặp trong cùng lô: ${shown}${repeated.size > 10 ? '…' : ''}. Mỗi SKU chỉ một dòng, kiểm lại rồi nhập lại.`);
    }

    const skus = [...seen];
    const variations = await this.prisma.variation.findMany({
      where: { sku: { in: skus } },
      select: { id: true, sku: true, productId: true },
    });
    const productIdBySku = new Map(variations.map((v) => [v.sku, v.productId]));
    const variationIdBySku = new Map(variations.map((v) => [v.sku, v.id]));

    // Nhiều SKU cùng một sản phẩm: cộng dồn rồi ghi một lần, không để dòng cuối đè các dòng trước.
    const totalByProduct = new Map<string, number>();
    const skusByProduct = new Map<string, string[]>();
    const unknownSkus: string[] = [];
    for (const r of valid) {
      const productId = productIdBySku.get(r.sku);
      if (!productId) {
        unknownSkus.push(r.sku);
        continue;
      }
      totalByProduct.set(productId, (totalByProduct.get(productId) ?? 0) + Math.floor(r.count));
      skusByProduct.set(productId, [...(skusByProduct.get(productId) ?? []), r.sku]);
    }
    const tooBig = [...totalByProduct].filter(([, total]) => total > SOLD_EXTERNAL_MAX);
    if (tooBig.length > 0) {
      throw new BadRequestException(`Tổng số đã bán của một sản phẩm không được quá ${SOLD_EXTERNAL_MAX.toLocaleString('en-US')} (cộng các SKU cùng sản phẩm). Chưa ghi dòng nào.`);
    }
    if (totalByProduct.size === 0) return { updated: 0, unchanged: 0, held: [], unknownSkus };

    const current = await this.prisma.product.findMany({
      where: { id: { in: [...totalByProduct.keys()] } },
      select: { id: true, name: true, soldExternal: true },
    });
    const currentById = new Map(current.map((p) => [p.id, p]));
    const ofProducts = [...totalByProduct.keys()];
    const [sizeRows, legacyRows] = await Promise.all([
      this.prisma.variationShopSold.findMany({ where: { variation: { productId: { in: ofProducts } } }, include: { variation: { select: { productId: true } } } }),
      // Dòng cũ cấp sản phẩm (chưa chia phân loại): vẫn tính vào tổng cho tới khi gian đó nhập lại.
      this.prisma.productShopSold.findMany({ where: { productId: { in: ofProducts } } }),
    ]);
    const shopRows: { productId: string; variationId: string | null; source: string; shopName: string; count: number; takenAt: Date }[] = [
      ...sizeRows.map((r) => ({ ...r, productId: r.variation.productId })),
      ...legacyRows.map((r) => ({ ...r, variationId: null })),
    ];
    const staleSkus: string[] = [];
    const shopWrites = new Map<string, { shopName: string; replaced: string[]; rows: { variationId: string; count: number }[] }>();
    const countBySku = new Map(valid.map((r) => [r.sku, Math.floor(r.count)]));
    const { shop } = opts;
    if (!shop) {
      // Ghi đè tổng bằng tay sẽ bị lần nhập theo gian sau xoá mất, và ngược lại làm đếm lệch.
      const owned = [...new Set(shopRows.map((r) => r.productId))].flatMap((id) => skusByProduct.get(id) ?? []);
      if (owned.length > 0) throw new BadRequestException(`Các SKU này đã ghi số theo từng gian, hãy nhập kèm tên gian: ${owned.slice(0, 10).join(', ')}. Chưa ghi dòng nào.`);
    } else {
      for (const [productId, count] of [...totalByProduct]) {
        const mine = shopRows.filter((r) => r.productId === productId);
        const same = (r: { source: string; shopName: string }) => r.source === shop.source && shopKey(r.shopName) === shopKey(shop.shopName);
        if (mine.some((r) => same(r) && r.takenAt > shop.takenAt)) {
          staleSkus.push(...(skusByProduct.get(productId) ?? []));
          totalByProduct.delete(productId);
          continue;
        }
        const lines = (skusByProduct.get(productId) ?? []).map((sku) => ({ variationId: variationIdBySku.get(sku)!, count: countBySku.get(sku)! }));
        const inFile = new Set(lines.map((l) => l.variationId));
        shopWrites.set(productId, {
          shopName: mine.find(same)?.shopName ?? shop.shopName,
          replaced: [...new Set(mine.filter(same).map((r) => r.shopName))],
          rows: lines,
        });
        // Dòng cũ cấp sản phẩm của gian này bị số mới thay hẳn.
        const replacedByFile = (r: (typeof mine)[number]) => same(r) && (r.variationId === null || inFile.has(r.variationId));
        totalByProduct.set(productId, mine.filter((r) => !replacedByFile(r)).reduce((sum, r) => sum + r.count, count));
      }
    }
    const changes: { productId: string; name: string; skus: string[]; from: number; to: number; jump: SoldJump | null }[] = [];
    let unchanged = 0;
    for (const [productId, to] of totalByProduct) {
      const row = currentById.get(productId);
      if (!row) continue; // sản phẩm bị xoá giữa hai lần đọc
      if (row.soldExternal === to) {
        unchanged++;
        continue;
      }
      changes.push({ productId, name: row.name, skus: skusByProduct.get(productId) ?? [], from: row.soldExternal, to, jump: jumpOf(row.soldExternal, to) });
    }
    const held = changes.filter((c) => c.jump !== null);
    // Xác nhận chỉ có giá trị cho đúng những dòng admin đã xem: dòng nhảy vọt MỚI xuất hiện (admin khác vừa sửa, số đang lưu đổi) thì giữ lại lần nữa.
    const reviewed = new Set((opts.expectHeld ?? []).map((e) => `${e.productId}|${e.from}|${e.to}`));
    const unreviewed = opts.confirmJump === true ? held.filter((c) => !reviewed.has(`${c.productId}|${c.from}|${c.to}`)) : held;
    if (unreviewed.length > 0) {
      return {
        updated: 0,
        unchanged,
        held: held.map((c) => ({ productId: c.productId, name: c.name, skus: c.skus, from: c.from, to: c.to, jump: c.jump as SoldJump })),
        unknownSkus,
      };
    }

    if (shop && shopWrites.size > 0) {
      // Trước khi ghi tổng: tổng hỏng giữa chừng thì nhập lại cùng tệp vẫn ra đúng số, vì dòng gian là thay chứ không cộng.
      const productIds = [...shopWrites.keys()];
      await this.prisma.$transaction([
        this.prisma.$queryRaw`SELECT "id" FROM "variations" WHERE "productId" = ANY(${productIds}::text[]) ORDER BY "id" FOR NO KEY UPDATE`,
        ...[...shopWrites.values()].map(({ replaced, rows: lines }) =>
          this.prisma.variationShopSold.deleteMany({ where: { source: shop.source, shopName: { in: replaced }, variationId: { in: lines.map((l) => l.variationId) } } }),
        ),
        ...[...shopWrites].map(([productId, { replaced }]) => this.prisma.productShopSold.deleteMany({ where: { productId, source: shop.source, shopName: { in: replaced } } })),
        this.prisma.variationShopSold.createMany({
          data: [...shopWrites.values()].flatMap(({ shopName, rows: lines }) => lines.map((l) => ({ ...l, source: shop.source, shopName, takenAt: shop.takenAt }))),
        }),
        // Tính lại từ bảng, không cộng ở mã.
        this.prisma.$executeRaw`
          UPDATE "variations" v SET "soldExternal" = COALESCE((SELECT SUM(s."count") FROM "variation_shop_sold" s WHERE s."variationId" = v."id"), 0)
          WHERE v."productId" = ANY(${productIds}::text[])`,
      ]);
    }

    let updated = 0;
    for (let i = 0; i < changes.length; i += BATCH_SIZE) {
      const batch = changes.slice(i, i + BATCH_SIZE);
      // Giao dịch tương tác: dòng nào không ghi được (số đang lưu đã đổi) thì ném NGAY trong giao dịch để cả lô, gồm dòng sổ, được huỷ; sổ không bao giờ ghi thay đổi chưa được áp.
      const lost = await this.prisma
        .$transaction(async (tx) => {
          let miss = 0;
          const written: typeof batch = [];
          for (const c of batch) {
            // Chỉ ghi khi số đang lưu vẫn là số đã đọc: import khác chen giữa thì không đè mù, sổ không ghi `from` sai.
            const r = await tx.product.updateMany({ where: { id: c.productId, soldExternal: c.from }, data: { soldExternal: c.to } });
            if (r.count === 1) written.push(c);
            else miss++;
          }
          if (miss > 0) throw new SoldExternalLostError(miss);
          await tx.adminAuditLog.create({
            data: {
              actorId: opts.actorId,
              action: SOLD_EXTERNAL_AUDIT_ACTION,
              targetType: 'PRODUCT',
              targetIds: written.map((c) => c.productId),
              payload: { confirmedJump: opts.confirmJump === true, changes: written.map((c) => ({ productId: c.productId, skus: c.skus, from: c.from, to: c.to, jump: c.jump })) },
            },
          });
          return 0;
        })
        .catch((e: unknown) => {
          if (e instanceof SoldExternalLostError) return e.lost;
          throw e;
        });
      if (lost > 0) {
        throw new ConflictException(`Có ${lost} sản phẩm vừa được sửa bởi lần nhập khác nên lô này không được ghi (huỷ cả lô). Đã ghi ${updated} sản phẩm ở các lô trước; mở lại số hiện tại rồi nhập lại phần còn lại.`);
      }
      updated += batch.length;
    }
    return { updated, unchanged, held: [], unknownSkus, ...(staleSkus.length > 0 ? { staleSkus } : {}) };
  }

  /**
   * Nguồn của số "đã bán" cho admin: phần đến từ đơn trong app (`soldApp`, cron 03:00) và phần nhập tay từ sàn (`soldExternal`),
   * kèm lần sửa số sàn gần nhất (ai, lúc nào, từ → thành). Tìm theo tên hoặc SKU, tối đa 20 sản phẩm. Chỉ đọc.
   */
  async soldSources(q: string): Promise<SoldSourceRow[]> {
    const term = q.trim();
    if (term.length < 2) return [];
    const products = await this.prisma.product.findMany({
      where: { OR: [{ name: { contains: term, mode: 'insensitive' } }, { variations: { some: { sku: { contains: term, mode: 'insensitive' } } } }] },
      select: { id: true, name: true, soldApp: true, soldExternal: true },
      orderBy: { name: 'asc' },
      take: 20,
    });
    if (products.length === 0) return [];
    const ids = products.map((p) => p.id);
    const logs = await this.prisma.adminAuditLog.findMany({
      where: { action: SOLD_EXTERNAL_AUDIT_ACTION, targetIds: { hasSome: ids } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { actorId: true, createdAt: true, payload: true },
    });
    const lastByProduct = new Map<string, { actorId: string; at: Date; from: number; to: number }>();
    for (const log of logs) {
      const changes = (log.payload as { changes?: { productId: string; from: number; to: number }[] } | null)?.changes ?? [];
      for (const c of changes) if (ids.includes(c.productId) && !lastByProduct.has(c.productId)) lastByProduct.set(c.productId, { actorId: log.actorId, at: log.createdAt, from: c.from, to: c.to });
    }
    const actorIds = [...new Set([...lastByProduct.values()].map((v) => v.actorId))];
    const actors = actorIds.length ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true } }) : [];
    const nameOf = new Map(actors.map((u) => [u.id, u.fullName]));
    return products.map((p) => {
      const last = lastByProduct.get(p.id);
      return {
        productId: p.id,
        name: p.name,
        soldApp: p.soldApp,
        soldExternal: p.soldExternal,
        total: p.soldApp + p.soldExternal,
        lastExternalChange: last ? { at: last.at.toISOString(), by: nameOf.get(last.actorId) ?? null, from: last.from, to: last.to } : null,
      };
    });
  }
}
