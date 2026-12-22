/** Một gợi ý liên kết của `GET /admin/articles/:id/link-suggestions`: `anchor` là chữ có sẵn trong bài, `context` là câu chứa nó. */
export interface ArticleLinkToInsert {
  anchor: string;
  context: string;
  href: string;
}

const SAFE_TARGET = /^\/(?:cam-nang(?:\/chu-de)?|san-pham)\/[A-Za-z0-9-]+$/;
const MARKUP = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/g;
const HREF = /href\s*=\s*["']([^"']*)["']/gi;
/** Chữ nằm trong các thẻ này không bao giờ thành liên kết (cùng danh sách với phần gợi ý ở API, thêm các thẻ mà bộ làm sạch bỏ cả nội dung). */
const SKIP = new Set(['a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'th', 'figcaption', 'script', 'style', 'title', 'button', 'textarea', 'select', 'svg', 'iframe', 'noscript', 'template']);
const WORD = /[\p{L}\p{M}\p{N}]/u;

const escapeText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00a0/g, '&nbsp;');

/** Đường dẫn trong site của một href (bỏ tên miền tubutree.com, tham số, neo, gạch cuối). */
const sitePath = (href: string): string =>
  href
    .trim()
    .replace(/^https?:\/\/(?:www\.)?tubutree\.com/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');

/** Khúc chữ của HTML gốc được phép gắn liên kết, theo vị trí trong chuỗi gốc. */
function linkableRuns(html: string): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = [];
  const open: string[] = [];
  let from = 0;
  const push = (end: number) => {
    if (end > from && open.length === 0 && !html.slice(from, end).includes('{{')) runs.push({ start: from, end });
  };
  for (const m of html.matchAll(MARKUP)) {
    push(m.index);
    from = m.index + m[0].length;
    const tag = m[2]?.toLowerCase();
    if (!tag || !SKIP.has(tag)) continue;
    if (!m[1]) open.push(tag);
    else if (open.includes(tag)) open.length = open.lastIndexOf(tag);
  }
  push(html.length);
  return runs;
}

/** Vị trí `needle` đứng trọn từ trong `text`, hoặc -1. */
function wholeWordIndex(text: string, needle: string): number {
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
    if (!WORD.test(text[at - 1] ?? '') && !WORD.test(text[at + needle.length] ?? '')) return at;
  }
  return -1;
}

/**
 * Bọc cụm chữ trong bài bằng một liên kết nội bộ, không đụng ký tự nào khác của HTML (chèn thẳng vào chuỗi gốc, không đọc rồi ghi lại cây).
 * Ưu tiên câu `context`; câu đó đã bị sửa thì lấy chỗ hợp lệ đầu tiên. Trả null khi không còn chỗ hợp lệ, đích đã có liên kết trong bài, hoặc đích không phải
 * bài Cẩm nang, chủ đề hay sản phẩm.
 */
export function insertArticleLink(html: string, link: ArticleLinkToInsert): string | null {
  if (!SAFE_TARGET.test(link.href) || link.anchor.trim() === '') return null;
  for (const m of html.matchAll(HREF)) if (sitePath(m[1]!) === link.href) return null;

  const runs = linkableRuns(html);
  const anchors = [...new Set([escapeText(link.anchor), link.anchor])];
  const contexts = [...new Set([escapeText(link.context), link.context])].filter((c) => c !== '');
  const find = (inContext: boolean): { at: number; length: number } | null => {
    for (const r of runs) {
      const text = html.slice(r.start, r.end);
      for (const scope of inContext ? contexts : [text]) {
        const offset = text.indexOf(scope);
        if (offset === -1) continue;
        for (const a of anchors) {
          const at = wholeWordIndex(scope, a);
          if (at !== -1) return { at: r.start + offset + at, length: a.length };
        }
      }
    }
    return null;
  };
  const hit = find(true) ?? find(false);
  if (!hit) return null;
  const end = hit.at + hit.length;
  return `${html.slice(0, hit.at)}<a href="${link.href}">${html.slice(hit.at, end)}</a>${html.slice(end)}`;
}
