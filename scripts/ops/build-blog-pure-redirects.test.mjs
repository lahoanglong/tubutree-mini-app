// node --test scripts/ops/build-blog-pure-redirects.test.mjs  (Node >= 22.18: nạp thẳng .ts; không gọi mạng)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { OUT_HTACCESS, OUT_NGINX, buildRules, matchRules, renderHtaccess, renderNginx } from './build-blog-pure-redirects.mjs';

const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
const HAS_TS = major > 22 || (major === 22 && minor >= 18);
const SCRIPT = fileURLToPath(new URL('./build-blog-pure-redirects.mjs', import.meta.url));
const TABLE_FILE = fileURLToPath(new URL('../../apps/web/src/lib/legacy-wp-redirects.ts', import.meta.url));
const APEX = 'https://tubutree.com';

const merge = (loc, qs) => (qs ? `${loc}${loc.includes('?') ? '&' : '?'}${qs}` : loc);

test('đích luật khớp resolveLegacyWpPath (20 URL mẫu), giữ query', { skip: !HAS_TS }, async () => {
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
  ];
  assert.equal(samples.length, 20);
  for (const [path, search] of samples) {
    const r = table.resolveLegacyWpPath(path);
    assert.equal(r?.kind, 'redirect', `${path}: bảng phải có luật`);
    assert.equal(matchRules(rules, path, search), merge(`${APEX}${r.location}`, search.replace(/^\?/, '')), path + search);
  }
});

test('slug sản phẩm lạ giữ đường dẫn trên tubutree.com (route /product/[slug] của web mới)', { skip: !HAS_TS }, async () => {
  const rules = buildRules(await import(pathToFileURL(TABLE_FILE).href));
  assert.equal(matchRules(rules, '/product/san-pham-moi-khong-co-trong-bang/', '?ref=A'), `${APEX}/product/san-pham-moi-khong-co-trong-bang/?ref=A`);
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
  const rules = buildRules(await import(pathToFileURL(TABLE_FILE).href));
  assert.equal(readFileSync(OUT_HTACCESS, 'utf8'), renderHtaccess(rules));
  assert.equal(readFileSync(OUT_NGINX, 'utf8'), renderNginx(rules));
  const count = (t, re) => (t.match(re) ?? []).length;
  assert.equal(count(renderHtaccess(rules), /^RewriteRule \^/gm), rules.length + 1); // +1: luật add-to-cart
  assert.equal(count(renderNginx(rules), /^rewrite "\(\?i\)\^/gm), rules.length);
  const r = spawnSync(process.execPath, [SCRIPT, '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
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
