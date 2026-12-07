import { PRICE_ANOMALY_MAX_VND } from '@tubutree/shared-types';

/**
 * So giá bán lẻ trong DB với bảng giá của chủ (CSV), chỉ tính toán thuần: không đọc/ghi DB, không in gì ra ngoài.
 * Chỉ đọc hai cột: SKU và giá bán lẻ. Mọi cột khác của bảng (kể cả cột giá riêng, tên khách) bị bỏ qua, không bao giờ đi vào kết quả.
 * Khối SQL sinh ra chỉ chứa giá trị lấy từ DB (id, sku) và số nguyên đã kiểm; không chữ nào từ CSV lọt vào đó.
 */

export interface SheetRow {
  sku: string;
  retailPrice: number;
}

export interface SheetParse {
  rows: SheetRow[];
  /** Số dòng (đánh số từ 1, tính cả dòng tiêu đề) bị bỏ vì thiếu SKU hoặc giá không đọc được. Không kèm nội dung dòng. */
  rejectedLines: number[];
  /** SKU xuất hiện nhiều lần với giá khác nhau: KHÔNG nằm trong `rows`, chủ phải chốt. */
  conflictingSkus: string[];
}

export interface DbPriceRow {
  id: string;
  sku: string;
  retailPrice: number;
  salePrice: number | null;
  pancakeId: string | null;
  fulfilment: string;
}

/** Vì sao một dòng lệch không được đưa vào SQL (`sql` = được đưa). Thứ tự ưu tiên = thứ tự khai báo. */
export type FixKind = 'sql' | 'unsafe_key' | 'bad_price' | 'pancake' | 'not_tubu' | 'sale_break' | 'big_change';

export interface PriceMismatch {
  id: string;
  sku: string;
  sheetPrice: number;
  dbPrice: number;
  dbSalePrice: number | null;
  kind: FixKind;
}

export interface PriceSheetDiff {
  compared: number;
  matched: number;
  mismatched: PriceMismatch[];
  missingInDb: string[];
  /** Số SKU có trong DB mà bảng giá không nhắc tới (chỉ số đếm, không liệt kê). */
  notInSheet: number;
}

export const INT32_MAX = 2_147_483_647;
/** Đổi giá quá ngần này lần (lên hoặc xuống) thì phải người xác nhận, không sinh SQL. */
export const MAX_PRICE_CHANGE_RATIO = 3;

const SAFE_SKU = /^[A-Za-z0-9._-]{1,64}$/;
const SAFE_ID = /^[A-Za-z0-9_-]{8,40}$/;

/** "1.250.000đ", "1,250,000", "1250000", "1 250 000 ₫" → số nguyên VND; còn lại null. */
export function parseVnd(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const t = raw.normalize('NFKC').replace(/[đĐ₫]|vnd/gi, '').replace(/\s+/g, '');
  if (/^\d+$/.test(t)) return Number(t);
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) return Number(t.replace(/[.,]/g, ''));
  return null;
}

/** Tách CSV đúng chuẩn: ô trong dấu nháy kép có thể chứa dấu phân cách, xuống dòng, CR; `""` là một dấu nháy. Trả mỗi bản ghi kèm dòng bắt đầu (từ 1). */
export function parseCsvRecords(text: string): { cells: string[]; line: number }[] {
  const src = text.replace(/^\uFEFF/, '');
  let q = false;
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  for (let end = 0; end < src.length; end++) {
    const ch = src[end]!;
    if (ch === '"') q = !q;
    else if (!q && (ch === '\n' || ch === '\r')) break;
    else if (!q && ch in counts) counts[ch]!++;
  }
  const delim = [',', ';', '\t'].reduce((best, d) => (counts[d]! > counts[best]! ? d : best), ',');

  const records: { cells: string[]; line: number }[] = [];
  let cells: string[] = [];
  let cur = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let touched = false;
  const endCell = () => {
    cells.push(cur);
    cur = '';
  };
  const endRecord = () => {
    endCell();
    if (touched || cells.some((c) => c.trim() !== '')) records.push({ cells, line: startLine });
    cells = [];
    touched = false;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else {
        if (ch === '\n') line++;
        cur += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
      touched = true;
    } else if (ch === delim) {
      endCell();
      touched = true;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRecord();
      line++;
      startLine = line;
    } else {
      cur += ch;
      touched = true;
    }
  }
  if (cur !== '' || cells.length > 0 || touched) endRecord();
  return records;
}

/** NFC, bỏ dấu, chữ thường, gộp khoảng trắng: "Giá  Bán Lẻ" và "gia ban le" là một. */
export const normalizeHeader = (h: string): string =>
  h
    .normalize('NFC')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/giu, 'd')
    .toLowerCase()
    .replace(/[\s\u200B-\u200D\uFEFF]+/gu, ' ')
    .trim();

const SKU_HEADERS = new Set(['sku', 'ma', 'ma sp', 'ma san pham']);
/** Cột giá xếp hạng: hạng 0 nói rõ "bán lẻ" thắng hạng 1 chung chung; hai cột cùng hạng cao nhất là mơ hồ nên từ chối. */
const PRICE_HEADER_RANKS: ReadonlyArray<ReadonlySet<string>> = [
  new Set(['gia ban le', 'gia le', 'retail', 'retail price', 'retail_price', 'retailprice']),
  new Set(['price', 'gia', 'gia ban']),
];

export function parseSheetCsv(text: string): SheetParse {
  const records = parseCsvRecords(text);
  const head = records[0];
  if (!head) throw new Error('Bảng giá rỗng');
  const names = head.cells.map(normalizeHeader);
  const skuCols = names.flatMap((n, i) => (SKU_HEADERS.has(n) ? [i] : []));
  if (skuCols.length !== 1) throw new Error(skuCols.length === 0 ? 'Bảng giá thiếu cột SKU' : 'Bảng giá có nhiều cột SKU: không biết cột nào đúng');
  let priceAt = -1;
  for (const rank of PRICE_HEADER_RANKS) {
    const cols = names.flatMap((n, i) => (rank.has(n) ? [i] : []));
    if (cols.length === 0) continue;
    if (cols.length > 1) throw new Error('Bảng giá có nhiều cột giá cùng hạng: không biết cột nào là giá bán lẻ');
    priceAt = cols[0]!;
    break;
  }
  if (priceAt < 0) throw new Error('Bảng giá thiếu cột giá bán lẻ (tiêu đề: "giá bán lẻ", "retail" hoặc "price")');
  const skuAt = skuCols[0]!;

  const first = new Map<string, number>();
  const conflicts = new Set<string>();
  const rejectedLines: number[] = [];
  for (const rec of records.slice(1)) {
    const sku = (rec.cells[skuAt] ?? '').trim();
    const price = parseVnd(rec.cells[priceAt]);
    if (!sku || price === null) {
      rejectedLines.push(rec.line);
      continue;
    }
    const prev = first.get(sku);
    if (prev === undefined) first.set(sku, price);
    else if (prev !== price) conflicts.add(sku);
  }
  const rows = [...first].filter(([sku]) => !conflicts.has(sku)).map(([sku, retailPrice]) => ({ sku, retailPrice }));
  return { rows, rejectedLines, conflictingSkus: [...conflicts] };
}

/** Quyết định dòng lệch có được đưa vào SQL không. Mọi lý do chặn đều để người xem xét, không có lý do nào bị lờ đi. */
export function classifyMismatch(m: Omit<PriceMismatch, 'kind'>, pancakeId: string | null, fulfilment: string): FixKind {
  if (!SAFE_SKU.test(m.sku) || !SAFE_ID.test(m.id)) return 'unsafe_key';
  if (!Number.isSafeInteger(m.sheetPrice) || m.sheetPrice <= PRICE_ANOMALY_MAX_VND || m.sheetPrice > INT32_MAX) return 'bad_price';
  if (pancakeId !== null) return 'pancake';
  if (fulfilment !== 'TUBU') return 'not_tubu';
  if (m.dbSalePrice !== null && m.dbSalePrice >= m.sheetPrice) return 'sale_break';
  const ratio = m.sheetPrice / m.dbPrice;
  if (!(m.dbPrice > 0) || ratio > MAX_PRICE_CHANGE_RATIO || ratio < 1 / MAX_PRICE_CHANGE_RATIO) return 'big_change';
  return 'sql';
}

export function diffPriceSheet(sheet: readonly SheetRow[], db: readonly DbPriceRow[]): PriceSheetDiff {
  const bySku = new Map(db.map((r) => [r.sku, r]));
  const mismatched: PriceMismatch[] = [];
  const missingInDb: string[] = [];
  let matched = 0;
  const inSheet = new Set<string>();
  for (const s of sheet) {
    inSheet.add(s.sku);
    const row = bySku.get(s.sku);
    if (!row) missingInDb.push(s.sku);
    else if (row.retailPrice === s.retailPrice) matched++;
    else {
      const base = { id: row.id, sku: row.sku, sheetPrice: s.retailPrice, dbPrice: row.retailPrice, dbSalePrice: row.salePrice };
      mismatched.push({ ...base, kind: classifyMismatch(base, row.pancakeId, row.fulfilment) });
    }
  }
  return { compared: sheet.length, matched, mismatched, missingInDb, notInSheet: db.filter((r) => !inSheet.has(r.sku)).length };
}

/**
 * Khối SQL cho các dòng `kind === 'sql'`, chỉ để IN RA (script không bao giờ chạy). Mỗi dòng là một khối DO riêng khoá id + sku + giá cũ + giá bán cũ + chưa gắn Pancake và
 * báo lỗi nếu số dòng sửa khác 1; `\set ON_ERROR_STOP on` làm lỗi đầu tiên huỷ cả giao dịch. Chỉ dùng id/sku lấy từ DB (đã kiểm ký tự) và số nguyên: không chữ nào từ CSV.
 */
export function priceFixSql(mismatched: readonly PriceMismatch[]): { statements: string[]; block: string } {
  const statements: string[] = [];
  for (const m of mismatched) {
    if (m.kind !== 'sql') continue;
    const sale = m.dbSalePrice === null ? 'NULL' : String(m.dbSalePrice);
    statements.push(
      [
        'DO $$ DECLARE n int; BEGIN',
        `  UPDATE "variations" SET "retailPrice" = ${m.sheetPrice} WHERE "id" = '${m.id}' AND "sku" = '${m.sku}' AND "retailPrice" = ${m.dbPrice} AND "salePrice" IS NOT DISTINCT FROM ${sale} AND "pancakeId" IS NULL;`,
        '  GET DIAGNOSTICS n = ROW_COUNT;',
        `  IF n <> 1 THEN RAISE EXCEPTION 'dong % cap nhat % dong (can dung 1)', ${statements.length + 1}, n; END IF;`,
        'END $$;',
      ].join('\n'),
    );
  }
  const block = statements.length === 0 ? '' : ['\\set ON_ERROR_STOP on', 'BEGIN;', ...statements, 'COMMIT;'].join('\n');
  return { statements, block };
}

/** Chữ lấy từ CSV để in ra báo cáo: bỏ ký tự điều khiển/xuống dòng/CR, cắt ngắn, bọc JSON. Không bao giờ đặt vào khối SQL. */
// eslint-disable-next-line no-control-regex -- cố ý: loại ký tự điều khiển khỏi chữ đưa vào báo cáo
const UNSAFE_TEXT = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]', 'g');

export function safeText(s: string): string {
  return JSON.stringify(s.replace(UNSAFE_TEXT, ' ').slice(0, 80));
}
