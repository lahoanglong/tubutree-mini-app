// node --test scripts/ops/blog-product-links-report.test.mjs  (Node >= 22.18; không gọi mạng)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { COLUMNS, buildRows, csvCell, extractLinks, purchaseTarget, scrubPersonal, toCsv } from './blog-product-links-report.mjs';

const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
const HAS_TS = major > 22 || (major === 22 && minor >= 18);
const SCRIPT = fileURLToPath(new URL('./blog-product-links-report.mjs', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./data/blog-links-fixture', import.meta.url));
const TABLE = fileURLToPath(new URL('../../apps/web/src/lib/legacy-wp-redirects.ts', import.meta.url));
const posts = JSON.parse(readFileSync(`${FIXTURE}/rest/posts.json`, 'utf8'));

test('fixture 5 bài: đích đúng và khớp resolveLegacyWpPath', { skip: !HAS_TS }, async () => {
  assert.equal(posts.length, 5);
  const table = await import(pathToFileURL(TABLE).href);
  const rows = buildRows(table, posts);
  assert.equal(rows.length, 11);
  for (const r of rows) {
    if (!r.dich_tren_web_moi) continue;
    const p = new URL(r.link_cu, 'https://tubutree.com');
    const expected = p.pathname === '/' ? '/gio-hang' : table.resolveLegacyWpPath(p.pathname).location;
    assert.equal(r.dich_tren_web_moi, `https://tubutree.com${expected}`, r.link_cu);
  }
  const by = (slug, old) => rows.find((r) => r.post_slug === slug && r.link_cu.startsWith(old));
  assert.equal(by('cach-rua-chen-may', '/product/gel-rua-chen').trang_thai, 'dich_chac_chan');
  assert.equal(by('cach-rua-chen-may', '/product-category').trang_thai, 'can_duyet_tay');
  assert.equal(by('cham-soc-be', '/product/san-pham-moi').trang_thai, 'can_duyet_tay');
  assert.equal(by('cham-soc-be', '/product/san-pham-moi').dich_tren_web_moi, '');
  assert.equal(by('mua-ngay', '/?add-to-cart').dich_tren_web_moi, 'https://tubutree.com/gio-hang');
  assert.equal(by('nuoc-rua-chen', '/product/nuoc-rua-chen-fuwa3e-sinh-hoc').dich_tren_web_moi, 'https://tubutree.com/san-pham/nuoc-rua-chen-fuwa3e-3-8l-ef3979');
  assert.ok(!rows.some((r) => r.post_slug === 'khong-co-link-mua'), 'bài không có link mua không sinh dòng');
});

test('CSV không có cột email/SĐT, không lộ dữ liệu cá nhân của bình luận/người dùng trong fixture, che email/SĐT trong chữ neo', { skip: !HAS_TS }, async () => {
  assert.ok(!COLUMNS.some((c) => /mail|sdt|phone|dien_thoai|ten_khach|author/i.test(c)));
  const r = spawnSync(process.execPath, [SCRIPT, '--export', FIXTURE], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const secret of ['secret-example.com', 'khach.a', '0987654321', 'abc@example.com', '0912 345 678']) {
    assert.ok(!r.stdout.includes(secret), `lộ ${secret}`);
  }
  assert.equal(r.stdout.split('\n')[0], COLUMNS.join(','));
  assert.match(r.stdout, /\[sdt\]/);
});

test('hàm thuần: scrub, link, ô CSV chống công thức', () => {
  assert.equal(scrubPersonal('a@b.com và 0912345678 và +84 912 345 678'), '[email] và [sdt] và [sdt]');
  assert.deepEqual(extractLinks('<a class="x" href=\'/a?b=1&amp;c=2\'>Hi <b>x</b></a>'), [{ href: '/a?b=1&c=2', anchor: 'Hi x' }]);
  assert.equal(purchaseTarget('https://example.org/product/x'), null);
  assert.equal(purchaseTarget('https://tubutree.com/2026/11/30/bai-viet/'), null);
  assert.equal(purchaseTarget('mailto:a@b.com'), null);
  assert.deepEqual(purchaseTarget('/shop/page/2?x=1'), { path: '/shop/page/2', search: '?x=1' });
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(toCsv([]), `${COLUMNS.join(',')}\n`);
});

test('script không dùng mạng và không mở tệp bình luận/người dùng', () => {
  const src = readFileSync(SCRIPT, 'utf8');
  assert.doesNotMatch(src, /node:https?|node:net|fetch\(/);
  const reads = [...src.matchAll(/readFileSync\(([^)]*)\)/g)].map((m) => m[1]).join(' ');
  assert.doesNotMatch(reads + src.match(/path\.join\([^)]*\)/g)?.join(' '), /comments|users/);
});

test('thiếu tệp → mã thoát 2, không ném', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--posts', '/khong/co/posts.json'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
});
