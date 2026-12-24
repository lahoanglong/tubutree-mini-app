import { z } from 'zod';
import { CHODELI_MUA_HO_SKU_PREFIX, CHODELI_SKU_PREFIX, claimsIn } from '@tubutree/shared-types';
import { CHODELI_ID, cleanText } from './chodeli-feed.schema';
import { toVnd } from './chodeli-plan';

/**
 * Lập kế hoạch đồng bộ hàng Mua hộ (đặt trước, ERP chưa công bố ngày giao) từ danh mục B2C đã duyệt của ERP (`GET /api/public/b2c-catalog`) vào gian hàng
 * Thực phẩm Tubu. THUẦN: không DB, không mạng, không đồng hồ. Chỉ lấy dòng `catalogType = "MUA_HO"`; hàng thường vẫn đi bộ đồng bộ thực đơn DAILY
 * (`chodeli-plan.ts`, nguồn giá của đơn ERP).
 *
 * Luật:
 * - Mã món `CDL-MH-<mã ERP>`: tiền tố `MH-` giữ Mua hộ tách khỏi hàng tươi ở mọi chỗ (thẻ "Đặt trước", lệnh đẩy đơn ERP bỏ dòng này vì route
 *   ERP v2.0 chỉ nhận món của bảng giá DAILY).
 * - ERP là nguồn: tên, mô tả, ảnh theo ERP, TRỪ khi người đã sửa trên Tubu (so với bản ERP ghi nhận lần trước ở `Variation.attributes`).
 *   Sửa tay thì giữ và báo (`editedOnTubu`), không ghi đè mỗi đêm.
 * - Giá: như bộ thực đơn. Lệch quá 5 lần là nghi lỗi đơn vị (từ chối, giữ giá cũ); lệch quá 30% thì giữ lại cho người xem, và nếu là giá TĂNG
 *   thì tắt món (bán giá cũ thấp hơn là lỗ mỗi đơn).
 * - Chữ ERP lên thẳng trang khách nên qua bộ chặn tuyên bố (`claimsIn` strict): món mới vướng thì tạo ở trạng thái chờ duyệt, món đã có thì giữ chữ
 *   đang có và báo (`claimsBlocked`).
 * - "Hình minh hoạ": cờ tả ảnh đầu đang hiện. ERP nói minh hoạ và ảnh đầu trên Tubu (sau lượt này) là ảnh ERP đầu thì bật, kể cả khi lượt này không
 *   ghi ảnh. Chỉ gỡ khi lượt này ghi ảnh ERP lên Tubu và ảnh đầu đổi; lượt không ghi ảnh (người đã sửa ảnh, ERP không gửi ảnh) hay ảnh đầu vẫn là
 *   ảnh đầu cũ thì không gỡ nhãn.
 * - Món biến mất khỏi danh mục thì tắt (có dấu giữ để tự bật lại khi quay về), có trần chống tắt hàng loạt khi ERP trả lệch.
 */

export const MUA_HO_CATALOG_TYPE = 'MUA_HO';
export const MUA_HO_IMAGES_MAX = 2;
export const MUA_HO_DESCRIPTION_MAX = 5000;
const DEFAULT_MAX_PRICE_RATIO = 5;
const DEFAULT_PRICE_HOLD_PCT = 0.3;
const DEFAULT_DEACTIVATE_FLOOR = 3;
const DEFAULT_DEACTIVATE_RATIO = 0.3;

const text = (max: number) => z.string().transform(cleanText).pipe(z.string().min(1).max(max));
const optionalText = z.string().nullable().catch(null).optional();

/** Một dòng của `/api/public/b2c-catalog` (ERP `B2cCatalogItem`). Trường phụ hỏng thì rơi về rỗng, không làm hỏng cả dòng. */
export const muaHoItemSchema = z.object({
  sku: z.string().regex(CHODELI_ID),
  name: text(200),
  unit: text(40),
  price: z.unknown(),
  category: z.string().transform(cleanText).pipe(z.string().max(120)).catch(''),
  shortDescription: optionalText,
  description: optionalText,
  imageUrl: z.string().nullable().catch(null).optional(),
  images: z.array(z.unknown()).catch([]).optional(),
  isIllustrativeImage: z.boolean().catch(false).optional(),
  catalogType: z.unknown(),
});
type MuaHoItem = z.infer<typeof muaHoItemSchema>;

/** Vỏ câu trả lời: hỏng là ném, để một câu trả lời lỗi không bao giờ đọc thành "ERP hết món Mua hộ". */
export const b2cCatalogSchema = z
  .object({ branch: z.string().min(1), items: z.array(z.unknown()) })
  .passthrough();

/** Bản ERP lần đồng bộ trước, ghi ở `Variation.attributes.muaHoFeed`: để biết chữ/ảnh trên Tubu là của ERP hay do người sửa. */
export interface MuaHoFeedMark {
  name: string;
  description: string;
  images: string[];
}

export interface MuaHoExisting {
  productId: string;
  variationId: string;
  sku: string;
  isActive: boolean;
  variationActive: boolean;
  name: string;
  description: string;
  images: string[];
  imageIllustrative: boolean;
  basePrice: number;
  salePrice: number | null;
  variationName: string;
  retailPrice: number;
  variationSalePrice: number | null;
  /** null = món cũ chưa có dấu (coi như người đã sửa: không ghi đè chữ/ảnh). */
  feed: MuaHoFeedMark | null;
  /** Chính bộ đồng bộ đã tắt món (món biến mất hay giá tăng bị giữ): chỉ khi đó mới được tự bật lại. */
  held: boolean;
}

export interface MuaHoCreate {
  externalId: string;
  sku: string;
  name: string;
  variationName: string;
  unit: string;
  category: string;
  price: number;
  description: string;
  images: string[];
  illustrative: boolean;
  feed: MuaHoFeedMark;
  /** Tuyên bố bị chặn tìm thấy trong tên + mô tả ERP; có thì món tạo ở trạng thái chờ duyệt. */
  claims: string[];
}

export interface MuaHoUpdate {
  productId: string;
  variationId: string;
  sku: string;
  changes: {
    name?: string;
    description?: string;
    images?: string[];
    illustrative?: boolean;
    price?: number;
    variationName?: string;
    clearSalePrice?: true;
    reactivate?: true;
  };
  /** Bản ERP lần này, ghi lại vào biến thể. */
  feed: MuaHoFeedMark;
  priceLog?: { from: number; to: number };
}

export type MuaHoRejectReason =
  | 'INVALID_ITEM'
  | 'DUPLICATE_ID'
  | 'SKU_OWNED_BY_OTHER'
  /** Món đang bán bằng mã cũ `CDL-<8 ký tự cuối>`: chạy `--adopt-only` trước, tạo mới là thành hai món. */
  | 'LEGACY_SKU'
  | 'PRICE_INVALID'
  | 'PRICE_JUMP'
  | 'PRICE_JUMP_HELD'
  | 'AGE_RESTRICTED';

export interface MuaHoDeactivate {
  productId: string;
  sku: string;
  reason: 'MISSING_FROM_FEED' | 'PRICE_JUMP_HELD' | 'AGE_RESTRICTED';
}

/**
 * Bia, rượu: luật cấm bán cho người dưới 18 tuổi mà Tubu chưa có bước kiểm tuổi, và Zalo Mini App hạn chế hàng có cồn. ERP không có trường "có
 * cồn" và gộp bia chung nhóm "Bia, Trà, Cà phê & Đồ uống", nên đoán theo TỪNG CHỮ của tên (không theo chuỗi con): chữ có dấu so đúng dấu ("bìa"
 * không phải "bia", "vàng" không phải "vang"); chỉ "ruou" được so cả khi viết không dấu. Thương hiệu dễ trùng hàng khác (Tiger: tôm sú tiger) không
 * nằm trong danh sách: trước khi bật cờ vẫn đọc tay nhóm đồ uống trong dry-run. Bắt nhầm chỉ làm món không lên Tubu, không làm món khác hỏng.
 */
const AGE_RESTRICTED_WORDS = new Set([
  'bia',
  'rượu',
  'beer',
  'wine',
  'soju',
  'vodka',
  'whisky',
  'whiskey',
  'brandy',
  'cognac',
  'champagne',
  'cider',
  'heineken',
  'sapporo',
  'budweiser',
  'carlsberg',
  'hoegaarden',
  'larue',
  'strongbow',
  'somersby',
]);
const AGE_RESTRICTED_PLAIN = new Set(['ruou']);
const AGE_RESTRICTED_PHRASES = ['saigon special', 'saigon export', 'saigon lager', 'saigon chill'];
/** Chữ làm cả tên thành hàng không cồn: giấm (Apple Cider Vinegar), men làm rượu. */
const NOT_ALCOHOL_WORDS = new Set(['giấm', 'dấm', 'vinegar']);
const NOT_ALCOHOL_PHRASES = ['men rượu', 'men ruou'];

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd');

export const isAgeRestrictedName = (name: string): boolean => {
  const words = name
    .normalize('NFC')
    .toLowerCase()
    .replace(/(\p{L})(\p{N})|(\p{N})(\p{L})/gu, (_m, a, b, c, d) => (a ? `${a} ${b}` : `${c} ${d}`))
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');
  const joined = ` ${words.join(' ')} `;
  const joinedPlain = plain(joined);
  if (words.some((w) => NOT_ALCOHOL_WORDS.has(w))) return false;
  if (NOT_ALCOHOL_PHRASES.some((p) => joined.includes(` ${p} `) || joinedPlain.includes(` ${p} `)))
    return false;
  return (
    words.some(
      (w, i) =>
        AGE_RESTRICTED_WORDS.has(w) ||
        AGE_RESTRICTED_PLAIN.has(plain(w)) ||
        (w === 'vang' && words[i - 1] !== 'nam'),
    ) || AGE_RESTRICTED_PHRASES.some((p) => joinedPlain.includes(` ${p} `))
  );
};

export interface MuaHoPlan {
  create: MuaHoCreate[];
  update: MuaHoUpdate[];
  deactivate: MuaHoDeactivate[];
  reject: { externalId: string | null; reason: MuaHoRejectReason; detail?: string }[];
  /** Tên/mô tả/ảnh người đã sửa trên Tubu khác ERP: giữ bản Tubu, báo để người quyết. */
  editedOnTubu: { sku: string; fields: ('name' | 'description' | 'images')[] }[];
  /** Tên/mô tả ERP vướng bộ chặn tuyên bố: món mới chờ duyệt (`PENDING_REVIEW`), món đã có giữ chữ cũ (`TEXT_KEPT`). */
  claimsBlocked: { sku: string; claims: string[]; action: 'PENDING_REVIEW' | 'TEXT_KEPT' }[];
  /** Món đang tắt mà không do bộ đồng bộ tắt: người đã tắt, giữ nguyên. */
  heldInactive: string[];
  /** Số dòng hàng thường (không phải Mua hộ) đã bỏ qua: đi bộ đồng bộ thực đơn DAILY. */
  skippedStandard: number;
  haltedReason: 'EMPTY_FEED' | 'TOO_MANY_DEACTIVATIONS' | null;
}

export interface MuaHoPlanOptions {
  branchCode: string;
  /** Mọi Variation.sku bắt đầu bằng `CDL-MH-` trong cả DB (sku là duy nhất toàn bảng); `existing` chỉ gồm món của gian hàng này. */
  takenSkus: ReadonlySet<string>;
  /** Mã cũ `CDL-<8 ký tự cuối của mã ERP>` đang có trong DB. */
  legacySkus?: ReadonlySet<string>;
  maxPriceRatio?: number;
  priceHoldPct?: number;
  deactivateFloor?: number;
  deactivateRatio?: number;
}

export const muaHoSkuOf = (erpId: string): string => `${CHODELI_MUA_HO_SKU_PREFIX}${erpId}`;

const httpsImages = (item: MuaHoItem): string[] => {
  const all = [item.imageUrl, ...(item.images ?? [])].filter(
    (u): u is string => typeof u === 'string' && u.length <= 2048 && /^https:\/\/\S+$/.test(u),
  );
  return [...new Set(all)].slice(0, MUA_HO_IMAGES_MAX);
};

/** Mô tả ngắn rồi mô tả dài của ERP (ERP đã bỏ câu hứa giờ giao), cách một dòng trống. */
const descriptionOf = (item: MuaHoItem): string =>
  [item.shortDescription, item.description]
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter((t, i, arr) => t !== '' && arr.indexOf(t) === i)
    .join('\n\n')
    .slice(0, MUA_HO_DESCRIPTION_MAX);

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

const idOf = (raw: unknown): string | null => {
  const id = (raw as { sku?: unknown } | null)?.sku;
  return typeof id === 'string' && CHODELI_ID.test(id) ? id : null;
};

/** Một món đã có: đổi gì, có bị giữ vì giá không. */
function planExisting(
  item: MuaHoItem,
  mine: MuaHoExisting,
  price: number,
  opts: MuaHoPlanOptions,
  plan: MuaHoPlan,
  priceHeld: MuaHoDeactivate[],
): void {
  const sku = mine.sku;
  const off = !mine.isActive || !mine.variationActive;
  if (off && !mine.held) {
    plan.heldInactive.push(sku);
    return;
  }
  // Giá Mua hộ do ERP giữ: so với giá lẻ lần trước, không với giá giảm trên Tubu (giá giảm bị xoá ở dưới, không được làm món bị tắt oan).
  const old = mine.retailPrice;
  const maxRatio = opts.maxPriceRatio ?? DEFAULT_MAX_PRICE_RATIO;
  if (old > 0 && (price > old * maxRatio || price * maxRatio < old)) {
    plan.reject.push({ externalId: item.sku, reason: 'PRICE_JUMP', detail: sku });
    return;
  }
  if (old <= 0 || Math.abs(price - old) > old * (opts.priceHoldPct ?? DEFAULT_PRICE_HOLD_PCT)) {
    plan.reject.push({
      externalId: item.sku,
      reason: 'PRICE_JUMP_HELD',
      detail: `${sku} ${old}->${price}`,
    });
    if (price > old && old > 0 && !off)
      priceHeld.push({ productId: mine.productId, sku, reason: 'PRICE_JUMP_HELD' });
    return;
  }

  const images = httpsImages(item);
  const mark: MuaHoFeedMark = { name: item.name, description: descriptionOf(item), images };
  const changes: MuaHoUpdate['changes'] = {};
  const edited: ('name' | 'description' | 'images')[] = [];
  // Trường do ERP sở hữu khi bản trên Tubu vẫn đúng bản ERP lần trước; khác là người đã sửa, giữ nguyên.
  const ours = (k: 'name' | 'description') => mine.feed !== null && mine[k] === mine.feed[k];
  const textChanged = (['name', 'description'] as const).filter((k) => mine[k] !== mark[k]);
  for (const k of textChanged) if (!ours(k)) edited.push(k);
  const writable = textChanged.filter(ours);
  const claims =
    writable.length > 0 ? claimsIn(`${mark.name} ${mark.description}`, 'strict') : [];
  if (claims.length > 0) plan.claimsBlocked.push({ sku, claims, action: 'TEXT_KEPT' });
  else for (const k of writable) changes[k] = mark[k];
  // Chữ bị giữ thì dấu ERP cũng giữ bản cũ: chữ trên Tubu vẫn là "của ERP", đêm ERP sửa chữ sẽ được ghi thay vì bị coi là người sửa.
  const recorded: MuaHoFeedMark =
    claims.length > 0 && mine.feed !== null
      ? { ...mark, name: mine.feed.name, description: mine.feed.description }
      : mark;
  let finalImages = mine.images;
  if (images.length > 0 && !sameList(mine.images, images)) {
    if (mine.feed !== null && sameList(mine.images, mine.feed.images)) {
      changes.images = images;
      finalImages = images;
    } else edited.push('images');
  }
  const illustrate = item.isIllustrativeImage === true;
  if (illustrate && !mine.imageIllustrative && images.length > 0 && finalImages[0] === images[0])
    changes.illustrative = true;
  else if (
    changes.images !== undefined &&
    !illustrate &&
    mine.imageIllustrative &&
    finalImages[0] !== mine.images[0]
  )
    changes.illustrative = false;
  const priceChanged = mine.basePrice !== price || mine.retailPrice !== price;
  if (priceChanged) changes.price = price;
  const variationName = `1 ${item.unit}`;
  if (mine.variationName !== variationName) changes.variationName = variationName;
  if (mine.salePrice !== null || mine.variationSalePrice !== null) changes.clearSalePrice = true;
  if (off) changes.reactivate = true;
  if (edited.length) plan.editedOnTubu.push({ sku, fields: edited });
  const markChanged =
    mine.feed === null ||
    mine.feed.name !== recorded.name ||
    mine.feed.description !== recorded.description ||
    !sameList(mine.feed.images, recorded.images);
  if (Object.keys(changes).length > 0 || markChanged) {
    plan.update.push({
      productId: mine.productId,
      variationId: mine.variationId,
      sku,
      changes,
      feed: recorded,
      ...(priceChanged ? { priceLog: { from: old, to: price } } : {}),
    });
  }
}

export function planMuaHoSync(
  input: unknown,
  existing: readonly MuaHoExisting[],
  opts: MuaHoPlanOptions,
): MuaHoPlan {
  const feed = b2cCatalogSchema.parse(input);
  if (feed.branch !== opts.branchCode)
    throw new Error(`danh mục của chi nhánh ${feed.branch}, cần ${opts.branchCode}`);
  const plan: MuaHoPlan = {
    create: [],
    update: [],
    deactivate: [],
    reject: [],
    editedOnTubu: [],
    claimsBlocked: [],
    heldInactive: [],
    skippedStandard: 0,
    haltedReason: null,
  };
  const owned = new Map(existing.map((e) => [e.sku, e]));

  const rows = feed.items.filter(
    (raw) => (raw as { catalogType?: unknown } | null)?.catalogType === MUA_HO_CATALOG_TYPE,
  );
  plan.skippedStandard = feed.items.length - rows.length;
  const seen = new Map<string, number>();
  for (const raw of rows) {
    const id = idOf(raw);
    if (id) seen.set(id, (seen.get(id) ?? 0) + 1);
  }

  // Mã còn trong danh mục, kể cả dòng hỏng: một dòng hỏng không bao giờ làm tắt món của nó.
  const present = new Set<string>();
  const priceHeld: MuaHoDeactivate[] = [];
  for (const raw of rows) {
    const id = idOf(raw);
    if (id) present.add(muaHoSkuOf(id));
    // Trước mọi bước bắt dòng hỏng: món có cồn đang bật phải tắt cả khi dòng ERP của nó hỏng (giá 0, thiếu trường).
    const rawName = (raw as { name?: unknown } | null)?.name;
    if (typeof rawName === 'string' && isAgeRestrictedName(rawName)) {
      const sku = id ? muaHoSkuOf(id) : null;
      plan.reject.push({ externalId: id, reason: 'AGE_RESTRICTED', ...(sku ? { detail: sku } : {}) });
      const mine = sku ? owned.get(sku) : undefined;
      if (sku && mine?.isActive && mine.variationActive)
        priceHeld.push({ productId: mine.productId, sku, reason: 'AGE_RESTRICTED' });
      continue;
    }
    const parsed = muaHoItemSchema.safeParse(raw);
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(row)'))].join(
        ',',
      );
      plan.reject.push({ externalId: id, reason: 'INVALID_ITEM', detail: fields });
      continue;
    }
    const item = parsed.data;
    if ((seen.get(item.sku) ?? 0) > 1) {
      plan.reject.push({ externalId: item.sku, reason: 'DUPLICATE_ID' });
      continue;
    }
    const price = toVnd(item.price);
    if (!price.ok) {
      plan.reject.push({ externalId: item.sku, reason: 'PRICE_INVALID', detail: price.reason });
      continue;
    }
    const sku = muaHoSkuOf(item.sku);
    const mine = owned.get(sku);
    if (mine) {
      planExisting(item, mine, price.vnd, opts, plan, priceHeld);
      continue;
    }
    if (opts.takenSkus.has(sku)) {
      plan.reject.push({ externalId: item.sku, reason: 'SKU_OWNED_BY_OTHER', detail: sku });
      continue;
    }
    const legacySku = `${CHODELI_SKU_PREFIX}${item.sku.slice(-8).toUpperCase()}`;
    if (opts.legacySkus?.has(legacySku)) {
      plan.reject.push({ externalId: item.sku, reason: 'LEGACY_SKU', detail: legacySku });
      continue;
    }
    const images = httpsImages(item);
    const mark: MuaHoFeedMark = { name: item.name, description: descriptionOf(item), images };
    const claims = claimsIn(`${mark.name} ${mark.description}`, 'strict');
    if (claims.length > 0) plan.claimsBlocked.push({ sku, claims, action: 'PENDING_REVIEW' });
    plan.create.push({
      externalId: item.sku,
      sku,
      name: item.name,
      variationName: `1 ${item.unit}`,
      unit: item.unit,
      category: item.category,
      price: price.vnd,
      description: mark.description,
      images,
      illustrative: item.isIllustrativeImage === true && images.length > 0,
      feed: mark,
      claims,
    });
  }

  const live = existing.filter((e) => e.isActive && e.variationActive);
  const gone = live.filter((e) => !present.has(e.sku));
  const limit = Math.max(
    opts.deactivateFloor ?? DEFAULT_DEACTIVATE_FLOOR,
    Math.floor((opts.deactivateRatio ?? DEFAULT_DEACTIVATE_RATIO) * live.length),
  );
  // Trần chỉ chặn món rời danh mục (nghi feed hỏng). Món ERP tăng giá quá ngưỡng luôn tắt: để bán tiếp là bán dưới giá ERP mỗi đêm.
  if (gone.length > 0 && rows.length === 0) plan.haltedReason = 'EMPTY_FEED';
  else if (gone.length > limit) plan.haltedReason = 'TOO_MANY_DEACTIVATIONS';
  if (plan.haltedReason === null)
    plan.deactivate.push(
      ...gone.map((e) => ({
        productId: e.productId,
        sku: e.sku,
        reason: 'MISSING_FROM_FEED' as const,
      })),
    );
  plan.deactivate.push(...priceHeld);
  return plan;
}
