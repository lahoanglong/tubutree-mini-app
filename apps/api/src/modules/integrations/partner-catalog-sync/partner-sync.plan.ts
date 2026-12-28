/**
 * Kế hoạch đồng bộ danh mục đối tác (Chợ Deli B2C, Hoa La Vie Est Belle) vào gian hàng Tubu. THUẦN: không DB, không mạng, không đồng hồ,
 * không sửa đầu vào. Chỉ đụng bốn thứ chủ giao (16/12 10:35): giá, tồn, món mới, ẩn món ngừng bán (và hiện lại món chính bộ này đã ẩn).
 * Tên, mô tả của món đã có KHÔNG bị ghi đè: đó là nội dung người đã biên tập trên Tubu.
 *
 * Ảnh (chỉ Chợ Deli, cả hai chế độ, chỉ món đang bán): ERP không gửi ảnh thì chờ người đồng ý từng món (`photoPending`) mới gỡ ảnh cũ lấy từ nguồn, ảnh
 * người đăng trên Tubu thì giữ; món đang trống ảnh mà ERP có ảnh đạt thì lấy ảnh đó. Món đang có ảnh không bị thay ảnh khác.
 *
 * Luật an toàn:
 * - Món "đáng ngờ" (đơn vị nguồn khác đơn vị đã biết, hoặc giá lệch quá 5 lần): không đổi giá, khuyến mãi, không nâng tồn, không hiện lại
 *   nếu đang ẩn; chỉ được về tồn 0 khi nguồn báo hết hàng. Báo để người xem.
 * - Ẩn hàng loạt: nguồn trống, nguồn đọc không trọn, hoặc số món ẩn vượt ngưỡng (max 3 món, 30% món đang bán) thì KHÔNG ẩn món nào.
 *   Tạo hàng loạt (max 20 món, 50% món đang quản), đổi giá LVEB hàng loạt (max 5 món, 20% món đang bán) cũng dừng phần đó.
 *   Người xem thử rồi bấm ghi thì chỉ được ghi khi MỌI món của phần đó nằm trong danh sách lượt xem thử đã xác nhận.
 * - Chỉ hiện lại món có dấu ẩn của chính bộ này mà trạng thái người sửa được chưa đổi từ lúc ẩn; món người tắt tay giữ tắt.
 * - Món bị từ chối duyệt trên Tubu: không đụng gì.
 *
 * Chế độ `priceOnly`: chỉ đổi giá món đã có (và bỏ giá khuyến mãi không còn thấp hơn giá mới). Không ẩn, hiện lại, thêm món, đổi tồn hay SKU; món
 * vắng ở nguồn chỉ được đếm (`missing`). Các luật giá ở trên giữ nguyên.
 *
 * Nguồn hụt (`SOURCE_SHORT`, cả hai chế độ): số dòng nguồn, hoặc số món Tubu có giá ở nguồn, giảm hơn 10% so với lượt trước (`baseline`) thì không
 * đổi giá hay bỏ khuyến mãi món nào, tới khi người xem thử rồi bấm Ghi. Luật ẩn, tạo, tồn của chế độ đầy đủ không đổi.
 */

import { allSourcePhotos } from '../chodeli/chodeli-photo';

export type PartnerSource = 'chodeli' | 'lveb';

export const PRICE_MIN_VND = 1001;
export const PRICE_MAX_VND = 100_000_000;
const MAX_PRICE_RATIO = 5;
const HIDE_FLOOR = 3;
const HIDE_RATIO = 0.3;
const CREATE_FLOOR = 20;
const CREATE_RATIO = 0.5;
const PRICE_FLOOR = 5;
const PRICE_RATIO = 0.2;
const SHORT_PERCENT = 10;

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
  /** Nguồn có gửi ảnh nhưng Tubu không đọc được: `images` rỗng ở đây không phải nguồn rút ảnh. */
  photoUnreadable?: true;
  /** Ảnh đầu chỉ để minh hoạ. */
  illustrative?: boolean;
  description: string;
  tags: string[];
  slugBase: string;
}

export type FeedRejectReason = 'INVALID_ITEM' | 'DUPLICATE_KEY' | 'PRICE_INVALID' | 'PAGE_UNREADABLE';

export interface PartnerFeed {
  items: FeedItem[];
  /** false khi nguồn đọc không trọn (trang lỗi, chạm trần): món vắng mặt KHÔNG được coi là ngừng bán. */
  complete: boolean;
  rejected: { key: string | null; reason: FeedRejectReason }[];
  /** SKU có ở nguồn nhưng dòng không cấp giá (giá hỏng, trang chi tiết lỗi, hàng Mua hộ): không đụng, và KHÔNG ẩn. */
  unreadable: string[];
  /** Trang nguồn đọc lỗi; trang làm nguồn không trọn đứng trước. */
  errors?: { url: string; reason: string }[];
}

/** Dấu của bộ đồng bộ trong `Variation.attributes.partnerSync`. */
export interface SyncMark {
  source?: PartnerSource;
  key?: string;
  unit?: string;
  /** Ảnh đầu bộ này đã gắn cho món đang trống. Món lại trống mà nguồn vẫn gửi đúng ảnh đó thì người đã xoá: không gắn lại. */
  photo?: string;
  /** Chính bộ này đã ẩn món vì vắng ở nguồn. */
  hold?: 'MISSING';
  /** Dấu vân tay trạng thái người sửa được ngay sau lúc ẩn: lệch nghĩa là người đã đụng món, dấu ẩn hết hiệu lực. */
  holdStamp?: string;
}

export interface ExistingItem {
  productId: string;
  variationId: string;
  sku: string;
  approvalStatus: 'APPROVED' | 'PENDING_REVIEW' | 'REJECTED';
  productActive: boolean;
  variationActive: boolean;
  /** Khoá lạc quan khi ghi (đổi vì bất kỳ ai, kể cả việc nền): lệch thì dòng để lượt sau. */
  productUpdatedAt: string;
  productName: string;
  /** Bộ đồng bộ thực đơn DAILY ghi đơn vị ở tên biến thể ("1 kg"), script nạp 16/12 ghi ở tên sản phẩm. */
  variationName: string;
  /** Dấu vân tay trạng thái người sửa được (tên, mô tả, ảnh, giá, khuyến mãi, bật/tắt…), không gồm số đếm việc nền. */
  stateStamp: string;
  /** Dấu vân tay của chính món này nếu bị ẩn (sản phẩm và biến thể tắt), để ghi vào dấu ẩn. */
  hiddenStamp: string;
  retailPrice: number;
  variationSalePrice: number | null;
  productSalePrice: number | null;
  stock: number;
  images: string[];
  /** Ảnh đại diện, có thể được đặt riêng và không nằm trong `images`. */
  thumbnail?: string | null;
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
  /** `from`: giá khuyến mãi bị bỏ, để ghi nhật ký và chỉ xoá khi giá đó chưa bị người đổi. */
  clearVariationSale?: { from: number };
  clearProductSale?: { from: number };
  stock?: { from: number; to: number };
  /** `to` rỗng: gỡ ảnh nguồn không còn gửi. `from` để ghi nhật ký. */
  photo?: { from: string[]; to: string[]; illustrative: boolean };
  unit?: string;
  hide?: true;
  holdStamp?: string;
  unhide?: true;
  /** Dấu ẩn đã hết hiệu lực (người đã bật lại hay sửa món): xoá để lần ẩn tay sau không bị bộ này bật lại. */
  clearHold?: true;
}

export interface CreateOp {
  item: FeedItem;
  stock: number;
}

export type PlanRejectReason = FeedRejectReason | 'PRICE_JUMP' | 'UNIT_CHANGED' | 'REJECTED_ON_TUBU' | 'SKU_TAKEN' | 'NO_IMAGE' | 'LEGACY_AMBIGUOUS' | 'MULTI_VARIATION';
export type HaltReason = 'EMPTY_FEED' | 'SOURCE_SHORT' | 'FEED_INCOMPLETE' | 'TOO_MANY_HIDES' | 'TOO_MANY_CREATES' | 'TOO_MANY_PRICES';

/** Độ lớn của nguồn ở một lượt. */
export interface SourceSize {
  /** Số dòng có giá ở nguồn. */
  items: number;
  /** Số món Tubu đang quản khớp được một dòng có giá, kể cả món đang tắt (tắt món trên Tubu không phải nguồn hụt). null: lượt cũ chưa ghi. */
  priced: number | null;
}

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

/** SKU của các phần bị dừng vì vượt ngưỡng: lượt xem thử lưu lại, lượt ghi chỉ được làm đúng các món này. */
export interface ConfirmSkus {
  hide: string[];
  create: string[];
  price: string[];
  photo: string[];
}

export interface PartnerPlan {
  ops: RowOp[];
  create: CreateOp[];
  reject: { key: string | null; sku?: string; reason: PlanRejectReason }[];
  halted: HaltReason[];
  /** Món sẽ ẩn nhưng chưa ẩn vì lượt dừng phần ẩn. */
  hideBlocked: number;
  createBlocked: number;
  priceBlocked: number;
  photoClear: number;
  photoFill: number;
  /** Tên món nguồn không gửi ảnh, còn giữ ảnh cũ vì chưa ai đồng ý gỡ. */
  photoPending: string[];
  confirmable: ConfirmSkus;
  /** Món còn ở nguồn nhưng người đã tắt trên Tubu: giữ tắt. */
  keptOff: number;
  /** Món mới ở nguồn đang hết hàng: chưa tạo, lượt sau có hàng sẽ tạo. */
  newOutOfStock: number;
  /** Món đang bán không có giá ở nguồn: nguồn không trả về, hoặc trả dòng mà giá không đọc được. */
  missing: number;
  source: { items: number; priced: number };
  /** Hai số để báo người khi lượt dừng vì nguồn hụt. */
  short: { now: number; before: number } | null;
  /** Món có giá khuyến mãi không còn thấp hơn giá niêm yết nên phải bỏ, tính cả khi lượt dừng vì nguồn hụt. */
  clearSale: number;
  counts: PlanCounts;
}

export interface PlanOptions {
  source: PartnerSource;
  /** Chỉ khớp giá món đã có (xem đầu tệp). */
  priceOnly?: boolean;
  stockLevel: number;
  /** SKU của feed đang thuộc biến thể NGOÀI tập đang quản (gian hàng khác): không tạo trùng, không nhận về. */
  takenSkus: ReadonlySet<string>;
  /** SKU người đã thấy ở lượt xem thử rồi bấm ghi. Lịch tự chạy không bao giờ có. */
  confirmed?: {
    hide: ReadonlySet<string>;
    create: ReadonlySet<string>;
    price: ReadonlySet<string>;
    photo?: ReadonlySet<string>;
    /** Độ lớn nguồn người đã chấp nhận dù hụt; nguồn nhỏ hơn số này thì vẫn dừng. */
    short?: { items: number; priced: number };
  };
  /** Độ lớn nguồn ở lượt trước không bị dừng vì hụt; không có thì không so. */
  baseline?: SourceSize | null;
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

export const fold = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Script nạp 16/12 ghi tên món "Tên (đơn vị)", trừ khi tên đã có đơn vị: đơn vị phải đứng thành từ riêng trong tên ("kg" không khớp "g"). Số lượng đi
 * liền trước chỉ được là 1 và không có số nào khác đứng trước nó: "túi 1kg" bán theo kg, còn "5 kg", "2 túi 1kg" thì không (giá 1 kg sẽ đè lên gói to).
 */
export function unitInName(name: string, unit: string): boolean {
  const u = fold(unit);
  if (u === '') return false;
  return new RegExp(`(?:^|[(/,-]|(?<!\\d)\\s|^(?:\\D*[\\s(])?1\\s?)${escapeRe(u)}(?:$|[\\s)/,.-])`, 'u').test(fold(name));
}

const isActive = (e: ExistingItem) => e.productActive && e.variationActive;
const allIn = (skus: readonly string[], allowed: ReadonlySet<string> | undefined) => allowed !== undefined && skus.every((s) => allowed.has(s));

const dropped = (now: number, before: number) => now * 100 < before * (100 - SHORT_PERCENT);

/** Nguồn trống có lý do riêng (`EMPTY_FEED`) và không ai xác nhận được. */
function sourceShortage(now: PartnerPlan['source'], opts: PlanOptions): PartnerPlan['short'] {
  const { baseline, confirmed } = opts;
  if (!baseline || now.items === 0) return null;
  if (confirmed?.short && now.items >= confirmed.short.items && now.priced >= confirmed.short.priced) return null;
  if (baseline.priced !== null && dropped(now.priced, baseline.priced)) return { now: now.priced, before: baseline.priced };
  return dropped(now.items, baseline.items) ? { now: now.items, before: baseline.items } : null;
}

/** SKU cũ -> dòng feed nhận về. Đúng một dòng feed có 8 ký tự cuối khớp, SKU đích chưa ai giữ, và không hai món cũ cùng tranh một dòng. */
function legacyAdoptions(feed: PartnerFeed, managed: readonly ExistingItem[], bySku: ReadonlyMap<string, ExistingItem>, taken: ReadonlySet<string>, unreadableTails: ReadonlySet<string>) {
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
    if (hits.length > 1 || unreadableTails.has(tail) || bySku.has(target.sku) || taken.has(target.sku)) {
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

interface MatchedRow {
  e: ExistingItem;
  it: FeedItem;
  /** Đơn vị lệch hoặc giá nhảy: không đổi giá/khuyến mãi, không nâng tồn, không hiện lại. */
  suspect: boolean;
  /** Đơn vị lệch: cũng không nhận mã ERP. Đơn mang mã đầy đủ sẽ về được ERP, và ERP nhân số lượng theo đơn vị của mình. */
  unitDiffers?: true;
  price?: { from: number; to: number };
  /** Giá nguồn đã đổi nhưng phần giá bị dừng: món đang ẩn thì giữ ẩn, không bán lại với giá cũ. */
  priceHeld?: true;
}

type PhotoOp = NonNullable<RowOp['photo']>;

function photoChange({ e, it, unitDiffers }: MatchedRow, feedComplete: boolean): PhotoOp | null {
  // Món đang tắt: dấu ẩn của bộ này tính cả ảnh, đổi ảnh là lần sau không tự hiện lại được.
  if (!isActive(e)) return null;
  const shown = [...new Set([...e.images, ...(e.thumbnail ? [e.thumbnail] : [])])];
  if (shown.length === 0) {
    const fill = it.images.length > 0 && !unitDiffers && e.mark?.photo !== it.images[0];
    return fill ? { from: [], to: it.images, illustrative: it.illustrative === true } : null;
  }
  const withdrawn = feedComplete && it.images.length === 0 && !it.photoUnreadable;
  return withdrawn && allSourcePhotos(shown) ? { from: shown, to: [], illustrative: false } : null;
}

export function planPartnerSync(feed: PartnerFeed, existing: readonly ExistingItem[], opts: PlanOptions): PartnerPlan {
  const reject: PartnerPlan['reject'] = feed.rejected.map((r) => ({ key: r.key, reason: r.reason }));
  const managed: ExistingItem[] = [];
  for (const e of existing) {
    if (e.multiVariation) reject.push({ key: null, sku: e.sku, reason: 'MULTI_VARIATION' });
    else managed.push(e);
  }
  const activeCount = managed.filter((e) => isActive(e) && e.approvalStatus !== 'REJECTED').length;
  const bySku = new Map(managed.map((e) => [e.sku, e]));
  // SKU cũ mà 8 ký tự cuối khớp một dòng có ở nguồn nhưng không cấp giá: vẫn coi là có mặt, không ẩn.
  const unreadableTails = new Set(opts.source === 'chodeli' ? feed.unreadable.map((s) => s.slice(-8).toUpperCase()) : []);
  const { adopt, ambiguous } = opts.source === 'chodeli' ? legacyAdoptions(feed, managed, bySku, opts.takenSkus, unreadableTails) : { adopt: new Map<string, FeedItem>(), ambiguous: new Set<string>() };
  for (const sku of ambiguous) reject.push({ key: null, sku, reason: 'LEGACY_AMBIGUOUS' });
  const adoptedTargets = new Set([...adopt.values()].map((it) => it.sku));

  const itemFor = new Map<string, FeedItem>(feed.items.map((it) => [it.sku, it]));
  for (const [oldSku, it] of adopt) itemFor.set(oldSku, it);

  const matched = new Set<string>(feed.unreadable);
  const rows: MatchedRow[] = [];
  for (const e of managed) {
    const it = itemFor.get(e.sku);
    if (!it || matched.has(e.sku)) continue;
    matched.add(e.sku);
    if (e.approvalStatus === 'REJECTED') {
      reject.push({ key: it.key, sku: e.sku, reason: 'REJECTED_ON_TUBU' });
      continue;
    }
    // Món cũ chưa có dấu đơn vị: đối chiếu với tên món hoặc tên biến thể, để giá của 100g không đè lên món đang bán theo kg.
    const unitOk = it.unit === null || (e.mark?.unit !== undefined ? e.mark.unit === it.unit : unitInName(e.productName, it.unit) || unitInName(e.variationName, it.unit));
    if (!unitOk) {
      reject.push({ key: it.key, sku: e.sku, reason: 'UNIT_CHANGED' });
      rows.push({ e, it, suspect: true, unitDiffers: true });
      continue;
    }
    if (e.retailPrice === it.price) {
      rows.push({ e, it, suspect: false });
      continue;
    }
    const ratio = Math.max(e.retailPrice, it.price) / Math.max(1, Math.min(e.retailPrice, it.price));
    if (e.retailPrice > 0 && ratio > MAX_PRICE_RATIO) {
      reject.push({ key: it.key, sku: e.sku, reason: 'PRICE_JUMP' });
      rows.push({ e, it, suspect: true });
    } else rows.push({ e, it, suspect: false, price: { from: e.retailPrice, to: it.price } });
  }

  const halted: HaltReason[] = [];
  const confirmable: ConfirmSkus = { hide: [], create: [], price: [], photo: [] };

  // Giá LVEB đọc từ trang web: lỗi đọc đồng loạt (đổi giao diện, giá "từ …") sẽ đổi giá mọi món cùng lúc. Chợ Deli đã có rào giá DAILY phía ERP.
  const priced = rows.filter((r) => r.price).map((r) => r.e.sku);
  let priceBlocked = 0;
  if (opts.source === 'lveb' && priced.length > Math.max(PRICE_FLOOR, Math.floor(activeCount * PRICE_RATIO)) && !allIn(priced, opts.confirmed?.price)) {
    halted.push('TOO_MANY_PRICES');
    priceBlocked = priced.length;
    confirmable.price = priced;
    for (const r of rows) {
      if (!r.price) continue;
      delete r.price;
      r.priceHeld = true;
    }
  }

  const rejectedOnTubu = reject.filter((r) => r.reason === 'REJECTED_ON_TUBU').length;
  const source = { items: feed.items.length, priced: rows.length + rejectedOnTubu };
  const short = sourceShortage(source, opts);
  // Đếm trước khi phần giá bị gỡ vì nguồn hụt: hộp xác nhận phải nói đủ những gì sẽ ghi.
  const clearSale = rows.filter(({ e, suspect, price }) => {
    if (suspect || (opts.priceOnly && e.mark?.hold && !isActive(e))) return false;
    const listPrice = price?.to ?? e.retailPrice;
    return (e.variationSalePrice !== null && e.variationSalePrice >= listPrice) || (e.productSalePrice !== null && e.productSalePrice >= listPrice);
  }).length;
  if (short) {
    halted.push('SOURCE_SHORT');
    for (const r of rows) {
      if (!r.price) continue;
      delete r.price;
      r.priceHeld = true;
      priceBlocked += 1;
    }
  }

  const photos = new Map<string, PhotoOp>();
  const photoPending: string[] = [];
  for (const r of opts.source === 'chodeli' && !short ? rows : []) {
    const change = photoChange(r, feed.complete);
    if (!change) continue;
    if (change.to.length > 0 || opts.confirmed?.photo?.has(r.e.sku)) photos.set(r.e.sku, change);
    else {
      photoPending.push(r.e.productName);
      confirmable.photo.push(r.e.sku);
    }
  }

  const ops: RowOp[] = [];
  let keptOff = 0;
  for (const { e, it, suspect, unitDiffers, price, priceHeld } of rows) {
    const op: RowOp = { productId: e.productId, variationId: e.variationId, sku: e.sku, key: it.key, productUpdatedAt: e.productUpdatedAt };
    // Món đang bị chính bộ này ẩn: đổi giá làm lệch dấu ẩn, lần đồng bộ đầy đủ sau sẽ tưởng người đã sửa và không hiện lại nữa.
    if (opts.priceOnly && (short || (e.mark?.hold && !isActive(e)))) continue;
    const photo = photos.get(e.sku);
    if (photo) op.photo = photo;
    if (adopt.has(e.sku) && !opts.priceOnly && !unitDiffers) op.newSku = it.sku;
    if (!suspect) {
      if (it.unit !== null && e.mark?.unit === undefined) op.unit = it.unit;
      if (price) op.price = price;
      // Tubu thu salePrice ?? retailPrice: giá khuyến mãi không còn thấp hơn giá niêm yết thì bỏ, đúng chỗ bị lệch.
      const listPrice = op.price?.to ?? e.retailPrice;
      if (!short && e.variationSalePrice !== null && e.variationSalePrice >= listPrice) op.clearVariationSale = { from: e.variationSalePrice };
      if (!short && e.productSalePrice !== null && e.productSalePrice >= listPrice) op.clearProductSale = { from: e.productSalePrice };
    }
    if (opts.priceOnly) {
      if (e.mark?.hold) op.clearHold = true;
      if (op.price || op.clearVariationSale || op.clearProductSale || op.clearHold || op.photo) ops.push(op);
      continue;
    }
    if (!it.inStock && e.stock > 0) op.stock = { from: e.stock, to: 0 };
    else if (it.inStock && !suspect && e.stock < opts.stockLevel) op.stock = { from: e.stock, to: opts.stockLevel };

    if (!isActive(e)) {
      const ownHold = e.mark?.hold === 'MISSING' && e.mark.holdStamp === e.stateStamp;
      if (!ownHold) {
        keptOff += 1;
        if (e.mark?.hold) op.clearHold = true;
      } else if (!suspect && !priceHeld) op.unhide = true;
    } else if (e.mark?.hold) op.clearHold = true;

    if (op.newSku || op.price || op.clearVariationSale || op.clearProductSale || op.stock || op.unit || op.unhide || op.clearHold || op.photo) ops.push(op);
  }

  const create: CreateOp[] = [];
  let newOutOfStock = 0;
  // Dòng feed mà món cũ CDL-<8 ký tự> đang tranh nhưng không nhận về được: tạo mới sẽ thành hai món trùng, để người xử lý.
  const ambiguousTails = new Set([...ambiguous].map((s) => legacyChodeliSuffix(s)).filter((t): t is string => t !== null));
  for (const it of opts.priceOnly ? [] : feed.items) {
    if (bySku.has(it.sku) || adoptedTargets.has(it.sku)) continue;
    if (ambiguousTails.has(it.key.slice(-8).toUpperCase())) continue;
    if (opts.takenSkus.has(it.sku)) reject.push({ key: it.key, sku: it.sku, reason: 'SKU_TAKEN' });
    else if (it.images.length === 0) reject.push({ key: it.key, sku: it.sku, reason: 'NO_IMAGE' });
    else if (!it.inStock) newOutOfStock += 1;
    else create.push({ item: it, stock: opts.stockLevel });
  }

  const hides: RowOp[] = [];
  for (const e of managed) {
    if (matched.has(e.sku) || ambiguous.has(e.sku) || e.approvalStatus === 'REJECTED' || !isActive(e)) continue;
    const tail = opts.source === 'chodeli' ? legacyChodeliSuffix(e.sku) : null;
    if (tail && unreadableTails.has(tail)) continue;
    hides.push({ productId: e.productId, variationId: e.variationId, sku: e.sku, key: e.mark?.key ?? null, productUpdatedAt: e.productUpdatedAt, hide: true, holdStamp: e.hiddenStamp });
  }

  // Dòng có ở nguồn mà giá không đọc được: không ẩn, nhưng vẫn là món không có giá. Dòng Mua hộ (không nằm trong `rejected`) có bộ đồng bộ riêng.
  const rejectedKeys = new Set(feed.rejected.map((r) => r.key));
  const broken = new Set(feed.unreadable.filter((s) => rejectedKeys.has(s.slice(s.indexOf('-') + 1))));
  const brokenTails = new Set(opts.source === 'chodeli' ? [...broken].map((s) => s.slice(-8).toUpperCase()) : []);
  const unpriced = managed.filter((e) => {
    if (!isActive(e) || e.approvalStatus === 'REJECTED' || ambiguous.has(e.sku)) return false;
    return broken.has(e.sku) || brokenTails.has(legacyChodeliSuffix(e.sku) ?? '');
  }).length;

  let hideBlocked = 0;
  if (opts.priceOnly) {
    if (feed.items.length === 0 && managed.length > 0) halted.push('EMPTY_FEED');
    else if (!feed.complete) halted.push('FEED_INCOMPLETE');
  } else if (hides.length > 0) {
    const hideSkus = hides.map((h) => h.sku);
    let blocked = true;
    if (feed.items.length === 0) halted.push('EMPTY_FEED');
    else if (!feed.complete) halted.push('FEED_INCOMPLETE');
    else if (hides.length > Math.max(HIDE_FLOOR, Math.floor(activeCount * HIDE_RATIO)) && !allIn(hideSkus, opts.confirmed?.hide)) {
      halted.push('TOO_MANY_HIDES');
      confirmable.hide = hideSkus;
    } else blocked = false;
    if (blocked) hideBlocked = hides.length;
    else ops.push(...hides);
  }

  let createBlocked = 0;
  const createSkus = create.map((c) => c.item.sku);
  if (managed.length > 0 && create.length > Math.max(CREATE_FLOOR, Math.floor(managed.length * CREATE_RATIO)) && !allIn(createSkus, opts.confirmed?.create)) {
    halted.push('TOO_MANY_CREATES');
    createBlocked = create.length;
    confirmable.create = createSkus;
    create.length = 0;
  }

  return {
    ops,
    create,
    reject,
    halted,
    hideBlocked,
    createBlocked,
    priceBlocked,
    photoClear: ops.filter((o) => o.photo?.to.length === 0).length,
    photoFill: ops.filter((o) => o.photo && o.photo.to.length > 0).length,
    photoPending,
    confirmable,
    keptOff,
    newOutOfStock,
    missing: hides.length + unpriced,
    source,
    short,
    clearSale,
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
