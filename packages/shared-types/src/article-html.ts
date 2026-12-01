/**
 * HTML của bài Cẩm nang (/cam-nang/<slug>): đọc chữ HTML do admin dán (thường chép từ WordPress) thành cây nút chỉ gồm thẻ và thuộc tính trong
 * danh sách cho phép. API ghi lại cây này thành HTML sạch trước khi lưu (`sanitizeArticleHtml`); web vẽ cây bằng React (mọi chữ và thuộc tính đi qua
 * React nên được thoát), không dùng dangerouslySetInnerHTML. Không cần thư viện làm sạch: thẻ lạ bị bỏ vỏ giữ chữ, thẻ nguy hiểm bị bỏ cả nội dung,
 * link chỉ nhận http(s), đường dẫn gốc "/", "#", mailto:, tel:.
 *
 * Gói này vào bundle Mini (WebView cũ): không dùng lookbehind trong regex.
 */
import { sanitizeCopyText } from './copy-claims-guard';

export type ArticleTag =
  | 'p'
  | 'br'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'ul'
  | 'ol'
  | 'li'
  | 'strong'
  | 'em'
  | 'a'
  | 'img'
  | 'figure'
  | 'figcaption'
  | 'blockquote'
  | 'hr'
  | 'table'
  | 'thead'
  | 'tbody'
  | 'tr'
  | 'th'
  | 'td';

export type ArticleNode = { type: 'text'; text: string } | { type: 'el'; tag: ArticleTag; attrs: Record<string, string>; children: ArticleNode[] };

/** Thẻ nguồn được giữ, đổi tên khi cần: h1 thành h2 (trang bài đã có h1 là tiêu đề), h5/h6 thành h4, b/i thành strong/em. */
const TAG_MAP: Record<string, ArticleTag> = {
  p: 'p',
  br: 'br',
  h1: 'h2',
  h2: 'h2',
  h3: 'h3',
  h4: 'h4',
  h5: 'h4',
  h6: 'h4',
  ul: 'ul',
  ol: 'ol',
  li: 'li',
  strong: 'strong',
  b: 'strong',
  em: 'em',
  i: 'em',
  a: 'a',
  img: 'img',
  figure: 'figure',
  figcaption: 'figcaption',
  blockquote: 'blockquote',
  hr: 'hr',
  table: 'table',
  thead: 'thead',
  tbody: 'tbody',
  tr: 'tr',
  th: 'th',
  td: 'td',
};

/** Thẻ bị bỏ CẢ nội dung bên trong (mã chạy, khung nhúng, form, ảnh vector có thể mang script). */
const DROP_WITH_CONTENT = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'noscript',
  'template',
  'svg',
  'math',
  'form',
  'textarea',
  'select',
  'button',
  'title',
  'head',
  'video',
  'audio',
  'canvas',
]);

const VOID_TAGS = new Set<ArticleTag>(['br', 'img', 'hr']);
/** Thẻ khối: mở thẻ này thì đóng `p` đang mở (HTML không cho khối nằm trong đoạn). */
const BLOCK_TAGS = new Set<ArticleTag>(['p', 'h2', 'h3', 'h4', 'ul', 'ol', 'figure', 'blockquote', 'hr', 'table']);
const BLOCK_LEVEL = new Set<ArticleTag>([...BLOCK_TAGS, 'li', 'figcaption', 'thead', 'tbody', 'tr', 'th', 'td']);
/** Thẻ chỉ chứa thẻ khối con: khoảng trắng nằm thẳng trong chúng là định dạng của nguồn. */
const CONTAINER_TAGS = new Set<ArticleTag>(['ul', 'ol', 'table', 'thead', 'tbody', 'tr', 'figure', 'blockquote']);
/** Thẻ không còn gì để đọc khi rỗng (WordPress hay để lại `<p></p>`). */
const DROP_IF_EMPTY = new Set<ArticleTag>(['p', 'h2', 'h3', 'h4', 'li', 'a', 'strong', 'em', 'figcaption', 'blockquote', 'figure']);

/** Thuộc tính được giữ theo thẻ; mọi thuộc tính khác (class, style, on*, srcset, target…) bị bỏ. */
const ALLOWED_ATTRS: Partial<Record<ArticleTag, readonly string[]>> = {
  a: ['href'],
  img: ['src', 'alt', 'width', 'height'],
  th: ['colspan', 'rowspan'],
  td: ['colspan', 'rowspan'],
};

const MAX_DEPTH = 24;
const MAX_ATTR_LEN = 2000;

const ENTITY = /&(#\d+|#x[\da-f]+|[a-z]+);/gi;
const NAMED_ENTITY: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
  times: '×',
  copy: '©',
};

function decodeEntities(s: string): string {
  return s.replace(ENTITY, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
    }
    return NAMED_ENTITY[body.toLowerCase()] ?? match;
  });
}

// eslint-disable-next-line no-control-regex
const URL_STRIP = /[\u0000-\u0020\u007f-\u009f]/g;
const SAFE_HREF = /^(?:https?:\/\/[^/\\]|mailto:|tel:|#)/i;
// Ảnh http:// bị chặn trên trang https (mixed content) và làm og:image hỏng, nên ảnh chỉ nhận https.
const SAFE_SRC = /^https:\/\/[^/\\]/i;

/**
 * Link hoặc nguồn ảnh an toàn, hoặc null. Bỏ ký tự điều khiển và khoảng trắng trước khi xét scheme (trình duyệt bỏ chúng nên `java\nscript:` vẫn chạy).
 * Đường dẫn gốc phải bắt đầu bằng đúng một "/" (`//host` và `/\host` là link sang máy khác).
 */
export function safeArticleUrl(raw: string, kind: 'href' | 'src' = 'href'): string | null {
  const url = raw.trim();
  const probe = url.replace(URL_STRIP, '');
  if (probe === '' || url.length > MAX_ATTR_LEN) return null;
  if (probe.startsWith('/')) return probe[1] === '/' || probe[1] === '\\' ? null : probe;
  return (kind === 'src' ? SAFE_SRC : SAFE_HREF).test(probe) ? probe : null;
}

const ATTR_RE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function readAttrs(tag: ArticleTag, raw: string): Record<string, string> {
  const allowed = ALLOWED_ATTRS[tag];
  const out: Record<string, string> = {};
  if (!allowed) return out;
  const re = new RegExp(ATTR_RE.source, 'g');
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    const name = m[1]!.toLowerCase();
    if (!allowed.includes(name) || name in out) continue;
    const value = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '').slice(0, MAX_ATTR_LEN);
    if (name === 'href' || name === 'src') {
      const safe = safeArticleUrl(value, name);
      if (safe) out[name] = safe;
    } else if (name === 'width' || name === 'height' || name === 'colspan' || name === 'rowspan') {
      const t = value.trim();
      if (/^\d{1,4}$/.test(t) && Number(t) > 0) out[name] = String(Number(t));
    } else {
      out[name] = value.replace(/\s+/g, ' ').trim();
    }
  }
  return out;
}

type Frame = { tag: ArticleTag | null; children: ArticleNode[] };

const OPEN_TAG = /^<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/;
const CLOSE_TAG = /^<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>/;

const isBlankText = (n: ArticleNode): boolean => n.type === 'text' && n.text.trim() === '';

/** Bỏ khoảng trắng định dạng trong thẻ chứa khối và thẻ rỗng, gộp chữ liền nhau; để cây gọn và HTML ghi lại ổn định qua nhiều lần lưu. */
function prune(nodes: readonly ArticleNode[], inContainer: boolean): ArticleNode[] {
  const out: ArticleNode[] = [];
  for (const n of nodes) {
    if (n.type === 'el') {
      const children = prune(n.children, CONTAINER_TAGS.has(n.tag));
      if (DROP_IF_EMPTY.has(n.tag) && children.every(isBlankText)) continue;
      out.push({ ...n, children });
      continue;
    }
    if (inContainer && isBlankText(n)) continue;
    const last = out[out.length - 1];
    if (last && last.type === 'text') last.text += n.text;
    else out.push({ type: 'text', text: n.text });
  }
  return out;
}

/**
 * Đọc HTML thành cây nút an toàn. Không bao giờ ném: HTML hỏng (thẻ không đóng, đóng sai thứ tự) vẫn ra một cây hợp lệ.
 * Chữ và thẻ chữ ở gốc (ngoài thẻ khối) được gói vào `p`.
 */
export function parseArticleHtml(html: string): ArticleNode[] {
  const root: Frame = { tag: null, children: [] };
  const stack: Frame[] = [root];
  const top = () => stack[stack.length - 1]!;
  const closeFrom = (index: number) => {
    if (index > 0) stack.length = index;
  };
  const indexOfOpen = (tag: ArticleTag): number => {
    for (let k = stack.length - 1; k > 0; k--) if (stack[k]!.tag === tag) return k;
    return -1;
  };
  const pushText = (text: string) => {
    if (text !== '') top().children.push({ type: 'text', text });
  };

  const src = html.replace(/\r\n?/g, '\n');
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) {
      pushText(decodeEntities(src.slice(i)));
      break;
    }
    if (lt > i) pushText(decodeEntities(src.slice(i, lt)));
    i = lt;
    const rest = src.slice(i, i + 4096);
    if (rest.startsWith('<!--')) {
      const end = src.indexOf('-->', i + 4);
      i = end === -1 ? src.length : end + 3;
      continue;
    }
    if (rest.startsWith('<!') || rest.startsWith('<?')) {
      const end = src.indexOf('>', i);
      i = end === -1 ? src.length : end + 1;
      continue;
    }
    const close = CLOSE_TAG.exec(rest);
    if (close) {
      i += close[0].length;
      const mapped = TAG_MAP[close[1]!.toLowerCase()];
      if (mapped && !VOID_TAGS.has(mapped)) closeFrom(indexOfOpen(mapped));
      continue;
    }
    const open = OPEN_TAG.exec(rest);
    if (!open) {
      pushText('<');
      i += 1;
      continue;
    }
    i += open[0].length;
    const name = open[1]!.toLowerCase();
    if (DROP_WITH_CONTENT.has(name)) {
      if (!open[0].endsWith('/>')) {
        const m = new RegExp(`</${name}\\s*>`, 'i').exec(src.slice(i));
        i = m ? i + m.index + m[0].length : src.length;
      }
      continue;
    }
    const tag = TAG_MAP[name];
    if (!tag) continue;
    if (BLOCK_TAGS.has(tag)) closeFrom(indexOfOpen('p'));
    if (tag === 'li') {
      const li = indexOfOpen('li');
      if (li > Math.max(indexOfOpen('ul'), indexOfOpen('ol'))) closeFrom(li);
    }
    if (tag === 'tr' || tag === 'td' || tag === 'th') {
      const table = indexOfOpen('table');
      const cell = Math.max(indexOfOpen('td'), indexOfOpen('th'));
      if (cell > table) closeFrom(cell);
      if (tag === 'tr') {
        const tr = indexOfOpen('tr');
        if (tr > table) closeFrom(tr);
      }
    }
    const attrs = readAttrs(tag, open[2] ?? '');
    // Ảnh không có nguồn hợp lệ thì bỏ; link lồng trong link thì bỏ vỏ link trong; quá sâu thì bỏ vỏ (chữ vẫn giữ).
    if (tag === 'img' && !attrs.src) continue;
    if (tag === 'a' && indexOfOpen('a') > 0) continue;
    if (stack.length > MAX_DEPTH) continue;
    const el: ArticleNode = { type: 'el', tag, attrs, children: [] };
    top().children.push(el);
    if (!VOID_TAGS.has(tag)) stack.push({ tag, children: el.children });
  }

  const wrapped: ArticleNode[] = [];
  let loose: ArticleNode[] = [];
  const flush = () => {
    if (loose.some((n) => !isBlankText(n))) wrapped.push({ type: 'el', tag: 'p', attrs: {}, children: loose });
    loose = [];
  };
  for (const n of root.children) {
    if (n.type === 'el' && BLOCK_LEVEL.has(n.tag)) {
      flush();
      wrapped.push(n);
    } else {
      loose.push(n);
    }
  }
  flush();
  return prune(wrapped, true);
}

const escapeText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00a0/g, '&nbsp;');
const escapeAttr = (s: string): string => escapeText(s).replace(/"/g, '&quot;');

/**
 * Ghi cây thành HTML. Đọc lại kết quả bằng `parseArticleHtml` ra đúng cây đó (API lưu bản này, nên lưu lần hai không đổi gì).
 * Xuống dòng sau thẻ khối chỉ ở gốc và trong thẻ chứa khối: `prune` bỏ khoảng trắng ở đó khi đọc lại. Trong `li`, `td`, `figcaption`
 * khoảng trắng là chữ thật, thêm `\n` ở đó thì mỗi lần lưu lại dài thêm một dòng.
 */
export function serializeArticleHtml(nodes: readonly ArticleNode[], inBlockFlow = true): string {
  return nodes
    .map((n) => {
      if (n.type === 'text') return escapeText(n.text);
      const attrs = Object.entries(n.attrs)
        .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
        .join('');
      if (VOID_TAGS.has(n.tag)) return `<${n.tag}${attrs}>`;
      const html = `<${n.tag}${attrs}>${serializeArticleHtml(n.children, CONTAINER_TAGS.has(n.tag))}</${n.tag}>`;
      return inBlockFlow && BLOCK_LEVEL.has(n.tag) && !CONTAINER_TAGS.has(n.tag) ? `${html}\n` : html;
    })
    .join('');
}

/** Làm sạch HTML bài viết: đọc rồi ghi lại (bỏ thẻ, thuộc tính, link không được phép). */
export const sanitizeArticleHtml = (html: string): string => serializeArticleHtml(parseArticleHtml(html)).trim();

/** Chữ người đọc thấy (để chạy bộ chặn tuyên bố và đếm độ dài): mỗi thẻ khối một dòng, kèm chữ thay thế của ảnh. */
export function articlePlainText(nodes: readonly ArticleNode[]): string {
  const parts: string[] = [];
  const walk = (list: readonly ArticleNode[]) => {
    for (const n of list) {
      if (n.type === 'text') {
        parts.push(n.text);
        continue;
      }
      if (n.tag === 'img' && n.attrs.alt) parts.push(`\n${n.attrs.alt}\n`);
      walk(n.children);
      if (BLOCK_LEVEL.has(n.tag) || n.tag === 'br') parts.push('\n');
    }
  };
  walk(nodes);
  return parts
    .join('')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** Slug bài: chữ thường không dấu, số, gạch nối đơn. */
export const ARTICLE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ARTICLE_SLUG_MAX = 120;
export const ARTICLE_TITLE_MAX = 200;
/** Mô tả SEO: Google cắt quanh 155–160 ký tự, để dư cho admin soạn; danh sách bài cũng dùng chữ này làm mô tả ngắn. */
export const ARTICLE_DESC_MAX = 300;
export const ARTICLE_BODY_MAX = 200_000;
export const ARTICLE_PRODUCTS_MAX = 4;

export interface ArticleClaimProblem {
  field: 'title' | 'description' | 'body' | 'coverAlt';
  /** Câu bị chặn (cắt 120 ký tự) để admin biết sửa chỗ nào. */
  sentence: string;
}

/**
 * Lời hứa và công dụng sức khoẻ mà bộ chặn mô tả sản phẩm chưa bắt. Bài viết là văn xuôi dài do admin tự soạn, dễ lọt các câu kiểu "Cam kết hoàn tiền",
 * "Tốt cho sức khỏe cả nhà", nên chặn thêm ở đây thay vì nới bộ chặn chung (sẽ làm rớt chữ sản phẩm đã duyệt).
 */
const ARTICLE_EXTRA_CLAIMS =
  /cam kết|sức khỏe|sức khoẻ|thanh lọc|kích ứng|vượt trội|ngủ ngon|tăng cường|bồi bổ|lão hóa|lão hoá|đường huyết|đẹp da|giảm cân|miễn dịch|đề kháng|giải độc/i;

function clip(s: string): string {
  return s.length > 120 ? `${s.slice(0, 119)}…` : s;
}

function claimSentences(text: string): string[] {
  const { text: kept, removed } = sanitizeCopyText(text, 'strict');
  const extra = (kept.match(/[\s\S]*?[.!?…](?=\s|$)|[\s\S]+$/g) ?? []).map((s) => s.trim()).filter((s) => s !== '' && ARTICLE_EXTRA_CLAIMS.test(s));
  return [...removed, ...extra.map(clip)];
}

/**
 * Câu có tuyên bố bị chặn (công dụng y tế, chứng nhận, con số, "tốt nhất", "an toàn", "tự nhiên"…) trong chữ khách đọc được của bài: bộ chặn
 * mức `strict` của chữ mô tả sản phẩm (`sanitizeCopyText` của copy-claims-guard) cộng `ARTICLE_EXTRA_CLAIMS`. Rỗng nghĩa là đăng được.
 */
export function articleClaimProblems(a: { title: string; description: string; bodyHtml: string; coverAlt?: string | null }): ArticleClaimProblem[] {
  const fields: [ArticleClaimProblem['field'], string][] = [
    ['title', a.title],
    ['description', a.description],
    ['body', articlePlainText(parseArticleHtml(a.bodyHtml))],
    ['coverAlt', a.coverAlt ?? ''],
  ];
  return fields.flatMap(([field, text]) => claimSentences(text).map((sentence) => ({ field, sentence })));
}

/** Slug gợi ý từ tiêu đề tiếng Việt: bỏ dấu, "đ" thành "d", chữ thường, mọi ký tự khác thành một gạch nối; cắt ở ranh giới từ trong 120 ký tự. */
export function articleSlugFromTitle(title: string): string {
  const s = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (s.length <= ARTICLE_SLUG_MAX) return s;
  const cut = s.slice(0, ARTICLE_SLUG_MAX);
  return cut.slice(0, cut.lastIndexOf('-') > 0 ? cut.lastIndexOf('-') : ARTICLE_SLUG_MAX);
}
