import { chodeliFeedSchema, chodeliItemSchema, CHODELI_ID } from './chodeli-feed.schema';

/**
 * Pure planner: Chodeli storefront-menu feed + the partner storefront's current products -> what to create, update,
 * deactivate and reject. No database, no network, no clock, no input mutation. Nothing here deletes.
 */

export const CHODELI_SKU_PREFIX = 'CDL-';
/** Tubu hides prices up to 1,000 VND and caps a merchant price at 100,000,000 (merchant.controller.ts:38,43). */
export const CHODELI_MIN_VND = 1001;
export const CHODELI_MAX_VND = 100_000_000;
const DEFAULT_MAX_PRICE_RATIO = 5;
const DEFAULT_DEACTIVATE_FLOOR = 3;
const DEFAULT_DEACTIVATE_RATIO = 0.3;
/** A price that moves by more than this fraction of the old one is held for a person to look at, not written. */
const DEFAULT_PRICE_HOLD_PCT = 0.3;
/** Mua hộ (buy-on-behalf) items are never mixed with produce: a feed id starting with MH is left out of the sync entirely. */
export const CHODELI_MUA_HO_ID = /^MH/i;
export const isMuaHoSku = (sku: string): boolean => CHODELI_MUA_HO_ID.test(sku.slice(CHODELI_SKU_PREFIX.length));

export type ToVndResult =
  | { ok: true; vnd: number }
  | { ok: false; reason: 'NOT_A_NUMBER' | 'NOT_FINITE' | 'NOT_INTEGER' | 'NOT_POSITIVE' | 'BELOW_MIN' | 'TOO_LARGE' };

/** A price is a whole number of dong inside Tubu's sellable range. Never rounded: 12499.5 is a data problem, not 12500. */
export function toVnd(value: unknown): ToVndResult {
  if (typeof value !== 'number') return { ok: false, reason: 'NOT_A_NUMBER' };
  if (!Number.isFinite(value)) return { ok: false, reason: 'NOT_FINITE' };
  if (!Number.isInteger(value)) return { ok: false, reason: 'NOT_INTEGER' };
  if (value <= 0) return { ok: false, reason: 'NOT_POSITIVE' };
  if (value < CHODELI_MIN_VND) return { ok: false, reason: 'BELOW_MIN' };
  if (value > CHODELI_MAX_VND) return { ok: false, reason: 'TOO_LARGE' };
  return { ok: true, vnd: value };
}

export interface ChodeliExistingVariation {
  id: string;
  sku: string;
  name: string;
  retailPrice: number;
  salePrice: number | null;
  isActive: boolean;
}

export interface ChodeliExistingProduct {
  id: string;
  storefrontId: string | null;
  fulfilment: 'TUBU' | 'MERCHANT';
  approvalStatus: 'APPROVED' | 'PENDING_REVIEW' | 'REJECTED';
  isActive: boolean;
  name: string;
  basePrice: number;
  salePrice: number | null;
  images?: string[];
  /** Ảnh feed của lần đồng bộ trước (`Variation.attributes.chodeliImage`); undefined = món cũ chưa ghi nhận. Để biết ảnh trên Tubu do feed hay do người sửa. */
  feedImage?: string | null;
  /** Set by a plan's deactivate step and stored by the applier (e.g. in Variation.attributes); only then may a later plan switch it back on. */
  chodeliHold: 'MISSING_FROM_FEED' | null;
  variations: ChodeliExistingVariation[];
}

/**
 * What the applier must add to make a real Product + Variation (the planner does not know these):
 * storefrontId, slug (unique), brand (required), Variation.attributes (Json, required), stock (0 reads as sold out in the cart,
 * so a stock policy is needed), categoryIds (Tubu uses ids, `category` here is Chodeli's free text), Product.description (Text).
 */
export type ChodeliPriceSource = 'B2C' | 'PRICE';

export interface ChodeliCreate {
  externalId: string;
  storefrontId: string;
  sku: string;
  productName: string;
  variationName: string;
  /** Write to BOTH Product.basePrice and Variation.retailPrice. */
  price: number;
  /** Giá lấy từ `priceB2c` (khách lẻ) hay `price` của feed. */
  priceSource: ChodeliPriceSource;
  category: string;
  unit: string;
  description: string;
  images: string[];
  fulfilment: 'MERCHANT';
  approvalStatus: 'PENDING_REVIEW';
}

export interface ChodeliUpdate {
  productId: string;
  variationId: string;
  sku: string;
  /** Giá đang bán trước lượt này và nguồn giá mới: để ghi nhật ký đổi giá. Chỉ có khi `changes.price` có. */
  priceLog?: { from: number; to: number; source: ChodeliPriceSource };
  changes: {
    name?: string;
    /** Write to BOTH Product.basePrice and Variation.retailPrice. */
    price?: number;
    variationName?: string;
    /** Ảnh của feed (https) khác ảnh đang có: thay bằng đúng URL đó. Feed không có ảnh thì không đụng ảnh cũ. */
    images?: string[];
    /** Ghi nhận ảnh feed lần này (chỉ ghi biến thể, không đụng ảnh sản phẩm khi `images` vắng). */
    feedImage?: string;
    /** Clear Product.salePrice and Variation.salePrice: Tubu charges salePrice ?? retailPrice, so a stale one overrides the Chodeli price. */
    clearSalePrice?: true;
    /** Product and variation back on, and the hold cleared: the sync itself had switched them off. */
    reactivate?: true;
  };
}

export interface ChodeliDeactivate {
  productId: string;
  sku: string;
  /** MISSING_FROM_FEED: món biến mất khỏi feed. PRICE_JUMP_HELD: giá ERP TĂNG quá ngưỡng nên không ghi, và món tắt thay vì bán giá cũ. PRICE_B2C_MISSING: feed có giá lẻ nhưng dòng này thiếu, không rơi về giá sỉ. */
  reason: 'MISSING_FROM_FEED' | 'PRICE_JUMP_HELD' | 'PRICE_B2C_MISSING';
  /** Store this on the product so a later plan may switch it back on. */
  hold: 'MISSING_FROM_FEED';
}

export type ChodeliRejectReason =
  | 'INVALID_ITEM'
  | 'DUPLICATE_ID'
  | 'SKU_OWNED_BY_OTHER'
  | 'NOT_PLAIN_PRODUCT'
  | 'NOT_MERCHANT_PRODUCT'
  | 'PRICE_NOT_A_NUMBER'
  | 'PRICE_NOT_FINITE'
  | 'PRICE_NOT_INTEGER'
  | 'PRICE_NOT_POSITIVE'
  | 'PRICE_BELOW_MIN'
  | 'PRICE_TOO_LARGE'
  | 'PRICE_JUMP'
  | 'PRICE_JUMP_HELD'
  | 'PRICE_B2C_MISSING'
  | 'UNIT_CHANGE_HELD';

export interface ChodeliReject {
  externalId: string | null;
  reason: ChodeliRejectReason;
  /** Field names or SKU only, never values of customer data. */
  detail?: string;
}

export type ChodeliHaltReason = 'EMPTY_FEED' | 'UNIDENTIFIED_ROWS' | 'TOO_MANY_DEACTIVATIONS';

export interface ChodeliPlan {
  create: ChodeliCreate[];
  update: ChodeliUpdate[];
  deactivate: ChodeliDeactivate[];
  reject: ChodeliReject[];
  /** Approved products whose feed name differs: the name is NOT overwritten (a merchant-reviewed name), reported so a person can decide. */
  nameChangePending: { productId: string; sku: string }[];
  /** Món của feed không có ảnh https dùng được: tạo vẫn chạy (không ảnh), món cũ giữ ảnh cũ. Để người xem. */
  missingImage: { externalId: string; sku: string }[];
  /** Feed rows left out on purpose (Mua hộ, ids starting with MH): never created, updated or switched off. */
  excluded: { externalId: string; sku: string; reason: 'MUA_HO' | 'CATALOG_TYPE' }[];
  /** Products that are off and still in the feed, with no sync hold on them: someone turned them off, so they stay off. */
  heldInactive: { productId: string; sku: string }[];
  /** Món đang bán mà giá/giá lẻ của feed bị giữ (PRICE_JUMP_HELD, PRICE_B2C_MISSING): ứng viên bị tắt. Có cả khi lượt dừng và chưa tắt món nào, để runner báo admin. */
  heldOff: { sku: string; reason: 'PRICE_JUMP_HELD' | 'PRICE_B2C_MISSING' }[];
  /** Set when deactivation was withheld as a whole; create/update/reject still run. */
  haltedReason: ChodeliHaltReason | null;
}

export interface ChodeliPlanOptions {
  storefrontId: string;
  /** The branch the caller asked for: a feed for another branch throws. */
  branchCode: string;
  /** Every Variation.sku that starts with CDL- in the whole database (sku is globally unique): `existing` may hold only this storefront. */
  takenSkus: ReadonlySet<string>;
  /** More deactivations than max(floor, ratio * active owned products) in one run are withheld together. */
  deactivateFloor?: number;
  deactivateRatio?: number;
  /** A new price above old*ratio or below old/ratio is rejected as a probable unit flip. */
  maxPriceRatio?: number;
  /** A price change above this fraction of the old price (default 0.3, either direction) holds the SKU: nothing is written for it. */
  priceHoldPct?: number;
}

const skuOf = (id: string) => `${CHODELI_SKU_PREFIX}${id}`;
const variationNameOf = (unit: string) => `1 ${unit}`;
const isCdl = (sku: string) => sku.startsWith(CHODELI_SKU_PREFIX);

export function planChodeliSync(feedInput: unknown, existing: readonly ChodeliExistingProduct[], opts: ChodeliPlanOptions): ChodeliPlan {
  const feed = chodeliFeedSchema.parse(feedInput);
  if (!opts.storefrontId) throw new Error('storefrontId is required');
  if (feed.branch.code !== opts.branchCode) throw new Error(`feed is for branch ${feed.branch.code}, expected ${opts.branchCode}`);
  const maxRatio = opts.maxPriceRatio ?? DEFAULT_MAX_PRICE_RATIO;

  // A product is planned only when it is this storefront's, MERCHANT, and exactly one variation that is CDL-.
  // Anything else that carries a CDL- sku is "not plain": a feed id landing on it is rejected, never written.
  const owned = new Map<string, { product: ChodeliExistingProduct; variation: ChodeliExistingVariation }>();
  const unusable = new Map<string, ChodeliRejectReason>();
  const skuHolder = new Set<string>(opts.takenSkus);
  for (const p of existing) {
    for (const v of p.variations) skuHolder.add(v.sku);
    const cdl = p.variations.filter((v) => isCdl(v.sku));
    if (cdl.length === 0 || p.storefrontId !== opts.storefrontId) continue;
    const only = cdl[0];
    if (cdl.every((v) => isMuaHoSku(v.sku))) continue; // an existing Mua hộ row is not ours to touch or switch off
    if (p.variations.length === 1 && only && p.fulfilment === 'MERCHANT') owned.set(only.sku, { product: p, variation: only });
    else for (const v of cdl) unusable.set(v.sku, p.fulfilment === 'MERCHANT' ? 'NOT_PLAIN_PRODUCT' : 'NOT_MERCHANT_PRODUCT');
  }

  const idOf = (raw: unknown): string | null => {
    const id = (raw as { id?: unknown } | null)?.id;
    return typeof id === 'string' && CHODELI_ID.test(id) ? id : null;
  };
  const seen = new Map<string, number>();
  let unidentified = 0;
  for (const raw of feed.items) {
    const id = idOf(raw);
    if (id) seen.set(id, (seen.get(id) ?? 0) + 1);
    else unidentified += 1;
  }

  // Feed có nói tới `priceB2c` (số hoặc null) ở bất kỳ dòng nào thì feed biết giá lẻ: dòng thiếu giá lẻ không được rơi về giá sỉ `price`.
  const feedHasB2c = feed.items.some((raw) => (raw as { priceB2c?: unknown } | null)?.priceB2c !== undefined);
  const b2cMissing: ChodeliDeactivate[] = [];
  const priceHeld: ChodeliDeactivate[] = [];
  const plan: ChodeliPlan = { create: [], update: [], deactivate: [], reject: [], nameChangePending: [], missingImage: [], excluded: [], heldInactive: [], heldOff: [], haltedReason: null };
  const present = new Set<string>(); // SKUs still in the feed, valid or not: a bad row never deactivates its product

  for (const raw of feed.items) {
    const id = idOf(raw);
    if (id) present.add(skuOf(id));
    if (id && CHODELI_MUA_HO_ID.test(id)) {
      plan.excluded.push({ externalId: id, sku: skuOf(id), reason: 'MUA_HO' });
      continue;
    }
    // Chodeli marks Mua hộ by catalogType (its product ids are cuids, not MH-prefixed). Once the feed carries it, anything that is not STANDARD is left out.
    const catalogType = (raw as { catalogType?: unknown } | null)?.catalogType;
    if (id && catalogType !== undefined && catalogType !== 'STANDARD') {
      plan.excluded.push({ externalId: id, sku: skuOf(id), reason: 'CATALOG_TYPE' });
      continue;
    }
    const parsed = chodeliItemSchema.safeParse(raw);
    if (!id || !parsed.success) {
      const fields = parsed.success ? '' : [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(row)'))].join(',');
      plan.reject.push({ externalId: id, reason: 'INVALID_ITEM', ...(fields ? { detail: fields } : {}) });
      continue;
    }
    const item = parsed.data;
    const sku = skuOf(id);
    if ((seen.get(id) ?? 0) > 1) {
      plan.reject.push({ externalId: id, reason: 'DUPLICATE_ID' });
      continue;
    }
    const hasB2c = item.priceB2c !== undefined && item.priceB2c !== null;
    if (feedHasB2c && !hasB2c) {
      plan.reject.push({ externalId: id, reason: 'PRICE_B2C_MISSING', detail: sku });
      const m = owned.get(sku);
      // Món đang bán thì ẩn khỏi khu lẻ (giá cũ có thể đã sai); món đang tắt thì để yên.
      if (m && m.product.isActive && m.variation.isActive) b2cMissing.push({ productId: m.product.id, sku, reason: 'PRICE_B2C_MISSING', hold: 'MISSING_FROM_FEED' });
      continue;
    }
    // Có `priceB2c` thì đó là giá khách lẻ của Tubu; có nhưng hỏng thì từ chối dòng (không lặng lẽ rơi về giá sỉ).
    const priceSource: ChodeliPriceSource = item.priceB2c !== undefined && item.priceB2c !== null ? 'B2C' : 'PRICE';
    const price = toVnd(priceSource === 'B2C' ? item.priceB2c : item.price);
    if (!price.ok) {
      plan.reject.push({ externalId: id, reason: `PRICE_${price.reason}` as ChodeliRejectReason });
      continue;
    }
    const blocked = unusable.get(sku);
    if (blocked) {
      plan.reject.push({ externalId: id, reason: blocked, detail: sku });
      continue;
    }
    const mine = owned.get(sku);
    if (!mine && skuHolder.has(sku)) {
      plan.reject.push({ externalId: id, reason: 'SKU_OWNED_BY_OTHER', detail: sku });
      continue;
    }
    const varName = variationNameOf(item.unit);
    const image = item.imageUrl?.startsWith('https://') ? item.imageUrl : null;
    if (!image) plan.missingImage.push({ externalId: id, sku });
    if (!mine) {
      plan.create.push({
        externalId: id,
        storefrontId: opts.storefrontId,
        sku,
        productName: item.name,
        variationName: varName,
        price: price.vnd,
        priceSource,
        category: item.category,
        unit: item.unit,
        description: (item.publicSummary ?? '').slice(0, 5000),
        images: image ? [image] : [],
        fulfilment: 'MERCHANT',
        approvalStatus: 'PENDING_REVIEW',
      });
      continue;
    }
    const { product, variation } = mine;
    const off = !product.isActive || !variation.isActive;
    if (off && product.chodeliHold !== 'MISSING_FROM_FEED') {
      plan.heldInactive.push({ productId: product.id, sku });
      continue;
    }
    // What the buyer pays today: a sale price (on the variation or the product) beats retail, and this update clears it.
    const old = variation.salePrice ?? product.salePrice ?? variation.retailPrice;
    // Giá TĂNG mà bị giữ: giá cũ vẫn bán thì lỗ mỗi đơn, nên món tắt (có dấu giữ, giá về trong ngưỡng thì tự bật lại) và runner báo admin.
    // Cùng trần với mọi cách tắt khác (cuối hàm): feed lệch cả loạt không được tắt cả thực đơn.
    const stopIfRaised = () => {
      if (price.vnd > old && old > 0 && product.isActive && variation.isActive) {
        priceHeld.push({ productId: product.id, sku, reason: 'PRICE_JUMP_HELD', hold: 'MISSING_FROM_FEED' });
      }
    };
    // Giá lệch quá tỉ lệ trần (mặc định 5×) là nghi lỗi feed (đổi đơn vị): chỉ từ chối, giữ giá cũ và món vẫn bán.
    if (old > 0 && (price.vnd > old * maxRatio || price.vnd * maxRatio < old)) {
      plan.reject.push({ externalId: id, reason: 'PRICE_JUMP', detail: sku });
      continue;
    }
    const holdPct = opts.priceHoldPct ?? DEFAULT_PRICE_HOLD_PCT;
    // An old price of 0 (a hand-edited row) cannot be judged: hold it like a jump.
    if (old <= 0 || Math.abs(price.vnd - old) > old * holdPct) {
      plan.reject.push({ externalId: id, reason: 'PRICE_JUMP_HELD', detail: `${sku} ${old}->${price.vnd}` });
      stopIfRaised();
      continue;
    }
    // An approved product is public: a new unit with the old name and a price for the other unit would mislead buyers, so the whole SKU waits.
    if (product.approvalStatus === 'APPROVED' && variation.name !== varName) {
      plan.reject.push({ externalId: id, reason: 'UNIT_CHANGE_HELD', detail: sku });
      continue;
    }
    const changes: ChodeliUpdate['changes'] = {};
    if (product.name !== item.name) {
      if (product.approvalStatus === 'APPROVED') plan.nameChangePending.push({ productId: product.id, sku });
      else changes.name = item.name;
    }
    const priceChanged = product.basePrice !== price.vnd || variation.retailPrice !== price.vnd;
    if (priceChanged) changes.price = price.vnd;
    if (image) {
      // Ảnh của món đã duyệt chỉ đổi khi ẢNH FEED đổi so với lần trước: ảnh người thêm/thay trên Tubu không bị feed (vẫn là ảnh cũ) ghi đè mỗi tối.
      // Món cũ chưa ghi nhận ảnh feed: chỉ ghi nhận, không đụng ảnh.
      const approved = product.approvalStatus === 'APPROVED';
      if (!approved) {
        if ((product.images ?? []).join('\n') !== image) changes.images = [image];
      } else if (product.feedImage !== undefined && product.feedImage !== image) {
        changes.images = swapFeedImage(product.images ?? [], product.feedImage, image);
      }
      if (product.feedImage !== image) changes.feedImage = image;
    }
    if (variation.name !== varName) changes.variationName = varName;
    if (product.salePrice !== null || variation.salePrice !== null) changes.clearSalePrice = true;
    if (off) changes.reactivate = true;
    if (Object.keys(changes).length > 0) plan.update.push({ productId: product.id, variationId: variation.id, sku, changes, ...(priceChanged ? { priceLog: { from: old, to: price.vnd, source: priceSource } } : {}) });
  }

  const gone = [...owned.entries()].filter(([sku, o]) => !present.has(sku) && o.product.isActive);
  const activeOwned = [...owned.values()].filter((o) => o.product.isActive).length;
  const limit = Math.max(opts.deactivateFloor ?? DEFAULT_DEACTIVATE_FLOOR, Math.floor((opts.deactivateRatio ?? DEFAULT_DEACTIVATE_RATIO) * activeOwned));
  // Một trần chung cho mọi lý do tắt (mất khỏi feed, giá tăng bị giữ, thiếu giá lẻ): vượt thì dừng cả lượt, không tắt món nào.
  const candidates = gone.length + priceHeld.length + b2cMissing.length;
  if (gone.length > 0 && feed.items.length === 0) plan.haltedReason = 'EMPTY_FEED';
  else if (gone.length > 0 && unidentified > 0) plan.haltedReason = 'UNIDENTIFIED_ROWS';
  else if (candidates > limit) plan.haltedReason = 'TOO_MANY_DEACTIVATIONS';
  plan.heldOff = [...priceHeld, ...b2cMissing].map((d) => ({ sku: d.sku, reason: d.reason as 'PRICE_JUMP_HELD' | 'PRICE_B2C_MISSING' }));
  if (plan.haltedReason === null) {
    for (const [sku, o] of gone) plan.deactivate.push({ productId: o.product.id, sku, reason: 'MISSING_FROM_FEED', hold: 'MISSING_FROM_FEED' });
    plan.deactivate.push(...priceHeld, ...b2cMissing);
  }
  return plan;
}

/**
 * Ảnh feed đổi: chỉ thay đúng ảnh feed cũ tại chỗ, giữ mọi ảnh người thêm trên Tubu. Ảnh feed cũ không còn trong danh sách (người đã thay/gỡ)
 * thì thêm ảnh mới vào cuối, không đụng thứ tự người đã sắp. Không để trùng URL.
 */
export function swapFeedImage(current: readonly string[], oldFeed: string | null, next: string): string[] {
  const at = oldFeed === null ? -1 : current.indexOf(oldFeed);
  const merged = at >= 0 ? current.map((u, i) => (i === at ? next : u)) : [...current, next];
  return merged.filter((u, i) => merged.indexOf(u) === i);
}
