import {
  CHODELI_BRAND,
  CHODELI_SKU_PREFIX,
  claimsIn,
  FLOWER_STOREFRONT_SLUG,
  isFlowerProductSlug,
  parseQuickSpecs,
  QUICK_SPECS_VERSION,
  quickSpecsTexts,
  type QuickSpecs,
} from '@tubutree/shared-types';

/**
 * Nhập thông số nhanh (Quick-Specs) từ tệp JSON đã soạn (mô tả thật của Chợ Deli, bài đăng chính chủ Facebook/Instagram/TikTok của La Vie Est Belle)
 * vào `products.quickSpecs`. Lõi THUẦN cho kế hoạch (`planQuickSpecsImport`); CLI đọc DB, in kế hoạch, và chỉ ghi khi có `--apply`.
 *
 * Tệp: `{ "items": [ { "slug" | "sku": "...", "quickSpecs": { "kind": "food" | "flower", ... }, "imageIllustrative"?: boolean } ] }`. Thiếu `v` thì coi
 * là phiên bản hiện hành. Mỗi dòng phải đúng khu: thông số Hoa chỉ cho sản phẩm Hoa (slug `lveb-…` hoặc gian hàng La Vie Est Belle), thông số Thực
 * phẩm chỉ cho món Chợ Deli. Chữ khách đọc đi qua cùng bộ chặn tuyên bố của Tubu (`claimsIn`, mức strict): vi phạm thì bỏ cả dòng, không vá nửa chừng.
 * Ghi lại cùng giá trị là không làm gì: chạy lại tệp bao nhiêu lần cũng ra cùng DB.
 */

export const QUICK_SPECS_IMPORT_MAX_ITEMS = 5000;

export interface QuickSpecsTarget {
  id: string;
  slug: string;
  brand: string;
  storefrontSlug: string | null;
  skus: string[];
  quickSpecs: unknown;
  imageIllustrative: boolean;
}

export type QuickSpecsRejectReason =
  | 'BAD_ROW'
  | 'NOT_FOUND'
  | 'AMBIGUOUS'
  | 'INVALID_SPECS'
  | 'KIND_MISMATCH'
  | 'CLAIM'
  | 'DUPLICATE';

export interface QuickSpecsWrite {
  productId: string;
  slug: string;
  quickSpecs: QuickSpecs;
  imageIllustrative?: boolean;
}

export interface QuickSpecsImportPlan {
  write: QuickSpecsWrite[];
  unchanged: number;
  reject: { row: number; key: string; reason: QuickSpecsRejectReason; detail?: string }[];
}

export interface QuickSpecsRow {
  slug?: string;
  sku?: string;
  quickSpecs: unknown;
  imageIllustrative?: boolean;
}

/** Vỏ tệp → các dòng; vỏ sai là ném (một tệp hỏng không bao giờ đọc thành "không có gì để nhập"). */
export function readQuickSpecsFile(json: unknown): QuickSpecsRow[] {
  const items = (json as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) throw new Error('tệp phải có dạng { "items": [...] }');
  if (items.length > QUICK_SPECS_IMPORT_MAX_ITEMS)
    throw new Error(`tối đa ${QUICK_SPECS_IMPORT_MAX_ITEMS} dòng mỗi tệp`);
  return items.map((raw) => {
    const o =
      raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    return {
      ...(typeof o.slug === 'string' && o.slug.trim() ? { slug: o.slug.trim() } : {}),
      ...(typeof o.sku === 'string' && o.sku.trim() ? { sku: o.sku.trim() } : {}),
      quickSpecs: o.quickSpecs,
      ...(typeof o.imageIllustrative === 'boolean'
        ? { imageIllustrative: o.imageIllustrative }
        : {}),
    };
  });
}

export const isFlowerTarget = (t: Pick<QuickSpecsTarget, 'slug' | 'storefrontSlug'>): boolean =>
  isFlowerProductSlug(t.slug) || t.storefrontSlug === FLOWER_STOREFRONT_SLUG;
export const isFoodTarget = (t: Pick<QuickSpecsTarget, 'brand' | 'skus'>): boolean =>
  t.brand === CHODELI_BRAND || t.skus.some((s) => s.startsWith(CHODELI_SKU_PREFIX));

/** Chuỗi so sánh ổn định: khoá theo thứ tự chữ cái ở mọi tầng. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

export function planQuickSpecsImport(
  rows: readonly QuickSpecsRow[],
  targets: readonly QuickSpecsTarget[],
): QuickSpecsImportPlan {
  const bySlug = new Map(targets.map((t) => [t.slug, t]));
  const bySku = new Map(targets.flatMap((t) => t.skus.map((s) => [s, t] as const)));
  const plan: QuickSpecsImportPlan = { write: [], unchanged: 0, reject: [] };
  const done = new Set<string>();
  const reject = (row: number, key: string, reason: QuickSpecsRejectReason, detail?: string) =>
    plan.reject.push({ row, key, reason, ...(detail ? { detail } : {}) });
  rows.forEach((row, i) => {
    const n = i + 1;
    const key = row.slug ?? row.sku ?? '(trống)';
    if (!row.slug && !row.sku) return reject(n, key, 'BAD_ROW', 'thiếu slug hoặc sku');
    const a = row.slug ? bySlug.get(row.slug) : undefined;
    const b = row.sku ? bySku.get(row.sku) : undefined;
    if (a && b && a.id !== b.id)
      return reject(n, key, 'AMBIGUOUS', 'slug và sku chỉ hai sản phẩm khác nhau');
    const target = a ?? b;
    if (!target) return reject(n, key, 'NOT_FOUND');
    if (done.has(target.id)) return reject(n, key, 'DUPLICATE');
    done.add(target.id);
    const raw =
      row.quickSpecs && typeof row.quickSpecs === 'object' && !Array.isArray(row.quickSpecs)
        ? { v: QUICK_SPECS_VERSION, ...(row.quickSpecs as object) }
        : row.quickSpecs;
    const specs = parseQuickSpecs(raw);
    if (!specs) return reject(n, key, 'INVALID_SPECS');
    if (specs.kind === 'flower' ? !isFlowerTarget(target) : !isFoodTarget(target))
      return reject(n, key, 'KIND_MISMATCH', `thông số ${specs.kind} cho sản phẩm khác khu`);
    const claims = [...new Set(quickSpecsTexts(specs).flatMap((t) => claimsIn(t, 'strict')))];
    if (claims.length > 0) return reject(n, key, 'CLAIM', claims.join(','));
    const sameSpecs = stable(parseQuickSpecs(target.quickSpecs)) === stable(specs);
    const illustrative =
      row.imageIllustrative !== undefined && row.imageIllustrative !== target.imageIllustrative
        ? row.imageIllustrative
        : undefined;
    if (sameSpecs && illustrative === undefined) {
      plan.unchanged += 1;
      return;
    }
    plan.write.push({
      productId: target.id,
      slug: target.slug,
      quickSpecs: specs,
      ...(illustrative !== undefined ? { imageIllustrative: illustrative } : {}),
    });
  });
  return plan;
}
