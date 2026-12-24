/**
 * In bảng gợi ý liên kết trong thân bài cho mọi bài Cẩm nang đang đăng, để chủ duyệt một lượt. CHỈ ĐỌC qua API công khai (thứ khách nào cũng thấy):
 * không cần tài khoản hay chuỗi kết nối DB, không sửa bài nào.
 *
 *   pnpm --filter @tubutree/api articles:suggest-links                  # bảng Markdown
 *   pnpm --filter @tubutree/api articles:suggest-links -- --json        # JSON
 *   pnpm --filter @tubutree/api articles:suggest-links -- --api=http://localhost:3000/api
 *
 * API công khai không trả từ khoá chính của bài, nên bảng này thiếu các gợi ý "trùng từ khoá chính" mà nút "Gợi ý liên kết" ở /admin/cam-nang có.
 * Nó cũng không trả món ngừng bán, nên tên của món đó không chặn được cụm ngắn hơn như ở API admin. Vì vậy bảng có thể lệch màn admin vài dòng.
 */
import { curatedLinks, LINK_PAGES } from '../src/modules/articles/article-link-picks';
import { suggestArticleLinks, type LinkArticle } from '../src/modules/articles/article-link-suggest';

const API = (process.argv.find((a) => a.startsWith('--api=')) ?? '--api=https://api.tubutree.com/api').slice('--api='.length);
const PAGE = 50;
const MAX_PAGES = 40;

interface PublicArticle {
  slug: string;
  title: string;
  bodyHtml: string;
  topic: { slug: string } | null;
  products: { slug: string }[];
}
interface PublicProduct {
  slug: string;
  name: string;
  brand: string | null;
  sold?: number;
  inStock?: boolean;
}

async function get<T>(path: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
  return (await res.json()) as T;
}

async function all<T>(path: string, headers?: Record<string, string>): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { data, meta } = await get<{ data: T[]; meta: { total: number } }>(`${path}?limit=${PAGE}&page=${page}`, headers);
    rows.push(...data);
    if (data.length === 0 || rows.length >= meta.total) break;
  }
  return rows;
}

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const KIND = { article: 'Bài', topic: 'Chủ đề', product: 'Sản phẩm', page: 'Trang' } as const;

async function main() {
  const [list, topics, products, miniProducts] = await Promise.all([
    all<{ slug: string }>('/articles'),
    get<{ slug: string; name: string }[]>('/articles/topics'),
    all<PublicProduct>('/products'),
    // Bài đọc được ở cả web và Mini App: món Mini App đang ẩn thì không gợi ý, đúng như API admin.
    all<PublicProduct>('/products', { 'x-client-platform': 'miniapp' }),
  ]);
  const inMini = new Set(miniProducts.map((p) => p.slug));
  const articles: PublicArticle[] = [];
  for (const { slug } of list) articles.push(await get<PublicArticle>(`/articles/${encodeURIComponent(slug)}`));
  const corpus: LinkArticle[] = articles.map((a) => ({ slug: a.slug, title: a.title, bodyHtml: a.bodyHtml, topicSlug: a.topic?.slug ?? null, focusKeyword: null }));

  const categories = new Set<string>();
  for (const href of Object.keys(LINK_PAGES)) {
    const id = /\?category=(.+)$/.exec(href)?.[1];
    if (id && (await get<{ data: unknown[] }>(`/products?category=${id}&inStock=true&limit=1`, { 'x-client-platform': 'miniapp' })).data.length > 0) categories.add(id);
  }

  const result = articles.map((a, i) => {
    const attached = new Set(a.products.map((p) => p.slug));
    const links = suggestArticleLinks({
      article: corpus[i]!,
      others: corpus,
      topics,
      products: products.map((p) => ({ slug: p.slug, name: p.name, brand: p.brand, sold: p.sold ?? 0, sellable: p.inStock === true && inMini.has(p.slug), attached: attached.has(p.slug) })),
      categories,
      ...curatedLinks(a.slug),
    });
    return { slug: a.slug, title: a.title, links };
  });

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`${articles.length} bài đang đăng, ${products.length} sản phẩm công khai.\n`);
  for (const [i, r] of result.entries()) {
    console.log(`### ${i + 1}. ${r.title}\n\n\`${r.slug}\`: ${r.links.length} gợi ý\n`);
    if (r.links.length === 0) continue;
    console.log('| Cụm chữ | Loại | Dẫn tới | Câu chứa cụm | Lý do |\n|---|---|---|---|---|');
    for (const l of r.links) console.log(`| ${cell(l.anchor)} | ${KIND[l.kind]} | ${cell(l.label)} \`${l.href}\` | ${cell(l.context)} | ${cell(l.reason)} |`);
    console.log('');
  }
  const short = result.filter((r) => r.links.length < 2);
  console.log(`Bài có ít hơn 2 gợi ý: ${short.length === 0 ? 'không có' : short.map((r) => r.slug).join(', ')}.`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
