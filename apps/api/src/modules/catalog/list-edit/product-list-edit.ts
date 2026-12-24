import { createHash } from 'node:crypto';
import { FLOWER_OCCASIONS } from '@tubutree/shared-types';
import { foldVietnamese } from '../search-text';

/** Phần thuần của "Dán danh sách sửa món": đọc chữ đã dán, hiểu giá trị từng loại, tính bản hoàn tác. Không đọc DB. */
export const LIST_EDIT_KINDS = ['OCCASION_ADD', 'OCCASION_REMOVE', 'VISIBILITY', 'CATEGORY', 'DESCRIPTION'] as const;
export type ListEditKind = (typeof LIST_EDIT_KINDS)[number];

/** Gấp ba cả danh mục hiện có; chỉ để một lần dán nhầm không giữ máy chủ quá lâu. */
export const LIST_EDIT_MAX_LINES = 5_000;
/** Thân yêu cầu tối đa 10 MB và chữ Việt có dấu nặng tới 3 byte một ký tự. */
export const LIST_EDIT_TEXT_MAX = 3_000_000;
export const LIST_EDIT_DESCRIPTION_MAX = 6_000;

export const PRICE_STOCK_MESSAGE = 'Giá và tồn kho do Pancake (hoặc nguồn của đối tác) quản, sửa ở đây sẽ bị đồng bộ ghi đè. Sửa bên Pancake.';

export interface ListRow {
  /** Số dòng trong chữ đã dán, đếm từ 1, để người dán tìm lại đúng chỗ. */
  line: number;
  code: string;
  value: string;
  problem: string | null;
}

const CODE_HEADERS = new Set(['ma mon', 'ma', 'ma san pham', 'ma sp', 'ma hang', 'san pham', 'sku', 'slug', 'id', 'code', 'link']);
const PRICE_STOCK_HEADERS = new Set([
  'gia', 'gia ban', 'gia goc', 'gia niem yet', 'gia si', 'gia le', 'gia sale', 'gia khuyen mai', 'gia moi', 'price', 'sale price',
  'ton', 'ton kho', 'so luong', 'so luong ton', 'kho', 'stock', 'quantity',
]);
const MONEY = /^\d[\d.,\s]*(đ|d|₫|vnd|vnđ|k)?$/iu;

/** Giá trị chỉ là con số hay số tiền: người dán nhầm cột giá hoặc tồn kho. */
export const listPriceStockProblem = (value: string): string | null => (MONEY.test(value.trim()) ? PRICE_STOCK_MESSAGE : null);

const EXTRA_COLUMNS = 'Dòng có hơn hai cột. Chỉ chép hai cột: mã món và giá trị.';

/**
 * Ô có xuống dòng chép từ bảng tính: `"..."`, `""` là một dấu ngoặc; cột trống phía sau bỏ qua. Còn chữ phía sau thì ô một dòng coi là câu văn mở đầu
 * bằng ngoặc kép (null), ô nhiều dòng là `extra`: đọc tiếp theo từng dòng sẽ lấy bản cụt làm giá trị.
 */
function quotedCell(text: string, from: number): { value: string; end: number; extra: boolean } | null {
  if (text[from] !== '"') return null;
  let value = '';
  for (let i = from + 1; i < text.length; i++) {
    if (text[i] !== '"') {
      value += text[i];
      continue;
    }
    if (text[i + 1] === '"') {
      value += '"';
      i += 1;
      continue;
    }
    const nl = text.indexOf('\n', i);
    const end = nl === -1 ? text.length : nl;
    const rest = text.slice(i + 1, end);
    const extra = !/^[\s,;]*$/.test(rest);
    // Dấu ngăn dính liền chữ sau (`",185000`) là cột thứ ba của CSV; câu văn thường có dấu cách sau phẩy.
    return extra && !value.includes('\n') && !/^ *[,;]\S/.test(rest) ? null : { value, end, extra };
  }
  return null;
}

const unquote = (s: string): string => (/^".*"$/.test(s) ? s.slice(1, -1) : s).trim();

/** `blocked` khác null: cả danh sách là cột Pancake quản, không đọc tiếp. */
export function parseListText(raw: string): { rows: ListRow[]; blocked: string | null } {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replaceAll('\u0000', '');
  const rows: ListRow[] = [];
  let at = 0;
  let line = 1;
  let first = true;
  while (at < text.length) {
    const nl = text.indexOf('\n', at);
    const eol = nl === -1 ? text.length : nl;
    const physical = text.slice(at, eol);
    if (physical.trim() === '') {
      at = eol + 1;
      line += 1;
      continue;
    }
    const m = /^([^\t,;]*)([\t,;]?)/.exec(physical)!;
    const code = unquote(m[1]!.trim());
    let from = at + m[0].length;
    while (text[from] === ' ') from += 1;
    const cell = m[2] ? quotedCell(text, from) : null;
    const value = cell ? cell.value.trim() : text.slice(Math.min(from, eol), eol).trim();
    const end = cell ? cell.end : eol;
    if (first) {
      first = false;
      const isHeader = CODE_HEADERS.has(foldVietnamese(code));
      const columns = (isHeader ? value.split(/[\t,;]/) : [value]).map((c) => foldVietnamese(unquote(c.trim()))).filter(Boolean);
      if (columns.some((c) => PRICE_STOCK_HEADERS.has(c))) return { rows: [], blocked: PRICE_STOCK_MESSAGE };
      if (columns.length > 1) return { rows: [], blocked: 'Danh sách có hơn hai cột. Chỉ chép hai cột: mã món và giá trị.' };
      if (isHeader) {
        line += 1;
        at = end + 1;
        continue;
      }
    }
    const lines = text.slice(at, end).split('\n').length;
    const problem = code === ''
      ? 'Thiếu mã món.'
      : value === ''
        ? 'Thiếu giá trị sau mã món.'
        : cell?.extra || (!cell && value.includes('\t'))
          ? lines > 1
            ? `Ô trong ngoặc kép từ dòng ${line} đến ${line + lines - 1} còn chữ phía sau. Kiểm tra dấu ngoặc kép và chỉ chép hai cột: mã món và giá trị.`
            : EXTRA_COLUMNS
          : null;
    rows.push({ line, code, value, problem });
    line += lines;
    at = end + 1;
  }
  return { rows, blocked: null };
}

/** Mã người dán gõ: id, đường dẫn (slug), SKU, mã Pancake, hoặc nguyên link trang sản phẩm. */
export function codeKey(raw: string): string {
  const s = raw.trim();
  const m = /\/(?:product|san-pham)\/([^/?#\s]+)/.exec(s);
  if (!m) return s;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return m[1]!;
  }
}

const occasionByWord = new Map<string, string>(FLOWER_OCCASIONS.flatMap((o) => [o.key, o.tag, foldVietnamese(o.label)].map((w) => [w, o.tag] as const)));
const OCCASION_LABELS = FLOWER_OCCASIONS.map((o) => o.label).join(', ');
export const occasionLabel = (tag: string): string => FLOWER_OCCASIONS.find((o) => o.tag === tag)?.label ?? tag;

export function parseOccasions(value: string): { tags: string[] } | { error: string } {
  const words = value.split(/[,;|+\n]/).map((w) => w.trim()).filter(Boolean);
  const tags: string[] = [];
  for (const w of words) {
    const tag = occasionByWord.get(foldVietnamese(w));
    if (!tag) return { error: `Không có dịp "${w.slice(0, 60)}". Các dịp dùng được: ${OCCASION_LABELS}.` };
    if (!tags.includes(tag)) tags.push(tag);
  }
  return tags.length > 0 ? { tags } : { error: `Thiếu tên dịp. Các dịp dùng được: ${OCCASION_LABELS}.` };
}

export function parseVisibility(value: string): boolean | null {
  const v = foldVietnamese(value);
  if (['an', 'dang an', 'tat', 'hide'].includes(v)) return false;
  if (['hien', 'dang hien', 'bat', 'show'].includes(v)) return true;
  return null;
}

const EXCERPT = 240;
/** Mô tả dài: chỉ hiện đoạn quanh chỗ khác nhau đầu tiên, đủ để thấy cái gì đổi. */
export function diffExcerpt(before: string, after: string): { before: string; after: string } {
  let i = 0;
  while (i < before.length && i < after.length && before[i] === after[i]) i += 1;
  const from = before.length <= EXCERPT && after.length <= EXCERPT ? 0 : Math.max(0, i - 40);
  const cut = (s: string) => `${from > 0 ? '…' : ''}${s.slice(from, from + EXCERPT)}${from + EXCERPT < s.length ? '…' : ''}`;
  return { before: cut(before), after: cut(after) };
}

export const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** Bỏ đúng phần thẻ mà lượt sửa đã đổi; thẻ người khác gắn hay gỡ sau đó giữ nguyên. */
export function undoTags(current: readonly string[], before: readonly string[], after: readonly string[]): string[] {
  if (sameList(current, after)) return [...before];
  const added = after.filter((t) => !before.includes(t));
  const removed = before.filter((t) => !after.includes(t) && !current.includes(t));
  return [...current.filter((t) => !added.includes(t)), ...removed];
}

export function listPlanHash(kind: ListEditKind, lines: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify([kind, lines])).digest('hex').slice(0, 32);
}
