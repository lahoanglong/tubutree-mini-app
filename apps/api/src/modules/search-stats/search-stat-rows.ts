/**
 * Khuôn số liệu tìm kiếm mà mọi nguồn (tệp CSV hôm nay, API Search Console sau này) phải trả về trước khi lưu.
 * Nguồn mới chỉ cần gọi `toSearchBatch` với dòng thô của nó; `SearchStatsService.save` và bảng không phải đổi.
 */
export type SearchStatKind = 'PAGE' | 'QUERY';

export interface SearchStatRow {
  /** Khoá trang theo `searchPageKey`; chuỗi rỗng khi số liệu không chia theo trang. */
  page: string;
  /** Chuỗi rỗng khi số liệu không chia theo truy vấn. */
  query: string;
  clicks: number;
  impressions: number;
  position: number;
}

export interface SearchStatBatch {
  kind: SearchStatKind;
  source: string;
  /** true: nguồn có thể đã cắt bớt dòng, nên trang hay truy vấn vắng mặt là chưa biết, không phải 0. */
  truncated: boolean;
  rows: SearchStatRow[];
}

const SITE = 'tubutree.com';
/** Độ dài cột trong bảng. Hai cột cùng nằm trong khoá chính nên tổng phải dưới trần một mục của chỉ mục btree (2.704 byte). */
const PAGE_MAX = 400;
const QUERY_MAX = 200;

/** Cắt theo ký tự Unicode: cắt giữa một cặp thay thế thì Postgres từ chối cả lô. */
const clip = (s: string, max: number): string => (s.length <= max ? s : [...s].slice(0, max).join(''));

/**
 * Một trang một khoá: bỏ giao thức, `www`, tham số, neo và dấu `/` cuối. Trang của tubutree.com chỉ còn đường dẫn ("/cam-nang/x"),
 * tên miền con giữ tên ("blog.tubutree.com/2026/…"). null khi không phải trang của tubutree.com.
 */
export function searchPageKey(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.replace(/^www\./, '');
  if (host !== SITE && !host.endsWith(`.${SITE}`)) return null;
  let path = url.pathname.replace(/\/+$/, '') || '/';
  try {
    const readable = decodeURI(path);
    // Postgres không lưu được ký tự NUL trong cột chữ.
    if (!readable.includes(String.fromCharCode(0))) path = readable;
  } catch {
    // Đường dẫn mã hoá hỏng vẫn là một trang có số liệu: giữ nguyên dạng thô.
  }
  return clip(host === SITE ? path : host + path, PAGE_MAX);
}

export const pageUrl = (key: string): string => encodeURI(key.startsWith('/') ? `https://${SITE}${key}` : `https://${key}`);

export const searchQueryKey = (raw: string): string => clip(raw.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim(), QUERY_MAX);

/** Gộp các dòng cùng khoá: cộng lượt hiện, lượt bấm; vị trí là trung bình theo lượt hiện, đúng cách Google tính. */
export function toSearchBatch(meta: Omit<SearchStatBatch, 'rows'>, rows: readonly SearchStatRow[]): SearchStatBatch {
  const merged = new Map<string, SearchStatRow>();
  for (const r of rows) {
    const key = JSON.stringify([r.page, r.query]);
    const old = merged.get(key);
    if (!old) {
      merged.set(key, { ...r });
      continue;
    }
    const impressions = old.impressions + r.impressions;
    if (impressions > 0) old.position = (old.position * old.impressions + r.position * r.impressions) / impressions;
    old.impressions = impressions;
    old.clicks += r.clicks;
  }
  return { ...meta, rows: [...merged.values()] };
}
