import { decodeText, focusKeywordOf, toArticle, type ResolveOldPath, type WpPost } from './blog-import.core';

/**
 * Kiểm kê bài blog.tubutree.com trước khi chuyển sang Cẩm nang: thuần dữ liệu, không gọi mạng, không DB. `scripts/blog-inventory.ts` lo phần tải (chỉ GET).
 * Đề xuất của máy chỉ dựa vào trạng thái lập chỉ mục, độ giống tiêu đề và sản phẩm; người đọc quyết lần cuối.
 */

/** Trang bài đã tải, không đi theo chuyển hướng. `status` 0 = không tải được. */
export interface BlogPage {
  status: number;
  location: string | null;
  html: string;
}

export type InventoryState = 'index' | 'noindex' | 'canonical khác' | 'chuyển hướng' | 'đã ở Cẩm nang' | 'lỗi';
export type InventorySuggestion = 'chuyển' | 'gộp' | 'bỏ' | 'xong' | 'xem tay';

export interface InventoryRow {
  url: string;
  slug: string;
  title: string;
  state: InventoryState;
  focusKeyword: string | null;
  words: number;
  products: string[];
  /** Ảnh trong bài: số ảnh giữ được khi nhập, số ảnh ở máy chủ khác (sẽ bị bỏ), có ảnh đại diện không. */
  images: number;
  foreignImages: number;
  hasCover: boolean;
  /** Số câu bị bộ chặn tuyên bố bắt: phải sửa trước khi đăng. */
  blockedSentences: number;
  camNangMatch: { slug: string; score: number } | null;
  suggestion: InventorySuggestion;
  /** Đích gộp hoặc đích đã chuyển. */
  target: string | null;
  reason: string;
}

export interface InventoryInput {
  /** Địa chỉ trong sitemap và REST (trùng được bỏ). */
  urls: readonly string[];
  posts: readonly WpPost[];
  pages: ReadonlyMap<string, BlogPage>;
  camNang: readonly { slug: string; title: string; description: string }[];
  /** `/YYYY/MM/DD/<slug>` -> slug Cẩm nang (blog-migrated-posts.json). */
  migrated: Readonly<Record<string, string>>;
  resolveOldPath?: ResolveOldPath;
}

/** Hai tiêu đề giống nhau từ mức này (0–1) thì coi là cùng chủ đề. */
const SAME_TOPIC_MIN = 0.45;
/** Từ mức này thì nêu bài Cẩm nang gần nhất để người đọc tự so. */
const NEAR_TOPIC_MIN = 0.1;

const STOP = new Set('va la cua cho co khong nhu the nao gi cac nhung mot voi khi de tai sao vi nen hay hoac bang trong nhat ban nha minh loai dung cach'.split(' '));

/** Cặp từ liền nhau (bỏ dấu, bỏ từ đệm): tiếng Việt viết rời từng tiếng nên cặp mới mang nghĩa ("sàn gỗ", "da tay"). */
function pairsOf(text: string): Set<string> {
  const words = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '' && !STOP.has(w));
  return new Set(words.slice(1).map((w, i) => `${words[i]} ${w}`));
}

function similarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  const min = Math.min(a.size, b.size);
  return min === 0 ? 0 : [...a].filter((p) => b.has(p)).length / min;
}

const wordCount = (html: string): number => decodeText(html.replace(/<[^>]*>/g, ' ')).split(' ').filter(Boolean).length;
const canonicalOf = (html: string): string | null => /<link rel="canonical" href="([^"]+)"/i.exec(html)?.[1] ?? null;
const robotsOf = (html: string): string => /<meta name="robots" content="([^"]*)"/i.exec(html)?.[1] ?? '';

function stateOf(url: string, page: BlogPage | undefined, migrated: string | undefined): { state: InventoryState; target: string | null } {
  if (migrated) return { state: 'đã ở Cẩm nang', target: `/cam-nang/${migrated}` };
  if (!page) return { state: 'lỗi', target: null };
  if (page.status >= 300 && page.status < 400) return { state: 'chuyển hướng', target: page.location };
  if (page.status !== 200) return { state: 'lỗi', target: null };
  if (/noindex/i.test(robotsOf(page.html))) return { state: 'noindex', target: null };
  const canonical = canonicalOf(page.html);
  return canonical && canonical !== url ? { state: 'canonical khác', target: canonical } : { state: 'index', target: null };
}

export function buildInventory({ urls, posts, pages, camNang, migrated, resolveOldPath }: InventoryInput): InventoryRow[] {
  const byLink = new Map(posts.map((p) => [p.link, p]));
  const topics = camNang.map((a) => ({ slug: a.slug, pairs: pairsOf(`${a.title}. ${a.description}`) }));

  const rows = [...new Set(urls)].flatMap((url) => {
    const m = /^https:\/\/blog\.tubutree\.com(\/\d{4}\/\d{2}\/\d{2}\/([^/]+))\/$/.exec(url);
    if (!m) return [];
    const post = byLink.get(url);
    const page = pages.get(url);
    const article = post ? toArticle(post, null, new Set(), resolveOldPath) : null;
    const pairs = pairsOf(article?.title ?? '');
    const best = topics.map((t) => ({ slug: t.slug, score: similarity(pairs, t.pairs) })).sort((a, b) => b.score - a.score)[0];
    const row: InventoryRow = {
      url,
      slug: m[2]!,
      title: article?.title ?? '',
      ...stateOf(url, page, migrated[m[1]!]),
      focusKeyword: page ? focusKeywordOf(page.html) : null,
      words: post ? wordCount(post.content.rendered) : 0,
      products: article?.productSlugs ?? [],
      images: (article?.bodyHtml.match(/<img\b/g) ?? []).length,
      foreignImages: article?.droppedImages.length ?? 0,
      hasCover: Boolean(article?.coverImage),
      blockedSentences: article?.problems.length ?? 0,
      camNangMatch: best && best.score >= NEAR_TOPIC_MIN ? best : null,
      suggestion: 'xem tay',
      reason: '',
    };
    return [{ row, pairs }];
  });

  // Xét bài dài trước: bài ngắn chỉ gộp vào bài đã chốt "chuyển", nên không có chuỗi gộp A → B → C.
  const kept: typeof rows = [];
  for (const { row, pairs } of [...rows].sort((a, b) => b.row.words - a.row.words || (a.row.url < b.row.url ? -1 : 1))) {
    const set = (suggestion: InventorySuggestion, reason: string, target: string | null = row.target) => Object.assign(row, { suggestion, reason, target });
    if (row.state === 'đã ở Cẩm nang') set('xong', 'bản chính ở Cẩm nang, cài luật 301');
    else if (row.state === 'chuyển hướng') set('xong', 'blog đã chuyển hướng sang bài khác');
    else if (row.state === 'canonical khác') set('gộp', 'bài tự khai bản gốc là bài khác');
    else if (row.state === 'noindex') set('bỏ', 'đã noindex, không chuyển sang Cẩm nang');
    else if (row.state === 'lỗi') set('xem tay', 'không tải được trang');
    else if (row.camNangMatch && row.camNangMatch.score >= SAME_TOPIC_MIN) set('gộp', 'trùng chủ đề bài Cẩm nang', `/cam-nang/${row.camNangMatch.slug}`);
    else {
      const closest = kept.map((k) => ({ url: k.row.url, score: similarity(pairs, k.pairs) })).sort((a, b) => b.score - a.score)[0];
      if (closest && closest.score >= SAME_TOPIC_MIN) set('gộp', 'trùng chủ đề bài blog dài hơn', closest.url);
      else if (row.products.length === 0) set('bỏ', 'không dẫn tới sản phẩm nào');
      else {
        set('chuyển', 'chủ đề riêng, có sản phẩm');
        kept.push({ row, pairs });
      }
    }
  }
  return rows.map(({ row }) => row);
}

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ');
const shortUrl = (u: string): string => u.replace('https://blog.tubutree.com', '');

export function inventoryMarkdown(rows: readonly InventoryRow[]): string {
  const head = ['Địa chỉ', 'Từ khoá chính', 'Trạng thái', 'Số chữ', 'Sản phẩm nhắc tới', 'Ảnh (giữ/bỏ/đại diện)', 'Câu bị chặn', 'Bài Cẩm nang gần nhất', 'Máy đề xuất', 'Đích', 'Lý do'];
  const line = (cells: readonly string[]) => `| ${cells.map(cell).join(' | ')} |`;
  return [
    line(head),
    `|${head.map(() => '---').join('|')}|`,
    ...rows.map((r) =>
      line([
        shortUrl(r.url),
        r.focusKeyword ?? '–',
        r.state,
        String(r.words),
        r.products.join(', ') || '–',
        `${r.images}/${r.foreignImages}/${r.hasCover ? 'có' : 'không'}`,
        String(r.blockedSentences),
        r.camNangMatch ? `${r.camNangMatch.slug} (${Math.round(r.camNangMatch.score * 100)}%)` : '–',
        r.suggestion,
        r.target ? shortUrl(r.target) : '–',
        r.reason,
      ]),
    ),
  ].join('\n');
}
