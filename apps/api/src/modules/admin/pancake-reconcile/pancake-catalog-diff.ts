import { PRICE_ANOMALY_MAX_VND } from '@tubutree/shared-types';
import { payloadId, payloadQuantity, payloadRemoved } from '../../integrations/pancake/pancake-payload';
import { isRecord, positivePrice, sanePrice, variationsOf } from '../../integrations/pancake/pancake-sync.service';
import type { PancakeProductDTO } from '../../integrations/pancake/pancake.types';

/** Thứ tự = độ nặng (nặng trước). HIDDEN_ON_PANCAKE chỉ để biết: cửa hàng cố ý bỏ qua cờ ẩn của Pancake. */
export const CATALOG_DIFF_FLAGS = ['REMOVED_ON_PANCAKE', 'MISSING_ON_PANCAKE', 'PRICE_DIFF', 'OFF_ON_WEB', 'MISSING_ON_WEB', 'STOCK_DIFF', 'HIDDEN_ON_PANCAKE'] as const;
export type CatalogDiffFlag = (typeof CATALOG_DIFF_FLAGS)[number];

export const CATALOG_DIFF_MAX_ROWS = 500;
export const CATALOG_DIFF_DRIFT_DEFAULT = 2;

/** Một biến thể như Pancake báo ngay lúc đọc (không qua DB cửa hàng). */
export interface PancakeSeenVariation {
  id: string;
  productId: string | null;
  productName: string;
  sku: string;
  removed: boolean;
  hidden: boolean;
  /** Giá lẻ đọc được và > ngưỡng giá lỗi; null = Pancake không gửi giá dùng được. */
  retail: number | null;
  /** Giá khuyến mãi sau cùng luật với đồng bộ (dương, > ngưỡng lỗi, thấp hơn giá lẻ); null = không có. `undefined` = Pancake không gửi trường này. */
  sale: number | null | undefined;
  remain: number | null;
}

export function seenVariationsOf(products: readonly unknown[]): PancakeSeenVariation[] {
  const out: PancakeSeenVariation[] = [];
  for (const row of products) {
    if (!isRecord(row)) continue;
    const p = row as unknown as PancakeProductDTO;
    const productId = payloadId(p.id) ?? payloadId(p.product_id);
    const productRemoved = payloadRemoved(p.is_removed);
    for (const v of variationsOf(p)) {
      const id = payloadId(v.id);
      if (!id) continue;
      const retail = sanePrice(v.retail_price);
      let sale: number | null | undefined;
      if (v.sale_price === undefined) sale = undefined;
      else {
        const s = positivePrice(v.sale_price);
        sale = s !== null && s > PRICE_ANOMALY_MAX_VND && retail !== null && s < retail ? s : null;
      }
      out.push({
        id,
        productId,
        productName: typeof p.name === 'string' ? p.name : '',
        sku: typeof v.sku === 'string' ? v.sku : '',
        removed: productRemoved || payloadRemoved(v.is_removed),
        hidden: v.is_hidden === true,
        retail,
        sale,
        remain: payloadQuantity(v.remain_quantity),
      });
    }
  }
  return out;
}

export const CATALOG_DIFF_WEB_SELECT = {
  id: true,
  sku: true,
  name: true,
  pancakeId: true,
  retailPrice: true,
  salePrice: true,
  stock: true,
  reservedStock: true,
  pancakeStock: true,
  isActive: true,
  pancakeHold: true,
  product: { select: { id: true, name: true, isActive: true } },
} as const;

export interface WebVariationForDiff {
  id: string;
  sku: string;
  name: string;
  pancakeId: string | null;
  retailPrice: number;
  salePrice: number | null;
  stock: number;
  reservedStock: number;
  /** Số Pancake ở lần đồng bộ gần nhất (null = chưa đồng bộ). */
  pancakeStock?: number | null;
  isActive: boolean;
  pancakeHold: string | null;
  product: { id: string; name: string; isActive: boolean };
}

export interface CatalogDiffRow {
  flags: CatalogDiffFlag[];
  sku: string;
  productName: string;
  variationName: string;
  pancakeId: string | null;
  webActive: boolean | null;
  webHold: string | null;
  webRetail: number | null;
  webSale: number | null;
  pancakeRetail: number | null;
  pancakeSale: number | null;
  webStock: number | null;
  pancakeStock: number | null;
  expectedStock: number | null;
  drift: number | null;
}

const effectiveWebSale = (v: WebVariationForDiff): number | null => (v.salePrice !== null && v.salePrice < v.retailPrice ? v.salePrice : null);

const severity = (r: CatalogDiffRow): number => CATALOG_DIFF_FLAGS.indexOf(r.flags[0]!);

/**
 * So danh mục Pancake (đọc trực tiếp) với biến thể đã gắn Pancake của cửa hàng. Hàm thuần, không ghi gì.
 * Chỉ xét biến thể thuộc sản phẩm kho Tubu (đã lọc ở nguồn). Giá/tồn chỉ so khi cửa hàng đang bán biến thể đó và Pancake còn bán nó.
 */
export function diffCatalog(pancake: readonly PancakeSeenVariation[], web: readonly WebVariationForDiff[], minDrift = CATALOG_DIFF_DRIFT_DEFAULT): CatalogDiffRow[] {
  const byPancake = new Map(pancake.map((p) => [p.id, p]));
  const linkedWeb = new Set<string>();
  const rows: CatalogDiffRow[] = [];
  for (const v of web) {
    if (!v.pancakeId) continue;
    linkedWeb.add(v.pancakeId);
    const sold = v.isActive && v.product.isActive;
    const p = byPancake.get(v.pancakeId);
    const flags: CatalogDiffFlag[] = [];
    let drift: number | null = null;
    let expected: number | null = null;
    if (!p) {
      if (sold) flags.push('MISSING_ON_PANCAKE');
    } else if (p.removed) {
      if (sold) flags.push('REMOVED_ON_PANCAKE');
    } else {
      // Biến thể bị đồng bộ giữ vì thiếu giá (quà 0đ...) thì Pancake cũng không có giá bán: không phải "Pancake còn bán".
      if (!v.isActive && p.retail !== null) flags.push('OFF_ON_WEB');
      if (sold) {
        if (p.retail !== null) {
          // Pancake không gửi giá KM mà web đang giữ cặp gạch ngang (giá KM web = giá lẻ Pancake, giá lẻ web cao hơn): đồng bộ cố ý giữ, không phải lệch.
          const keptStrike = p.sale === undefined && v.salePrice !== null && v.salePrice === p.retail && v.retailPrice > p.retail;
          const salePancake = p.sale === undefined ? effectiveWebSale(v) : p.sale;
          if (!keptStrike && (v.retailPrice !== p.retail || effectiveWebSale(v) !== salePancake)) flags.push('PRICE_DIFF');
        }
        if (p.remain !== null) {
          // Cùng công thức applyPancakeStock: số Pancake giảm bao nhiêu thì nhả bấy nhiêu giữ chỗ (đơn đã đẩy Pancake mà web chưa đồng bộ không phải lệch).
          const released = v.pancakeStock != null ? Math.max(0, v.pancakeStock - p.remain) : 0;
          const reserved = v.pancakeStock != null ? Math.max(0, v.reservedStock - released) : v.reservedStock;
          expected = Math.max(0, p.remain - reserved);
          drift = v.stock - expected;
          if (Math.abs(drift) > minDrift) flags.push('STOCK_DIFF');
        }
        if (p.hidden) flags.push('HIDDEN_ON_PANCAKE');
      }
    }
    if (flags.length === 0) continue;
    rows.push({
      flags: CATALOG_DIFF_FLAGS.filter((f) => flags.includes(f)),
      sku: v.sku,
      productName: v.product.name,
      variationName: v.name,
      pancakeId: v.pancakeId,
      webActive: v.isActive,
      webHold: v.pancakeHold,
      webRetail: v.retailPrice,
      webSale: effectiveWebSale(v),
      pancakeRetail: p?.retail ?? null,
      pancakeSale: p?.sale ?? null,
      webStock: v.stock,
      pancakeStock: p?.remain ?? null,
      expectedStock: expected,
      drift,
    });
  }
  for (const p of pancake) {
    if (linkedWeb.has(p.id) || p.removed || p.retail === null) continue;
    rows.push({
      flags: ['MISSING_ON_WEB'],
      sku: p.sku,
      productName: p.productName,
      variationName: '',
      pancakeId: p.id,
      webActive: null,
      webHold: null,
      webRetail: null,
      webSale: null,
      pancakeRetail: p.retail,
      pancakeSale: p.sale ?? null,
      webStock: null,
      pancakeStock: p.remain,
      expectedStock: null,
      drift: null,
    });
  }
  return rows.sort((a, b) => severity(a) - severity(b) || Math.abs(b.drift ?? 0) - Math.abs(a.drift ?? 0) || a.sku.localeCompare(b.sku));
}

export interface CatalogDiffReport {
  generatedAt: string;
  minDrift: number;
  pancakeVariations: number;
  webLinked: number;
  counts: Record<CatalogDiffFlag, number> & { withIssues: number };
  rows: CatalogDiffRow[];
  truncated: boolean;
}

export function buildCatalogDiffReport(rows: readonly CatalogDiffRow[], meta: { pancakeVariations: number; webLinked: number; minDrift: number; now: Date; flag?: CatalogDiffFlag }): CatalogDiffReport {
  const counts = { withIssues: rows.length } as CatalogDiffReport['counts'];
  for (const f of CATALOG_DIFF_FLAGS) counts[f] = rows.filter((r) => r.flags.includes(f)).length;
  const shown = meta.flag ? rows.filter((r) => r.flags.includes(meta.flag!)) : rows;
  return {
    generatedAt: meta.now.toISOString(),
    minDrift: meta.minDrift,
    pancakeVariations: meta.pancakeVariations,
    webLinked: meta.webLinked,
    counts,
    rows: shown.slice(0, CATALOG_DIFF_MAX_ROWS),
    truncated: shown.length > CATALOG_DIFF_MAX_ROWS,
  };
}

/** Chữ hiện cho người vận hành (chip ở màn và cột "Cờ" trong CSV). */
export const CATALOG_DIFF_FLAG_LABELS: Record<CatalogDiffFlag, string> = {
  REMOVED_ON_PANCAKE: 'Pancake đã xoá, web còn bán',
  MISSING_ON_PANCAKE: 'Web còn bán, không thấy trên Pancake',
  PRICE_DIFF: 'Lệch giá',
  OFF_ON_WEB: 'Pancake còn bán, web đang tắt',
  MISSING_ON_WEB: 'Có trên Pancake, chưa có trên web',
  STOCK_DIFF: 'Lệch tồn',
  HIDDEN_ON_PANCAKE: 'Ẩn trên StoreCake (web bỏ qua cờ này)',
};

export const CATALOG_DIFF_TRIAGE: Record<CatalogDiffFlag, string> = {
  REMOVED_ON_PANCAKE: 'Khách vẫn mua được món Pancake đã xoá: chạy "Đồng bộ danh mục Pancake" (sẽ tự tắt); vẫn còn thì tắt biến thể.',
  MISSING_ON_PANCAKE: 'Mã Pancake của biến thể không còn trong danh mục: kiểm lại mã gắn hoặc tắt biến thể.',
  PRICE_DIFF: 'Giá hai bên khác nhau: sửa đúng giá ở Pancake rồi chạy "Đồng bộ danh mục Pancake". Giá web sửa tay sẽ bị ghi đè ở lượt đồng bộ sau.',
  OFF_ON_WEB: 'Pancake còn bán nhưng web đang tắt: nếu không chủ ý thì bật lại biến thể (cột "Lý do tắt" cho biết do đồng bộ hay do người).',
  MISSING_ON_WEB: 'Món có trên Pancake chưa lên web: chạy "Đồng bộ danh mục Pancake"; vẫn thiếu thì kiểm nhóm hàng/giá trên Pancake.',
  STOCK_DIFF: 'Tồn hai bên lệch: đếm lại kệ rồi sửa ở Pancake, chờ lượt đồng bộ kế tiếp.',
  HIDDEN_ON_PANCAKE: 'Chỉ để biết: web không dùng cờ ẩn của Pancake. Muốn ngừng bán trên web thì tắt biến thể ở web.',
};
