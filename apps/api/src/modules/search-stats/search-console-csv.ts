import { formatVndDigits as num } from '../../common/format-vnd';
import { searchPageKey, searchQueryKey, toSearchBatch, type SearchStatBatch, type SearchStatRow } from './search-stat-rows';

export const SEARCH_CSV_MAX_ROWS = 5_000;
/** Giao diện Search Console chỉ xuất tối đa chừng này dòng mỗi bảng, phần sau bị cắt mà tệp không ghi gì. */
const EXPORT_CAP = 1_000;

/** Lỗi của tệp, lời dành cho người tải lên. */
export class SearchCsvError extends Error {}

type Column = 'page' | 'query' | 'clicks' | 'impressions' | 'position' | 'ctr';

/**
 * Nhận cột theo nghĩa thay vì so nguyên câu, vì Google đổi cách gọi giữa các bản dịch ("Lượt nhấp", "Số lượt nhấp"). So trên chữ thường không dấu.
 * `ctr` đứng đầu: "Tỷ lệ nhấp" cũng chứa "nhấp". Cột này không đọc, tỉ lệ bấm luôn tính lại từ lượt bấm và lượt hiện.
 */
const COLUMN_PATTERNS: readonly [Column, RegExp][] = [
  ['ctr', /\bctr\b|ty le|ti le/],
  ['clicks', /\bnhap\b|\bbam\b|\bclicks?\b/],
  ['impressions', /hien thi|luot hien|\bimpressions?\b/],
  ['position', /vi tri|thu hang|\bposition\b/],
  ['query', /truy van|cum tu tim kiem|tu khoa|\bquer(y|ies)\b/],
  ['page', /\btrang\b|\bpages?\b|\burl\b/],
];
const COLUMN_LABEL = { clicks: 'lượt nhấp', impressions: 'lượt hiển thị', position: 'vị trí' } as const;

const plain = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd');

const isBlank = (cells: readonly string[]): boolean => cells.every((c) => c.trim() === '');

/** Tách CSV theo RFC 4180. Dấu tách lấy từ dòng tiêu đề: Google xuất dấu phẩy, Excel tiếng Việt lưu lại thành dấu chấm phẩy. */
function* csvLines(text: string): Generator<{ line: number; cells: string[] }> {
  const head = /^[^\r\n]*/.exec(text)![0];
  const delim = [',', ';', '\t'].reduce((best, d) => (head.split(d).length > head.split(best).length ? d : best));
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '\n') line++;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n') {
      cells.push(cell);
      yield { line: start, cells };
      cells = [];
      cell = '';
      start = line;
    } else if (ch !== '\r') cell += ch;
  }
  if (quoted) throw new SearchCsvError('Tệp hỏng: có dấu ngoặc kép không đóng.');
  if (cell !== '' || cells.length > 0) yield { line: start, cells: [...cells, cell] };
}

/** Số đếm: chỉ nhận dấu phẩy, dấu chấm hay khoảng trắng khi nó đúng là dấu ngăn nghìn. */
function parseCount(raw: string): number | null {
  const s = raw.trim();
  if (!/^(\d+|\d{1,3}([.,\s]\d{3})+)$/.test(s)) return null;
  const n = Number(s.replace(/\D/g, ''));
  return n <= 2_000_000_000 ? n : null;
}

function parseDecimal(raw: string): number | null {
  const s = raw.trim();
  return /^\d+([.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : null;
}

/** Đọc bảng Trang hoặc bảng Truy vấn xuất từ Search Console, tiêu đề tiếng Việt hoặc tiếng Anh. Sai một dòng thì từ chối cả tệp. */
export function parseSearchConsoleCsv(text: string): SearchStatBatch {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (body.trim() === '') throw new SearchCsvError('Tệp trống.');
  const lines = csvLines(body);
  const header = lines.next().value as { cells: string[] };
  const at = new Map<Column, number>();
  header.cells.forEach((title, i) => {
    const name = COLUMN_PATTERNS.find(([, re]) => re.test(plain(title)))?.[0];
    if (!name) return;
    if (at.has(name)) throw new SearchCsvError('Tệp so sánh hai kỳ. Tắt so sánh trong Search Console rồi xuất lại.');
    at.set(name, i);
  });
  const missing = [
    !at.has('page') && !at.has('query') && 'trang hoặc truy vấn',
    ...(Object.keys(COLUMN_LABEL) as (keyof typeof COLUMN_LABEL)[]).map((c) => !at.has(c) && COLUMN_LABEL[c]),
  ].filter(Boolean);
  if (missing.length > 0) throw new SearchCsvError(`Tệp thiếu cột: ${missing.join(', ')}.`);
  if (at.has('page') && at.has('query')) throw new SearchCsvError('Tệp có cả cột trang và cột truy vấn. Hãy chọn tệp của từng bảng.');

  const byPage = at.has('page');
  const rows: SearchStatRow[] = [];
  for (const { line, cells } of lines) {
    if (isBlank(cells)) continue;
    if (rows.length === SEARCH_CSV_MAX_ROWS) throw new SearchCsvError(`Tệp có quá ${num(SEARCH_CSV_MAX_ROWS)} dòng.`);
    const cell = (c: Column): string => cells[at.get(c)!] ?? '';
    const read = (c: keyof typeof COLUMN_LABEL, parse: (raw: string) => number | null): number => {
      const n = parse(cell(c));
      if (n === null) throw new SearchCsvError(`Dòng ${line}: ${COLUMN_LABEL[c]} “${cell(c).trim().slice(0, 40)}” không phải là số.`);
      return n;
    };
    const name = cell(byPage ? 'page' : 'query').trim();
    const key = byPage ? searchPageKey(name) : searchQueryKey(name);
    if (key === null) throw new SearchCsvError(`Dòng ${line}: “${name.slice(0, 80)}” không phải trang của tubutree.com.`);
    if (key === '') throw new SearchCsvError(`Dòng ${line}: thiếu truy vấn.`);
    rows.push({
      page: byPage ? key : '',
      query: byPage ? '' : key,
      clicks: read('clicks', parseCount),
      impressions: read('impressions', parseCount),
      position: read('position', parseDecimal),
    });
  }
  if (rows.length === 0) throw new SearchCsvError('Tệp không có dòng số liệu nào.');
  return toSearchBatch({ kind: byPage ? 'PAGE' : 'QUERY', source: 'CSV', truncated: rows.length >= EXPORT_CAP }, rows);
}
