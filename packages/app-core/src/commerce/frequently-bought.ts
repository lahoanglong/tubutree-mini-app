import { FREESHIP_UPSELL_MAX_PRICE } from '@tubutree/shared-types';
import type { ProductCard, ProductFulfiller } from '../api/catalog';
import type { FlashPriceItem } from '../flash-price';
import { serverNow } from '../server-clock';
import { fillCopy } from '../shop-copy';
import { addOneCardPricing } from './add-one-pricing';
import type { GapCartLine } from './pdp-view';

/**
 * Khối "Mua kèm" một hàng ở trang chi tiết sản phẩm: tối đa `FBT_PARTNER_MAX` món nhỏ đi cùng kiện với món đang xem, mỗi món một nút "+" thêm ngay.
 * Mini App và web cùng gọi các hàm này: món được gợi ý, giá, tiêu đề và câu miễn phí giao không được lệch giữa hai nền tảng.
 */

export const FBT_PARTNER_MAX = 3;

/** Sàn trần giá món kèm (đồng): món đang xem rẻ thì món kèm vẫn được tới mức này. */
export const SMART_ADDON_CAP_FLOOR = 60_000;
/** Món kèm không đắt hơn tỉ lệ này của món đang xem: món nhỏ đi kèm, không phải món chính thứ hai. */
export const SMART_ADDON_CAP_RATIO = 0.6;

/**
 * Trần giá một món kèm theo giá món đang xem: 60% giá món, không dưới `SMART_ADDON_CAP_FLOOR`, không quá trần món nhỏ của Giỏ
 * (`FREESHIP_UPSELL_MAX_PRICE`), để món kèm ở trang chi tiết và ở Giỏ cùng một cỡ.
 */
export function smartAddonPriceCap(anchorPrice: number): number {
  const byAnchor = Number.isFinite(anchorPrice) ? Math.round(anchorPrice * SMART_ADDON_CAP_RATIO) : 0;
  return Math.min(FREESHIP_UPSELL_MAX_PRICE, Math.max(SMART_ADDON_CAP_FLOOR, byAnchor));
}

/**
 * Giá neo của món đang xem cho trần món kèm: giá bán cao nhất trong các phân loại (giá sale nếu có). Lấy theo cả sản phẩm, không theo phân loại khách
 * đang chọn, để bộ món kèm không đổi khi khách đổi phân loại. 0 khi không có phân loại (không trần).
 */
export function fbtAnchorPrice(
  variations: readonly { retailPrice: number; salePrice: number | null }[] | null | undefined,
): number {
  let max = 0;
  for (const v of variations ?? []) {
    const p = v.salePrice != null && v.salePrice > 0 ? v.salePrice : v.retailPrice;
    if (Number.isFinite(p) && p > max) max = p;
  }
  return max;
}

/**
 * Khoá kiện của một món: `TUBU` cho hàng Tubu Tree giao (Sống xanh), `M:<tên gian hàng>` cho gian hàng tự giao (Thực phẩm, Hoa). null khi gian hàng
 * đang nghỉ. Hai món cùng khoá đi chung một kiện và cộng chung một mốc miễn phí giao; khác khoá là thêm một kiện và một phí giao.
 */
export function addonKien(f: { kind?: string; name?: string } | null | undefined): string | null {
  const kind = f?.kind ?? 'TUBU';
  if (kind === 'TUBU') return 'TUBU';
  return kind === 'MERCHANT' && f?.name ? `M:${f.name}` : null;
}

export interface FbtLine {
  /** Khoá dòng: phân loại sẽ vào giỏ. */
  key: string;
  productId: string;
  slug: string;
  variationId: string;
  name: string;
  thumbnail: string | null;
  /** Giá khách trả cho một đơn vị (Giờ vàng thắng khi còn hạn và rẻ hơn). */
  price: number;
  compareAt: number | null;
  isCurrent: boolean;
  /** Bỏ trống = kho Tubu giao. Chỉ món Tubu giao cộng vào ngưỡng miễn phí giao của Tubu. */
  tubu?: boolean;
}

export interface FbtCurrent {
  productId: string;
  slug: string;
  name: string;
  thumbnail: string | null;
  /** Phân loại khách đang chọn ở trang; thiếu (chưa chọn được) thì không có bộ nào. */
  variationId: string | null;
  /** Giá khách trả của phân loại đang chọn (đúng số trang đang ghi). */
  price: number;
  compareAt: number | null;
  inStock: boolean;
  /** Bỏ trống = Tubu giao. */
  tubu?: boolean;
}

export interface FbtSummary {
  count: number;
  /** Tổng tiền các món đã chọn. */
  bundleTotal: number;
  /** Tổng giá gạch (giá thường khi không gạch) của các món đã chọn. */
  bundleOriginalTotal: number;
  /** Số tiền tiết kiệm so với giá gạch; không có khuyến mãi riêng của bộ nên chỉ là phần Giờ vàng và giá bán đã giảm. */
  bundleSavings: number;
}

export interface FbtBundle extends FbtSummary {
  /** Món đang xem đứng đầu, rồi các món kèm. Tổng ở đây tính khi chọn hết. */
  lines: FbtLine[];
}

export interface FbtPartnerParams {
  /** Sản phẩm đang xem: không tự gợi ý chính nó. */
  currentProductId: string;
  /** Ứng viên theo thứ tự ưu tiên (dải "Khách thường mua cùng" của API: hay mua cùng trước, rồi món bù cùng danh mục). */
  candidates: readonly ProductCard[] | null | undefined;
  flash?: readonly FlashPriceItem[];
  /** Sản phẩm đã có trong giỏ: không gợi ý lại. */
  cartProductIds?: ReadonlySet<string>;
  now?: number;
  limit?: number;
  /**
   * Nơi giao của món đang xem. Có khoá này thì chỉ giữ món cùng kiện (`addonKien`): món kèm của bó hoa là thiệp, bình của chính tiệm hoa đó; món kèm
   * của Thực phẩm là hàng cùng gian hàng; món Sống xanh đi với hàng Tubu Tree giao. Thêm món kèm không thêm kiện, không thêm phí giao.
   * Gian hàng đang nghỉ (`UNAVAILABLE`) thì không có món kèm. Bỏ trống: không lọc theo kiện.
   */
  currentFulfiller?: Pick<ProductFulfiller, 'kind' | 'name'> | null;
  /** Giá món đang xem: có (> 0) thì bỏ món đắt hơn `smartAddonPriceCap(anchorPrice)`. */
  anchorPrice?: number;
}

export interface FbtParams extends Omit<FbtPartnerParams, 'currentProductId'> {
  current: FbtCurrent;
}

/** Tổng của các dòng trong `picked` (`FbtLine.key`). */
export function frequentlyBoughtSummary(
  lines: readonly FbtLine[],
  picked: ReadonlySet<string>,
): FbtSummary {
  let count = 0;
  let bundleTotal = 0;
  let bundleOriginalTotal = 0;
  for (const l of lines) {
    if (!picked.has(l.key)) continue;
    count += 1;
    bundleTotal += l.price;
    bundleOriginalTotal += Math.max(l.price, l.compareAt ?? l.price);
  }
  return {
    count,
    bundleTotal,
    bundleOriginalTotal,
    bundleSavings: bundleOriginalTotal - bundleTotal,
  };
}

/**
 * Các món kèm: tối đa `limit` (mặc định 3, không quá `FBT_PARTNER_MAX`) món lấy theo thứ tự ứng viên. Loại món đang xem, món hết hàng, món không có phân loại để
 * thêm, món đã có trong giỏ, món lặp, món khác kiện (khi có `currentFulfiller`) và món quá trần giá (khi có `anchorPrice`). Phân loại thêm theo cùng luật nút
 * thêm nhanh của thẻ (ghim > suất Giờ vàng thắng > đại diện). Không phụ thuộc phân loại khách đang chọn ở trang, nên nơi gọi dùng danh sách này để các dải
 * bên dưới bỏ đúng những món đã nằm trong khối (`pdpShelves`).
 */
export function pickFbtPartners(params: FbtPartnerParams): FbtLine[] {
  const now = params.now ?? serverNow();
  const flash = params.flash ?? [];
  const limit = Math.max(0, Math.min(params.limit ?? FBT_PARTNER_MAX, FBT_PARTNER_MAX));
  const list = Array.isArray(params.candidates) ? params.candidates : [];
  const strict = params.currentFulfiller !== undefined;
  const kien = strict ? addonKien(params.currentFulfiller) : null;
  if (strict && kien === null) return [];
  const cap =
    typeof params.anchorPrice === 'number' && params.anchorPrice > 0
      ? smartAddonPriceCap(params.anchorPrice)
      : Infinity;
  const seen = new Set<string>([params.currentProductId]);
  const partners: FbtLine[] = [];
  for (const c of list) {
    if (partners.length >= limit) break;
    if (!c.inStock || seen.has(c.id) || params.cartProductIds?.has(c.id)) continue;
    if (strict && addonKien(c.fulfiller) !== kien) continue;
    const pricing = addOneCardPricing(c, flash, now);
    const variationId = pricing.variationId;
    if (!variationId || !(pricing.price > 0) || pricing.price > cap) continue;
    seen.add(c.id);
    partners.push({
      key: variationId,
      productId: c.id,
      slug: c.slug,
      variationId,
      name: c.name,
      thumbnail: c.thumbnail,
      price: pricing.price,
      compareAt: pricing.compareAt,
      isCurrent: false,
      tubu: (c.fulfiller?.kind ?? 'TUBU') === 'TUBU',
    });
  }
  return partners;
}

/**
 * Bộ gợi ý: món đang xem + các món kèm của `pickFbtPartners`. Trả null khi món đang xem hết hàng hoặc chưa có phân loại, hay không còn món kèm nào
 * (khối ẩn hẳn). `partners` có thì dùng thay vì chọn lại (nơi gọi đã chọn để chống trùng các dải khác).
 */
export function buildFrequentlyBoughtBundle(
  params: FbtParams & { partners?: readonly FbtLine[] },
): FbtBundle | null {
  const { current } = params;
  if (!current.inStock || !current.variationId || !(current.price > 0)) return null;
  const partners =
    params.partners ?? pickFbtPartners({ ...params, currentProductId: current.productId });
  if (partners.length === 0) return null;
  const lines: FbtLine[] = [
    {
      key: current.variationId,
      productId: current.productId,
      slug: current.slug,
      variationId: current.variationId,
      name: current.name,
      thumbnail: current.thumbnail,
      price: current.price,
      compareAt: current.compareAt,
      isCurrent: true,
      tubu: current.tubu ?? true,
    },
    ...partners,
  ];
  return { lines, ...frequentlyBoughtSummary(lines, new Set(lines.map((l) => l.key))) };
}

/** Các món kèm của bộ (bỏ món đang xem): đúng các ô của hàng "Mua kèm". */
export function smartAddonItems(bundle: FbtBundle | null | undefined): FbtLine[] {
  return bundle ? bundle.lines.filter((l) => !l.isCurrent) : [];
}

/** Tiêu đề hàng: "Mua kèm tiết kiệm" chỉ khi có món kèm đang giảm giá thật (giá gạch cao hơn giá khách trả); không thì "Thường mua kèm". */
export function smartAddonTitle(items: readonly FbtLine[]): string {
  const saving = items.some((l) => !l.isCurrent && l.compareAt !== null && l.compareAt > l.price);
  return fillCopy(saving ? 'fbt.title' : 'fbt.titlePlain');
}

/**
 * Câu miễn phí giao của hàng "Mua kèm": chỉ nói khi một món kèm cùng kiện (cộng món đang xem nếu nó chưa nằm trong giỏ) là chạm mốc miễn phí giao
 * của kiện đó. Kiện Tubu Tree dùng ngưỡng máy chủ tính cho khách (`threshold`); kiện gian hàng dùng `freeShipFrom` của gian hàng món đang xem.
 * null khi chưa biết giỏ hay ngưỡng, kiện đã miễn phí, món đang xem tự đủ mốc, hoặc không món kèm nào đủ bù: hàng không nói thừa.
 */
export function smartAddonFreeship(p: {
  lines: readonly FbtLine[];
  cartLines: readonly GapCartLine[] | null | undefined;
  /** Ngưỡng miễn phí giao của phần Tubu Tree giao, máy chủ tính cho khách. */
  threshold: number | null | undefined;
  /** Máy chủ báo giỏ hiện đã miễn phí giao. */
  serverFree?: boolean;
  /** Nơi giao của món đang xem; bỏ trống = Tubu Tree giao. */
  currentFulfiller?: Pick<ProductFulfiller, 'kind' | 'name' | 'freeShipFrom'> | null;
}): string | null {
  const { cartLines } = p;
  const current = p.lines.find((l) => l.isCurrent);
  if (!cartLines || !current) return null;
  const kien = addonKien(p.currentFulfiller);
  if (kien === null) return null;
  const tubu = kien === 'TUBU';
  const threshold = tubu ? p.threshold : p.currentFulfiller?.freeShipFrom;
  if (typeof threshold !== 'number' || !(threshold > 0)) return null;
  const group = cartLines.filter((l) => l.stock > 0 && addonKien(l.fulfiller) === kien);
  if (tubu && p.serverFree && group.length === cartLines.length) return null;
  const before = group.reduce((s, l) => s + l.total, 0);
  if (before >= threshold) return null;
  const inCart = cartLines.some((l) => l.variationId === current.variationId);
  const left = threshold - before - (inCart ? 0 : current.price);
  if (left <= 0) return null;
  return p.lines.some((l) => !l.isCurrent && l.price >= left) ? fillCopy('fbt.freeshipOne') : null;
}
