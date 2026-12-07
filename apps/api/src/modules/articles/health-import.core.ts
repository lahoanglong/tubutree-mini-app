import { ARTICLE_BODY_MAX, ARTICLE_DESC_MAX, ARTICLE_PRODUCTS_MAX, ARTICLE_SLUG_MAX, ARTICLE_SLUG_RE, ARTICLE_TITLE_MAX, articleClaimReport, sanitizeArticleHtml } from '@tubutree/shared-types';

/**
 * Nhập 9 bài Cẩm nang sức khoẻ (tệp markdown do T4 soạn, chờ chủ duyệt) vào bảng `articles` ở trạng thái NHÁP. Tệp này không import Nest hay Prisma để
 * `scripts/import-health-articles.ts` và spec dùng chung; script lo việc đọc tệp và ghi DB.
 *
 * Chỉ các khoá công khai của phần đầu tệp (tieu_de, mo_ta, slug_de_xuat, san_pham_gan) được đọc. Mọi ghi chú nội bộ (ghi_chu_*, owner_checklist, ...) không bao giờ vào nội dung.
 */

export const HEALTH_FORBIDDEN_WORDS = /dịu nhẹ|kháng khuẩn|diệt khuẩn|tốt nhất|an toàn cho bé|ung thư/iu;
export const HEALTH_SOURCES_MAX = 10;
export const HEALTH_SOURCE_LABEL_MAX = 120;
const PRODUCT_ID_RE = /^c[a-z0-9]{20,}$/;
const URL_RE = /https?:\/\/[^\s)\]]+/g;

export interface HealthSource {
  label: string;
  url: string;
}

export interface ParsedHealthArticle {
  file: string;
  slug: string;
  title: string;
  description: string;
  bodyHtml: string;
  sources: HealthSource[];
  productIds: string[];
  /** Cú pháp markdown/nguồn mà bộ chuyển không hỗ trợ (hiện thành chữ thô trên trang). Không chặn nhập, chỉ báo. */
  warnings: string[];
}

/** Một tệp không nhập được: nêu lý do cho người chạy sửa tệp. */
export class HealthImportError extends Error {
  constructor(
    readonly file: string,
    readonly problems: string[],
  ) {
    super(`${file}: ${problems.join(' | ')}`);
  }
}

export interface FrontMatter {
  /** Khoá cấp một → phần giá trị cùng dòng. */
  scalars: Map<string, string>;
  /** Khoá cấp một → các dòng thụt vào đứng sau nó. */
  blocks: Map<string, string[]>;
  body: string;
}

/** Tách phần đầu `---` ... `---` và thân bài. Không có phần đầu hợp lệ thì ném lỗi. */
export function splitFrontMatter(raw: string, file = '(tệp)'): FrontMatter {
  const text = raw.replace(/\r\n?/g, '\n');
  if (!text.startsWith('---\n')) throw new HealthImportError(file, ['thiếu phần đầu "---"']);
  const end = text.indexOf('\n---', 4);
  if (end < 0) throw new HealthImportError(file, ['phần đầu không đóng bằng "---"']);
  const head = text.slice(4, end);
  const body = text.slice(end + 4).replace(/^\n+/, '');
  const scalars = new Map<string, string>();
  const blocks = new Map<string, string[]>();
  let key: string | null = null;
  for (const line of head.split('\n')) {
    const m = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (m && !line.startsWith(' ')) {
      key = m[1]!;
      scalars.set(key, m[2]!.trim());
      blocks.set(key, []);
    } else if (key && (line.startsWith(' ') || line === '')) {
      blocks.get(key)!.push(line);
    }
  }
  return { scalars, blocks, body };
}

/** `san_pham_gan`: "KHÔNG GẮN ..." cùng dòng thì rỗng; ngược lại lấy id đứng sau mỗi dấu "-". */
export function parseProductIds(fm: Pick<FrontMatter, 'scalars' | 'blocks'>): string[] {
  const same = fm.scalars.get('san_pham_gan') ?? '';
  if (/^KHÔNG GẮN/iu.test(same)) return [];
  const ids: string[] = [];
  for (const line of fm.blocks.get('san_pham_gan') ?? []) {
    const m = /^\s*-\s*(\S+)/.exec(line);
    if (m && !ids.includes(m[1]!)) ids.push(m[1]!);
  }
  return ids;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s: string) => escapeHtml(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

/** Markdown của bài (đề mục "##", danh sách "-" và "1.", chữ đậm "**") thành HTML trong danh sách thẻ cho phép của bài Cẩm nang. */
export function markdownToArticleHtml(md: string): string {
  const out: string[] = [];
  let list: { tag: 'ul' | 'ol'; items: string[] } | null = null;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      flushPara();
      flushList();
      continue;
    }
    const h = /^(#{2,3})\s+(.*)$/.exec(line);
    const ul = /^[-*]\s+(.*)$/.exec(line);
    const ol = /^\d+\.\s+(.*)$/.exec(line);
    if (h) {
      flushPara();
      flushList();
      out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`);
    } else if (ul || ol) {
      flushPara();
      const tag = ul ? 'ul' : 'ol';
      if (list && list.tag !== tag) flushList();
      list ??= { tag, items: [] };
      list.items.push((ul ?? ol)![1]!);
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara();
  flushList();
  return out.join('\n');
}

const SOURCES_HEADING = /^##\s+Nguồn tham khảo\s*$/m;

/** Tách thân bài khỏi mục "Nguồn tham khảo" (trang bài tự vẽ mục này từ cột `sources`). */
export function splitSources(body: string): { text: string; sourcesText: string } {
  const m = SOURCES_HEADING.exec(body);
  if (!m) return { text: body, sourcesText: '' };
  return { text: body.slice(0, m.index), sourcesText: body.slice(m.index + m[0].length) };
}

const cleanLabel = (s: string): string =>
  s
    .replace(/\(\s*$/, '')
    .replace(/[\s:;,]+$/g, '')
    .replace(/^[\s:;,]+/g, '')
    .trim();

const clip = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/**
 * Nguồn: mỗi dòng "N. nhãn: link (ghi chú đọc tệp)" là một nguồn theo ĐÚNG số N, để "(Nguồn N)" trong thân bài khớp số thứ tự trên trang. Link phụ trong cùng dòng
 * thành nguồn nối tiếp ở cuối (không đổi số của nguồn chính). Ghi chú sau link ("đọc trực tiếp ...") là của người soạn nên bị bỏ, trừ phần nói bài nguồn đã cũ.
 */
export function parseSources(sourcesText: string): HealthSource[] {
  const primary: HealthSource[] = [];
  const extra: HealthSource[] = [];
  for (const line of sourcesText.split('\n')) {
    const m = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (!m) continue;
    const item = m[1]!;
    const urls = [...item.matchAll(URL_RE)];
    if (urls.length === 0) continue;
    let prevEnd = 0;
    urls.forEach((u, i) => {
      const url = u[0].replace(/[;.,]+$/, '');
      // Phần chữ trước link phụ có thể bắt đầu bằng ghi chú trong ngoặc của link trước ("(đọc trực tiếp ...)."): bỏ.
      let before = cleanLabel(i === 0 ? item.slice(prevEnd, u.index) : item.slice(prevEnd, u.index).replace(/^\s*\([^)]*\)[.;,\s]*/, ''));
      if (i > 0 && before) {
        before = before[0]!.toLocaleUpperCase('vi') + before.slice(1);
        if (before.length <= 20 && !/liên quan/iu.test(before)) before = `${before} (nguồn liên quan)`;
      }
      const label = clip(before || new URL(url).hostname, HEALTH_SOURCE_LABEL_MAX);
      let suffix = '';
      if (i === 0) {
        const after = item.slice(u.index! + u[0].length);
        const note = /^\s*\(([^)]*)\)/.exec(after)?.[1]?.split(';')[0]?.trim() ?? '';
        if (/cập nhật lần cuối|trích từ sách/iu.test(note)) suffix = ` (${note})`;
      }
      (i === 0 ? primary : extra).push({ label: clip(`${label}${suffix}`, HEALTH_SOURCE_LABEL_MAX), url });
      prevEnd = u.index! + u[0].length;
    });
  }
  const all = [...primary, ...extra];
  return all.filter((s, i) => all.findIndex((t) => t.url === s.url) === i);
}

/** NFC, bỏ ký tự rộng bằng không, gộp mọi khoảng trắng (cả NBSP) thành một dấu cách: để dấu "chờ chủ duyệt" viết biến thể nào cũng bị bắt. */
export const foldForMarker = (t: string): string => t.normalize('NFC').replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/gu, '').replace(/\s+/gu, ' ');
/** "CẦN DUYỆT", "CẦN CHỦ DUYỆT", "CHỜ DUYỆT" (có hay không dấu), trên chữ đã `foldForMarker`. */
export const REVIEW_MARKER = /C[ẦA]N(\s+CH[ỦU])?\s+DUY[ỆE]T|CH[ỜO]\s+DUY[ỆE]T/iu;

const plainOf = (html: string): string => html.replace(/<[^>]+>/g, ' ');

/** Mọi lý do chặn của một bài đã tách (rỗng = nhập được). Không đụng tới phần đầu nội bộ. */
export function guardHealthArticle(a: Omit<ParsedHealthArticle, 'file' | 'warnings'>, rawBody: string): string[] {
  const problems: string[] = [];
  const reviewMarkerIn = [a.title, a.description, rawBody, a.bodyHtml, ...a.sources.map((s) => s.label)];
  if (reviewMarkerIn.some((t) => REVIEW_MARKER.test(foldForMarker(t)))) problems.push('còn dấu chờ duyệt ("CẦN DUYỆT", "CẦN CHỦ DUYỆT", "CHỜ DUYỆT") ở tiêu đề, mô tả, thân bài hoặc nhãn nguồn');
  const publicText = [a.title, a.description, plainOf(a.bodyHtml), ...a.sources.map((s) => s.label)].join('\n');
  const hit = HEALTH_FORBIDDEN_WORDS.exec(publicText);
  if (hit) problems.push(`có chữ cấm "${hit[0]}"`);
  if (!ARTICLE_SLUG_RE.test(a.slug) || a.slug.length > ARTICLE_SLUG_MAX) problems.push(`slug không hợp lệ: "${a.slug}"`);
  if (!a.title || a.title.length > ARTICLE_TITLE_MAX) problems.push(`tiêu đề trống hoặc dài quá ${ARTICLE_TITLE_MAX} ký tự (${a.title.length})`);
  if (!a.description || a.description.length > ARTICLE_DESC_MAX) problems.push(`mô tả trống hoặc dài quá ${ARTICLE_DESC_MAX} ký tự (${a.description.length})`);
  if (!a.bodyHtml) problems.push('thân bài rỗng');
  if (a.bodyHtml.length > ARTICLE_BODY_MAX) problems.push('thân bài quá dài');
  if (a.productIds.length > ARTICLE_PRODUCTS_MAX) problems.push(`gắn quá ${ARTICLE_PRODUCTS_MAX} sản phẩm`);
  for (const id of a.productIds) if (!PRODUCT_ID_RE.test(id)) problems.push(`id sản phẩm lạ: "${id}"`);
  if (a.sources.length > HEALTH_SOURCES_MAX) problems.push(`nguồn quá ${HEALTH_SOURCES_MAX}`);
  if (a.sources.length === 0) problems.push('không có nguồn tham khảo');
  const claims = articleClaimReport({ title: a.title, description: a.description, bodyHtml: a.bodyHtml, sources: a.sources });
  for (const b of claims.block) problems.push(`câu bị bộ chặn tuyên bố (${b.field}): ${b.sentence}`);
  return problems;
}

const BLOCK_SCALAR = /^[|>][+-]?$/;

/** Phần đầu không phải YAML thật: giá trị khối ("|", ">", "|-", ">-") hay bọc ngoặc kép sẽ bị lưu nguyên dạng, nên chặn. */
export function frontMatterProblems(fm: Pick<FrontMatter, 'scalars'>): string[] {
  const problems: string[] = [];
  for (const key of ['tieu_de', 'mo_ta', 'slug_de_xuat']) {
    const v = (fm.scalars.get(key) ?? '').trim();
    if (BLOCK_SCALAR.test(v)) problems.push(`${key}: giá trị khối YAML ("${v}") không được hỗ trợ, viết trên một dòng`);
    else if (v.length >= 2 && /^(["']).*\1$/su.test(v)) problems.push(`${key}: bỏ dấu ngoặc bao quanh giá trị (sẽ bị lưu cả ngoặc)`);
  }
  return problems;
}

/** Cú pháp ngoài tập h2/h3/p/ul/ol/strong hiện thành chữ thô trên trang; link nguồn http:// hoặc có ngoặc lệch bị cắt. */
export function articleWarnings(body: string, sources: readonly HealthSource[]): string[] {
  const w: string[] = [];
  if (/!\[[^\]]*\]\(/.test(body)) w.push('ảnh markdown ![](...) không được hỗ trợ, hiện thành chữ thô');
  if (/(?<!!)\[[^\]]+\]\([^)]*\)/.test(body)) w.push('link markdown [chữ](url) không được hỗ trợ, hiện thành chữ thô');
  if (/^\s*>\s/m.test(body)) w.push('trích dẫn ">" không được hỗ trợ, hiện thành chữ thô');
  if (/^#{4,}\s/m.test(body)) w.push('đề mục từ cấp 4 (####) không được hỗ trợ, hiện thành chữ thô');
  if (/<\/?[a-z][^>]*>/i.test(body)) w.push('HTML thô trong thân bài bị thoát thành chữ');
  if (/^\s*\|.*\|\s*$/m.test(body)) w.push('bảng markdown không được hỗ trợ, hiện thành chữ thô');
  if (/^```/m.test(body)) w.push('khối code không được hỗ trợ, hiện thành chữ thô');
  for (const s of sources) {
    if (s.url.startsWith('http://')) w.push(`nguồn dùng http (không mã hoá): ${s.url}`);
    if ((s.url.match(/\(/g) ?? []).length !== (s.url.match(/\)/g) ?? []).length) w.push(`link nguồn có ngoặc lệch, có thể bị cắt: ${s.url}`);
  }
  return w;
}

/** Đọc một tệp markdown thành bài; ném HealthImportError nếu không nhập được. */
export function parseHealthArticle(raw: string, file: string): ParsedHealthArticle {
  const fm = splitFrontMatter(raw, file);
  const { text, sourcesText } = splitSources(fm.body);
  const article = {
    slug: (fm.scalars.get('slug_de_xuat') ?? '').trim(),
    title: (fm.scalars.get('tieu_de') ?? '').trim(),
    description: (fm.scalars.get('mo_ta') ?? '').trim(),
    bodyHtml: sanitizeArticleHtml(markdownToArticleHtml(text)),
    sources: parseSources(sourcesText),
    productIds: parseProductIds(fm),
  };
  const problems = [...frontMatterProblems(fm), ...guardHealthArticle(article, fm.body)];
  if (problems.length > 0) throw new HealthImportError(file, problems);
  return { file, ...article, warnings: articleWarnings(text, article.sources) };
}

/**
 * `postgresql://user:pw@localhost:5432/db` và dạng 127.0.0.1, ::1 là máy này; mọi host khác (kể cả không đọc được URL) là từ xa. Chuỗi truy vấn `host=` hoặc
 * `hostaddr=` đổi nơi kết nối thật (libpq/Prisma), nên có chúng là từ xa, trừ `host=` bắt đầu bằng "/" (đường dẫn socket Unix trên máy này).
 */
export function isLocalDatabaseUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (u.searchParams.has('hostaddr')) return false;
    const override = u.searchParams.get('host');
    if (override !== null) return override.startsWith('/') && (host === '' || host === 'localhost' || host === '127.0.0.1' || host === '::1');
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

/** `user@host:port/db` của DB đích thật (có tính `?host=`); không bao giờ chứa mật khẩu. null nếu URL thiếu hoặc hỏng. */
export function databaseLabel(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = (u.searchParams.get('host') ?? u.hostname).replace(/^\[|\]$/g, '');
    const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
    if (!host || !db) return null;
    return `${decodeURIComponent(u.username) || '-'}@${host}:${u.port || '5432'}/${db}`;
  } catch {
    return null;
  }
}

export type DbGate = { ok: true; label: string } | { ok: false; message: string };

/**
 * Chốt chặn DB của script: thiếu/hỏng DATABASE_URL thì dừng (kể cả dry-run); host từ xa cần --allow-remote; MỌI --apply (cả local, vì cổng local có thể là
 * đường hầm tới PROD) cần --confirm-db đúng bằng nhãn `user@host:port/db` in ra.
 */
export function checkDbGate(i: { url: string | undefined; apply: boolean; allowRemote: boolean; confirmDb: string | undefined }): DbGate {
  const label = databaseLabel(i.url);
  if (!label) return { ok: false, message: 'DATABASE_URL thiếu hoặc không đọc được (cần user, host và tên DB): từ chối, dù dry-run hay apply.' };
  if (!isLocalDatabaseUrl(i.url) && !i.allowRemote) return { ok: false, message: `DB đích ${label} không phải máy này (localhost/127.0.0.1/::1, không ?host=): từ chối. --allow-remote chỉ dành cho coordinator khi chủ đã duyệt.` };
  if (i.apply && i.confirmDb !== label) return { ok: false, message: `--apply cần --confirm-db=${label} (đúng DB đích, kể cả DB local).` };
  return { ok: true, label };
}

export interface ProductInfo {
  isActive: boolean;
  approvalStatus: string;
}

/** Sản phẩm gắn phải có trong DB, đang hoạt động và đã duyệt (cùng điều kiện khách thấy). Trả từng lý do theo id. */
export function productProblems(ids: readonly string[], found: ReadonlyMap<string, ProductInfo>): string[] {
  const problems: string[] = [];
  for (const id of ids) {
    const p = found.get(id);
    if (!p) problems.push(`${id}: không có trong DB`);
    else if (!p.isActive) problems.push(`${id}: sản phẩm đã tắt (isActive=false)`);
    else if (p.approvalStatus !== 'APPROVED') problems.push(`${id}: chưa được duyệt (${p.approvalStatus})`);
  }
  return problems;
}

export interface ExistingArticle {
  status: string;
  updatedAt: Date;
  updatedById: string | null;
  title: string;
  description: string;
  bodyHtml: string;
  productIds: string[];
  sources: unknown;
}

export type HealthAction = { kind: 'create' } | { kind: 'update' } | { kind: 'unchanged' } | { kind: 'skip'; reason: string };

/** So theo từng cặp (nhãn, link), không theo thứ tự khoá: jsonb của Postgres trả khoá theo thứ tự khác lúc ghi. */
const sameSources = (a: unknown, b: readonly HealthSource[]): boolean =>
  Array.isArray(a) && a.length === b.length && a.every((x, i) => (x as HealthSource | null)?.label === b[i]!.label && (x as HealthSource | null)?.url === b[i]!.url);

/**
 * Việc cần làm với từng bài. Chạy lại cho kết quả giống nhau (idempotent): bài giống hệt thì "unchanged". Bài ĐANG ĐĂNG không bao giờ bị script này đụng tới.
 * Bản ghi cùng slug mà nội dung khác không thể chứng minh do script này tạo (bảng không có dấu nguồn gốc), nên mặc định BỎ QUA; chỉ --overwrite mới ghi đè.
 * Nhờ vậy lần đầu trên DB sạch ra đúng "tạo mới" cho mọi bài, và mọi "cập nhật" là quyết định có chủ ý.
 */
export function planHealthImport(a: ParsedHealthArticle, existing: ExistingArticle | undefined, overwrite: boolean): HealthAction {
  if (!existing) return { kind: 'create' };
  if (existing.status === 'PUBLISHED') return { kind: 'skip', reason: 'bài đang đăng, script không ghi đè' };
  const same =
    existing.title === a.title &&
    existing.description === a.description &&
    existing.bodyHtml === a.bodyHtml &&
    JSON.stringify(existing.productIds) === JSON.stringify(a.productIds) &&
    sameSources(existing.sources, a.sources);
  if (same) return { kind: 'unchanged' };
  if (!overwrite) return { kind: 'skip', reason: `đã có bản ghi cùng slug (${existing.status}) với nội dung khác, không rõ do script này tạo: thêm --overwrite nếu chắc chắn` };
  return { kind: 'update' };
}

const shorten = (s: string, n = 160): string => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length <= n ? one : `${one.slice(0, n - 1)}…`;
};
const srcLine = (list: unknown): string =>
  Array.isArray(list) ? list.map((x) => `${(x as HealthSource | null)?.label ?? '?'} -> ${(x as HealthSource | null)?.url ?? '?'}`).join(' ; ') : '(không có)';

/** Dòng in cho dry-run: bài mới in đủ mô tả, nguồn (nhãn -> link), id sản phẩm; bài cập nhật in từng trường đổi, cũ -> mới. */
export function describeImport(a: ParsedHealthArticle, existing: ExistingArticle | undefined): string[] {
  if (!existing) {
    return [
      `mô tả: ${a.description}`,
      `nguồn (${a.sources.length}): ${srcLine(a.sources) || '(không có)'}`,
      `id sản phẩm gắn: ${a.productIds.length ? a.productIds.join(', ') : '(không)'}`,
    ];
  }
  const lines: string[] = [];
  if (existing.title !== a.title) lines.push(`tiêu đề: "${shorten(existing.title)}" -> "${shorten(a.title)}"`);
  if (existing.description !== a.description) lines.push(`mô tả: "${shorten(existing.description)}" -> "${shorten(a.description)}"`);
  if (existing.bodyHtml !== a.bodyHtml) lines.push(`thân bài: ${existing.bodyHtml.length} -> ${a.bodyHtml.length} ký tự; cũ "${shorten(existing.bodyHtml, 100)}" -> mới "${shorten(a.bodyHtml, 100)}"`);
  if (JSON.stringify(existing.productIds) !== JSON.stringify(a.productIds)) lines.push(`id sản phẩm: [${existing.productIds.join(', ')}] -> [${a.productIds.join(', ')}]`);
  if (!sameSources(existing.sources, a.sources)) lines.push(`nguồn: ${srcLine(existing.sources)} -> ${srcLine(a.sources)}`);
  return lines;
}
