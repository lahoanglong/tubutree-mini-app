/**
 * Một gợi ý liên kết của `GET /admin/articles/:id/link-suggestions`. `anchor` là chữ có sẵn trong bài; `before` và `after` là tối đa 40 ký tự đứng ngay hai bên
 * trong cùng khối (đoạn, gạch đầu dòng, ô bảng), tính trên chữ đã bỏ thẻ; ngắn hơn 40 nghĩa là chạm đầu hay cuối khối.
 */
export interface ArticleLinkToInsert {
  anchor: string;
  before: string;
  after: string;
  href: string;
}

/** Phải khớp `AROUND` của `article-link-suggest.ts` ở API. */
const AROUND = 40;
const SAFE_TARGET = /^\/(?:(?:cam-nang(?:\/chu-de)?|san-pham)\/[A-Za-z0-9-]+|san-pham\?category=[A-Za-z0-9-]+|tiet-kiem-refill|doi-rac|bo-qua-tang)$/;
const MARKUP = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/g;
const HREF = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
/** Chữ nằm trong các thẻ này không bao giờ thành liên kết (cùng danh sách với phần gợi ý ở API, thêm các thẻ mà bộ làm sạch bỏ cả nội dung). */
const SKIP = new Set(['a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'th', 'figcaption', 'script', 'style', 'title', 'button', 'textarea', 'select', 'svg', 'iframe', 'noscript', 'template']);
/** Thẻ không cắt khối chữ; mọi thẻ khác mở ra khối mới. */
const INLINE = new Set(['a', 'strong', 'b', 'em', 'i', 'span', 'u', 'br']);
const ENTITY: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': '\u00a0', '&quot;': '"', '&#39;': "'" };

/** Đường dẫn trong site của một href (bỏ tên miền tubutree.com, tham số, neo, gạch cuối). */
const sitePath = (href: string): string =>
  href
    .trim()
    .replace(/^https?:\/\/(?:www\.)?tubutree\.com/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');

interface Block {
  /** Chữ của khối sau khi bỏ thẻ và giải mã ký tự thoát. */
  text: string;
  /** Các khúc chữ liền trong HTML gốc được phép gắn liên kết; `raw[i]` là vị trí gốc của ký tự `from + i`, thêm một phần tử cho điểm cuối. */
  runs: { from: number; raw: number[] }[];
}

function readBlocks(html: string): Block[] {
  const blocks: Block[] = [{ text: '', runs: [] }];
  const open: string[] = [];
  let at = 0;
  const readText = (end: number) => {
    if (end <= at) return;
    const block = blocks[blocks.length - 1]!;
    const chunk = html.slice(at, end);
    const raw: number[] = [];
    const from = block.text.length;
    let text = '';
    for (const m of chunk.matchAll(/&(?:amp|lt|gt|nbsp|quot|#39);|[\s\S]/g)) {
      raw.push(at + m.index);
      text += ENTITY[m[0]] ?? m[0];
    }
    raw.push(end);
    block.text += text;
    if (open.length === 0 && !chunk.includes('{{')) block.runs.push({ from, raw });
  };
  for (const m of html.matchAll(MARKUP)) {
    readText(m.index);
    at = m.index + m[0].length;
    const tag = m[2]?.toLowerCase();
    if (!tag) continue;
    if (tag === 'br') blocks[blocks.length - 1]!.text += '\n';
    if (!INLINE.has(tag)) blocks.push({ text: '', runs: [] });
    if (!SKIP.has(tag)) continue;
    if (!m[1]) open.push(tag);
    else if (open.includes(tag)) open.length = open.lastIndexOf(tag);
  }
  readText(html.length);
  return blocks;
}

/** Các đường dẫn trong site mà bài đã dẫn tới, mỗi trang một lần. */
export function articleLinkPaths(html: string): Set<string> {
  const paths = [...html.matchAll(HREF)].map((m) => sitePath(m[1] ?? m[2] ?? m[3] ?? ''));
  return new Set(paths.filter((p) => p.startsWith('/')));
}

/** Bài đã có liên kết tới đường dẫn này chưa (kể cả link đủ tên miền, có tham số). Hai nhóm hàng tính là một trang, như cổng chất lượng đếm. */
export const hasArticleLink = (html: string, href: string): boolean => articleLinkPaths(html).has(sitePath(href));

/**
 * Bọc cụm chữ trong bài bằng một liên kết nội bộ, không đụng ký tự nào khác của HTML (chèn thẳng vào chuỗi gốc, không đọc rồi ghi lại cây).
 * Chỉ chèn đúng chỗ có `before` và `after` như đã gợi ý. Chỗ khác của cùng cụm có thể là câu cảnh báo hay một từ ghép mà API đã cố ý bỏ, nên không lấy thay.
 * Trả null khi chỗ đó không còn, đích đã có liên kết trong bài, hoặc đích không phải bài Cẩm nang, chủ đề, sản phẩm, nhóm hàng hay ba trang mua sắm cố định.
 */
export function insertArticleLink(html: string, { anchor, before, after, href }: ArticleLinkToInsert): string | null {
  if (!SAFE_TARGET.test(href) || anchor.trim() === '' || hasArticleLink(html, href)) return null;
  for (const { text, runs } of readBlocks(html)) {
    for (let i = text.indexOf(anchor); i !== -1; i = text.indexOf(anchor, i + 1)) {
      const end = i + anchor.length;
      if (text.slice(Math.max(0, i - AROUND), i) !== before || text.slice(end, end + AROUND) !== after) continue;
      const run = runs.find((r) => r.from <= i && end <= r.from + r.raw.length - 1);
      if (!run) continue;
      const [a, b] = [run.raw[i - run.from]!, run.raw[end - run.from]!];
      return `${html.slice(0, a)}<a href="${href}">${html.slice(a, b)}</a>${html.slice(b)}`;
    }
  }
  return null;
}
