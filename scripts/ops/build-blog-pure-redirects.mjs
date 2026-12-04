#!/usr/bin/env node
// Sinh bộ luật 301 "blog thuần" cho blog.tubutree.com (WordPress ở ZenCloud, ngoài repo): các đường mua hàng WooCommerce cũ
// (/product, /product-category, /product-tag, /shop, /cua-hang, /cart, /checkout, /my-account, /refill, /track-order, ?add-to-cart) 301 sang
// https://tubutree.com, GIỮ query. Đích lấy từ apps/web/src/lib/legacy-wp-redirects.ts (cùng bảng của middleware), nên khách đi MỘT chặng.
// KHÔNG khớp: bài viết /YYYY/MM/DD/..., /category, /tag, /author, /feed, /wp-json, /wp-content (kể cả uploads), /wp-admin, /wp-login.php.
//
// CHƯA CÀI. Loại máy chủ của ZenCloud (Apache hay nginx) CHƯA kiểm: sinh cả hai bản, chủ/ngoài chọn đúng bản. Script chỉ ghi tệp trong repo, không gọi mạng.
//
//   node scripts/ops/build-blog-pure-redirects.mjs          # ghi ops/blog-wp/blog-purchase-redirects.htaccess và .nginx.conf
//   node scripts/ops/build-blog-pure-redirects.mjs --check  # sinh lại trong bộ nhớ, so từng byte với tệp đã commit; lệch thì mã thoát 1
// Node >= 22.18 (nạp thẳng tệp .ts của bảng chuyển hướng), giống check-cutover-redirects.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MODULE_FILE = fileURLToPath(new URL('../../apps/web/src/lib/legacy-wp-redirects.ts', import.meta.url));
export const OUT_HTACCESS = fileURLToPath(new URL('../../ops/blog-wp/blog-purchase-redirects.htaccess', import.meta.url));
export const OUT_NGINX = fileURLToPath(new URL('../../ops/blog-wp/blog-purchase-redirects.nginx.conf', import.meta.url));
export const APEX = 'https://tubutree.com';

const PAGE_KEY = /^\/(?:shop|cua-hang|cart|checkout|refill|track-order|my-account)(?:\/|$)/;
const PREFIXES = ['/my-account', '/checkout', '/track-order'];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bare = (p) => p.replace(/^\//, '');

/**
 * Danh sách luật có thứ tự: `pattern` là regex đường dẫn KHÔNG có "/" đầu (không phân biệt hoa thường, dấu "/" cuối tuỳ chọn), `to` là đường dẫn
 * đích trên tubutree.com (có thể kèm `?q=`), `note` để đọc. Cú pháp regex chỉ dùng phần chung của JS, PCRE (Apache) và nginx.
 */
export function buildRules(table) {
  const { resolveLegacyWpPath, LEGACY_PRODUCT_REDIRECTS, LEGACY_WP_PRODUCT_MAP, LEGACY_PAGE_REDIRECTS, CATEGORY_KEYWORDS } = table;
  const rules = [];
  const dest = (path) => {
    const r = resolveLegacyWpPath(path);
    return r && r.kind === 'redirect' ? r.location : null;
  };

  const slugs = [...new Set([...Object.keys(LEGACY_PRODUCT_REDIRECTS), ...Object.keys(LEGACY_WP_PRODUCT_MAP)])].sort();
  for (const slug of slugs) {
    const to = dest(`/product/${slug}`);
    if (to) rules.push({ pattern: `^product/${esc(slug)}(/.*)?$`, to, note: `sản phẩm ${slug}` });
  }
  // Slug lạ: web mới có route /product/[slug] (link CTV, Mini App), nên giữ nguyên đường dẫn.
  rules.push({ pattern: '^product/(.+)$', to: null, same: true, note: 'sản phẩm ngoài bảng: giữ đường dẫn, web mới tự xử lý' });
  rules.push({ pattern: '^product/?$', to: dest('/product') ?? '/san-pham', note: 'danh sách sản phẩm' });

  for (const [needle] of CATEGORY_KEYWORDS) {
    const to = dest(`/product-category/${needle}`);
    if (to) rules.push({ pattern: `^product-category/(?:.*/)?[^/]*${esc(needle)}[^/]*(/.*)?$`, to, note: `danh mục chứa "${needle}"` });
  }
  rules.push({ pattern: '^product-category(/.*)?$', to: dest('/product-category/x') ?? '/san-pham', note: 'danh mục khác: cả kệ hàng' });
  rules.push({ pattern: '^product-tag(/.*)?$', to: dest('/product-tag/x') ?? '/san-pham', note: 'thẻ sản phẩm' });
  rules.push({ pattern: '^(?:shop|cua-hang)/page/[0-9]+/?$', to: dest('/shop/page/2') ?? '/san-pham', note: 'phân trang kệ hàng' });

  for (const key of Object.keys(LEGACY_PAGE_REDIRECTS).filter((k) => PAGE_KEY.test(k)).sort()) {
    const to = dest(key);
    if (to) rules.push({ pattern: `^${esc(bare(key))}/?$`, to, note: `trang ${key}` });
  }
  for (const prefix of PREFIXES) {
    const to = dest(`${prefix}/__x`);
    if (to) rules.push({ pattern: `^${esc(bare(prefix))}/.+$`, to, note: `con của ${prefix}` });
  }
  return rules;
}

/** Luật add-to-cart: chỉ ở trang chủ blog (WooCommerce thêm giỏ bằng `/?add-to-cart=ID`); còn lại đã có luật đường dẫn ở trên và giữ query. */
export const ADD_TO_CART = { path: '^$', cond: '(^|&)add-to-cart=', to: '/gio-hang' };

/** Mô phỏng luật bằng JS (cho test): trả địa chỉ đích đầy đủ hoặc null. */
export function matchRules(rules, pathname, search = '') {
  const path = pathname.replace(/^\/+/, '');
  const qs = search.replace(/^\?/, '');
  for (const rule of rules) {
    const m = new RegExp(rule.pattern, 'i').exec(path);
    if (!m) continue;
    const base = rule.same ? `${APEX}/${path}` : `${APEX}${rule.to}`;
    return qs ? `${base}${base.includes('?') ? '&' : '?'}${qs}` : base;
  }
  if (path === '' && new RegExp(ADD_TO_CART.cond).test(qs)) return `${APEX}${ADD_TO_CART.to}?${qs}`;
  return null;
}

const HEADER = (kind) => `# ${kind === 'htaccess' ? 'Apache (.htaccess)' : 'nginx'}: 301 các đường MUA HÀNG WooCommerce của blog.tubutree.com sang https://tubutree.com, giữ query.
# TỆP SINH TỰ ĐỘNG bởi scripts/ops/build-blog-pure-redirects.mjs từ apps/web/src/lib/legacy-wp-redirects.ts. KHÔNG sửa tay; sinh lại bằng
#   node scripts/ops/build-blog-pure-redirects.mjs        (kiểm trùng byte: thêm --check)
# *** CHƯA CÀI. Loại máy chủ ZenCloud (Apache hay nginx) CHƯA kiểm; chủ/người quản trị chọn đúng bản và cài. Không gọi mạng khi sinh. ***
# Không khớp: bài viết /YYYY/MM/DD/..., /category, /tag, /author, /feed, /wp-json, /wp-content (kể cả uploads), /wp-admin, /wp-login.php.
# Đặt TRƯỚC các luật WordPress mặc định${kind === 'htaccess' ? ' (# BEGIN WordPress)' : ''}. Gỡ = xoá khối này.
`;

export function renderHtaccess(rules) {
  const out = [HEADER('htaccess'), '<IfModule mod_rewrite.c>', 'RewriteEngine On', ''];
  for (const r of rules) {
    out.push(`# ${r.note}`);
    out.push(`RewriteRule ${r.pattern} ${r.same ? `${APEX}/$0` : `${APEX}${r.to}`} [NC,R=301,L,QSA]`);
  }
  out.push('', '# WooCommerce thêm giỏ bằng /?add-to-cart=ID');
  out.push(`RewriteCond %{QUERY_STRING} ${ADD_TO_CART.cond}`);
  out.push(`RewriteRule ${ADD_TO_CART.path} ${APEX}${ADD_TO_CART.to} [R=301,L,QSA]`);
  out.push('</IfModule>', '');
  return out.join('\n');
}

export function renderNginx(rules) {
  const out = [HEADER('nginx'), '# Đặt trong khối server { } của blog.tubutree.com, trước location / của WordPress. `rewrite ... permanent` giữ query gốc (thêm sau ? của đích nếu có).', ''];
  for (const r of rules) {
    const pat = r.pattern.replace(/^\^/, '^/');
    out.push(`# ${r.note}`);
    out.push(`rewrite "(?i)${pat}" ${r.same ? `${APEX}$uri` : `${APEX}${r.to}`} permanent;`);
  }
  out.push('', '# WooCommerce thêm giỏ bằng /?add-to-cart=ID');
  out.push(`if ($args ~ "${ADD_TO_CART.cond}") { rewrite "^/$" ${APEX}${ADD_TO_CART.to} permanent; }`, '');
  return out.join('\n');
}

async function loadTable() {
  try {
    return await import(pathToFileURL(MODULE_FILE).href);
  } catch (err) {
    throw new Error(`Không nạp được ${MODULE_FILE} (cần Node >= 22.18): ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function main() {
  const check = process.argv.includes('--check');
  const rules = buildRules(await loadTable());
  const files = [
    [OUT_HTACCESS, renderHtaccess(rules)],
    [OUT_NGINX, renderNginx(rules)],
  ];
  let bad = 0;
  for (const [file, text] of files) {
    if (check) {
      let cur = null;
      try {
        cur = readFileSync(file, 'utf8');
      } catch {
        /* thiếu tệp */
      }
      if (cur !== text) {
        console.error(`LỆCH: ${file} không trùng byte với bản sinh lại`);
        bad++;
      } else console.log(`khớp: ${file}`);
    } else {
      writeFileSync(file, text);
      console.log(`đã ghi ${file} (${rules.length} luật)`);
    }
  }
  process.exit(bad ? 1 : 0);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(2);
  });
}
