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
  assert.match(s, /hashFiles\('apps\/web\/src\/\*\*', 'packages\/\*\/src\/\*\*'\)/);
  assert.match(s, /uses: actions\/cache\/restore@v4/);
  assert.ok(at('- name: Cache bản dịch web') < at('- name: Run Playwright tests'));
});

test('khoá Server Actions cố định, không thì mỗi máy một khoá và webpack bỏ cả cache', () => {
  const value = step('Run Playwright tests').match(/NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: (\S+)/)?.[1];
  assert.ok(value, 'thiếu NEXT_SERVER_ACTIONS_ENCRYPTION_KEY');
  assert.equal(Buffer.from(value, 'base64').length, 32);
});

test('đổi cấu hình dựng (Tailwind preset, PostCSS) thì không lấy lại cache cũ, kể cả theo restore-keys', () => {
  const s = step('Cache bản dịch web');
  const restore = s.match(/restore-keys: (.+)/)[1];
  for (const file of ['packages/typescript-config/*.json', 'tsconfig.base.json', 'packages/design-tokens/src/**','apps/web/*.ts', 'apps/web/*.mjs', 'apps/web/*.cjs', 'apps/web/*.json']) {
    assert.ok(restore.includes(`'${file}'`), `restore-keys thiếu ${file}`);
  }
});

test('chỉ một mảnh lưu bản dịch web, repo đã quá hạn mức cache', () => {
  const s = step('Lưu bản dịch web');
  assert.match(s, /uses: actions\/cache\/save@v4/);
  // Không ghim số mảnh: đổi số mảnh mà ghim thì không mảnh nào lưu, CI vẫn xanh.
  assert.match(s, /startsWith\(matrix\.name, 'web 1\/'\)/);
  assert.ok(at('- name: Lưu bản dịch web') > at('- name: Run Playwright tests'));
});

test('cache gói hệ thống đổi theo tuần và bỏ gói đã cũ', () => {
  assert.match(yml, /key: apt-playwright-\$\{\{ runner\.os \}\}-\$\{\{ steps\.tuan\.outputs\.tuan \}\}/);
  assert.match(step('Dọn khoá apt trước khi lưu cache'), /apt-get autoclean/);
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
