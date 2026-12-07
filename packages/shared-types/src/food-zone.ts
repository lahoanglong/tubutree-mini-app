/**
 * Khu Thực phẩm B2C "Giao bởi Chợ Deli": phần thuần dùng chung cho API, Mini App và web.
 * Không đọc đồng hồ, mạng, DB. Hàng Chợ Deli là hàng sỉ (thùng 10kg); đây là lớp đổi sang gói lẻ gia đình và nhận biết đối tác giao.
 */

export const FULFILLMENT_PARTNER_CHODELI = 'CHODELI';
export const CHODELI_SKU_PREFIX = 'CDL-';
export const FOOD_PARTNER_BADGE = 'Giao bởi Chợ Deli';

export const isChodeliSku = (sku: string | null | undefined): boolean => typeof sku === 'string' && sku.startsWith(CHODELI_SKU_PREFIX) && sku.length > CHODELI_SKU_PREFIX.length;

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

const PACK_RE = /(\d+(?:[.,]\d+)?)\s?(kg|g|gr)\b/iu;

/** Khối lượng tổng của gói sỉ theo gam, đọc từ tên ("Cà chua thùng 10kg" → 10000); không đọc được hoặc ≤ 0 → null (không đoán). */
export function b2bPackGrams(name: string): number | null {
  const m = PACK_RE.exec(name);
  if (!m) return null;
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
 * Các gói lẻ từ một món sỉ: giá gói = giá sỉ theo gam × số gam × (1 + lãi), làm tròn lên. Chỉ nhận số nguyên đồng; gói to hơn cả gói sỉ bị bỏ.
 * Gói sỉ không đọc được khối lượng, giá sai, hay không còn gói nào hợp lệ thì trả mảng rỗng (món đứng ngoài khu, chờ người xem).
 */
export function retailPacks(b2bName: string, b2bPriceVnd: number, rules: RetailRules = DEFAULT_RETAIL_RULES): RetailPack[] {
  const total = b2bPackGrams(b2bName);
  if (total === null || !Number.isInteger(b2bPriceVnd) || b2bPriceVnd <= 0) return [];
  const out: RetailPack[] = [];
  for (const g of rules.packsG) {
    if (!Number.isInteger(g) || g <= 0 || g > total) continue;
    const raw = (b2bPriceVnd / total) * g * (1 + rules.markupPct);
    const price = Math.ceil(raw / rules.roundTo) * rules.roundTo;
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
