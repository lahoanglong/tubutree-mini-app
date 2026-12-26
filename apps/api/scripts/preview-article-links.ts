/**
 * In bản trước/sau của các bài Cẩm nang đang đăng nếu gắn liên kết nội bộ theo bảng ở `src/modules/articles/article-link-picks.ts`.
 * Chỉ đọc API công khai, không ghi đâu cả: nhân viên nội dung chèn từng chỗ trong màn soạn bài.
 *
 *   pnpm --filter @tubutree/api articles:preview-links
 *   pnpm --filter @tubutree/api articles:preview-links -- --only=slug-1,slug-2
 *
 * Thoát mã 1 khi có bài không đạt luật liên kết của cổng chất lượng, hoặc có đích hỏng, chuyển hướng, bị noindex, hết hàng, đang ẩn trên Mini App.
 */
import { articleQualityReport } from '@tubutree/shared-types';
import { miniPathForWebHref } from '../../../packages/app-core/src/content/article-link';
import { applyArticleLinks } from '../../../packages/app-core/src/content/article-link-plan';
import { ARTICLE_LINK_PICKS, newStyleTone } from '../src/modules/articles/article-link-picks';

const PLAN = Object.entries(ARTICLE_LINK_PICKS).map(([slug, links]) => ({ slug, links }));
/** Một đích nhận liên kết từ quá một phần ba số bài là dồn. */
const MAX_SHARE = 1 / 3;

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const API = arg('api') ?? 'https://api.tubutree.com/api';
const SITE = arg('site') ?? 'https://tubutree.com';

interface PublicArticle {
  slug: string;
  title: string;
  description: string;
  bodyHtml: string;
  faq: { q: string; a: string }[];
  sources: { label: string; url: string }[];
  products: { slug: string }[];
  related: { slug: string }[];
}

async function get<T>(path: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
  return (await res.json()) as T;
}

async function all<T>(path: string, headers?: Record<string, string>): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; page <= 40; page++) {
    const { data, meta } = await get<{ data: T[]; meta: { total: number } }>(`${path}?limit=50&page=${page}`, headers);
    rows.push(...data);
    if (data.length === 0 || rows.length >= meta.total) break;
  }
  return rows;
}

/**
 * Trang đích phải trả 200 thẳng (không chuyển hướng) và cho lập chỉ mục. Riêng lọc nhóm hàng được đúng một chặng 301 sang `/danh-muc/<slug>`:
 * Mini App chỉ lọc được theo mã nhóm nên bài giữ địa chỉ `?category=`.
 */
async function brokenTarget(href: string): Promise<string | null> {
  let res = await fetch(`${SITE}${href}`, { redirect: 'manual' });
  if (res.status === 301 && href.startsWith('/san-pham?category=')) {
    const to = new URL(res.headers.get('location') ?? '', SITE);
    if (to.origin === new URL(SITE).origin && /^\/danh-muc\/[^/]+$/.test(to.pathname)) res = await fetch(to, { redirect: 'manual' });
  }
  const html = await res.text();
  if (res.status !== 200) return `trả ${res.status}`;
  return /<meta name="robots" content="[^"]*noindex/i.test(html) ? 'bị noindex' : null;
}

const changedLines = (from: string, to: string): string => {
  const [a, b] = [from.split('\n'), to.split('\n')];
  return a.flatMap((line, i) => (line === b[i] ? [] : [`  - ${line}`, `  + ${b[i]}`])).join('\n');
};

async function preview(only: Set<string> | null): Promise<number> {
  const [live, products, miniProducts] = await Promise.all([
    all<{ slug: string }>('/articles'),
    all<{ slug: string; inStock?: boolean }>('/products'),
    all<{ slug: string }>('/products', { 'x-client-platform': 'miniapp' }),
  ]);
  const inMini = new Set(miniProducts.map((p) => p.slug));
  const sellable = new Set(products.filter((p) => p.inStock === true && inMini.has(p.slug)).map((p) => p.slug));
  const plan = PLAN.filter((p) => !only || only.has(p.slug));
  const problems: string[] = [];
  if (!only) {
    const planned = new Set(PLAN.map((p) => p.slug));
    for (const a of live) if (!planned.has(a.slug)) problems.push(`${a.slug}: đang đăng nhưng chưa có trong bảng`);
  }

  const targets = new Map<string, number>();
  for (const p of plan) for (const l of p.links) targets.set(l.href, (targets.get(l.href) ?? 0) + 1);
  for (const [href, n] of targets) {
    const slug = /^\/san-pham\/(.+)$/.exec(href)?.[1];
    if (slug && !sellable.has(slug)) problems.push(`${href}: món hết hàng hoặc đang ẩn trên Mini App`);
    if (miniPathForWebHref(href) === null) problems.push(`${href}: Mini App không mở được`);
    if (!only && n > PLAN.length * MAX_SHARE) problems.push(`${href}: ${n} bài cùng dẫn về`);
  }
  const broken = (await Promise.all([...targets.keys()].map(async (href) => ({ href, why: await brokenTarget(href) })))).filter((t) => t.why);
  for (const t of broken) problems.push(`${t.href}: ${t.why}`);

  const articles = (await Promise.all(plan.map((p) => get<PublicArticle>(`/articles/${p.slug}`)))).map((a) => ({ ...a, bodyHtml: newStyleTone(a.bodyHtml) }));
  let passed = 0;
  let repeated = 0;
  for (const [i, p] of plan.entries()) {
    const a = articles[i]!;
    const { html, errors, already } = applyArticleLinks(p.slug, a.bodyHtml, p.links);
    const linkGate = (bodyHtml: string) => {
      const r = articleQualityReport({ ...a, bodyHtml }, []);
      return { n: r.stats.internalLinks, ok: !r.warn.some((w) => w.code === 'chat-luong:lien-ket') };
    };
    const [was, now] = [linkGate(a.bodyHtml), linkGate(html)];
    if (!now.ok) errors.push(`cổng chất lượng đếm ${now.n} liên kết`);
    if (errors.length === 0) passed += 1;
    problems.push(...errors.map((e) => `${p.slug}: ${e}`));
    const shown = new Set([...a.related.map((r) => `/cam-nang/${r.slug}`), ...a.products.map((x) => `/san-pham/${x.slug}`)]);
    const dup = p.links.filter((l) => shown.has(l.href));
    repeated += dup.length;
    console.log(`\n### ${i + 1}. ${p.slug}: ${was.n} -> ${now.n} liên kết, ${errors.length === 0 ? 'ĐẠT' : 'KHÔNG ĐẠT'}`);
    if (already.length > 0) console.log(`  (bài đã có sẵn: ${already.join(', ')})`);
    if (dup.length > 0) console.log(`  (đã có ở khối cuối bài: ${dup.map((l) => l.href).join(', ')})`);
    console.log(changedLines(a.bodyHtml, html));
  }

  console.log(`\n${passed}/${plan.length} bài đạt; ${broken.length}/${targets.size} URL hỏng; ${repeated} liên kết trùng khối có sẵn.`);
  if (problems.length > 0) {
    console.error(`\nCÓ LỖI:\n${problems.map((x) => `  - ${x}`).join('\n')}`);
    return 1;
  }
  return 0;
}

async function main(): Promise<number> {
  const only = arg('only') ? new Set(arg('only')!.split(',')) : null;
  const unknown = [...(only ?? [])].filter((s) => !PLAN.some((p) => p.slug === s));
  if (unknown.length > 0) {
    console.error(`--only có bài ngoài bảng: ${unknown.join(', ')}`);
    return 2;
  }
  return preview(only);
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
