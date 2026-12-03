import { row, text } from '../admin-export';
import { CATALOG_DIFF_FLAG_LABELS, CATALOG_DIFF_TRIAGE, type CatalogDiffRow } from './pancake-catalog-diff';

export const CATALOG_DIFF_CSV_HEADERS = [
  'SKU',
  'Sản phẩm',
  'Biến thể',
  'Web đang bán',
  'Lý do tắt',
  'Giá lẻ web',
  'Giá KM web',
  'Giá lẻ Pancake',
  'Giá KM Pancake',
  'Tồn web',
  'Tồn Pancake',
  'Tồn đúng ra',
  'Lệch tồn',
  'Cờ',
  'Cách xử lý',
] as const;

const CHUNK_ROWS = 500;

const yesNo = (b: boolean | null): string => (b === null ? '' : b ? 'Có' : 'Không');

export function catalogDiffCsvRow(r: CatalogDiffRow): string {
  return row([
    text(r.sku),
    r.productName,
    r.variationName && r.variationName !== r.productName ? r.variationName : '',
    yesNo(r.webActive),
    r.webHold ?? '',
    r.webRetail,
    r.webSale,
    r.pancakeRetail,
    r.pancakeSale,
    r.webStock,
    r.pancakeStock,
    r.expectedStock,
    r.drift,
    r.flags.map((f) => CATALOG_DIFF_FLAG_LABELS[f]).join(' | '),
    r.flags.map((f) => CATALOG_DIFF_TRIAGE[f]).join(' '),
  ]);
}

/** Mọi dòng lệch (không cắt ở trần bảng). Ô chữ đi qua `row`/`text` nên tên mở đầu bằng = + - @ bị chặn thành chữ. */
export async function* catalogDiffCsvChunks(rows: readonly CatalogDiffRow[]): AsyncGenerator<string> {
  yield row([...CATALOG_DIFF_CSV_HEADERS]);
  for (let i = 0; i < rows.length; i += CHUNK_ROWS) yield rows.slice(i, i + CHUNK_ROWS).map(catalogDiffCsvRow).join('');
}
