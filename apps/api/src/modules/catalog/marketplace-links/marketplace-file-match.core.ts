import { createHash } from 'node:crypto';
import { normalizeHeader, parseCsvRecords } from '../price-sheet-diff';
import { measureOf, parseMeasure, type Measure } from '../product-compare.unit';
import { foldVietnamese } from '../search-text';
import { SHOP_NAME_MAX, linkError } from './marketplace-links.core';

/**
 * Ghép dòng trong tệp danh sách sản phẩm tải từ trang người bán (Shopee, Lazada, TikTok Shop) với món trên web, ra bảng duyệt;
 * chỉ dòng chủ gõ `co` mới được nạp. Toàn hàm thuần: không đọc DB, không gọi mạng.
 */

export const LISTINGS_MAX_ROWS = 5000;
const HEADER_SCAN_ROWS = 10;
const NAME_HEADERS = ['ten san pham', 'product name', 'ten sp', 'ten', 'name', 'title'];
const VARIATION_HEADERS = ['ten phan loai', 'variation name', 'phan loai', 'variation', 'ten bien the'];
const SKU_HEADERS = ['sku phan loai', 'seller sku', 'variation sku', 'sku', 'sku san pham', 'ma sku'];
const URL_HEADERS = ['link san pham', 'product url', 'url', 'link', 'duong dan', 'lien ket', 'link sp'];

export interface WebProduct {
  id: string;
  slug: string;
  name: string;
  variations: { sku: string; name: string }[];
  links: { platform: string; url: string; shopName: string }[];
}
export interface Listing {
  line: number;
  platform: string;
  name: string;
  variation: string;
  sku: string;
  url: string;
}
export type MatchKind = 'chac' | 'nghi' | 'khong-thay';
export interface MatchResult {
  line: number;
  platform: string;
  kind: MatchKind;
  reason: string;
  productId?: string;
  listingName: string;
  variation: string;
  url: string;
}
export interface LinkValue {
  url: string;
  shopName: string;
}
export type CurrentLinks = ReadonlyMap<string, readonly { platform: string; url: string; shopName: string }[]>;

const sha = (s: string, n: number): string => createHash('sha256').update(s).digest('hex').slice(0, n);

/** Vân của link hiện có: đổi url hoặc tên gian là đổi vân. Có tiền tố chữ để Excel không đổi "12345e67" thành số. */
export const stampOf = (link: LinkValue | null | undefined): string =>
  `v_${sha(link ? `${link.url}\n${link.shopName}` : '-', 12)}`;

/** Ký cả những cột người duyệt nhìn (`seen`: dòng, trạng thái, tên web, tên sàn, phân loại, lý do): lệch dòng so với món và link là bị bắt. */
const signatureOf = (
  db: string,
  productId: string,
  platform: string,
  url: string,
  shopName: string,
  stamp: string,
  seen: readonly string[],
) => `k_${sha([db, productId, platform, url, shopName, stamp, ...seen].join('\u0001'), 16)}`;

/** null = dùng được. Link phải đúng miền sàn và là link một món, không phải trang chủ hay trang gian. */
export function listingUrlError(platform: string, url: string): string | null {
  if (!url) return 'thiếu link trong tệp (không tự ghép link từ mã)';
  const bad = linkError(platform, url);
  if (bad) return bad;
  return productLinkShape(platform, url) ? null : 'link không phải trang của một món (trang gian, tìm kiếm hay trang quản trị người bán)';
}

// Chỉ nhận dạng link MỘT MÓN của từng sàn và link rút gọn; mọi miền người bán (banhang, sellercenter, seller-*) bị chặn.
const SELLER_HOST = /^(?:banhang|sellercenter|seller|seller-[a-z0-9-]+|affiliate|open)\./;
const SHORT_HOSTS = new Set(['shp.ee', 's.shopee.vn', 'lzd.co', 's.lazada.vn', 'vt.tiktok.com', 'vm.tiktok.com']);
const PRODUCT_PATHS: Record<string, RegExp> = {
  shopee: /^\/(?:product\/\d+\/\d+|[^/]+-i\.\d+\.\d+)\/?$/,
  lazada: /^\/products\/[^/]+-i\d+(?:-s\d+)?\.html$/,
  tiktokshop: /^\/(?:view\/)?product\/\d+\/?$/,
};

function productLinkShape(platform: string, url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const host = u.hostname.toLowerCase();
  if (SELLER_HOST.test(host)) return false;
  if (SHORT_HOSTS.has(host)) return /^\/[A-Za-z0-9_-]{3,}\/?$/.test(u.pathname);
  return PRODUCT_PATHS[platform]?.test(u.pathname) ?? false;
}

function pick(headers: readonly string[], aliases: readonly string[]): number {
  for (const a of aliases) {
    const i = headers.indexOf(a);
    if (i >= 0) return i;
  }
  return -1;
}

export function readListings(text: string, platform: string): Listing[] {
  const records = parseCsvRecords(text);
  let headAt = -1;
  for (let i = 0; i < Math.min(records.length, HEADER_SCAN_ROWS); i++) {
    if (pick(records[i]!.cells.map(normalizeHeader), NAME_HEADERS) >= 0) {
      headAt = i;
      break;
    }
  }
  if (headAt < 0) throw new Error('không thấy cột tên sản phẩm ở các dòng đầu tệp');
  const headers = records[headAt]!.cells.map(normalizeHeader);
  const body = records.slice(headAt + 1);
  if (body.length === 0) throw new Error('tệp không có dòng dữ liệu nào');
  if (body.length > LISTINGS_MAX_ROWS) throw new Error(`tối đa ${LISTINGS_MAX_ROWS} dòng mỗi tệp`);
  const at = {
    name: pick(headers, NAME_HEADERS),
    variation: pick(headers, VARIATION_HEADERS),
    sku: pick(headers, SKU_HEADERS),
    url: pick(headers, URL_HEADERS),
  };
  const cell = (cells: string[], i: number) => (i >= 0 ? (cells[i] ?? '').trim() : '');
  return body.map(({ cells, line }) => ({
    line,
    platform,
    name: cell(cells, at.name),
    variation: cell(cells, at.variation),
    sku: cell(cells, at.sku),
    url: cell(cells, at.url),
  }));
}

const MEASURE_TOKEN = /\d+(?:[.,]\d+)?\s*(?:ml|lít|lit|l|kg|gram|gr|g)(?![\p{L}\d])/giu;
const nameKey = (s: string): string =>
  s
    .normalize('NFC')
    .toLowerCase()
    .replace(MEASURE_TOKEN, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const foldKey = (s: string): string => foldVietnamese(nameKey(s)).replace(/[^a-z0-9]+/g, ' ').trim();
const sameMeasure = (a: Measure | null, b: Measure | null): boolean => !!a && !!b && a.unit === b.unit && a.qty === b.qty;

interface Prepared {
  p: WebProduct;
  acc: string;
  fold: string;
  measures: Measure[];
}

function prepare(p: WebProduct): Prepared {
  const measures: Measure[] = [];
  const add = (m: Measure | null) => {
    if (m && !measures.some((x) => sameMeasure(x, m))) measures.push(m);
  };
  for (const v of p.variations) add(measureOf(v.name, p.name));
  add(parseMeasure(p.name));
  return { p, acc: nameKey(p.name), fold: foldKey(p.name), measures };
}

const jaccard = (a: string, b: string): number => {
  const x = new Set(a.split(' ').filter(Boolean));
  const y = new Set(b.split(' ').filter(Boolean));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / (x.size + y.size - both);
};

export function matchListings(listings: readonly Listing[], products: readonly WebProduct[]): MatchResult[] {
  const prepared = products.map(prepare);
  const bySku = new Map<string, { item: Prepared; variationMeasure: Measure | null }>();
  for (const item of prepared)
    for (const v of item.p.variations)
      bySku.set(v.sku.trim().toUpperCase(), { item, variationMeasure: measureOf(v.name, item.p.name) });

  const results = listings.map((l): MatchResult => {
    const base = { line: l.line, platform: l.platform, listingName: l.name, variation: l.variation, url: l.url };
    const out = (kind: MatchKind, reason: string, item?: Prepared): MatchResult => ({
      ...base,
      kind,
      reason,
      ...(item ? { productId: item.p.id } : {}),
    });
    if (!l.name) return out('khong-thay', 'dòng không có tên sản phẩm');
    const urlBad = listingUrlError(l.platform, l.url);
    if (urlBad) return out('khong-thay', urlBad);

    const text = `${l.name} ${l.variation}`;
    const lm = measureOf(l.variation, l.name);
    // Không có số nào trong tên: món không ghi dung tích, so tên là đủ. Có số mà không đọc được (combo, số đo mâu thuẫn) thì không dám ghép chắc.
    const plain = !lm && !/\d/.test(text);
    const fits = (measures: readonly Measure[]) =>
      lm ? measures.some((m) => sameMeasure(m, lm)) : plain && measures.length === 0;

    const key = nameKey(l.name);
    const named = prepared.filter((x) => x.acc === key);
    const sku = l.sku.trim().toUpperCase();
    const hit = sku ? bySku.get(sku) : undefined;
    if (hit) {
      if (named.length > 0 && !named.some((x) => x.p.id === hit.item.p.id))
        return out('nghi', 'SKU chỉ món này nhưng tên trên sàn chỉ món khác', hit.item);
      if (named.length === 0) return out('nghi', 'SKU khớp nhưng tên trên sàn khác tên món web (SKU một mình chưa đủ tin)', hit.item);
      if (!fits(hit.variationMeasure ? [hit.variationMeasure] : []))
        return out('nghi', 'SKU khớp nhưng dung tích hoặc quy cách trên sàn lệch với món web', hit.item);
      return out('chac', 'khớp mã SKU', hit.item);
    }
    if (named.length > 0) {
      const good = named.filter((x) => fits(x.measures));
      if (good.length === 1) return out('chac', 'tên và dung tích khớp', good[0]);
      if (good.length === 0) return out('nghi', 'tên khớp nhưng dung tích thiếu hoặc lệch so với món web', named[0]);
      return out('nghi', 'nhiều món web cùng tên và dung tích', good[0]);
    }
    const fk = foldKey(l.name);
    const folded = prepared.filter((x) => x.fold === fk);
    if (folded.length > 0) return out('nghi', 'tên chỉ khớp khi bỏ dấu (khác dấu có thể là khác món)', folded[0]);
    let best: Prepared | undefined;
    let bestScore = 0;
    for (const x of prepared) {
      const score = jaccard(fk, x.fold);
      if (score > bestScore) [best, bestScore] = [x, score];
    }
    if (best && bestScore >= 0.5) return out('nghi', 'tên gần giống, chưa khớp hẳn', best);
    return out('khong-thay', 'không có món web nào gần giống');
  });

  // Một món một sàn chỉ giữ được một link: nhiều dòng cùng link là bình thường (mỗi phân loại một dòng), khác link thì phải có người chọn.
  const urls = new Map<string, Set<string>>();
  for (const r of results)
    if (r.kind === 'chac' && r.productId) {
      const k = `${r.productId}\n${r.platform}`;
      urls.set(k, (urls.get(k) ?? new Set()).add(r.url));
    }
  for (const r of results)
    if (r.kind === 'chac' && r.productId && (urls.get(`${r.productId}\n${r.platform}`)?.size ?? 0) > 1) {
      r.kind = 'nghi';
      r.reason = 'nhiều dòng trên sàn cùng trỏ món này nhưng link khác nhau';
    }
  return results;
}

// ---- bảng duyệt ----

const REVIEW_COLUMNS = [
  'dong',
  'trang_thai',
  'ma_mon',
  'slug',
  'ten_web',
  'ten_tren_san',
  'phan_loai',
  'san',
  'link',
  'ten_gian',
  'dau_van_cu',
  'chu_ky',
  'ly_do',
  'duyet',
] as const;
type ReviewColumn = (typeof REVIEW_COLUMNS)[number];

/** Chữ đúng như sẽ đọc lại từ bảng (cắt khoảng trắng, bỏ ký tự điều khiển): ký và so trên dạng này. */
const cleanCell = (raw: string, display = false): string => {
  // eslint-disable-next-line no-control-regex -- cố ý: xuống dòng và ký tự điều khiển trong ô sẽ làm vỡ bảng
  let s = raw.replace(/[\u0000-\u001f]+/g, ' ').trim();
  // Ô hiển thị bắt đầu bằng = + - @ bị Excel hiểu là công thức.
  if (display && /^[=+\-@]/.test(s)) s = `'${s}`;
  return s;
};
const quote = (s: string): string => (/[",;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const csvCell = (raw: string, display = false): string => quote(cleanCell(raw, display));

export function reviewCsv(
  results: readonly MatchResult[],
  products: readonly WebProduct[],
  platform: string,
  shopName: string,
  db: string,
): string {
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = results.map((r) => {
    const p = r.productId ? byId.get(r.productId) : undefined;
    const stamp = stampOf(p?.links.find((l) => l.platform === platform));
    const seen = [String(r.line), r.kind, cleanCell(p?.name ?? '', true), cleanCell(r.listingName, true), cleanCell(r.variation, true), cleanCell(r.reason, true)];
    return [
      seen[0],
      r.kind,
      p?.id ?? '',
      p?.slug ?? '',
      quote(seen[2]!),
      quote(seen[3]!),
      quote(seen[4]!),
      platform,
      csvCell(r.url),
      csvCell(shopName),
      p ? stamp : '',
      p ? signatureOf(db, p.id, platform, cleanCell(r.url), cleanCell(shopName), stamp, seen) : '',
      quote(seen[5]!),
      '',
    ].join(',');
  });
  return `\uFEFF${REVIEW_COLUMNS.join(',')}\n${lines.join('\n')}`;
}

export interface ReviewRow {
  line: number;
  kind: string;
  productId: string;
  platform: string;
  url: string;
  shopName: string;
  stampOld: string;
  sig: string;
  duyet: string;
  /** Các cột người duyệt nhìn, đã được chữ ký phủ. */
  seen: string[];
}

export function readReviewCsv(text: string): ReviewRow[] {
  const [head, ...body] = parseCsvRecords(text);
  const headers = head?.cells.map(normalizeHeader) ?? [];
  const at = Object.fromEntries(REVIEW_COLUMNS.map((c) => [c, headers.indexOf(c)])) as Record<ReviewColumn, number>;
  if (Object.values(at).includes(-1)) throw new Error(`bảng duyệt phải có đủ cột: ${REVIEW_COLUMNS.join(',')}`);
  return body.map(({ cells, line }) => {
    const c = (name: ReviewColumn) => (cells[at[name]] ?? '').trim();
    return {
      line,
      kind: c('trang_thai'),
      productId: c('ma_mon'),
      platform: c('san'),
      url: c('link'),
      shopName: c('ten_gian'),
      stampOld: c('dau_van_cu'),
      sig: c('chu_ky'),
      duyet: c('duyet'),
      seen: [c('dong'), c('trang_thai'), c('ten_web'), c('ten_tren_san'), c('phan_loai'), c('ly_do')],
    };
  });
}

// ---- nạp ----

export interface PlannedWrite {
  productId: string;
  platform: string;
  url: string;
  shopName: string;
  before: LinkValue | null;
  /** Để in cho người xem trước: món web, tên trên sàn, chắc hay nghi. */
  webName: string;
  listingName: string;
  kind: string;
}
export interface ApplyPlan {
  writes: PlannedWrite[];
  skipped: { line: number; productId: string; reason: string }[];
  /** Có lỗi là không ghi dòng nào. */
  errors: string[];
}

const isYes = (s: string): boolean => foldVietnamese(s) === 'co';

export function planApply(
  rows: readonly ReviewRow[],
  current: CurrentLinks,
  publicIds: ReadonlySet<string>,
  db: string,
): ApplyPlan {
  const errors: string[] = [];
  const skipped: ApplyPlan['skipped'] = [];
  const want = new Map<string, ReviewRow>();
  for (const row of rows) {
    if (!row.duyet) continue;
    if (!isYes(row.duyet)) {
      errors.push(`dòng ${row.line}: cột duyet chỉ nhận "co" hoặc để trống, gặp "${row.duyet}"`);
      continue;
    }
    if (!row.productId || !row.sig) {
      errors.push(`dòng ${row.line}: dòng này không có món để nạp`);
      continue;
    }
    if (row.sig !== signatureOf(db, row.productId, row.platform, row.url, row.shopName, row.stampOld, row.seen)) {
      errors.push(`dòng ${row.line}: chữ ký sai (bảng bị sửa, bị sắp xếp lệch cột, hoặc lập ở DB khác)`);
      continue;
    }
    const bad = listingUrlError(row.platform, row.url);
    if (bad) errors.push(`dòng ${row.line}: ${bad}`);
    else if (!row.shopName || row.shopName.length > SHOP_NAME_MAX)
      errors.push(`dòng ${row.line}: ten_gian cần từ 1 đến ${SHOP_NAME_MAX} ký tự`);
    const key = `${row.productId}\n${row.platform}`;
    const prev = want.get(key);
    if (prev && (prev.url !== row.url || prev.shopName !== row.shopName))
      errors.push(`dòng ${row.line}: trùng món và sàn với dòng ${prev.line} nhưng link khác`);
    else if (!prev) want.set(key, row);
  }
  if (errors.length) return { writes: [], skipped, errors };

  const writes: PlannedWrite[] = [];
  for (const row of want.values()) {
    const links = current.get(row.productId);
    const old = links?.find((l) => l.platform === row.platform) ?? null;
    const skip = (reason: string) => skipped.push({ line: row.line, productId: row.productId, reason });
    if (!links || !publicIds.has(row.productId)) skip('món không còn công khai');
    else if (stampOf(old) !== row.stampOld) skip('link của món đã đổi từ lúc lập bảng');
    else if (old && old.url === row.url && old.shopName === row.shopName) skip('link đã đúng, không đổi');
    else
      writes.push({
        productId: row.productId,
        platform: row.platform,
        url: row.url,
        shopName: row.shopName,
        before: old ? { url: old.url, shopName: old.shopName } : null,
        webName: row.seen[2]!,
        listingName: row.seen[3]!,
        kind: row.seen[1]!,
      });
  }
  return { writes, skipped, errors };
}

// ---- hoàn tác ----

export interface UndoFile {
  db: string;
  writes: { productId: string; platform: string; before: LinkValue | null; after: LinkValue }[];
}
export interface UndoPlan {
  restore: { productId: string; platform: string; from: LinkValue; to: LinkValue | null }[];
  skipped: { productId: string; platform: string; reason: string }[];
}

/** Chỉ trả lại khi link hiện tại còn đúng giá trị mình đã ghi: link bị sửa tay sau đó, hay món đã bị xoá, thì bỏ qua và báo. */
export function planUndo(undo: UndoFile, current: CurrentLinks): UndoPlan {
  const plan: UndoPlan = { restore: [], skipped: [] };
  for (const w of undo.writes) {
    const now = current.get(w.productId)?.find((l) => l.platform === w.platform);
    if (!now || now.url !== w.after.url || now.shopName !== w.after.shopName)
      plan.skipped.push({
        productId: w.productId,
        platform: w.platform,
        reason: 'link không còn là giá trị đã nạp (sửa tay sau đó hoặc món đã xoá)',
      });
    else plan.restore.push({ productId: w.productId, platform: w.platform, from: w.after, to: w.before });
  }
  return plan;
}
