/**
 * Kiểm kê bài blog.tubutree.com còn lại trước khi chuyển sang Cẩm nang. CHỈ ĐỌC: GET công khai tới blog và API công khai của web; không DB, không ghi gì.
 *
 *   pnpm --filter @tubutree/api blog:inventory              # bảng Markdown các bài CÒN INDEX (hoặc cần xem tay) ra stdout, tiến độ ra stderr
 *   pnpm --filter @tubutree/api blog:inventory -- --all     # mọi địa chỉ trong sitemap, kể cả noindex và đã chuyển hướng
 */
import type { WpPost } from '../src/modules/articles/blog-import.core';
import { buildInventory, inventoryMarkdown, type BlogPage } from '../src/modules/articles/blog-inventory.core';
import { BLOG, BLOG_MIGRATED_POSTS, get, getPage, resolveOldPath } from './blog-source';

const API = 'https://api.tubutree.com/api';
const PARALLEL = 5;

type CamNang = { slug: string; title: string; description: string };

async function allPages<T>(url: (page: number) => string, read: (res: Response) => Promise<{ rows: T[]; pages: number }>): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const r = await read(await get(url(page)));
    out.push(...r.rows);
    pages = r.pages;
  }
  return out;
}

async function main() {
  const [posts, camNang, sitemap] = await Promise.all([
    allPages<WpPost>(
      (p) => `${BLOG}/wp-json/wp/v2/posts?per_page=100&page=${p}&_embed=wp:featuredmedia`,
      async (res) => ({ rows: (await res.json()) as WpPost[], pages: Number(res.headers.get('x-wp-totalpages') ?? 1) }),
    ),
    allPages<CamNang>(
      (p) => `${API}/articles?limit=50&page=${p}`,
      async (res) => {
        const { data, meta } = (await res.json()) as { data: CamNang[]; meta: { limit: number; total: number } };
        return { rows: data, pages: Math.ceil(meta.total / meta.limit) };
      },
    ),
    get(`${BLOG}/post-sitemap.xml`).then((r) => r.text()),
  ]);
  const urls = [...new Set([...[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!), ...posts.map((p) => p.link)])];
  console.error(`${posts.length} bài đang đăng, ${urls.length} địa chỉ, ${camNang.length} bài Cẩm nang. Đang tải trang bài...`);

  const pages = new Map<string, BlogPage>();
  const queue = [...urls];
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let url = queue.shift(); url; url = queue.shift()) pages.set(url, await getPage(url));
    }),
  );

  const rows = buildInventory({ urls, posts, pages, camNang, migrated: BLOG_MIGRATED_POSTS, resolveOldPath });
  const count = (key: 'state' | 'suggestion') => {
    const n = new Map<string, number>();
    for (const r of rows) n.set(r[key], (n.get(r[key]) ?? 0) + 1);
    return [...n].map(([k, v]) => `${k} ${v}`).join(', ');
  };
  console.log(`Tổng ${rows.length} bài. Trạng thái: ${count('state')}. Máy đề xuất: ${count('suggestion')}.\n`);
  console.log(inventoryMarkdown(process.argv.includes('--all') ? rows : rows.filter((r) => ['index', 'canonical khác', 'lỗi'].includes(r.state))));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
