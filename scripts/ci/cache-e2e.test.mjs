import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const yml = readFileSync(new URL('../../.github/workflows/e2e.yml', import.meta.url), 'utf8');
const at = (text) => yml.indexOf(text);
const step = (name) => {
  const from = at(`- name: ${name}\n`);
  assert.ok(from >= 0, `thiếu bước "${name}"`);
  const next = yml.indexOf('\n    - ', from + 1);
  return yml.slice(from, next < 0 ? undefined : next);
};

test('mảnh dựng web nhớ bản dịch webpack, khoá theo lockfile và mã web', () => {
  const s = step('Cache bản dịch web');
  assert.match(s, /if: matrix\.split != 'mini'/);
  assert.match(s, /apps\/web\/\.next\/cache\/webpack/);
  assert.match(s, /hashFiles\('pnpm-lock\.yaml'\)/);
  assert.match(s, /hashFiles\('apps\/web\/src\/\*\*', 'apps\/web\/next\.config\.mjs', 'packages\/\*\/src\/\*\*'\)/);
  assert.ok(at('- name: Cache bản dịch web') < at('- name: Run Playwright tests'));
});

test('không nhớ thứ làm đổi kết quả kiểm: dữ liệu fetch, ảnh đã dựng, cả thư mục .next', () => {
  const paths = [...yml.matchAll(/apps\/web\/\.next[^\s'"]*/g)].map((m) => m[0]);
  assert.deepEqual(paths.filter((p) => !/^apps\/web\/\.next\/cache\/(webpack|swc)$/.test(p)), []);
});

test('gói hệ thống của trình duyệt được cache, không chỉ trình duyệt', () => {
  const install = at('- name: Install Playwright Browsers');
  assert.ok(at('path: ~/apt-cache') >= 0 && at('path: ~/apt-cache') < install);
  assert.match(step('Cho apt dùng thư mục được cache'), /Dir::Cache::archives/);
  // Tệp khoá của apt chỉ root đọc được: còn lại thì bước lưu cache lỗi.
  assert.ok(at('- name: Dọn khoá apt trước khi lưu cache') > install);
  assert.match(step('Install Playwright Browsers'), /playwright install --with-deps chromium webkit/);
});
