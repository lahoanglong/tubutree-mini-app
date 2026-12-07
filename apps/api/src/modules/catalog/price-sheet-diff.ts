/**
 * So giá bán lẻ trong DB với bảng giá của chủ (CSV), chỉ tính toán thuần: không đọc/ghi DB, không in gì ra ngoài.
 * Chỉ đọc hai cột: SKU và giá bán lẻ. Mọi cột khác của bảng (kể cả cột giá riêng, tên khách) bị bỏ qua, không bao giờ đi vào kết quả.
 */

export interface SheetRow {
  sku: string;
  retailPrice: number;
}

export interface SheetParse {
  rows: SheetRow[];
  /** Số dòng (đánh số từ 1, tính cả dòng tiêu đề) bị bỏ vì thiếu SKU hoặc giá không đọc được. Không kèm nội dung dòng. */
  rejectedLines: number[];
  /** SKU xuất hiện nhiều lần trong bảng với giá khác nhau: không đối chiếu được, chủ phải chốt. */
  conflictingSkus: string[];
}

export interface DbPriceRow {
  sku: string;
  retailPrice: number;
  salePrice: number | null;
}

export interface PriceMismatch {
  sku: string;
  sheetPrice: number;
  dbPrice: number;
  /** Giá đang bán sẽ bằng hoặc cao hơn giá gốc mới: sửa giá gốc xong phải xem lại giá bán. */
  salePriceWouldBreak: boolean;
}

export interface PriceSheetDiff {
  compared: number;
  matched: number;
  mismatched: PriceMismatch[];
  missingInDb: string[];
  /** Số SKU có trong DB mà bảng giá không nhắc tới (chỉ số đếm, không liệt kê). */
  notInSheet: number;
}

const SKU_HEADER = /^(sku|ma|mã|mã sp|ma sp|mã sản phẩm|ma san pham)$/i;
const PRICE_HEADER = /^(price|retail|retail_price|retailprice|gia|giá|gia ban le|giá bán lẻ|gia le|giá lẻ)$/i;
const SAFE_SKU = /^[A-Za-z0-9._-]{1,64}$/;

/** "1.250.000đ", "1,250,000", "1250000", "1 250 000 ₫" → số nguyên VND; còn lại null. */
export function parseVnd(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const t = raw.normalize('NFKC').replace(/[đĐ₫]|vnd/gi, '').replace(/\s+/g, '');
  if (/^\d+$/.test(t)) return Number(t);
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) return Number(t.replace(/[.,]/g, ''));
  return null;
}

function splitLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

export function parseSheetCsv(text: string): SheetParse {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const head = lines[0] ?? '';
  const delim = [';', '\t', ','].reduce((best, d) => (head.split(d).length > head.split(best).length ? d : best), ',');
  const cols = splitLine(head, delim);
  const skuAt = cols.findIndex((c) => SKU_HEADER.test(c));
  const priceAt = cols.findIndex((c) => PRICE_HEADER.test(c));
  if (skuAt < 0 || priceAt < 0) throw new Error('Bảng giá cần cột SKU và cột giá bán lẻ (tiêu đề: sku, price hoặc "giá bán lẻ")');
  const seen = new Map<string, number>();
  const conflicts = new Set<string>();
  const rows: SheetRow[] = [];
  const rejectedLines: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]!.trim()) continue;
    const cells = splitLine(lines[i]!, delim);
    const sku = (cells[skuAt] ?? '').trim();
    const price = parseVnd(cells[priceAt]);
    if (!sku || price === null) {
      rejectedLines.push(i + 1);
      continue;
    }
    const prev = seen.get(sku);
    if (prev !== undefined) {
      if (prev !== price) conflicts.add(sku);
      continue;
    }
    seen.set(sku, price);
    rows.push({ sku, retailPrice: price });
  }
  return { rows, rejectedLines, conflictingSkus: [...conflicts] };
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
    else
      mismatched.push({
        sku: s.sku,
        sheetPrice: s.retailPrice,
        dbPrice: row.retailPrice,
        salePriceWouldBreak: row.salePrice !== null && row.salePrice >= s.retailPrice,
      });
  }
  return { compared: sheet.length, matched, mismatched, missingInDb, notInSheet: db.filter((r) => !inSheet.has(r.sku)).length };
}

/**
 * Câu lệnh sửa giá gốc, chỉ để IN RA (script không bao giờ chạy chúng). Mỗi câu khoá thêm giá cũ trong WHERE: nếu giá đã đổi giữa lúc
 * dry-run và lúc chạy thì câu đó không sửa dòng nào. SKU lạ (ký tự ngoài chữ, số, . _ -) bị bỏ để không lọt vào câu lệnh.
 */
export function priceFixSql(mismatched: readonly PriceMismatch[]): { statements: string[]; skipped: string[] } {
  const statements: string[] = [];
  const skipped: string[] = [];
  for (const m of mismatched) {
    if (!SAFE_SKU.test(m.sku) || !Number.isInteger(m.sheetPrice) || m.sheetPrice <= 0 || !Number.isInteger(m.dbPrice)) {
      skipped.push(m.sku);
      continue;
    }
    statements.push(`UPDATE "variations" SET "retailPrice" = ${m.sheetPrice} WHERE "sku" = '${m.sku}' AND "retailPrice" = ${m.dbPrice};`);
  }
  return { statements, skipped };
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/**
 * URL trỏ về máy này? `?host=` và `?hostaddr=` đổi nơi kết nối thật (libpq/Prisma) nên có chúng là từ xa, trừ `host=` bắt đầu bằng "/"
 * (đường dẫn socket Unix) mà phần host của URL cũng là máy này.
 */
export function isLocalDatabaseUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (u.searchParams.has('hostaddr')) return false;
    const override = u.searchParams.get('host');
    if (override !== null) return override.startsWith('/') && (host === '' || LOCAL_HOSTS.has(host));
    return LOCAL_HOSTS.has(host);
  } catch {
    return false;
  }
}

/** Lỗi chốt chặn DB: script thoát mã 2, không mở DB. */
export class DatabaseGateError extends Error {}

/** Từ chối thiếu/hỏng DATABASE_URL (kể cả khi có cờ), và mọi URL không trỏ về máy này, trừ khi cờ cho phép máy từ xa được bật rõ ràng. */
export function assertLocalDatabase(url: string | undefined, allowRemote: boolean): void {
  let host: string;
  try {
    host = new URL(url ?? '').hostname.toLowerCase();
  } catch {
    throw new DatabaseGateError('Không đọc được DATABASE_URL: từ chối chạy.');
  }
  if (!isLocalDatabaseUrl(url) && !allowRemote) {
    throw new DatabaseGateError(`DATABASE_URL trỏ tới máy "${host}" hoặc có ?host=/?hostaddr=, không phải localhost: từ chối chạy (cần --allow-remote và lệnh của chủ).`);
  }
}
