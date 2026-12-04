#!/usr/bin/env node
// Sinh bộ luật 301 "blog thuần" cho blog.tubutree.com (WordPress ở ZenCloud, ngoài repo): các đường mua hàng WooCommerce cũ
// (/product, /product-category, /product-tag, /shop, /cua-hang, /cart, /checkout, /my-account, /refill, /track-order, ?add-to-cart) 301 sang
// https://tubutree.com. Đích lấy từ apps/web/src/lib/legacy-wp-redirects.ts (cùng bảng của middleware), nên khách đi MỘT chặng.
// KHÔNG khớp: bài viết /YYYY/MM/DD/..., /category, /tag, /author, /feed, /wp-json, /wp-content (kể cả uploads), /wp-admin, /wp-login.php.
//
// CHƯA CÀI. Loại máy chủ của ZenCloud (Apache hay nginx) CHƯA kiểm: sinh cả hai bản, chủ/ngoài chọn đúng bản. Script chỉ ghi tệp trong repo, không gọi mạng.
//
//   node scripts/ops/build-blog-pure-redirects.mjs                # ghi ops/blog-wp/blog-purchase-redirects.{htaccess,nginx.conf,nginx-http.conf} (mã 302, lần cài đầu)
//   node scripts/ops/build-blog-pure-redirects.mjs --status 301   # bản vĩnh viễn (đổi sang sau khi danh sách URL đã kiểm sạch)
//   node scripts/ops/build-blog-pure-redirects.mjs --check        # sinh lại trong bộ nhớ (kèm --status nếu có), so từng byte với tệp đã commit; lệch thì mã thoát 1
// Node >= 22.18 (nạp thẳng tệp .ts của bảng chuyển hướng), giống check-cutover-redirects.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MODULE_FILE = fileURLToPath(new URL('../../apps/web/src/lib/legacy-wp-redirects.ts', import.meta.url));
export const OUT_HTACCESS = fileURLToPath(new URL('../../ops/blog-wp/blog-purchase-redirects.htaccess', import.meta.url));
export const OUT_NGINX = fileURLToPath(new URL('../../ops/blog-wp/blog-purchase-redirects.nginx.conf', import.meta.url));
export const OUT_NGINX_HTTP = fileURLToPath(new URL('../../ops/blog-wp/blog-purchase-redirects.nginx-http.conf', import.meta.url));
/** Mã mặc định của lần cài đầu: 302, trình duyệt không nhớ vĩnh viễn nên gỡ khối là hết chuyển. Đổi 301 bằng `--status 301`. */
export const DEFAULT_STATUS = 302;
export const CACHE_CONTROL = 'public, max-age=3600';
/** Đích khi không có luật riêng: kệ hàng của web mới. `/product` cũ trỏ về đây. */
export const SHELF = '/san-pham';
export const APEX = 'https://tubutree.com';

const PAGE_KEY = /^\/(?:shop|cua-hang|cart|checkout|refill|track-order|my-account)(?:\/|$)/;
const PREFIXES = ['/my-account', '/checkout', '/track-order'];
/** Trang có khoá bí mật trong query (order key, key+login đặt lại mật khẩu, _wpnonce): KHÔNG chuyển query sang apex (QSD). Khớp `carryLegacyParams` của middleware. */
const SECRET_QUERY = /^\/(?:cart|checkout|my-account|track-order)(?:\/|$)/;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bare = (p) => p.replace(/^\//, '');

/**
 * Danh sách luật có thứ tự: `pattern` là regex đường dẫn KHÔNG có "/" đầu (không phân biệt hoa thường, dấu "/" cuối tuỳ chọn), `to` là đường dẫn
 * đích trên tubutree.com (có thể kèm `?q=`), `note` để đọc. Cú pháp regex chỉ dùng phần chung của JS, PCRE (Apache) và nginx.
 */
export function buildRules(table) {
  const { resolveLegacyWpPath, LEGACY_PRODUCT_REDIRECTS, LEGACY_WP_PRODUCT_MAP, LEGACY_PAGE_REDIRECTS, CATEGORY_KEYWORDS } = table;
  const rules = [];
  // Mọi khoá mong đợi phải phân giải ra đích: thiếu thì ném lỗi thay vì lặng lẽ bỏ luật (bảng chung đổi cấu trúc sẽ làm bản sinh sai).
  const dest = (path) => {
    const r = resolveLegacyWpPath(path);
    if (!r || r.kind !== 'redirect') throw new Error(`legacy-wp-redirects không có đích chuyển hướng cho ${path}`);
    return r.location;
  };
  const query = (path) => (SECRET_QUERY.test(path) ? 'QSD' : 'QSA');

  const slugs = [...new Set([...Object.keys(LEGACY_PRODUCT_REDIRECTS), ...Object.keys(LEGACY_WP_PRODUCT_MAP)])].sort();
  for (const slug of slugs) rules.push({ pattern: `^product/${esc(slug)}(/.*)?$`, to: dest(`/product/${slug}`), query: 'QSA', note: `sản phẩm ${slug}` });
  // Slug lạ: đích CỐ ĐỊNH. Không chép đường dẫn của request vào Location (nginx chép bản đã giải mã, kể cả CR/LF); giữ query cho utm/ref của CTV.
  rules.push({ pattern: '^product/[^/]+(/.*)?$', to: SHELF, query: 'QSA', note: 'sản phẩm ngoài bảng: về kệ hàng' });
  rules.push({ pattern: '^product/?$', to: SHELF, query: 'QSA', note: 'danh sách sản phẩm' });

  for (const [needle] of CATEGORY_KEYWORDS) {
    rules.push({ pattern: `^product-category/(?:.*/)?[^/]*${esc(needle)}[^/]*(/.*)?$`, to: dest(`/product-category/${needle}`), query: 'QSA', note: `danh mục chứa "${needle}"` });
  }
  rules.push({ pattern: '^product-category(/.*)?$', to: dest('/product-category/x'), query: 'QSA', note: 'danh mục khác: cả kệ hàng' });
  rules.push({ pattern: '^product-tag(/.*)?$', to: dest('/product-tag/x'), query: 'QSA', note: 'thẻ sản phẩm' });
  rules.push({ pattern: '^(?:shop|cua-hang)/page/[0-9]+/?$', to: dest('/shop/page/2'), query: 'QSA', note: 'phân trang kệ hàng' });
  // Đường con khác của kệ hàng (đã có thể bị Google lập chỉ mục): về kệ hàng.
  rules.push({ pattern: '^(?:shop|cua-hang)/.+$', to: SHELF, query: 'QSA', note: 'đường con khác của kệ hàng' });

  for (const key of Object.keys(LEGACY_PAGE_REDIRECTS).filter((k) => PAGE_KEY.test(k)).sort()) {
    rules.push({ pattern: `^${esc(bare(key))}/?$`, to: dest(key), query: query(key), note: `trang ${key}` });
  }
  for (const prefix of PREFIXES) {
    rules.push({ pattern: `^${esc(bare(prefix))}/.+$`, to: dest(`${prefix}/__x`), query: 'QSD', note: `con của ${prefix}` });
  }
  rules.push({ pattern: '^cart/.+$', to: dest('/cart'), query: 'QSD', note: 'con của /cart' });

  // Chỉ có ở blog (WordPress cũ có trang tiếng Việt này): trên apex đó là đường của web mới, nên KHÔNG thêm vào bảng chung. Không dấu "/" cuối
  // vì middleware apex 308 bỏ dấu "/". `^gio-hang(/.*)?$` không khớp `/gio-hang-moi/` (sau tên phải là "/" hoặc hết chuỗi).
  for (const [name, to] of BLOG_ONLY_PAGES) rules.push({ pattern: `^${name}(/.*)?$`, to, query: 'QSD', note: `trang ${name} của WordPress cũ` });
  return rules;
}

/** Trang tiếng Việt chỉ blog có, đích cố định trên web mới, bỏ query (có thể mang khoá bí mật). */
const BLOG_ONLY_PAGES = [
  ['gio-hang', '/gio-hang'],
  ['thanh-toan', '/thanh-toan'],
  ['tai-khoan', '/tai-khoan'],
];

/** Luật add-to-cart: chỉ ở trang chủ blog (WooCommerce thêm giỏ bằng `/?add-to-cart=ID`); còn lại đã có luật đường dẫn ở trên và giữ query. */
export const ADD_TO_CART = { path: '^$', cond: '(^|&)add-to-cart=', to: '/gio-hang' };

/**
 * Chuẩn hoá đường dẫn như máy chủ trước khi so luật: giải mã %xx (hỏng thì giữ nguyên), gộp "//", giải "." và "..". Chỉ để mô phỏng trong test;
 * máy chủ thật tự làm bước này (Apache giải mã trước RewriteRule, nginx so `$uri` đã giải mã).
 */
export function normalizePath(pathname) {
  let p = pathname;
  try {
    p = decodeURIComponent(p);
  } catch {
    /* %xx hỏng: giữ nguyên chuỗi gốc */
  }
  const out = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

/** Mô phỏng luật bằng JS (cho test): trả địa chỉ đích đầy đủ hoặc null. QSD bỏ query gốc, QSA ghép query gốc vào sau đích. */
export function matchRules(rules, pathname, search = '') {
  const path = normalizePath(pathname);
  const qs = search.replace(/^\?/, '');
  for (const rule of rules) {
    if (!new RegExp(rule.pattern, 'i').test(path)) continue;
    const base = `${APEX}${rule.to}`;
    return qs && rule.query === 'QSA' ? `${base}${base.includes('?') ? '&' : '?'}${qs}` : base;
  }
  if (path === '' && new RegExp(ADD_TO_CART.cond).test(qs)) return `${APEX}${ADD_TO_CART.to}?${qs}`;
  return null;
}

const HEADER = (kind) => `# ${kind === 'htaccess' ? 'Apache (.htaccess)' : 'nginx'}: chuyển hướng các đường MUA HÀNG WooCommerce của blog.tubutree.com sang https://tubutree.com (mã {STATUS}).
# TỆP SINH TỰ ĐỘNG bởi scripts/ops/build-blog-pure-redirects.mjs từ apps/web/src/lib/legacy-wp-redirects.ts. KHÔNG sửa tay; sinh lại bằng
#   node scripts/ops/build-blog-pure-redirects.mjs [--status 301]        (kiểm trùng byte: thêm --check)
# *** CHƯA CÀI. Loại máy chủ ZenCloud (Apache hay nginx) CHƯA kiểm; chủ/người quản trị chọn đúng bản và cài. Không gọi mạng khi sinh. ***
# Không khớp: bài viết /YYYY/MM/DD/..., /category, /tag, /author, /feed, /wp-json, /wp-content (kể cả uploads), /wp-admin, /wp-login.php.
# Query: sản phẩm, danh mục, thẻ, kệ hàng GIỮ query (utm, ref cho hoa hồng CTV). Giỏ hàng, thanh toán, tài khoản, theo dõi đơn BỎ query (có thể mang
# khoá đơn, khoá đặt lại mật khẩu, _wpnonce). Đích luôn cố định: không rule nào chép đường dẫn của request vào địa chỉ đích.
# Mã {STATUS}: lần cài đầu dùng 302 (trình duyệt không nhớ vĩnh viễn, gỡ khối là hết chuyển); đổi 301 bằng --status 301 sau khi danh sách URL đã kiểm sạch.
# Cache-Control: public, max-age=3600 CHỈ trên câu trả lời chuyển hướng của khối này.
# Chỉ kiểm bằng URL trình duyệt bình thường; %3F, %2F, CR/LF trong đường dẫn là ca biên không bảo đảm.
${kind === 'htaccess'
  ? '# VỊ TRÍ: khối này PHẢI nằm TRÊN dòng "# BEGIN WordPress". Dán dưới "# END WordPress" thì mọi luật đường dẫn chết (chỉ /?add-to-cart còn chạy),\n# nên sau khi cài hãy gọi /shop/, một /product/<slug>/ và /gio-hang/, không chỉ add-to-cart. Gỡ = xoá khối này.'
  : '# VỊ TRÍ: đặt trong khối server { } của blog.tubutree.com, TRƯỚC location / của WordPress; kèm tệp blog-purchase-redirects.nginx-http.conf trong khối http { }. Gỡ = xoá cả hai.\n# LƯU Ý nginx: khối này có `add_header` ở cấp server, nên nginx KHÔNG còn thừa kế các `add_header` cấp http { } (ví dụ HSTS). Chép các dòng add_header đó vào server { } này.'}
# Bản dùng cài đặt: tệp trong repo là bản 302 (mặc định). Bản 301 sinh bằng --status 301 để cài, KHÔNG commit đè (test so tệp commit với bản 302).
`;

const flagsOf = (r) => `NC,NE,R={STATUS},L,${r.query},E=BLOGREDIR:1`;

export function renderHtaccess(rules, status = DEFAULT_STATUS) {
  const out = [HEADER('htaccess').replaceAll('{STATUS}', String(status)), '<IfModule mod_rewrite.c>', 'RewriteEngine On', ''];
  for (const r of rules) {
    out.push(`# ${r.note}`);
    out.push(`RewriteRule ${r.pattern} ${APEX}${r.to} [${flagsOf(r).replace('{STATUS}', String(status))}]`);
  }
  out.push('', '# WooCommerce thêm giỏ bằng /?add-to-cart=ID');
  out.push(`RewriteCond %{QUERY_STRING} ${ADD_TO_CART.cond}`);
  out.push(`RewriteRule ${ADD_TO_CART.path} ${APEX}${ADD_TO_CART.to} [NE,R=${status},L,QSA,E=BLOGREDIR:1]`);
  out.push('</IfModule>', '');
  out.push('# Chỉ câu trả lời chuyển hướng của khối trên có Cache-Control; bọc IfModule để host thiếu mod_headers không bị lỗi 500.');
  out.push('<IfModule mod_headers.c>', `Header always set Cache-Control "${CACHE_CONTROL}" env=BLOGREDIR`, '</IfModule>', '');
  return out.join('\n');
}

export function renderNginx(rules, status = DEFAULT_STATUS) {
  const word = status === 301 ? 'permanent' : 'redirect';
  const out = [
    HEADER('nginx').replaceAll('{STATUS}', String(status)),
    '# `rewrite` giữ query gốc (thêm sau ? của đích nếu có); đích kết thúc bằng "?" thì BỎ query gốc.',
    '# $blog_redirect_cc do map trong blog-purchase-redirects.nginx-http.conf (ngữ cảnh http) sinh ra; rỗng thì nginx không thêm header.',
    'add_header Cache-Control $blog_redirect_cc always;',
    '',
  ];
  for (const r of rules) {
    if (r.query === 'QSD' && r.to.includes('?')) throw new Error(`luật QSD có đích chứa "?": ${r.to}`);
    const pat = r.pattern.replace(/^\^/, '^/');
    out.push(`# ${r.note}`);
    out.push(`rewrite "(?i)${pat}" ${APEX}${r.to}${r.query === 'QSD' ? '?' : ''} ${word};`);
  }
  out.push('', '# WooCommerce thêm giỏ bằng /?add-to-cart=ID');
  out.push(`if ($args ~ "${ADD_TO_CART.cond}") { rewrite "^/$" ${APEX}${ADD_TO_CART.to} ${word}; }`, '');
  return out.join('\n');
}

/** Tệp cho ngữ cảnh `http { }` của nginx (map không đặt được trong server). Cache-Control chỉ khi Location trỏ về tubutree.com. */
export function renderNginxHttp() {
  return [
    '# nginx, ngữ cảnh http { }: đặt include tệp này TRONG http { }, cùng tệp blog-purchase-redirects.nginx.conf (trong server { }).',
    '# TỆP SINH TỰ ĐỘNG bởi scripts/ops/build-blog-pure-redirects.mjs. KHÔNG sửa tay. CHƯA CÀI.',
    'map $sent_http_location $blog_redirect_cc {',
    '    default "";',
    `    "~^https://tubutree\\.com(?:[/?]|$)" "${CACHE_CONTROL}";`,
    '}',
    '',
  ].join('\n');
}

async function loadTable() {
  try {
    return await import(pathToFileURL(MODULE_FILE).href);
  } catch (err) {
    throw new Error(`Không nạp được ${MODULE_FILE} (cần Node >= 22.18): ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function parseStatus(argv) {
  const i = argv.indexOf('--status');
  if (i === -1) return DEFAULT_STATUS;
  const v = Number(argv[i + 1]);
  if (v !== 301 && v !== 302) throw new Error('--status chỉ nhận 301 hoặc 302');
  return v;
}

async function main() {
  const check = process.argv.includes('--check');
  const status = parseStatus(process.argv);
  const rules = buildRules(await loadTable());
  const files = [
    [OUT_HTACCESS, renderHtaccess(rules, status)],
    [OUT_NGINX, renderNginx(rules, status)],
    [OUT_NGINX_HTTP, renderNginxHttp()],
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
        console.error(`LỆCH: ${file} không trùng byte với bản sinh lại (mã ${status})`);
        bad++;
      } else console.log(`khớp: ${file}`);
    } else {
      writeFileSync(file, text);
      console.log(`đã ghi ${file} (${rules.length} luật, mã ${status})`);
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
