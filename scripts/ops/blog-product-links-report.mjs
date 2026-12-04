#!/usr/bin/env node
// Báo cáo CSV: link mua hàng WooCommerce cũ nằm TRONG NỘI DUNG bài blog (bản xuất của scripts/ops/wp-public-export.mjs) và đích của chúng trên web mới.
// Chỉ ĐỌC <export>/rest/posts.json trên đĩa. KHÔNG gọi mạng, KHÔNG đọc bình luận hay người dùng, CSV không có cột email/SĐT (tên neo link được che email/số điện thoại).
// Đích lấy từ `resolveLegacyWpPath` (apps/web/src/lib/legacy-wp-redirects.ts), cùng bảng với middleware và với bộ luật 301 của scripts/ops/build-blog-pure-redirects.mjs,
// nên link trong bài sau khi sửa tay trỏ đúng đích mà khách sẽ được chuyển tới.
//
//   node scripts/ops/blog-product-links-report.mjs --export /opt/backups/.../wp-public-export > links.csv
//   node scripts/ops/blog-product-links-report.mjs --posts path/to/posts.json
// Node >= 22.18 (nạp thẳng .ts). Mã thoát: 0 xong, 2 sai tham số/không đọc được tệp.
//
// Cột `trang_thai`: "dich_chac_chan" = đích là một trang sản phẩm cụ thể (/san-pham/<slug>) hoặc trang cố định của web mới;
// "can_duyet_tay" = đích chỉ là tìm kiếm (/san-pham?q=...), cả kệ hàng, hoặc slug không có trong bảng.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MODULE_FILE = fileURLToPath(new URL('../../apps/web/src/lib/legacy-wp-redirects.ts', import.meta.url));
const SITE_HOSTS = new Set(['tubutree.com', 'www.tubutree.com', 'blog.tubutree.com', 'app.tubutree.com']);
const APEX = 'https://tubutree.com';
const PURCHASE_PATH = /^\/(?:product|product-category|product-tag|shop|cua-hang|cart|checkout|my-account|refill|track-order)(?:\/|$)/i;
export const COLUMNS = ['post_id', 'post_slug', 'post_link', 'neo_link', 'link_cu', 'dich_tren_web_moi', 'trang_thai', 'ly_do'];

const decodeEntities = (s) =>
  s
    .replace(/&#0*38;|&amp;/gi, '&')
    .replace(/&#0*(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');

/** Che email và số điện thoại (VN) trong chữ bất kỳ trước khi in. */
export function scrubPersonal(text) {
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/(?:\+?84|0)[\s.-]?\d(?:[\s.-]?\d){8,9}/g, '[sdt]');
}

const textOf = (html) => scrubPersonal(decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()).slice(0, 80);

/** Mọi `<a href>` trong HTML: `{ href, anchor }`. */
export function extractLinks(html) {
  const out = [];
  for (const m of String(html ?? '').matchAll(/<a\s[^>]*?href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
    out.push({ href: decodeEntities(m[2] ?? '').trim(), anchor: textOf(m[3] ?? '') });
  }
  return out;
}

/** Link tới trang mua hàng cũ của chính site (tuyệt đối cùng host hoặc tương đối) -> `{ path, search }`, ngược lại null. */
export function purchaseTarget(href) {
  let u;
  try {
    u = href.startsWith('/') ? new URL(href, APEX) : new URL(href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || !SITE_HOSTS.has(u.hostname.toLowerCase())) return null;
  const isPurchase = PURCHASE_PATH.test(u.pathname) || u.searchParams.has('add-to-cart');
  return isPurchase ? { path: u.pathname, search: u.search } : null;
}

export function classify(table, { path: p, search }) {
  const r = p === '/' && search.includes('add-to-cart') ? { kind: 'redirect', location: '/gio-hang' } : table.resolveLegacyWpPath(p);
  if (!r || r.kind !== 'redirect') {
    return { dest: '', status: 'can_duyet_tay', reason: r?.kind === 'gone' ? 'trang bị gỡ (410)' : 'slug không có trong bảng chuyển hướng; web mới tự xử lý /product/<slug>' };
  }
  const loc = r.location;
  if (/^\/san-pham\/[^/?]+$/.test(loc)) return { dest: loc, status: 'dich_chac_chan', reason: 'trang sản phẩm cụ thể' };
  if (loc.startsWith('/san-pham?q=')) return { dest: loc, status: 'can_duyet_tay', reason: 'chỉ là tìm kiếm theo từ khoá, chưa có trang sản phẩm khớp chắc' };
  if (loc === '/san-pham') return { dest: loc, status: 'can_duyet_tay', reason: 'về cả kệ hàng' };
  return { dest: loc, status: 'dich_chac_chan', reason: 'trang cố định của web mới' };
}

/** Một ô CSV: bọc nháy khi cần; ô bắt đầu bằng = + - @ được thêm nháy đơn để bảng tính không hiểu thành công thức. */
export function csvCell(value) {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildRows(table, posts) {
  const rows = [];
  for (const post of Array.isArray(posts) ? posts : []) {
    const html = post?.content?.rendered ?? '';
    for (const { href, anchor } of extractLinks(html)) {
      const target = purchaseTarget(href);
      if (!target) continue;
      const c = classify(table, target);
      rows.push({
        post_id: post.id ?? '',
        post_slug: post.slug ?? '',
        post_link: post.link ?? '',
        neo_link: anchor,
        link_cu: `${target.path}${target.search}`,
        dich_tren_web_moi: c.dest ? `${APEX}${c.dest}` : '',
        trang_thai: c.status,
        ly_do: c.reason,
      });
    }
  }
  return rows;
}

export function toCsv(rows) {
  return `${[COLUMNS.join(','), ...rows.map((r) => COLUMNS.map((c) => csvCell(r[c])).join(','))].join('\n')}\n`;
}

async function main() {
  const argv = process.argv.slice(2);
  const get = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const exportDir = get('--export');
  const postsFile = get('--posts') ?? (exportDir ? path.join(exportDir, 'rest', 'posts.json') : undefined);
  if (argv.includes('-h') || argv.includes('--help') || !postsFile) {
    console.error('Dùng: node scripts/ops/blog-product-links-report.mjs --export DIR_XUAT_WP | --posts posts.json   (CSV ra stdout)');
    process.exit(postsFile ? 0 : 2);
  }
  let posts;
  try {
    posts = JSON.parse(readFileSync(postsFile, 'utf8'));
  } catch (e) {
    console.error(`Không đọc được ${postsFile}: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  const table = await import(pathToFileURL(MODULE_FILE).href);
  process.stdout.write(toCsv(buildRows(table, posts)));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(2);
  });
}
