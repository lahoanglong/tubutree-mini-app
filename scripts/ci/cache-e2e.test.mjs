import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

// Chạy đúng kịch bản của bước cài với sudo, timeout giả; `ketQua` là mã thoát của từng lần cài.
function chayCai(ketQua, guong = ['azure.archive.ubuntu.com', 'archive.ubuntu.com']) {
  const dir = mkdtempSync(join(tmpdir(), 'cai-'));
  const nhatKy = join(dir, 'nhat-ky');
  writeFileSync(join(dir, 'ma'), `${ketQua.join('\n')}\n`);
  const gia = (ten, than) => writeFileSync(join(dir, ten), `#!/bin/sh\n${than}\n`, { mode: 0o755 });
  gia('timeout', `echo "timeout $*" >> ${nhatKy}\nma=$(head -n 1 ${dir}/ma); sed 1d ${dir}/ma > ${dir}/con; mv ${dir}/con ${dir}/ma; exit \${ma:-99}`);
  gia('sudo', `echo "sudo $*" >> ${nhatKy}`);
  gia('pgrep', 'exit 1');
  const mirrors = join(dir, 'apt-mirrors.txt');
  writeFileSync(mirrors, guong.map((h) => `http://${h}/ubuntu/\tpriority:1\n`).join(''));
  const s = step('Install Playwright Browsers');
  const script = s.slice(s.indexOf('run: |\n') + 7).split('\n').map((l) => l.slice(8)).join('\n');
  const r = spawnSync('bash', ['-eo', 'pipefail', '-c', script], { env: { PATH: `${dir}:/usr/bin:/bin`, APT_MIRRORS: mirrors }, encoding: 'utf8' });
  const lenh = readFileSync(nhatKy, 'utf8').trim().split('\n');
  rmSync(dir, { recursive: true, force: true });
  return { ma: r.status, cai: lenh.filter((l) => l.startsWith('timeout ')), sudo: lenh.filter((l) => l.startsWith('sudo ')) };
}

test('cài trình duyệt xong ngay lần đầu thì không thử lại', () => {
  const r = chayCai([0]);
  assert.equal(r.ma, 0);
  assert.equal(r.cai.length, 1);
  assert.match(r.cai[0], /^timeout --kill-after=30 150 pnpm .* playwright install --with-deps chromium webkit$/);
  assert.deepEqual(r.sudo, []);
});

test('cài treo thì dọn apt, dpkg rồi thử lại', () => {
  const r = chayCai([124, 0]);
  assert.equal(r.ma, 0);
  assert.equal(r.cai.length, 2);
  assert.match(r.cai[1], /^timeout --kill-after=30 240 /);
  const vi = (re) => r.sudo.findIndex((l) => re.test(l));
  assert.ok(vi(/pkill -9 -f \[p\]laywright\.\*install/) >= 0, 'tiến trình cài cũ còn giữ khoá thư mục trình duyệt');
  assert.ok(vi(/pkill -TERM -x apt-get/) >= 0, 'apt-get của root còn giữ khoá sau timeout');
  assert.ok(vi(/pkill -9 -x apt-get/) > vi(/pkill -TERM -x apt-get/), 'chỉ giết hẳn sau khi đã xin dừng');
  assert.ok(vi(/dpkg --configure -a/) > vi(/pkill -9 -x apt-get/));
  assert.ok(vi(/apt-get -y -f install/) > vi(/dpkg --configure -a/));
});

test('mirror Azure chậm thì lần sau bỏ nó, nhưng không bỏ mirror cuối cùng', () => {
  const boAzure = (r) => r.sudo.some((l) => /sed -i .*azure/.test(l));
  assert.ok(boAzure(chayCai([124, 0])));
  assert.ok(!boAzure(chayCai([124, 0], ['azure.archive.ubuntu.com'])));
});

test('ba lần đều hỏng thì bước đỏ, và cả ba lần nằm trong hạn giờ của bước', () => {
  const r = chayCai([124, 1, 124]);
  assert.equal(r.ma, 1);
  assert.equal(r.cai.length, 3);
  const phut = Number(step('Install Playwright Browsers').match(/timeout-minutes: (\d+)/)?.[1]);
  // Ba lần cài cộng hai lượt dọn, mỗi lượt tối đa 60 giây chờ dpkg, 20 giây chờ apt-get, 2 x 60 giây sửa gói.
  assert.ok(phut * 60 >= 180 + 2 * 270 + 2 * 200, 'hạn giờ của bước cắt mất lần thử cuối');
  assert.ok(phut <= 20, 'bước cài không được ăn quá nửa hạn 45 phút của mảnh');
});

test('chỉ main được lưu bộ đệm: PR và nhánh chạy tay chỉ đọc', () => {
  assert.doesNotMatch(yml, /uses: actions\/cache@v4/);
  const luu = yml.split('\n    - ').filter((s) => s.includes('uses: actions/cache/save@v4'));
  assert.equal(luu.length, 3);
  for (const s of luu) assert.match(s, /if: github\.ref == 'refs\/heads\/main' && /);
});

test('main lưu trình duyệt và gói hệ thống ngay sau khi cài: ca đỏ không làm mất bộ đệm', () => {
  for (const name of ['Lưu trình duyệt', 'Lưu gói hệ thống']) {
    assert.ok(at(`- name: ${name}\n`) > at('- name: Dọn khoá apt trước khi lưu cache'), name);
    assert.ok(at(`- name: ${name}\n`) < at('- name: Run Playwright tests'), name);
  }
});

test('khoá trình duyệt theo phiên bản Playwright và danh sách trình duyệt, không theo cả lockfile', () => {
  const key = yml.match(/key: (playwright-.*)/)[1];
  assert.equal(key, 'playwright-${{ runner.os }}-${{ steps.pw.outputs.ver }}-chromium-webkit');
  assert.match(yml, /restore-keys: playwright-\$\{\{ runner\.os \}\}-\n/);
  assert.ok(at('id: pw\n') > at('- name: Install dependencies') && at('id: pw\n') < at(`key: ${key}`));
});
