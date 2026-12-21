import { isIP } from 'node:net';
import { CATALOG_HYGIENE_SHORT_DESC_MIN, PRICE_ANOMALY_MAX_VND, type CatalogHygieneKind, type CatalogHygieneZone } from '@tubutree/shared-types';
import { isPrivateAddress } from '../image-resize';

/** Trần độ dài một dòng chi tiết lưu DB và hiện cho admin. */
export const HYGIENE_DETAIL_MAX = 300;
/** Link ảnh dài hơn mức này không phải link ảnh thật (thường là dán nhầm cả đoạn HTML). Khớp trần của /img. */
export const HYGIENE_URL_MAX = 1_000;

export const cut = (s: string, max = HYGIENE_DETAIL_MAX): string => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);

/**
 * Dạng một giá trị ảnh đã lưu (`products.images[i]` hoặc `products.thumbnail`), đọc từ phần đầu chuỗi và cờ `servable` SQL tính trên cả chuỗi:
 * - `ok`: ảnh base64 phục vụ được, hoặc đường dẫn `/public-image/product/<id>/<n>` trỏ đúng một ảnh base64 phục vụ được của chính sản phẩm;
 * - `remote`: link https cần tải thử qua mạng;
 * - `skip`: đường dẫn tương đối khác (ảnh tĩnh của web), máy chủ API không có gốc để kiểm nên không kết luận;
 * - `bad`: chắc chắn khách không thấy ảnh, kèm lý do.
 */
export type ImageValueCheck = { kind: 'ok' } | { kind: 'remote'; url: string } | { kind: 'skip' } | { kind: 'bad'; reason: string };

export interface ImageValueInput {
  /** Tối đa ~1.100 ký tự đầu của giá trị (SQL `left`), đủ cho link và tiền tố data URL. */
  head: string;
  /** Độ dài thật của cả chuỗi. */
  length: number;
  /** Chỉ có nghĩa với data URL: cả chuỗi khớp dạng ảnh raster base64 mà endpoint ảnh phục vụ. */
  servable: boolean | null;
}

const OWN_IMAGE_RE = /^\/public-image\/product\/([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9]{1,8})(?:\?v=[A-Za-z0-9]{1,32})?$/;

export function checkImageValue(v: ImageValueInput, ctx: { productId: string; images: readonly ImageValueInput[] }): ImageValueCheck {
  const raw = v.head.trim();
  if (raw === '') return { kind: 'bad', reason: 'link ảnh trống' };
  if (raw.startsWith('data:')) return v.servable ? { kind: 'ok' } : { kind: 'bad', reason: 'ảnh tải thẳng hỏng hoặc không phải PNG/JPEG/WebP/GIF' };
  if (raw.startsWith('/public-image/')) {
    const m = OWN_IMAGE_RE.exec(raw);
    if (!m || m[1] !== ctx.productId) return { kind: 'bad', reason: 'đường dẫn ảnh trỏ sang sản phẩm khác hoặc sai dạng' };
    const slot = m[2]!;
    // `thumb` chỉ phát khi thumbnail là base64; thumbnail đã là đường dẫn thì không có ảnh nào ở ô đó.
    if (!/^\d+$/.test(slot)) return { kind: 'bad', reason: 'đường dẫn ảnh đại diện không trỏ tới ảnh nào' };
    const target = ctx.images[Number(slot)];
    return target && target.head.startsWith('data:') && target.servable ? { kind: 'ok' } : { kind: 'bad', reason: `đường dẫn trỏ tới ảnh thứ ${Number(slot) + 1} đã mất hoặc hỏng` };
  }
  if (raw.startsWith('/')) return { kind: 'skip' };
  if (v.length > HYGIENE_URL_MAX) return { kind: 'bad', reason: 'link ảnh quá dài' };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { kind: 'bad', reason: 'link ảnh sai dạng' };
  }
  if (url.protocol === 'http:') return { kind: 'bad', reason: 'link ảnh http, trình duyệt chặn trên trang https' };
  if (url.protocol !== 'https:') return { kind: 'bad', reason: 'link ảnh sai dạng' };
  if (url.username || url.password) return { kind: 'bad', reason: 'link ảnh chứa tài khoản đăng nhập' };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0 && isPrivateAddress(host)) return { kind: 'bad', reason: 'link ảnh trỏ vào địa chỉ nội bộ' };
  url.hash = '';
  return { kind: 'remote', url: url.toString() };
}

/** Kết quả tải thử một link ảnh. `reason` chỉ có khi hỏng: mã HTTP hoặc lỗi mạng, không kèm nội dung trả về. */
export type ProbeOutcome = { ok: true } | { ok: false; reason: string };

export interface HygieneVariation {
  sku: string;
  retailPrice: number;
  salePrice: number | null;
  isActive: boolean;
}

export interface HygieneProductInput {
  id: string;
  zone: CatalogHygieneZone;
  thumbnail: ImageValueInput | null;
  images: readonly ImageValueInput[];
  /** Số ký tự của mô tả sau khi bỏ thẻ HTML và gộp khoảng trắng (SQL tính). */
  descriptionLength: number;
  variations: readonly HygieneVariation[];
}

export interface HygieneFinding {
  kind: CatalogHygieneKind;
  detail: string;
}

const vnd = (n: number): string => `${n.toLocaleString('vi-VN')}đ`;

/** Phân loại đang bán có giá thường hoặc giá đang giảm từ 1.000đ trở xuống (0đ, 880đ sót từ sàn): cửa hàng ẩn phân loại đó, khách không mua được. */
export function zeroPriceFinding(variations: readonly HygieneVariation[]): HygieneFinding | null {
  const bad = variations.filter((v) => v.isActive && (v.retailPrice <= PRICE_ANOMALY_MAX_VND || (v.salePrice !== null && v.salePrice <= PRICE_ANOMALY_MAX_VND)));
  if (bad.length === 0) return null;
  const shown = bad
    .slice(0, 3)
    .map((v) => `${v.sku} (${vnd(v.salePrice !== null && v.salePrice <= PRICE_ANOMALY_MAX_VND ? v.salePrice : v.retailPrice)})`)
    .join(', ');
  const more = bad.length > 3 ? ` và ${bad.length - 3} phân loại khác` : '';
  return { kind: 'zero_price', detail: cut(`${bad.length} phân loại giá từ 1.000đ trở xuống: ${shown}${more}.`) };
}

export function noVariationFinding(variations: readonly HygieneVariation[]): HygieneFinding | null {
  if (variations.length === 0) return { kind: 'no_variation', detail: 'Chưa có phân loại nào, khách không chọn mua được.' };
  if (!variations.some((v) => v.isActive)) return { kind: 'no_variation', detail: `Cả ${variations.length} phân loại đang tắt, khách không chọn mua được.` };
  return null;
}

export function shortDescriptionFinding(length: number): HygieneFinding | null {
  if (length >= CATALOG_HYGIENE_SHORT_DESC_MIN) return null;
  return {
    kind: 'short_description',
    detail: length === 0 ? 'Chưa có mô tả.' : `Mô tả chỉ có ${length} ký tự, cần từ ${CATALOG_HYGIENE_SHORT_DESC_MIN} ký tự.`,
  };
}

interface ImageVerdict {
  label: string;
  url: string | null;
  reason: string;
}

/**
 * Lỗi ảnh của một sản phẩm: chưa có ảnh nào, hoặc liệt kê ảnh hỏng (2 ảnh đầu kèm link). `probe` trả kết quả tải thử của link https
 * đã thu ở bước trước; link chưa tải (vượt trần lượt quét) trả undefined và không bị coi là hỏng.
 */
export function brokenImageFinding(p: HygieneProductInput, probe: (url: string) => ProbeOutcome | undefined): HygieneFinding | null {
  if (p.images.length === 0 && (p.thumbnail === null || p.thumbnail.head.trim() === '')) {
    return { kind: 'broken_image', detail: 'Chưa có ảnh nào.' };
  }
  const ctx = { productId: p.id, images: p.images };
  const entries: { label: string; value: ImageValueInput }[] = [];
  if (p.thumbnail !== null) entries.push({ label: 'ảnh đại diện', value: p.thumbnail });
  p.images.forEach((value, i) => entries.push({ label: `ảnh ${i + 1}/${p.images.length}`, value }));
  const broken: ImageVerdict[] = [];
  for (const e of entries) {
    const c = checkImageValue(e.value, ctx);
    if (c.kind === 'bad') broken.push({ label: e.label, url: null, reason: c.reason });
    else if (c.kind === 'remote') {
      const r = probe(c.url);
      if (r && !r.ok) broken.push({ label: e.label, url: c.url, reason: r.reason });
    }
  }
  if (broken.length === 0) return null;
  const shown = broken
    .slice(0, 2)
    .map((b) => `${b.label}: ${b.reason}${b.url ? ` (${cut(b.url, 110)})` : ''}`)
    .join('; ');
  const head = broken.length === 1 ? '1 ảnh hỏng' : `${broken.length} ảnh hỏng`;
  return { kind: 'broken_image', detail: cut(`${head}. ${shown}${broken.length > 2 ? '; …' : ''}.`) };
}

/** Mọi lỗi của một sản phẩm, đúng thứ tự mức nặng. */
export function productFindings(p: HygieneProductInput, probe: (url: string) => ProbeOutcome | undefined): HygieneFinding[] {
  return [zeroPriceFinding(p.variations), noVariationFinding(p.variations), brokenImageFinding(p, probe), shortDescriptionFinding(p.descriptionLength)].filter(
    (f): f is HygieneFinding => f !== null,
  );
}

/** Link https cần tải thử của một sản phẩm (đã bỏ trùng). */
export function remoteImageUrls(p: Pick<HygieneProductInput, 'id' | 'thumbnail' | 'images'>): string[] {
  const ctx = { productId: p.id, images: p.images };
  const out = new Set<string>();
  for (const v of [...(p.thumbnail ? [p.thumbnail] : []), ...p.images]) {
    const c = checkImageValue(v, ctx);
    if (c.kind === 'remote') out.add(c.url);
  }
  return [...out];
}

/** Khu của sản phẩm: không thuộc gian hàng nào là hàng Tubu Tree; gian hàng khu Thực phẩm/Hoa theo cấu hình; gian hàng khác là đối tác khác. */
export function zoneOf(storefrontId: string | null, zones: { food: ReadonlySet<string>; flower: ReadonlySet<string> }): CatalogHygieneZone {
  if (storefrontId === null) return 'tubu';
  if (zones.food.has(storefrontId)) return 'food';
  if (zones.flower.has(storefrontId)) return 'flower';
  return 'partner';
}
