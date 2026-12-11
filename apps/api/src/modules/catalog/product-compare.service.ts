import { canonicalCatalogBrand } from '@tubutree/shared-types';
import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { publicProductThumb } from '../../common/public-image';
import { withCoverImages } from './card-select';
import { ingredientNames } from './ingredient-names';
import { PUBLIC_PRODUCT_WHERE, isPublicProduct } from './public-product';
import { RESTRICTION_FACTS_SELECT, channelMssFactsSelect, channelProductWhere, isChannelVisible } from './miniapp-restricted';
import { channelCacheKey } from '../../common/client-channel';
import { VARIATION_ORDER_BY, sortVariationsByPrice } from './variation-order';
import { isPartnerStore } from '../merchant/partner-store';
import { merchantStoreUnavailableReason } from '../checkout/checkout-split';
import { formatSize, measureOf, nameGroup, unitPriceOf, type Measure, type UnitPrice } from './product-compare.unit';
import { EcoFactsReader } from '../eco-impact/eco-facts.reader';
import { PUBLIC_VARIATION_WHERE } from './price-hygiene';
import { closedZoneOf, closedZones, closedZonesExclusionWhere } from './zone-internal-preview';

export const PDP_COMPARE_ENABLED_KEY = 'catalog.pdp_compare_enabled';

/** Cùng dạng với `CompareItem` ở `packages/app-core/src/api/product-compare.ts` (API không phụ thuộc app-core). */
export interface CompareItem {
  productId: string;
  slug: string;
  name: string;
  brand: string;
  thumbnail: string | null;
  price: number;
  variationName: string;
  size: string | null;
  unitPrice: UnitPrice | null;
  keyIngredients: string[];
  /** Số sự thật xanh đã duyệt (hàng "Điểm cộng xanh"); chỉ có khi cờ `eco.product_badges_enabled` bật. */
  ecoFactCount?: number;
}

export interface ProductCompare {
  current: CompareItem;
  others: CompareItem[];
}

const COMPARE_LIMIT = 2;
const KEY_INGREDIENTS = 2;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX_KEYS = 500;

const VARIATION_SELECT = { id: true, sku: true, name: true, retailPrice: true, salePrice: true, stock: true } satisfies Prisma.VariationSelect;

const ITEM_SELECT = {
  id: true,
  slug: true,
  name: true,
  brand: true,
  thumbnail: true,
  isCombo: true,
  ingredients: true,
  basePrice: true,
  salePrice: true,
} satisfies Prisma.ProductSelect;

type Variation = { id: string; sku: string; name: string; retailPrice: number; salePrice: number | null; stock: number };
type Row = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  thumbnail: string | null;
  isCombo: boolean;
  ingredients: Prisma.JsonValue;
  basePrice: number;
  salePrice: number | null;
};
type Picked = { row: Row; variation: Variation | null; price: number };

const priceOf = (v: { retailPrice: number; salePrice: number | null }) => v.salePrice ?? v.retailPrice;

/** Phân loại dùng để so: phân loại còn hàng có giá đang bán thấp nhất (như giá thẻ), bỏ giá ≤ 0; hết hàng cả thì phân loại rẻ nhất. */
function compareVariation(variations: readonly Variation[]): Variation | null {
  const priced = sortVariationsByPrice(variations.filter((v) => priceOf(v) > 0));
  return priced.find((v) => v.stock > 0) ?? priced[0] ?? null;
}

/**
 * Bảng "So với món tương tự" trên trang sản phẩm (`GET /products/:slug/compare`). Chỉ đọc dữ liệu công khai của sản phẩm, không theo
 * người gọi, nên đệm chung theo slug được.
 */
@Injectable()
export class ProductCompareService {
  // Đệm trong tiến trình như `boughtTogetherCache` của CatalogService: mỗi bản API có đệm riêng, lệch tối đa CACHE_TTL_MS. Chỉ slug của
  // sản phẩm công khai có thật mới vào đệm (slug lạ ném 404 trước khi ghi), và có trần số khoá.
  private readonly cache = new Map<string, { value: ProductCompare; variations: Map<string, string | null>; expiresAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    @Optional() private readonly eco?: EcoFactsReader,
  ) {}

  async compare(slug: string): Promise<ProductCompare> {
    // Kiểm cờ trước đệm: tắt cờ thì 404 ngay cả với slug đã nằm trong đệm.
    if ((await this.config.get<unknown>(PDP_COMPARE_ENABLED_KEY, false)) !== true) throw new NotFoundException('Không tìm thấy.');
    // Khoá theo kênh: bảng của Mini App đang ẩn nhóm hàng hạn chế không chứa món của nhóm đó.
    const key = `${channelCacheKey()}:${slug}`;
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > Date.now()) return this.withEco(hit.value, hit.variations);
    const { value, variations } = await this.build(slug);
    this.cache.delete(key);
    if (this.cache.size >= CACHE_MAX_KEYS) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(key, { value, variations, expiresAt: Date.now() + CACHE_TTL_MS });
    return this.withEco(value, variations);
  }

  /** Số sự thật xanh đọc tươi sau đệm, nên tắt cờ hay duyệt thêm một dòng có hiệu lực ngay, không chờ đệm hết hạn. Cờ tắt: trả nguyên bảng. */
  private async withEco(value: ProductCompare, variations: Map<string, string | null>): Promise<ProductCompare> {
    if (!this.eco) return value;
    const items = [value.current, ...value.others];
    const counts = await this.eco.factCounts(items.map((i) => ({ productId: i.productId, variationId: variations.get(i.productId) ?? null })));
    if (!counts) return value;
    const add = (i: CompareItem): CompareItem => ({ ...i, ecoFactCount: counts.get(i.productId) ?? 0 });
    return { current: add(value.current), others: value.others.map(add) };
  }

  private async build(slug: string): Promise<{ value: ProductCompare; variations: Map<string, string | null> }> {
    const product = await this.prisma.product.findUnique({
      where: { slug },
      select: {
        ...ITEM_SELECT,
        ...RESTRICTION_FACTS_SELECT,
        mssEnrichment: channelMssFactsSelect(),
        isActive: true,
        approvalStatus: true,
        forSegment: true,
        storefront: { select: { id: true, slug: true } },
        variations: { where: PUBLIC_VARIATION_WHERE, orderBy: VARIATION_ORDER_BY, select: VARIATION_SELECT },
      },
    });
    if (!product || !isPublicProduct(product) || !isChannelVisible(product)) throw new NotFoundException('Không tìm thấy sản phẩm.');
    // Bảng so sánh là cache chung, không biết người xem: hàng khu Thực phẩm/Hoa đang đóng công khai coi như không tồn tại (như GET /products/:slug với khách).
    if (closedZoneOf(await closedZones(this.config), product.storefront) !== null) throw new NotFoundException('Không tìm thấy sản phẩm.');

    const variation = compareVariation(product.variations);
    const current: Picked = { row: product, variation, price: variation ? priceOf(variation) : (product.salePrice ?? product.basePrice) };
    const others = await this.similar(product);

    const covers = await withCoverImages(this.prisma, [current, ...others].map((p) => ({ id: p.row.id, thumbnail: p.row.thumbnail })));
    const coverOf = new Map(covers.map((c) => [c.id, c.images]));
    const reference = this.measure(current);
    const item = (p: Picked): CompareItem => {
      const measure = this.measure(p);
      return {
        productId: p.row.id,
        slug: p.row.slug,
        name: p.row.name,
        brand: canonicalCatalogBrand(p.row.brand),
        thumbnail: publicProductThumb({ id: p.row.id, thumbnail: p.row.thumbnail, images: coverOf.get(p.row.id) }),
        price: p.price,
        variationName: p.variation?.name ?? '',
        size: measure ? formatSize(measure) : null,
        unitPrice: unitPriceOf(p.price, measure, reference),
        keyIngredients: ingredientNames(p.row.ingredients).slice(0, KEY_INGREDIENTS),
      };
    };
    const variations = new Map([current, ...others].map((p) => [p.row.id, p.variation?.id ?? null]));
    return { value: { current: item(current), others: others.map(item) }, variations };
  }

  /** Sản phẩm combo gồm nhiều món: giá chia theo dung tích một món không có nghĩa. */
  private measure(p: Picked): Measure | null {
    return p.row.isCombo ? null : measureOf(p.variation?.name ?? '', p.row.name);
  }

  /**
   * Món cùng phân khúc (giao nhau ở `forSegment`) và cùng nhóm tên, còn hàng, mua được: hàng gian hàng đối tác đang tạm nghỉ hay đã
   * đóng bị bỏ vì trang của nó tắt nút mua. Lọc nhóm tên ở TS trên các món cùng phân khúc (vài chục tới vài trăm dòng nhỏ).
   */
  private async similar(product: Row & { forSegment: string[] }): Promise<Picked[]> {
    const group = nameGroup(product.name, product.brand);
    if (group === '' || product.forSegment.length === 0) return [];
    const hideClosed = closedZonesExclusionWhere(await closedZones(this.config));
    const rows = await this.prisma.product.findMany({
      where: channelProductWhere({
        ...PUBLIC_PRODUCT_WHERE,
        id: { not: product.id },
        forSegment: { hasSome: product.forSegment },
        variations: { some: { isActive: true, stock: { gt: 0 } } },
        ...(hideClosed ? { AND: [hideClosed] } : {}),
      }),
      select: {
        ...ITEM_SELECT,
        soldApp: true,
        soldExternal: true,
        fulfilment: true,
        variations: { where: { ...PUBLIC_VARIATION_WHERE, stock: { gt: 0 } }, orderBy: VARIATION_ORDER_BY, select: VARIATION_SELECT },
        storefront: { select: { type: true, isPartner: true, ordersPausedAt: true, owner: { select: { role: true, isBlocked: true } } } },
      },
    });
    const picked: (Picked & { sold: number })[] = [];
    for (const r of rows) {
      if (nameGroup(r.name, r.brand) !== group) continue;
      if (r.fulfilment === 'MERCHANT' && r.storefront && isPartnerStore(r.storefront) && merchantStoreUnavailableReason(r.storefront)) continue;
      const variation = compareVariation(r.variations.filter((v) => v.stock > 0));
      if (!variation) continue;
      picked.push({ row: r, variation, price: priceOf(variation), sold: r.soldApp + r.soldExternal });
    }
    return picked
      .sort((a, b) => b.sold - a.sold || a.price - b.price || (a.row.slug < b.row.slug ? -1 : a.row.slug > b.row.slug ? 1 : 0))
      .slice(0, COMPARE_LIMIT);
  }
}
