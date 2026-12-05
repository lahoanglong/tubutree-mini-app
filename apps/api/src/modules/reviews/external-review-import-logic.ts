import {
  EXTERNAL_REVIEW_IMPORT_MAX,
  EXTERNAL_REVIEW_MAX_IMAGES,
  EXTERNAL_REVIEW_SOURCES,
  isExternalReviewImageUrl,
  type ExternalReviewSource,
} from './external-review';

/**
 * Adapter nhập đánh giá từ sàn (TB-80): đổi dữ liệu tải từ sàn (JSON `get_comment` của Shopee, hoặc CSV chung) thành các dòng đúng dạng
 * `ImportExternalReviewItemDto`, để gửi vào endpoint có sẵn `POST /admin/reviews/import-external` (nơi tra sản phẩm, dựng khoá nhập lại và
 * cập nhật thay vì tạo trùng). Toàn hàm thuần: không DB, không HTTP.
 *
 * Nhập MỌI đánh giá: không có tham số lọc theo số sao ở bất kỳ đâu. Dòng chỉ bị bỏ khi KHÔNG đổi được thành DTO hợp lệ (thiếu mã đánh giá,
 * số sao ngoài 1–5, không biết sản phẩm nào), kèm lý do trong `issues`; không bao giờ vì số sao thấp hay không có chữ.
 */

/** Dòng gửi lên endpoint. Cùng trường với `ImportExternalReviewItemDto`. */
export interface ExternalReviewImportRow {
  productSlug?: string;
  sku?: string;
  source: ExternalReviewSource;
  sourceShopName: string;
  externalReviewId: string;
  externalAuthorName: string;
  rating: number;
  comment: string;
  images?: string[];
  variantLabel?: string;
  externalOrderSn?: string;
  externalReviewedAt?: string;
}

export interface ExternalReviewImportIssue {
  /** Thứ tự bản ghi trong tệp nguồn, bắt đầu từ 1 (CSV: dòng tiêu đề là 1 nên bản ghi dữ liệu đầu là 2; ô nhiều dòng vẫn tính một bản ghi). */
  line: number;
  reason: string;
}

export interface ExternalReviewImportResult {
  items: ExternalReviewImportRow[];
  issues: ExternalReviewImportIssue[];
  /** Số dòng nguồn trùng mã đánh giá TRONG CÙNG tệp (giữ dòng cuối, như nhập lại là cập nhật). */
  duplicatesInFile: number;
}

/** Sản phẩm của một tin trên sàn: tra theo `productSlug` hoặc `sku` như endpoint. */
export interface ProductRef {
  productSlug?: string;
  sku?: string;
}

export interface AdapterOptions {
  source: ExternalReviewSource;
  /** Tên gian hàng trên sàn, ghi vào `sourceShopName` khi nguồn không có cột riêng. */
  shopName: string;
  /**
   * Bảng ánh xạ mã tin của sàn sang sản phẩm Tubu Tree. Khoá `itemId:modelId` (ưu tiên) hoặc `itemId`. Shopee chỉ trả mã số nên cần bảng này;
   * tin không có trong bảng thì dòng bị bỏ kèm lý do.
   */
  productMap?: Record<string, ProductRef>;
}

const COMMENT_MAX = 2000;
const AUTHOR_MAX = 80;
const VARIANT_MAX = 160;
const SHOP_MAX = 120;
const ID_MAX = 128;

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/** Số sao nguyên 1–5; chuỗi "5", "5.0" nhận; ngoài khoảng hay không phải số thì null. KHÔNG lọc theo giá trị: 1 sao cũng nhập. */
export function parseRating(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.trim().replace(',', '.')) : Number.NaN;
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

/** Giây Unix (Shopee) hoặc chuỗi ngày; ra ISO 8601 hoặc undefined khi không đọc được. */
export function toIsoDate(v: unknown): string | undefined {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
    const d = new Date(v < 1e12 ? v * 1000 : v);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  if (typeof v === 'string' && v.trim() !== '') {
    const t = v.trim();
    if (/^\d{9,13}$/.test(t)) return toIsoDate(Number(t));
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  return undefined;
}

/** Chỉ giữ ảnh https từ CDN được phép, tối đa 9, bỏ trùng; ảnh lạ bị bỏ (cả lô sẽ 400 nếu để lọt) chứ không làm rơi cả đánh giá. */
export function cleanImages(urls: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const u of urls) {
    const s = str(u);
    if (s && isExternalReviewImageUrl(s) && !out.includes(s)) out.push(s);
    if (out.length >= EXTERNAL_REVIEW_MAX_IMAGES) break;
  }
  return out;
}

function finish(row: Omit<ExternalReviewImportRow, 'images'> & { images: string[] }): ExternalReviewImportRow {
  const { images, ...rest } = row;
  const out: ExternalReviewImportRow = { ...rest };
  if (images.length > 0) out.images = images;
  if (!out.productSlug) delete out.productSlug;
  if (!out.sku) delete out.sku;
  if (!out.variantLabel) delete out.variantLabel;
  if (!out.externalOrderSn) delete out.externalOrderSn;
  if (!out.externalReviewedAt) delete out.externalReviewedAt;
  return out;
}

/** Gom dòng theo mã đánh giá: trùng thì giữ dòng sau; đếm số dòng bị gộp. Khoá có tên sàn để mã số hai sàn không đè nhau. */
function dedupe(rows: ExternalReviewImportRow[]): { items: ExternalReviewImportRow[]; duplicates: number } {
  const byKey = new Map<string, ExternalReviewImportRow>();
  let duplicates = 0;
  for (const r of rows) {
    const key = `${r.source}:${r.externalReviewId}`;
    if (byKey.has(key)) duplicates++;
    byKey.delete(key);
    byKey.set(key, r);
  }
  return { items: [...byKey.values()], duplicates };
}

/** Cắt danh sách thành lô ≤ EXTERNAL_REVIEW_IMPORT_MAX dòng: endpoint ghi cả lô trong một giao dịch và từ chối lô dài hơn. */
export function chunkForImport<T>(items: readonly T[], size: number = EXTERNAL_REVIEW_IMPORT_MAX): T[][] {
  const n = Math.max(1, Math.min(size, EXTERNAL_REVIEW_IMPORT_MAX));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

// ───────────────────────────── Shopee get_comment ─────────────────────────────

interface ShopeeComment {
  comment_id?: unknown;
  order_sn?: unknown;
  item_id?: unknown;
  model_id?: unknown;
  comment?: unknown;
  buyer_username?: unknown;
  rating_star?: unknown;
  create_time?: unknown;
  media?: { image_url_list?: unknown; video_url_list?: unknown } | null;
  model_name?: unknown;
}

/** Danh sách bình luận trong phản hồi `get_comment`: `response.item_comment_list`, `item_comment_list` ở gốc, hoặc chính một mảng. */
function shopeeCommentList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const p = payload as { response?: { item_comment_list?: unknown }; item_comment_list?: unknown };
    const list = p.response?.item_comment_list ?? p.item_comment_list;
    if (Array.isArray(list)) return list;
  }
  return [];
}

/**
 * Đổi JSON `get_comment` của Shopee thành dòng nhập. Nhiều trang gộp được bằng cách truyền một mảng bình luận đã nối. Dòng không đọc được
 * (thiếu `comment_id`, sao ngoài 1–5, không có sản phẩm tương ứng) vào `issues`, các dòng khác vẫn nhập.
 */
export function adaptShopeeComments(payload: unknown, opts: AdapterOptions): ExternalReviewImportResult {
  const issues: ExternalReviewImportIssue[] = [];
  const rows: ExternalReviewImportRow[] = [];
  const shop = opts.shopName.trim().slice(0, SHOP_MAX);
  shopeeCommentList(payload).forEach((raw, idx) => {
    const line = idx + 1;
    if (!raw || typeof raw !== 'object') return void issues.push({ line, reason: 'dòng không phải đối tượng' });
    const c = raw as ShopeeComment;
    const id = str(c.comment_id);
    if (!id) return void issues.push({ line, reason: 'thiếu comment_id' });
    const rating = parseRating(c.rating_star);
    if (rating === null) return void issues.push({ line, reason: `rating_star không hợp lệ (${String(c.rating_star)})` });
    const itemId = str(c.item_id);
    const modelId = str(c.model_id);
    const ref = opts.productMap?.[`${itemId}:${modelId}`] ?? opts.productMap?.[itemId];
    if (!ref || (!ref.productSlug && !ref.sku)) return void issues.push({ line, reason: `chưa có ánh xạ sản phẩm cho item_id ${itemId || '(trống)'}` });
    const media = c.media && typeof c.media === 'object' ? c.media : null;
    const images = cleanImages(Array.isArray(media?.image_url_list) ? media.image_url_list : []);
    rows.push(
      finish({
        productSlug: ref.productSlug,
        sku: ref.sku,
        source: opts.source,
        sourceShopName: shop,
        externalReviewId: id.slice(0, ID_MAX),
        externalAuthorName: str(c.buyer_username).slice(0, AUTHOR_MAX),
        rating,
        comment: str(c.comment).slice(0, COMMENT_MAX),
        images,
        variantLabel: str(c.model_name).slice(0, VARIANT_MAX) || undefined,
        externalOrderSn: str(c.order_sn) || undefined,
        externalReviewedAt: toIsoDate(c.create_time),
      }),
    );
  });
  const { items, duplicates } = dedupe(rows);
  return { items, issues, duplicatesInFile: duplicates };
}

// ─────────────────────────────────── CSV chung ───────────────────────────────────

/** Tách CSV theo RFC 4180: dấu ngoặc kép bao ô, `""` là một dấu ngoặc, xuống dòng và dấu phẩy trong ô được giữ. Tự nhận `,` hoặc `;`. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

/** Tên cột nhận cho từng trường, đã chuẩn hoá bằng `norm`: không phân biệt hoa thường, bỏ dấu tiếng Việt, bỏ dấu cách và gạch. */
const CSV_ALIASES: Record<string, readonly string[]> = {
  id: ['externalreviewid', 'reviewid', 'commentid', 'id', 'madanhgia'],
  productSlug: ['productslug', 'slug'],
  sku: ['sku', 'masku'],
  rating: ['rating', 'ratingstar', 'stars', 'star', 'sosao'],
  comment: ['comment', 'content', 'review', 'noidung'],
  author: ['externalauthorname', 'author', 'buyer', 'buyerusername', 'username', 'nguoimua'],
  images: ['images', 'imageurls', 'image', 'photos', 'anh'],
  variant: ['variantlabel', 'variant', 'modelname', 'phanloai'],
  orderSn: ['externalordersn', 'ordersn', 'orderid', 'madonhang'],
  reviewedAt: ['externalreviewedat', 'reviewedat', 'createtime', 'createdat', 'date', 'ngay'],
  shop: ['sourceshopname', 'shop', 'shopname', 'gianhang'],
  source: ['source', 'san', 'platform'],
};

const norm = (h: string): string =>
  h
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[\s_-]/g, '');

function columnIndex(header: string[]): Record<string, number> {
  const normalized = header.map(norm);
  const out: Record<string, number> = {};
  for (const [field, names] of Object.entries(CSV_ALIASES)) {
    const i = normalized.findIndex((h) => names.includes(h));
    if (i >= 0) out[field] = i;
  }
  return out;
}

const splitList = (v: string): string[] =>
  v
    .split(/[|;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Đổi CSV chung (dòng đầu là tiêu đề) thành dòng nhập. Cột bắt buộc: mã đánh giá, số sao, và slug hoặc SKU của sản phẩm (CSV mang sản phẩm
 * trực tiếp nên không cần bảng `productMap`). Cột `source`/`shop` (nếu có) ghi đè giá trị mặc định ở `opts`. Cột ảnh ngăn bằng `|` hoặc `;`.
 */
export function adaptGenericCsv(text: string, opts: AdapterOptions): ExternalReviewImportResult {
  const table = parseCsv(text);
  const stop = (reason: string): ExternalReviewImportResult => ({ items: [], issues: [{ line: 1, reason }], duplicatesInFile: 0 });
  if (table.length === 0) return stop('tệp rỗng');
  const col = columnIndex(table[0]!);
  if (col.id === undefined) return stop('thiếu cột mã đánh giá');
  if (col.rating === undefined) return stop('thiếu cột số sao');
  if (col.productSlug === undefined && col.sku === undefined) return stop('thiếu cột sản phẩm (productSlug hoặc sku)');
  const issues: ExternalReviewImportIssue[] = [];
  const cell = (r: string[], f: string): string => (col[f] === undefined ? '' : (r[col[f]!] ?? '').trim());
  const rows: ExternalReviewImportRow[] = [];
  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    const id = cell(r, 'id');
    if (!id) return void issues.push({ line, reason: 'thiếu mã đánh giá' });
    const rating = parseRating(cell(r, 'rating'));
    if (rating === null) return void issues.push({ line, reason: `số sao không hợp lệ (${cell(r, 'rating') || 'trống'})` });
    const slug = cell(r, 'productSlug');
    const sku = cell(r, 'sku');
    if (!slug && !sku) return void issues.push({ line, reason: 'dòng không có slug hay SKU của sản phẩm' });
    const srcRaw = cell(r, 'source').toUpperCase();
    const source = (EXTERNAL_REVIEW_SOURCES as readonly string[]).includes(srcRaw) ? (srcRaw as ExternalReviewSource) : opts.source;
    const shop = (cell(r, 'shop') || opts.shopName).slice(0, SHOP_MAX);
    if (!shop) return void issues.push({ line, reason: 'thiếu tên gian hàng' });
    rows.push(
      finish({
        productSlug: slug || undefined,
        sku: sku || undefined,
        source,
        sourceShopName: shop,
        externalReviewId: id.slice(0, ID_MAX),
        externalAuthorName: cell(r, 'author').slice(0, AUTHOR_MAX),
        rating,
        comment: cell(r, 'comment').slice(0, COMMENT_MAX),
        images: cleanImages(splitList(cell(r, 'images'))),
        variantLabel: cell(r, 'variant').slice(0, VARIANT_MAX) || undefined,
        externalOrderSn: cell(r, 'orderSn') || undefined,
        externalReviewedAt: toIsoDate(cell(r, 'reviewedAt')),
      }),
    );
  });
  const { items, duplicates } = dedupe(rows);
  return { items, issues, duplicatesInFile: duplicates };
}
