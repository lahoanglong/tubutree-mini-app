import type { ProductCard } from '../api/catalog';
import { cardPricing, type FlashPriceItem } from '../flash-price';
import { isNewProduct } from '../product-badges';
import { ecoCardBadge } from '../eco/facts';
import { cardMetaCompact, cardMetaLine, cardMetaSpoken } from './card-meta';
import { vnd } from './money';
import { fillTileCopy, type TileCopyKey } from './tile-copy';
import { tileSize } from './tile-name';

export type CardVariant = 'grid' | 'rail-sm' | 'rail-md' | 'flash' | 'rank' | 'line';
export type CardBadgeKind =
  | 'flash'
  | 'discount'
  | 'combo'
  | 'preorder'
  | 'featured'
  | 'loved'
  | 'new'
  | 'eco'
  | 'freeship';
export interface CardBadge {
  kind: CardBadgeKind;
  text: string;
  /** Chữ cho trình đọc màn hình ("Giờ vàng giảm 25%"), vì "-25%" bị đọc thành "gạch ngang 25%". */
  spoken: string;
  /** Bản rút gọn ("-25%") cho thẻ quá hẹp để chứa `text`; thẻ chọn bản vừa chỗ theo bề rộng khung ảnh. Thiếu thì `text` đã ngắn nhất. */
  short?: string;
}

export interface ProductCardInput {
  /** Thẻ từ API; `fulfiller` và `isLoved` do P3a thêm vào dữ liệu. */
  product: ProductCard;
  flash?: FlashPriceItem | null;
  variant: CardVariant;
  now: number;
  rank?: number;
  inCombo?: boolean;
  /** Mặc định true; trang thương hiệu truyền false. */
  showBrand?: boolean;
  /** Ngưỡng miễn phí giao của khách; null hoặc thiếu = không gắn nhãn. */
  freeShipThreshold?: number | null;
  /** `catalog.launch_date` (YYYY-MM-DD giờ Việt Nam): hàng tạo trước ngày này không gắn "Mới", như `ProductTile` hiện nay. Thiếu → luật 30 ngày. */
  launchDate?: string | null;
}

export interface ProductCardView {
  id: string;
  slug: string;
  name: string;
  /** Chữ dòng thương hiệu; null khi biến thể không có khe, trang tắt (`showBrand=false`) hoặc tên đã chứa thương hiệu. */
  brandLine: string | null;
  /** Khe dòng thương hiệu có giữ chỗ không: true khi biến thể có khe và `showBrand !== false`, kể cả khi `brandLine` null vì tên đã chứa thương hiệu (thẻ cùng hàng giữ tên thẳng hàng, khung chờ khỏi lệch). Optional để fixture của gói khác vẫn biên dịch. */
  brandSlot?: boolean;
  /** Ảnh của thẻ; optional để fixture của gói khác (không có ảnh) vẫn biên dịch. */
  thumbnail?: string | null;
  price: number;
  compareAt: number | null;
  discountPct: number;
  isFlash: boolean;
  isDeal: boolean;
  /** Khe A trên ảnh: Giờ vàng -x% hoặc -x%, tối đa một. */
  imageBadge: CardBadge | null;
  /** Một nhãn đứng đầu dòng tên: combo > Đặt trước > Tubu chọn > Được yêu thích > Mới > nhãn xanh có nguồn > Miễn phí giao hàng. */
  label: CardBadge | null;
  /** Chú thích trên ảnh khi ảnh đầu là ảnh sản phẩm tương đương: "Hình minh hoạ" ở thẻ lưới và kệ vừa, "Minh hoạ" ở thẻ hẹp. Optional để fixture của gói khác vẫn biên dịch. */
  imageCaption?: string | null;
  meta: string | null;
  /** Bản gọn của `meta` (chỉ "Đã bán 8,2k+") cho thẻ quá hẹp; thẻ chọn bản vừa chỗ theo bề rộng ô meta. Optional để fixture của gói khác vẫn biên dịch. */
  metaCompact?: string | null;
  /** Dung tích trong tên (`tileSize`), thẻ hiện lại khi tên bị cắt; null ở thẻ dòng (tên chiếm cả bề ngang). Optional để fixture của gói khác vẫn biên dịch. */
  size?: string | null;
  stock: 'in' | 'out';
  stockText: string | null;
  rank: number | null;
  /** `meta` là bản đọc của dòng ★ / đã bán ("4,8 sao, đã bán hơn 1.200"); optional để fixture của gói khác vẫn biên dịch. */
  spoken: { price: string; stock: string | null; badges: string | null; meta?: string | null };
}

// Khe nhãn theo biến thể (design-system B2–B3): thẻ hẹp không đủ chỗ cho nhãn, thẻ Giờ vàng chỉ mang nhãn Giờ vàng,
// thẻ hạng để tile vẽ ruy-băng hạng nên không thêm nhãn đầu tên, dòng 56px không có nhãn.
/** Thẻ đủ chỗ cho chú thích ảnh đầy đủ; thẻ hẹp, thẻ hạng và dòng 56px mang bản ngắn: ảnh tương đương không bao giờ hiện mà thiếu nhãn. */
const CAPTION_VARIANTS: ReadonlySet<CardVariant> = new Set(['grid', 'rail-md']);

const SLOTS: Record<
  CardVariant,
  { image: 'any' | 'flash' | false; label: boolean; brand: boolean }
> = {
  grid: { image: 'any', label: true, brand: true },
  'rail-md': { image: 'any', label: true, brand: true },
  'rail-sm': { image: false, label: false, brand: false },
  flash: { image: 'flash', label: false, brand: false },
  rank: { image: 'any', label: false, brand: false },
  line: { image: false, label: false, brand: false },
};

const plain = (kind: CardBadgeKind, key: TileCopyKey): CardBadge => {
  const text = fillTileCopy(key);
  return { kind, text, spoken: text };
};

const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();

/** Tên đã in thương hiệu như một từ riêng ("Nước rửa chén Fuwa3e" với "Fuwa3e") thì dòng thương hiệu chỉ lặp lại; "Tubutree" không tính là chứa "Tubu". */
function carriesBrand(name: string, brand: string): boolean {
  // Xem trước gian hàng CTV và API cũ có thể thiếu trường: kiểu khai là string nhưng giá trị không được tin.
  if (typeof name !== 'string' || typeof brand !== 'string') return false;
  const b = fold(brand);
  if (b === '') return false;
  const escaped = b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(fold(name));
}

function imageBadgeOf(variant: CardVariant, isFlash: boolean, pct: number): CardBadge | null {
  const slot = SLOTS[variant].image;
  if (slot === false || pct <= 0) return null;
  if (isFlash) {
    // Thẻ Giờ vàng 128px nằm trong khối đã có tiêu đề "Giờ vàng", nên chỉ "-x%" kèm biểu tượng.
    const spoken = fillTileCopy('badge.flashSpoken', { pct });
    const short = fillTileCopy('badge.discount', { pct });
    return variant === 'flash' ? { kind: 'flash', text: short, spoken } : { kind: 'flash', text: fillTileCopy('flash.badge', { pct }), short, spoken };
  }
  if (slot === 'flash') return null;
  return { kind: 'discount', text: fillTileCopy('badge.discount', { pct }), spoken: fillTileCopy('badge.discountSpoken', { pct }) };
}

function labelOf(input: ProductCardInput, price: number): CardBadge | null {
  if (!SLOTS[input.variant].label) return null;
  const p = input.product;
  if (input.inCombo) return plain('combo', 'combo.tileTag');
  // Đặt trước đổi kỳ vọng giao hàng của khách nên đứng trước mọi nhãn bán hàng.
  if (p.preorder === true) return plain('preorder', 'badge.preorder');
  if (p.isFeatured) return plain('featured', 'badge.featured');
  if (p.isLoved) return plain('loved', 'badge.loved');
  if (isNewProduct(p.createdAt, input.now, input.launchDate)) return plain('new', 'badge.new');
  // `ecoFacts` chỉ có khi cờ `eco.product_badges_enabled` bật và món có sự thật đã duyệt; thiếu thì khe nhãn như trước.
  const eco = ecoCardBadge((p as { ecoFacts?: unknown }).ecoFacts);
  if (eco) return { kind: 'eco', ...eco };
  // Chỉ nói "Miễn phí giao hàng" khi biết chắc riêng món này được miễn: Tubu giao và giá đạt ngưỡng. Chưa biết thì im, không đoán.
  if (p.fulfiller?.kind === 'TUBU' && input.freeShipThreshold != null && price >= input.freeShipThreshold) return plain('freeship', 'badge.freeship');
  return null;
}

/**
 * Một nơi quyết định giá, nhãn, dòng meta và chữ đọc của thẻ sản phẩm; Mini App và web chỉ vẽ `ProductCardView`.
 * Giá đi qua `cardPricing` (cùng luật với trang chi tiết và giỏ): Giờ vàng chỉ thắng khi còn hạn theo `now` và rẻ hơn giá bán.
 * Hết hàng ẩn mọi nhãn (giữ hạng và giá).
 */
export function productCardView(input: ProductCardInput): ProductCardView {
  const { product: p, variant } = input;
  const pricing = cardPricing(p, input.flash ? [input.flash] : [], input.now);
  const inStock = p.inStock !== false;
  const imageBadge = inStock ? imageBadgeOf(variant, pricing.isFlash, pricing.salePct) : null;
  const label = inStock ? labelOf(input, pricing.price) : null;
  const stockText = inStock ? null : fillTileCopy('stock.out');
  const brandSlot = SLOTS[variant].brand && input.showBrand !== false;
  const priceNow = fillTileCopy(pricing.isFlash ? 'price.flashSpoken' : 'price.spoken', { price: vnd(pricing.price) });
  const badges = [imageBadge, label].filter((b): b is CardBadge => b !== null).map((b) => b.spoken);

  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    brandLine: brandSlot && !carriesBrand(p.name, p.brand) ? p.brand : null,
    brandSlot,
    thumbnail: p.thumbnail ?? null,
    price: pricing.price,
    compareAt: pricing.compareAt,
    discountPct: pricing.salePct,
    isFlash: pricing.isFlash,
    isDeal: pricing.isFlash || pricing.salePct > 0,
    imageBadge,
    label,
    imageCaption:
      p.illustrative === true
        ? fillTileCopy(CAPTION_VARIANTS.has(variant) ? 'image.illustrative' : 'image.illustrativeShort')
        : null,
    meta: cardMetaLine(p),
    metaCompact: cardMetaCompact(p),
    size: variant === 'line' || typeof p.name !== 'string' ? null : tileSize(p.name),
    stock: inStock ? 'in' : 'out',
    stockText,
    rank: input.rank ?? null,
    spoken: {
      price: pricing.compareAt ? priceNow + fillTileCopy('price.compareSpoken', { price: vnd(pricing.compareAt) }) : priceNow,
      stock: stockText,
      badges: badges.length > 0 ? badges.join(', ') : null,
      meta: cardMetaSpoken(p),
    },
  };
}

/**
 * Suất Giờ vàng thắng trên thẻ của sản phẩm (cùng luật với `cardPricing`), hoặc null. `productCardView` nhận MỘT suất, mà sản phẩm nhiều
 * phân loại có nhiều suất: nơi gọi chọn bằng hàm này để giá thẻ, nhãn và phân loại mở ở trang chi tiết luôn là một.
 */
export function pickCardFlash(
  product: { slug: string; basePrice: number; salePrice?: number | null; repVariationId?: string; pinnedVariationId?: string },
  allFlash: readonly FlashPriceItem[],
  now: number,
): FlashPriceItem | null {
  const { isFlash, flashVariationId } = cardPricing(product, allFlash, now);
  if (!isFlash) return null;
  return allFlash.find((f) => f.productSlug === product.slug && f.variationId === flashVariationId) ?? null;
}
