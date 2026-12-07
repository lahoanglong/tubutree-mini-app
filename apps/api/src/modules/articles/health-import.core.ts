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

const plainOf = (html: string): string => html.replace(/<[^>]+>/g, ' ');

/** Mọi lý do chặn của một bài đã tách (rỗng = nhập được). Không đụng tới phần đầu nội bộ. */
export function guardHealthArticle(a: Omit<ParsedHealthArticle, 'file'>, rawBody: string): string[] {
  const problems: string[] = [];
  if (/CẦN DUYỆT/iu.test(rawBody) || /CẦN DUYỆT/iu.test(a.bodyHtml)) problems.push('thân bài còn "CẦN DUYỆT"');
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
  const problems = guardHealthArticle(article, fm.body);
  if (problems.length > 0) throw new HealthImportError(file, problems);
  return { file, ...article };
}

/** `postgresql://user:pw@localhost:5432/db` và dạng 127.0.0.1, ::1 là máy này; mọi host khác (kể cả không đọc được URL) là từ xa. */
export function isLocalDatabaseUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

export interface ExistingArticle {
  status: string;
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
 * Việc cần làm với từng bài. Chạy lại cho kết quả giống nhau (idempotent): bài giống hệt thì "unchanged". Bài ĐANG ĐĂNG không bao giờ bị script này đụng tới; bài chờ duyệt
 * hoặc bài admin đã sửa tay chỉ bị ghi đè khi có --overwrite.
 */
export function planHealthImport(a: ParsedHealthArticle, existing: ExistingArticle | undefined, overwrite: boolean): HealthAction {
  if (!existing) return { kind: 'create' };
  if (existing.status === 'PUBLISHED') return { kind: 'skip', reason: 'bài đang đăng, script không ghi đè' };
  if (existing.status === 'IN_REVIEW' && !overwrite) return { kind: 'skip', reason: 'bài đang chờ duyệt' };
  if (existing.updatedById && !overwrite) return { kind: 'skip', reason: 'admin đã sửa bài này trên Web Admin' };
  const same =
    existing.title === a.title &&
    existing.description === a.description &&
    existing.bodyHtml === a.bodyHtml &&
    JSON.stringify(existing.productIds) === JSON.stringify(a.productIds) &&
    sameSources(existing.sources, a.sources);
  return same ? { kind: 'unchanged' } : { kind: 'update' };
}
