/**
 * Kế hoạch đồng bộ danh mục đối tác (Chợ Deli B2C, Hoa La Vie Est Belle) vào gian hàng Tubu. THUẦN: không DB, không mạng, không đồng hồ,
 * không sửa đầu vào. Chỉ đụng bốn thứ chủ giao (16/12 10:35): giá, tồn, món mới, ẩn món ngừng bán (và hiện lại món chính bộ này đã ẩn).
 * Tên, mô tả, ảnh của món đã có KHÔNG bị ghi đè: đó là nội dung người đã biên tập trên Tubu.
 *
 * Luật an toàn:
 * - Giá lệch quá 5 lần giá cũ là nghi đổi đơn vị: bỏ dòng giá, giữ giá cũ, báo. Đơn vị ERP đổi so với lần trước: không đụng giá/tồn, báo.
 * - Ẩn hàng loạt: nguồn trống, nguồn đọc không trọn, hoặc số món ẩn vượt ngưỡng (max 3 món, 30% món đang bán) thì KHÔNG ẩn món nào.
 *   Tạo hàng loạt (vượt max 20 món, 50% món đang quản) cũng dừng phần tạo. Người xem thử rồi bấm ghi thì được phép tới đúng số đã xem.
 * - Chỉ hiện lại món có dấu ẩn của chính bộ này mà chưa ai đụng từ lúc ẩn; món người tắt tay giữ tắt.
 * - Món bị từ chối duyệt trên Tubu: không đụng gì.
 */

export type PartnerSource = 'chodeli' | 'lveb';

export const PRICE_MIN_VND = 1001;
export const PRICE_MAX_VND = 100_000_000;
const MAX_PRICE_RATIO = 5;
const HIDE_FLOOR = 3;
const HIDE_RATIO = 0.3;
const CREATE_FLOOR = 20;
const CREATE_RATIO = 0.5;

export interface FeedItem {
  /** Mã ở nguồn: `Product.id` ERP, hoặc slug sản phẩm LVEB. */
  key: string;
  /** SKU Tubu: `CDL-<Product.id>` (hợp đồng v2.0 mục C1) hoặc `LVEB-<slug>`. */
  sku: string;
  name: string;
  /** Đơn vị bán ERP; null với nguồn không có đơn vị. */
  unit: string | null;
  price: number;
  inStock: boolean;
  images: string[];
  description: string;
  tags: string[];
  slugBase: string;
}

export type FeedRejectReason = 'INVALID_ITEM' | 'DUPLICATE_KEY' | 'PRICE_INVALID';

export interface PartnerFeed {
  items: FeedItem[];
  /** false khi nguồn đọc không trọn (trang lỗi, chạm trần): món vắng mặt KHÔNG được coi là ngừng bán. */
  complete: boolean;
  rejected: { key: string | null; reason: FeedRejectReason }[];
  /** SKU có ở nguồn nhưng dòng không dùng được (giá hỏng, trang chi tiết lỗi): không đụng, và KHÔNG ẩn. */
  unreadable: string[];
}

/** Dấu của bộ đồng bộ trong `Variation.attributes.partnerSync`. */
export interface SyncMark {
  source?: PartnerSource;
  key?: string;
  unit?: string;
  /** Chính bộ này đã ẩn món vì vắng ở nguồn. */
  hold?: 'MISSING';
  /** `Product.updatedAt` ngay lúc ẩn: món bị sửa sau đó (kể cả người bật/tắt) thì dấu hết hiệu lực. */
  holdStamp?: string;
}

export interface ExistingItem {
  productId: string;
  variationId: string;
  sku: string;
  approvalStatus: 'APPROVED' | 'PENDING_REVIEW' | 'REJECTED';
  productActive: boolean;
  variationActive: boolean;
  productUpdatedAt: string;
  retailPrice: number;
  variationSalePrice: number | null;
  productSalePrice: number | null;
  stock: number;
  mark: SyncMark | null;
  /** Sản phẩm có hơn một biến thể: bộ này không quản (món của nguồn luôn một biến thể). */
  multiVariation: boolean;
}

export interface RowOp {
  productId: string;
  variationId: string;
  sku: string;
  key: string | null;
  productUpdatedAt: string;
  /** Nhận SKU cũ `CDL-<8 ký tự cuối>` về đúng `CDL-<Product.id>`. */
  newSku?: string;
  price?: { from: number; to: number };
  clearSale?: true;
  stock?: { from: number; to: number };
  unit?: string;
  hide?: true;
  unhide?: true;
  /** Dấu ẩn đã hết hiệu lực (người đã bật lại hay sửa món): xoá để lần ẩn tay sau không bị bộ này bật lại. */
  clearHold?: true;
}

export interface CreateOp {
  item: FeedItem;
  stock: number;
}

export type PlanRejectReason = FeedRejectReason | 'PRICE_JUMP' | 'UNIT_CHANGED' | 'REJECTED_ON_TUBU' | 'SKU_TAKEN' | 'NO_IMAGE' | 'LEGACY_AMBIGUOUS' | 'MULTI_VARIATION';
export type HaltReason = 'EMPTY_FEED' | 'FEED_INCOMPLETE' | 'TOO_MANY_HIDES' | 'TOO_MANY_CREATES';

export interface PlanCounts {
  create: number;
  price: number;
  stockUp: number;
  stockOut: number;
  hide: number;
  unhide: number;
  adopt: number;
  reject: number;
}

export interface PartnerPlan {
  ops: RowOp[];
  create: CreateOp[];
  reject: { key: string | null; sku?: string; reason: PlanRejectReason }[];
  halted: HaltReason[];
  /** Món sẽ ẩn nhưng chưa ẩn vì lượt dừng phần ẩn. */
  hideBlocked: number;
  createBlocked: number;
  /** Món còn ở nguồn nhưng người đã tắt trên Tubu: giữ tắt. */
  keptOff: number;
  /** Món mới ở nguồn đang hết hàng: chưa tạo, lượt sau có hàng sẽ tạo. */
  newOutOfStock: number;
  counts: PlanCounts;
}

export interface PlanOptions {
  source: PartnerSource;
  stockLevel: number;
  /** SKU của feed đang thuộc biến thể NGOÀI tập đang quản (gian hàng khác): không tạo trùng, không nhận về. */
  takenSkus: ReadonlySet<string>;
  /** Người đã xem thử rồi bấm ghi: cho ẩn/tạo tới đúng số đã xem dù vượt ngưỡng. Lịch tự chạy không bao giờ có. */
  confirmed?: { hide: number; create: number };
}

/** Giá là số nguyên đồng trong khoảng bán được của Tubu; không làm tròn (12.499,5 là lỗi dữ liệu). */
export function validPrice(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= PRICE_MIN_VND && value <= PRICE_MAX_VND ? value : null;
}

/** SKU cũ do script nạp 16/12 sinh: `CDL-` + 8 ký tự cuối của id ERP, viết hoa. */
export function legacyChodeliSuffix(sku: string): string | null {
  const m = /^CDL-([A-Z0-9]{8})$/.exec(sku);
  return m ? m[1]! : null;
}

const isActive = (e: ExistingItem) => e.productActive && e.variationActive;

/** SKU cũ -> dòng feed nhận về. Đúng một dòng feed có 8 ký tự cuối khớp, SKU đích chưa ai giữ, và không hai món cũ cùng tranh một dòng. */
function legacyAdoptions(feed: PartnerFeed, managed: readonly ExistingItem[], bySku: ReadonlyMap<string, ExistingItem>, taken: ReadonlySet<string>) {
  const adopt = new Map<string, FeedItem>();
  const ambiguous = new Set<string>();
  const feedSkus = new Set(feed.items.map((it) => it.sku));
  const byTail = new Map<string, FeedItem[]>();
  for (const it of feed.items) {
    if (it.key.length <= 8) continue;
    const tail = it.key.slice(-8).toUpperCase();
    byTail.set(tail, [...(byTail.get(tail) ?? []), it]);
  }
  const claims = new Map<string, { item: FeedItem; olds: string[] }>();
  for (const e of managed) {
    const tail = legacyChodeliSuffix(e.sku);
    if (!tail || feedSkus.has(e.sku)) continue;
    const hits = byTail.get(tail) ?? [];
    if (hits.length === 0) continue;
    const target = hits[0]!;
    if (hits.length > 1 || bySku.has(target.sku) || taken.has(target.sku)) {
      ambiguous.add(e.sku);
      continue;
    }
    const c = claims.get(target.sku) ?? { item: target, olds: [] };
    c.olds.push(e.sku);
    claims.set(target.sku, c);
  }
  for (const { item, olds } of claims.values()) {
    if (olds.length > 1) olds.forEach((o) => ambiguous.add(o));
    else adopt.set(olds[0]!, item);
  }
  return { adopt, ambiguous };
}

export function planPartnerSync(feed: PartnerFeed, existing: readonly ExistingItem[], opts: PlanOptions): PartnerPlan {
  const reject: PartnerPlan['reject'] = feed.rejected.map((r) => ({ key: r.key, reason: r.reason }));
  const managed: ExistingItem[] = [];
  for (const e of existing) {
    if (e.multiVariation) reject.push({ key: null, sku: e.sku, reason: 'MULTI_VARIATION' });
    else managed.push(e);
  }
  const bySku = new Map(managed.map((e) => [e.sku, e]));
  const { adopt, ambiguous } = opts.source === 'chodeli' ? legacyAdoptions(feed, managed, bySku, opts.takenSkus) : { adopt: new Map<string, FeedItem>(), ambiguous: new Set<string>() };
  for (const sku of ambiguous) reject.push({ key: null, sku, reason: 'LEGACY_AMBIGUOUS' });
  const adoptedTargets = new Set([...adopt.values()].map((it) => it.sku));

  const itemFor = new Map<string, FeedItem>(feed.items.map((it) => [it.sku, it]));
  for (const [oldSku, it] of adopt) itemFor.set(oldSku, it);

  const ops: RowOp[] = [];
  const matched = new Set<string>(feed.unreadable);
  let keptOff = 0;

  for (const e of managed) {
    const it = itemFor.get(e.sku);
    if (!it || matched.has(e.sku)) continue;
    matched.add(e.sku);
    if (e.approvalStatus === 'REJECTED') {
      reject.push({ key: it.key, sku: e.sku, reason: 'REJECTED_ON_TUBU' });
      continue;
    }
    const op: RowOp = { productId: e.productId, variationId: e.variationId, sku: e.sku, key: it.key, productUpdatedAt: e.productUpdatedAt };
    if (adopt.has(e.sku)) op.newSku = it.sku;

    if (it.unit !== null && e.mark?.unit !== undefined && e.mark.unit !== it.unit) {
      reject.push({ key: it.key, sku: e.sku, reason: 'UNIT_CHANGED' });
    } else {
      if (it.unit !== null && e.mark?.unit === undefined) op.unit = it.unit;
      if (e.retailPrice !== it.price) {
        const ratio = Math.max(e.retailPrice, it.price) / Math.max(1, Math.min(e.retailPrice, it.price));
        if (e.retailPrice > 0 && ratio > MAX_PRICE_RATIO) reject.push({ key: it.key, sku: e.sku, reason: 'PRICE_JUMP' });
        else op.price = { from: e.retailPrice, to: it.price };
      }
      // Tubu thu salePrice ?? retailPrice: giá khuyến mãi không còn thấp hơn giá mới thì bỏ, để khách không trả cao hơn giá niêm yết.
      const listPrice = op.price?.to ?? e.retailPrice;
      if ((e.variationSalePrice !== null && e.variationSalePrice >= listPrice) || (e.productSalePrice !== null && e.productSalePrice >= listPrice)) op.clearSale = true;
      const target = it.inStock ? opts.stockLevel : 0;
      if ((it.inStock && e.stock < target) || (!it.inStock && e.stock > 0)) op.stock = { from: e.stock, to: target };
    }

    if (!isActive(e)) {
      const ownHold = e.mark?.hold === 'MISSING' && (e.mark.holdStamp === undefined || e.mark.holdStamp === e.productUpdatedAt);
      if (ownHold) op.unhide = true;
      else {
        keptOff += 1;
        if (e.mark?.hold) op.clearHold = true;
      }
    } else if (e.mark?.hold) op.clearHold = true;

    if (op.newSku || op.price || op.clearSale || op.stock || op.unit || op.unhide || op.clearHold) ops.push(op);
  }

  const create: CreateOp[] = [];
  let newOutOfStock = 0;
  // Dòng feed mà món cũ CDL-<8 ký tự> đang tranh nhưng không nhận về được: tạo mới sẽ thành hai món trùng, để người xử lý.
  const ambiguousTails = new Set([...ambiguous].map((s) => legacyChodeliSuffix(s)).filter((t): t is string => t !== null));
  for (const it of feed.items) {
    if (bySku.has(it.sku) || adoptedTargets.has(it.sku)) continue;
    if (ambiguousTails.has(it.key.slice(-8).toUpperCase())) continue;
    if (opts.takenSkus.has(it.sku)) reject.push({ key: it.key, sku: it.sku, reason: 'SKU_TAKEN' });
    else if (it.images.length === 0) reject.push({ key: it.key, sku: it.sku, reason: 'NO_IMAGE' });
    else if (!it.inStock) newOutOfStock += 1;
    else create.push({ item: it, stock: opts.stockLevel });
  }

  // SKU cũ mà 8 ký tự cuối khớp một dòng có ở nguồn nhưng không đọc được: vẫn coi là có mặt, không ẩn.
  const unreadableTails = new Set(opts.source === 'chodeli' ? feed.unreadable.map((s) => s.slice(-8).toUpperCase()) : []);
  const hides: RowOp[] = [];
  for (const e of managed) {
    if (matched.has(e.sku) || ambiguous.has(e.sku) || e.approvalStatus === 'REJECTED' || !isActive(e)) continue;
    const tail = opts.source === 'chodeli' ? legacyChodeliSuffix(e.sku) : null;
    if (tail && unreadableTails.has(tail)) continue;
    hides.push({ productId: e.productId, variationId: e.variationId, sku: e.sku, key: e.mark?.key ?? null, productUpdatedAt: e.productUpdatedAt, hide: true });
  }

  const halted: HaltReason[] = [];
  const activeCount = managed.filter((e) => isActive(e) && e.approvalStatus !== 'REJECTED').length;
  if (hides.length > 0) {
    if (feed.items.length === 0) halted.push('EMPTY_FEED');
    else if (!feed.complete) halted.push('FEED_INCOMPLETE');
    else if (hides.length > Math.max(HIDE_FLOOR, Math.floor(activeCount * HIDE_RATIO)) && hides.length > (opts.confirmed?.hide ?? -1)) halted.push('TOO_MANY_HIDES');
  }
  const hideBlocked = halted.length > 0 ? hides.length : 0;
  if (hideBlocked === 0) ops.push(...hides);

  let createBlocked = 0;
  if (managed.length > 0 && create.length > Math.max(CREATE_FLOOR, Math.floor(managed.length * CREATE_RATIO)) && create.length > (opts.confirmed?.create ?? -1)) {
    halted.push('TOO_MANY_CREATES');
    createBlocked = create.length;
    create.length = 0;
  }

  return {
    ops,
    create,
    reject,
    halted,
    hideBlocked,
    createBlocked,
    keptOff,
    newOutOfStock,
    counts: {
      create: create.length,
      price: ops.filter((o) => o.price).length,
      stockUp: ops.filter((o) => o.stock && o.stock.to > o.stock.from).length,
      stockOut: ops.filter((o) => o.stock && o.stock.to === 0).length,
      hide: ops.filter((o) => o.hide).length,
      unhide: ops.filter((o) => o.unhide).length,
      adopt: ops.filter((o) => o.newSku).length,
      reject: reject.length,
    },
  };
}
