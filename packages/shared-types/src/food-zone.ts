/**
 * Khu Thực phẩm B2C "Giao bởi Chợ Deli": phần thuần dùng chung cho API, Mini App và web.
 * Không đọc đồng hồ, mạng, DB. Hàng Chợ Deli là hàng sỉ (thùng 10kg); đây là lớp đổi sang gói lẻ gia đình và nhận biết đối tác giao.
 */

export const FULFILLMENT_PARTNER_CHODELI = 'CHODELI';
export const CHODELI_SKU_PREFIX = 'CDL-';
export const FOOD_PARTNER_BADGE = 'Giao bởi Chợ Deli';
export const CHODELI_BRAND = 'Chodeli';

/** Sản phẩm của Chợ Deli: thương hiệu Chodeli hoặc SKU CDL-. Nhãn "Giao bởi Chợ Deli" chỉ đi với sản phẩm này, không đi với mọi hàng trong khu. */
export const isChodeliProduct = (p: { brand?: string | null; sku?: string | null }): boolean => (typeof p.brand === 'string' && p.brand.trim().toLowerCase() === CHODELI_BRAND.toLowerCase()) || isChodeliSku(p.sku);

export const isChodeliSku = (sku: string | null | undefined): boolean => typeof sku === 'string' && sku.startsWith(CHODELI_SKU_PREFIX) && sku.length > CHODELI_SKU_PREFIX.length;

/** Món Mua hộ của Chợ Deli (đặt trước, giao theo chuyến của từng nhà cung cấp nên chưa biết ngày; ERP chưa công bố ngày): SKU `CDL-MH…`, cùng dấu hiệu bộ đồng bộ dùng để gạt Mua hộ khỏi hàng tươi. */
export const isChodeliMuaHoSku = (sku: string | null | undefined): boolean => isChodeliSku(sku) && /^MH/i.test((sku as string).slice(CHODELI_SKU_PREFIX.length));

/** Mã món Mua hộ trên Tubu: `CDL-MH-<mã sản phẩm ERP>`. Tiền tố `MH-` làm `isChodeliMuaHoSku` nhận ra món, mã ERP (cuid) giữ nguyên phía sau. */
export const CHODELI_MUA_HO_SKU_PREFIX = `${CHODELI_SKU_PREFIX}MH-`;

/** Sản phẩm là món đặt trước (Mua hộ): mọi phân loại đang bán đều là Mua hộ. Không có phân loại thì không phải. */
export const isPreorderVariations = (variations: readonly { sku: string | null | undefined }[]): boolean =>
  variations.length > 0 && variations.every((v) => isChodeliMuaHoSku(v.sku));

export type FulfillmentPartnerOfOrder = typeof FULFILLMENT_PARTNER_CHODELI | 'MIXED' | null;

/**
 * Đối tác giao của cả đơn theo SKU các dòng: toàn Chợ Deli → CHODELI; lẫn hàng khác → MIXED (nhân viên MSS tách giao); không có dòng Chợ Deli → null.
 * Dòng không có SKU không tính là Chợ Deli.
 */
export function fulfillmentPartnerOfSkus(skus: readonly (string | null | undefined)[]): FulfillmentPartnerOfOrder {
  if (skus.length === 0) return null;
  const hits = skus.filter(isChodeliSku).length;
  if (hits === 0) return null;
  return hits === skus.length ? FULFILLMENT_PARTNER_CHODELI : 'MIXED';
}

/** Cờ công khai của khu: có khi `zones.enabled` và `zones.food_enabled` cùng bật. API cũ không trả → khu giữ giao diện chợ thường. */
export interface FoodZoneConfig {
  partner: typeof FULFILLMENT_PARTNER_CHODELI;
  badge: string;
}

// ---- Gói sỉ → gói lẻ ----

export interface RetailRules {
  /** Khối lượng các gói lẻ, gam, tăng dần. */
  packsG: readonly number[];
  /** Lãi cộng thêm trên giá vốn sỉ theo gam (0.25 = +25%) cho công đóng gói và hao hụt. */
  markupPct: number;
  /** Làm tròn LÊN tới bội số này, đồng. */
  roundTo: number;
  /** Giá một gói thấp hơn mức này thì bỏ gói đó (Tubu ẩn giá ≤ 1.000đ). */
  minPackVnd: number;
}

export const DEFAULT_RETAIL_RULES: RetailRules = { packsG: [500, 1000], markupPct: 0.25, roundTo: 500, minPackVnd: 1001 };

// \b của JS chỉ hiểu chữ ASCII ("2 gói" sẽ đọc thành 2g): biên từ dựng bằng lookaround theo chữ/số Unicode.
const WEIGHT_SRC = String.raw`(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s?(kg|gr|g)(?![\p{L}\p{N}])`;
const PACK_RE = new RegExp(WEIGHT_SRC, 'iu');
const MULTIPLIER_RE = /(?<![\p{L}\p{N}])x\s?\d|\d\s?x(?![\p{L}\p{N}])|\d+\s?(?:túi|tui|gói|goi|bịch|bich|hộp|hop|chai|lon)(?![\p{L}\p{N}])/iu;

/** Đơn vị bán là một thùng/bao/túi trọn gói (giá của cả gói): chỉ khi đó khối lượng trong tên mới là khối lượng giá đang phủ. Đơn vị "kg" nghĩa là giá theo ký, không đổi được. */
const WHOLE_PACK_UNIT_RE = /^(?:thùng|thung|carton|bao|túi|tui|bịch|bich)$/iu;
export const isWholePackUnit = (unit: string | null | undefined): boolean => typeof unit === 'string' && WHOLE_PACK_UNIT_RE.test(unit.trim());

/**
 * Khối lượng tổng của gói sỉ theo gam, đọc từ tên ("Cà chua thùng 10kg" → 10000). Không đoán: tên có từ hai khối lượng trở lên
 * ("1kg - thùng 20kg"), có số lượng nhân ("2kg x 5 túi", "5 túi 2kg"), không đọc được hoặc ≤ 0 → null.
 */
export function b2bPackGrams(name: string): number | null {
  if (MULTIPLIER_RE.test(name)) return null;
  const all = [...name.matchAll(new RegExp(WEIGHT_SRC, 'giu'))];
  if (all.length !== 1) return null;
  const m = all[0]!;
  const n = Number(m[1]!.replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  const grams = m[2]!.toLowerCase() === 'kg' ? n * 1000 : n;
  return Number.isInteger(grams) ? grams : null;
}

export interface RetailPack {
  grams: number;
  label: string;
  price: number;
}

const packLabel = (g: number): string => (g >= 1000 && g % 1000 === 0 ? `${g / 1000}kg` : `${g}g`);

/**
 * Các gói lẻ từ một món sỉ: giá gói = giá sỉ theo gam × số gam × (1 + lãi), làm tròn lên bằng số nguyên (không dùng số thực: 80.500,00000000001 từng bị
 * làm tròn thành 81.000). Chỉ nhận số nguyên đồng; gói to hơn cả gói sỉ bị bỏ. `unit` là đơn vị bán của món sỉ: chỉ thùng/bao/túi (giá cả gói) mới đổi,
 * "kg" hay thiếu thì trả mảng rỗng. Tên không đọc được một khối lượng rõ ràng, giá sai, hay không còn gói nào hợp lệ cũng trả mảng rỗng (món đứng ngoài khu, chờ người xem).
 */
export function retailPacks(b2bName: string, b2bPriceVnd: number, unit: string | null | undefined, rules: RetailRules = DEFAULT_RETAIL_RULES): RetailPack[] {
  const total = b2bPackGrams(b2bName);
  if (total === null || !isWholePackUnit(unit) || !Number.isInteger(b2bPriceVnd) || b2bPriceVnd <= 0) return [];
  const bp = Math.round(rules.markupPct * 10_000);
  if (!Number.isInteger(rules.roundTo) || rules.roundTo <= 0 || bp < 0) return [];
  const out: RetailPack[] = [];
  for (const g of rules.packsG) {
    if (!Number.isInteger(g) || g <= 0 || g > total) continue;
    const num = BigInt(b2bPriceVnd) * BigInt(g) * BigInt(10_000 + bp);
    const den = BigInt(10_000) * BigInt(total) * BigInt(rules.roundTo);
    const price = Number((num + den - BigInt(1)) / den) * rules.roundTo;
    if (price < rules.minPackVnd) continue;
    out.push({ grams: g, label: packLabel(g), price });
  }
  return out;
}

/** Tên gói sỉ bỏ chữ sỉ ("Cà chua thùng 10kg" → "Cà chua"): phần khối lượng và từ thùng/sỉ ở cuối tên. */
export function stripB2bWords(name: string): string {
  return name
    .replace(/\(?\s*(?<![\p{L}\p{N}])(?:thùng|thung|sỉ|si|carton|bao(?=\s*\d))(?![\p{L}\p{N}])\s*\d*\s*(?:kg|g|gr)?\s*\)?/giu, ' ')
    .replace(PACK_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---- Vệ sinh ảnh (sẵn sàng đưa lên Cloudflare R2) ----

export type ImageIssue = 'MISSING' | 'NOT_HTTPS' | 'LOW_RES' | 'NOT_R2';
export interface ImageProbe {
  url: string | null | undefined;
  width?: number;
  height?: number;
}
export interface ImageHygieneOptions {
  /** Cạnh ngắn tối thiểu, px. */
  minShortSide?: number;
  /** Tên miền R2/CDN của Tubu; có thì ảnh ngoài các miền này bị gắn NOT_R2 (cần chép lên R2). Không đưa thì không kiểm. */
  r2Hosts?: readonly string[];
}

export interface ImageHygieneResult {
  ok: boolean;
  /** Ảnh dùng được (https, đủ nét) theo thứ tự đưa vào. */
  usable: string[];
  issues: { url: string | null; issue: ImageIssue }[];
}

/** Soát bộ ảnh một món: thiếu ảnh, không https, thấp độ phân giải (khi biết kích thước), chưa ở R2. `ok` chỉ khi có ít nhất một ảnh dùng được VÀ không lỗi nào. */
export function imageHygiene(images: readonly ImageProbe[], opts: ImageHygieneOptions = {}): ImageHygieneResult {
  const min = opts.minShortSide ?? 600;
  const issues: ImageHygieneResult['issues'] = [];
  const usable: string[] = [];
  const real = images.filter((i) => typeof i.url === 'string' && i.url.trim() !== '');
  if (real.length === 0) return { ok: false, usable, issues: [{ url: null, issue: 'MISSING' }] };
  for (const img of real) {
    const url = img.url!.trim();
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {
      /* không phải URL hợp lệ: coi như không https */
    }
    if (!/^https:\/\//i.test(url) || !host) {
      issues.push({ url, issue: 'NOT_HTTPS' });
      continue;
    }
    if (img.width !== undefined && img.height !== undefined && Math.min(img.width, img.height) < min) {
      issues.push({ url, issue: 'LOW_RES' });
      continue;
    }
    usable.push(url);
    if (opts.r2Hosts && opts.r2Hosts.length > 0 && !opts.r2Hosts.some((h) => host === h || host.endsWith(`.${h}`))) issues.push({ url, issue: 'NOT_R2' });
  }
  return { ok: usable.length > 0 && issues.length === 0, usable, issues };
}
