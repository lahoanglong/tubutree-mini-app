import type { Prisma } from '@prisma/client';
import { PRICE_ANOMALY_MAX_VND, variationPriceAnomalies, type PriceAnomaly } from '@tubutree/shared-types';
import { isPublicProduct } from './public-product';

/**
 * Phân loại mang giá bán thật: giá niêm yết và giá đang bán (nếu có) đều lớn hơn `PRICE_ANOMALY_MAX_VND`. Phân loại 0đ hay 880đ (giá lỗi sót từ
 * đồng bộ) không vào thẻ, trang chi tiết hay bộ lọc còn hàng, nên khách không thấy giá lỗi và không có nút mua trên giá đó.
 */
export const SANE_PRICE_VARIATION_WHERE = {
  retailPrice: { gt: PRICE_ANOMALY_MAX_VND },
  OR: [{ salePrice: null }, { salePrice: { gt: PRICE_ANOMALY_MAX_VND } }],
} satisfies Prisma.VariationWhereInput;

/** Phân loại khách được thấy: đang bán và mang giá bán thật. */
export const PUBLIC_VARIATION_WHERE = { isActive: true, ...SANE_PRICE_VARIATION_WHERE } satisfies Prisma.VariationWhereInput;

/**
 * Dòng giỏ không được đặt vì giá lỗi: đơn giá không dương, hoặc giá thường từ 1.000đ trở xuống. Giá Giờ vàng được thấp dưới 1.000đ (ưu đãi chủ ý),
 * nên với dòng Giờ vàng chỉ xét giá gạch, tức giá thường của phân loại. Dòng giỏ luôn mang `listUnitPrice` và `isFlash`; dòng thiếu trường nào
 * thì chỉ bỏ phép kiểm cần trường đó.
 */
export function unpricedCheckoutLine(l: { unitPrice: number; listUnitPrice?: number; isFlash?: boolean }): boolean {
  if (!(l.unitPrice > 0)) return true;
  if (l.isFlash === false && l.unitPrice <= PRICE_ANOMALY_MAX_VND) return true;
  return l.listUnitPrice !== undefined && l.listUnitPrice <= PRICE_ANOMALY_MAX_VND;
}

/** Lỗi giá của một sản phẩm cho admin: gộp lỗi của mọi phân loại đang bán; giá thấp xếp trước giảm giá sai. */
export function productPriceIssue(variations: readonly { retailPrice: number; salePrice: number | null }[]): PriceAnomaly | null {
  const found = new Set(variations.flatMap((v) => variationPriceAnomalies(v)));
  return found.has('low_price') ? 'low_price' : found.has('invalid_discount') ? 'invalid_discount' : null;
}

export interface PriceHygieneRow {
  sku: string;
  pancakeId: string | null;
  retailPrice: number;
  salePrice: number | null;
  isActive: boolean;
  product: { name: string; slug: string; isActive: boolean; approvalStatus: string };
}

export interface PriceHygieneFinding {
  sku: string;
  pancakeId: string | null;
  productName: string;
  productSlug: string;
  retailPrice: number;
  salePrice: number | null;
  anomalies: PriceAnomaly[];
  /** Phân loại đang bán của sản phẩm công khai: trước bộ chặn giá, khách thấy đúng giá lỗi này. */
  customerFacing: boolean;
}

export interface PriceHygieneReport {
  scanned: number;
  flagged: number;
  customerFacing: number;
  byKind: Record<PriceAnomaly, number>;
  /** Khách thấy trước, giá thấp trước giảm giá sai, rồi theo tên. */
  findings: PriceHygieneFinding[];
}

/** Báo cáo giá lỗi của mọi phân loại (kể cả đang ẩn) cho script kiểm chỉ đọc. */
export function priceHygieneReport(rows: readonly PriceHygieneRow[]): PriceHygieneReport {
  const byKind: Record<PriceAnomaly, number> = { low_price: 0, invalid_discount: 0 };
  const findings: PriceHygieneFinding[] = [];
  for (const r of rows) {
    const anomalies = variationPriceAnomalies(r);
    if (anomalies.length === 0) continue;
    for (const a of anomalies) byKind[a] += 1;
    findings.push({
      sku: r.sku,
      pancakeId: r.pancakeId,
      productName: r.product.name,
      productSlug: r.product.slug,
      retailPrice: r.retailPrice,
      salePrice: r.salePrice,
      anomalies,
      customerFacing: r.isActive && isPublicProduct(r.product),
    });
  }
  findings.sort(
    (a, b) =>
      Number(b.customerFacing) - Number(a.customerFacing) ||
      Number(b.anomalies.includes('low_price')) - Number(a.anomalies.includes('low_price')) ||
      a.productName.localeCompare(b.productName, 'vi') ||
      a.sku.localeCompare(b.sku),
  );
  return { scanned: rows.length, flagged: findings.length, customerFacing: findings.filter((f) => f.customerFacing).length, byKind, findings };
}

const CSV_HEADER = ['pancake_id', 'sku', 'san_pham', 'slug', 'gia_goc_hien_tai', 'gia_ban_hien_tai', 'loi', 'dang_ban', 'gia_goc_moi', 'gia_ban_moi'];

function csvCell(v: string | number | null): string {
  let s = v === null ? '' : String(v);
  // Ô bắt đầu bằng = + - @ hoặc TAB/CR bị Excel hiểu là công thức: thêm dấu nháy đơn đầu ô.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Tệp CSV (UTF-8 có BOM, xuống dòng CRLF) liệt kê phân loại giá lỗi để người có quyền sửa giá trên Pancake. Hai cột `gia_*_moi` để trống:
 * giá do chủ quyết, script không tự đề xuất hay ghi số nào.
 */
export function priceHygieneCsv(findings: readonly PriceHygieneFinding[]): string {
  const rows = findings.map((f) =>
    [f.pancakeId, f.sku, f.productName, f.productSlug, f.retailPrice, f.salePrice, f.anomalies.join('|'), f.customerFacing ? 'co' : 'khong', '', ''].map(csvCell).join(','),
  );
  return `\uFEFF${[CSV_HEADER.join(','), ...rows].join('\r\n')}`;
}
