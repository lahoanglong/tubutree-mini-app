// node --test scripts/ops/build-blog-pure-redirects.test.mjs  (Node >= 22.18: nạp thẳng .ts; không gọi mạng)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CACHE_CONTROL, DEFAULT_STATUS, OUT_HTACCESS, OUT_NGINX, OUT_NGINX_HTTP, SHELF, buildRules, matchRules, normalizePath, parseStatus, renderHtaccess, renderNginx, renderNginxHttp } from './build-blog-pure-redirects.mjs';

const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
const HAS_TS = major > 22 || (major === 22 && minor >= 18);
// Trên CI mà Node không nạp được .ts thì phải ĐỎ, không lặng lẽ bỏ qua cả bộ kiểm.
if (process.env.CI && !HAS_TS) throw new Error(`Cần Node >= 22.18 để chạy bộ kiểm luật blog (đang ${process.versions.node})`);
const load = async () => buildRules(await import(pathToFileURL(TABLE_FILE).href));
const SCRIPT = fileURLToPath(new URL('./build-blog-pure-redirects.mjs', import.meta.url));
const TABLE_FILE = fileURLToPath(new URL('../../apps/web/src/lib/legacy-wp-redirects.ts', import.meta.url));
const APEX = 'https://tubutree.com';

const merge = (loc, qs) => (qs ? `${loc}${loc.includes('?') ? '&' : '?'}${qs}` : loc);

test('đích luật khớp resolveLegacyWpPath (23 URL mẫu); QSA giữ query, QSD bỏ query', { skip: !HAS_TS }, async () => {
  const table = await import(pathToFileURL(TABLE_FILE).href);
  const rules = buildRules(table);
  const samples = [
    ['/product/bot-rua-tay-pineboo-cho-be/', ''],
    ['/product/gel-rua-chen-cho-may', '?ref=CTV01&utm_source=zalo'],
    ['/product/nuoc-rua-chen-fuwa3e-sinh-hoc/', ''],
    ['/product/xit-lau-do-choi-pineboo-cho-be-500ml', '?utm_campaign=a'],
    ['/product/ca-phe-trung/feed', ''],
    ['/product-category/fuwa3e-rua-chen/', ''],
    ['/product-category/pineboo/', '?ref=A'],
    ['/product-category/linh-tinh/', ''],
    ['/product-tag/enzyme/', ''],
    ['/shop/', ''],
    ['/shop/page/3/', ''],
    ['/cua-hang/', '?orderby=price'],
    ['/cart/', '?add-to-cart=123'],
    ['/checkout/', ''],
    ['/checkout/order-received/99', ''],
    ['/my-account/', ''],
    ['/my-account/orders/', ''],
    ['/my-account/lost-password/', ''],
    ['/refill/', ''],
    ['/track-order/', ''],
    ['/gio-hang/', '?x=1'],
    ['/thanh-toan/', ''],
    ['/tai-khoan/', ''],
  ];
  assert.equal(samples.length, 23);
  for (const [path, search] of samples) {
    const got = matchRules(rules, path, search);
    const r = table.resolveLegacyWpPath(path);
    if (/^\/(?:gio-hang|thanh-toan|tai-khoan)\/?$/.test(path)) {
      // Chỉ blog có: đích cố định không dấu "/" cuối, không có trong bảng chung.
      assert.equal(got, `${APEX}${path.replace(/\/$/, '')}`, path);
      continue;
    }
    assert.equal(r?.kind, 'redirect', `${path}: bảng phải có luật`);
    const secret = /^\/(?:cart|checkout|my-account|track-order)(?:\/|$)/.test(path);
    assert.equal(got, secret ? `${APEX}${r.location}` : merge(`${APEX}${r.location}`, search.replace(/^\?/, '')), path + search);
  }
});

test('slug sản phẩm lạ → đích cố định /san-pham (một bước), giữ query; không chép đường dẫn của request', { skip: !HAS_TS }, async () => {
  const rules = await load();
  assert.equal(matchRules(rules, '/product/san-pham-moi-khong-co-trong-bang/', '?ref=A'), `${APEX}/san-pham?ref=A`);
  assert.equal(matchRules(rules, '/product/x%0d%0aSet-Cookie:%20a=b', ''), `${APEX}/san-pham`);
  assert.equal(matchRules(rules, '/product/', ''), `${APEX}${SHELF}`);
  assert.equal(SHELF, '/san-pham');
});

test('/gio-hang/, /thanh-toan/, /tai-khoan/ của blog có luật; /gio-hang-moi/ và /tai-khoan-abc/ không', { skip: !HAS_TS }, async () => {
  const rules = await load();
  for (const name of ['gio-hang', 'thanh-toan', 'tai-khoan']) {
    assert.equal(matchRules(rules, `/${name}/`, ''), `${APEX}/${name}`);
    assert.equal(matchRules(rules, `/${name}`, '?key=abc'), `${APEX}/${name}`);
    assert.equal(matchRules(rules, `/${name}/con/nua/`, ''), `${APEX}/${name}`);
    assert.equal(matchRules(rules, `/${name}-moi/`, ''), null);
  }
});

test('QSD: khoá bí mật WooCommerce (key, login, id, _wpnonce) không bao giờ vào Location của giỏ, thanh toán, tài khoản, theo dõi đơn', { skip: !HAS_TS }, async () => {
  const rules = await load();
  const secret = '?key=wc_order_abc&login=an&id=7&_wpnonce=zz&utm_source=x';
  for (const path of ['/cart/', '/cart/x', '/checkout/', '/checkout/order-received/9/', '/my-account/', '/my-account/lost-password/', '/track-order/', '/gio-hang/', '/thanh-toan/', '/tai-khoan/']) {
    const loc = matchRules(rules, path, secret);
    assert.ok(loc && !/[?&](?:key|login|id|_wpnonce)=/.test(loc) && !loc.includes('?'), `${path} → ${loc}`);
  }
  // Sản phẩm/danh mục/kệ hàng vẫn giữ utm, ref (hoa hồng CTV).
  assert.match(matchRules(rules, '/product/gel-rua-chen-cho-may', '?ref=CTV01&utm_source=zalo'), /ref=CTV01&utm_source=zalo$/);
  assert.match(matchRules(rules, '/shop/', '?ref=A'), /ref=A$/);
});

test('chuẩn hoá như máy chủ: %2D giải mã, "//" gộp, dot-segment', { skip: !HAS_TS }, async () => {
  const rules = await load();
  assert.equal(normalizePath('/product/ca%2Dphe%2Dtrung/'), 'product/ca-phe-trung');
  assert.equal(normalizePath('//product//x'), 'product/x');
  assert.equal(normalizePath('/a/../product/./x'), 'product/x');
  assert.equal(normalizePath('/%E0%A4%A'), '%E0%A4%A'); // %xx hỏng: giữ nguyên
  assert.equal(matchRules(rules, '/product/ca%2Dphe%2Dtrung/', ''), matchRules(rules, '/product/ca-phe-trung/', ''));
  assert.equal(matchRules(rules, '//product/x', ''), `${APEX}/san-pham`);
  assert.equal(matchRules(rules, '/wp-content/../product/x', ''), `${APEX}/san-pham`);
});

test('/?add-to-cart= ở trang chủ blog sang /gio-hang, giữ query; trang chủ thường không khớp', { skip: !HAS_TS }, async () => {
  const rules = buildRules(await import(pathToFileURL(TABLE_FILE).href));
  assert.equal(matchRules(rules, '/', '?add-to-cart=42'), `${APEX}/gio-hang?add-to-cart=42`);
  assert.equal(matchRules(rules, '/', ''), null);
  assert.equal(matchRules(rules, '/', '?s=tim'), null);
});

test('bài viết, category, tag, feed, uploads, wp-admin KHÔNG khớp luật nào', { skip: !HAS_TS }, async () => {
  const rules = buildRules(await import(pathToFileURL(TABLE_FILE).href));
  for (const path of [
    '/2026/11/30/tet-2027-qua-tang/',
    '/2026/11/30/product-nuoc-rua-chen/',
    '/2026/11/30/shop-cart-checkout/',
    '/category/meo-vat/',
    '/category/product-category/',
    '/tag/rua-chen/',
    '/author/admin/',
    '/feed/',
    '/comments/feed/',
    '/wp-json/wp/v2/posts',
    '/wp-content/uploads/2026/11/product-anh.jpg',
    '/wp-content/themes/x/style.css',
    '/wp-admin/admin-ajax.php',
    '/wp-login.php',
    '/blog/',
    '/',
  ]) {
    assert.equal(matchRules(rules, path, ''), null, path);
  }
});

test('tệp đã commit trùng từng byte với bản sinh lại (--check) và Apache/nginx cùng một danh sách luật', { skip: !HAS_TS }, async () => {
  const rules = await load();
  assert.equal(readFileSync(OUT_HTACCESS, 'utf8'), renderHtaccess(rules, DEFAULT_STATUS));
  assert.equal(readFileSync(OUT_NGINX, 'utf8'), renderNginx(rules, DEFAULT_STATUS));
  assert.equal(readFileSync(OUT_NGINX_HTTP, 'utf8'), renderNginxHttp());
  const count = (t, re) => (t.match(re) ?? []).length;
  assert.equal(count(renderHtaccess(rules), /^RewriteRule \^/gm), rules.length + 1); // +1: luật add-to-cart
  assert.equal(count(renderNginx(rules), /^rewrite "\(\?i\)\^/gm), rules.length);
  const r = spawnSync(process.execPath, [SCRIPT, '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('khẳng định trên CHỮ ĐÃ RENDER: bộ cờ đúng từng luật, nginx kết thúc bằng redirect;/permanent;, đích không chứa biến', { skip: !HAS_TS }, async () => {
  const rules = await load();
  for (const status of [302, 301]) {
    const ht = renderHtaccess(rules, status).split('\n').filter((l) => l.startsWith('RewriteRule '));
    const ng = renderNginx(rules, status).split('\n').filter((l) => l.startsWith('rewrite '));
    assert.equal(ht.length, rules.length + 1);
    assert.equal(ng.length, rules.length);
    rules.forEach((rule, i) => {
      const m = /^RewriteRule (\S+) (\S+) \[(.+)\]$/.exec(ht[i]);
      assert.ok(m, ht[i]);
      assert.equal(m[1], rule.pattern);
      assert.equal(m[2], `${APEX}${rule.to}`);
      assert.equal(m[3], `NC,NE,R=${status},L,${rule.query},E=BLOGREDIR:1`, ht[i]);
      const n = /^rewrite "\(\?i\)(\S+)" (\S+) (permanent|redirect);$/.exec(ng[i]);
      assert.ok(n, ng[i]);
      assert.equal(n[3], status === 301 ? 'permanent' : 'redirect', ng[i]);
      assert.equal(n[2], `${APEX}${rule.to}${rule.query === 'QSD' ? '?' : ''}`, ng[i]);
    });
    assert.match(ht.at(-1), new RegExp(`\\[NE,R=${status},L,QSA,E=BLOGREDIR:1\\]$`));
    assert.match(renderNginx(rules, status), new RegExp(`rewrite "\\^/\\$" ${APEX.replace(/\./g, '\\.')}/gio-hang ${status === 301 ? 'permanent' : 'redirect'}; }`));
    for (const line of [...ht, ...ng]) {
      const target = /https:\/\/tubutree\.com\S*/.exec(line)?.[0] ?? '';
      assert.doesNotMatch(target, /\$uri|\$0|\$1|\$request_uri|%\{|\$\d/, line);
    }
  }
  assert.doesNotMatch(renderHtaccess(rules, 302), /R=301/);
  assert.doesNotMatch(renderNginx(rules, 302), /permanent/);
});

test('--status chỉ nhận 301 hoặc 302; mặc định 302; Cache-Control chỉ trên redirect', { skip: !HAS_TS }, async () => {
  assert.equal(DEFAULT_STATUS, 302);
  assert.equal(parseStatus(['x']), 302);
  assert.equal(parseStatus(['--status', '301']), 301);
  for (const bad of ['307', '308', '200', 'abc']) assert.throws(() => parseStatus(['--status', bad]));
  const rules = await load();
  const ht = renderHtaccess(rules);
  assert.match(ht, new RegExp(`<IfModule mod_headers\\.c>\\nHeader always set Cache-Control "${CACHE_CONTROL}" env=BLOGREDIR\\n</IfModule>`));
  assert.equal((ht.match(/^Header /gm) ?? []).length, 1); // đúng một lệnh Header, bọc trong IfModule mod_headers
  assert.match(renderNginx(rules), /add_header Cache-Control \$blog_redirect_cc always;/);
  assert.match(renderNginxHttp(), /map \$sent_http_location \$blog_redirect_cc \{/);
  const spawn = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  assert.notEqual(spawn(['--check', '--status', '301']).status, 0); // tệp commit là 302
  assert.equal(spawn(['--status', '307']).status, 2);
});

test('buildRules ném lỗi khi bảng chung không có đích cho một khoá mong đợi (không lặng lẽ bỏ luật)', { skip: !HAS_TS }, async () => {
  const table = await import(pathToFileURL(TABLE_FILE).href);
  assert.throws(() => buildRules({ ...table, resolveLegacyWpPath: () => null }), /không có đích/);
  // `/product` trần chưa có trong bảng chung nên đích là hằng SHELF; nếu bảng thêm dòng này thì phải trùng hằng.
  const product = table.resolveLegacyWpPath('/product');
  if (product) assert.equal(product.location, SHELF);
});

test('đầu tệp ghi rõ CHƯA CÀI và loại máy chủ chưa kiểm; không có lệnh gọi mạng trong script', () => {
  for (const f of [OUT_HTACCESS, OUT_NGINX]) {
    const t = readFileSync(f, 'utf8');
    assert.match(t, /CHƯA CÀI/);
    assert.match(t, /CHƯA kiểm/);
  }
  const src = readFileSync(SCRIPT, 'utf8');
  assert.doesNotMatch(src, /node:https?|fetch\(|node:net/);
});
