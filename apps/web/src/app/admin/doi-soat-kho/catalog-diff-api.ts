import { apiDownload, apiFetch } from '@/lib/client-api';

/** Cờ lệch Pancake ↔ web, nặng trước (`CATALOG_DIFF_FLAGS` ở `apps/api/src/modules/admin/pancake-reconcile/pancake-catalog-diff.ts`). */
export type CatalogDiffFlag = 'REMOVED_ON_PANCAKE' | 'MISSING_ON_PANCAKE' | 'PRICE_DIFF' | 'OFF_ON_WEB' | 'MISSING_ON_WEB' | 'STOCK_DIFF' | 'HIDDEN_ON_PANCAKE';
export const CATALOG_DIFF_FLAGS: readonly CatalogDiffFlag[] = ['REMOVED_ON_PANCAKE', 'MISSING_ON_PANCAKE', 'PRICE_DIFF', 'OFF_ON_WEB', 'MISSING_ON_WEB', 'STOCK_DIFF', 'HIDDEN_ON_PANCAKE'];
export const CATALOG_DIFF_TAB = 'pancake-web';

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

/** `GET /admin/pancake-reconcile/catalog-diff` (chỉ ADMIN, chỉ đọc; API đọc Pancake trực tiếp và giữ kết quả 5 phút). */
export interface CatalogDiffReport {
  generatedAt: string;
  minDrift: number;
  pancakeVariations: number;
  webLinked: number;
  counts: Record<CatalogDiffFlag, number> & { withIssues: number };
  rows: CatalogDiffRow[];
  truncated: boolean;
}

const params = (flag: CatalogDiffFlag | null, fresh = false) => {
  const sp = new URLSearchParams();
  if (flag) sp.set('flag', flag);
  if (fresh) sp.set('fresh', '1');
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
};

export const getCatalogDiff = (flag: CatalogDiffFlag | null, fresh = false) => apiFetch<CatalogDiffReport>(`/admin/pancake-reconcile/catalog-diff${params(flag, fresh)}`);

/** CSV (BOM UTF-8) của MỌI dòng lệch (lọc theo `flag` nếu có), kèm cột "Cách xử lý". */
export const downloadCatalogDiffCsv = (flag: CatalogDiffFlag | null) =>
  apiDownload(`/admin/pancake-reconcile/catalog-diff/export${params(flag)}`, 'doi-soat-pancake-web.csv');
