// Test các phép kiểm có số của pre-submit-lib.mjs (không chạy Playwright, chỉ đọc log mẫu).
//   node --test scripts/release/pre-submit-lib.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { footerClsVerdict, MINI_TOTAL_TARGET_BYTES, miniTotalVerdict } from './pre-submit-lib.mjs';

const LIB = fileURLToPath(new URL('./pre-submit-lib.mjs', import.meta.url));

const LOG = [
  '[363/3128] [Web Customer Mobile] › tests/footer-cls.web.spec.ts:56:7 › CLS /tai-khoan/diem-xanh 375: khung chờ về muộn',
  'CLS /tai-khoan/thong-bao = 0.0000 footerHiddenWhileLoading=true project=Web Customer Mobile',
  'CLS /tai-khoan/thong-bao = 0.0158 footerHiddenWhileLoading=true project=Web Customer',
  'CLS /doi-rac = 0.0400 footerHiddenWhileLoading=true project=Web Customer',
  '  1 passed',
].join('\n');

test('footer CLS: đọc số từng (đường, project), đủ dòng và dưới trần thì đạt', () => {
  const v = footerClsVerdict(LOG, 3);
  assert.equal(v.ok, true);
  assert.deepEqual(v.rows.map((r) => [r.path, r.project, r.cls]), [
    ['/doi-rac', 'Web Customer', 0.04],
    ['/tai-khoan/thong-bao', 'Web Customer', 0.0158],
    ['/tai-khoan/thong-bao', 'Web Customer Mobile', 0],
  ]);
  assert.equal(v.worst, 0.04);
});

test('footer CLS: dòng có mã xoá dòng của reporter line ở đầu vẫn đọc được', () => {
  const esc = String.fromCharCode(27);
  const v = footerClsVerdict(`${esc}[1A${esc}[2KCLS /doi-rac = 0.0156 footerHiddenWhileLoading=true project=Web Customer`, 1);
  assert.equal(v.ok, true);
  assert.deepEqual(v.rows.map((r) => [r.path, r.project, r.cls]), [['/doi-rac', 'Web Customer', 0.0156]]);
});

test('footer CLS: thiếu dòng (spec bị bỏ qua) thì không đạt', () => {
  assert.equal(footerClsVerdict(LOG, 6).ok, false);
  assert.equal(footerClsVerdict('', 1).ok, false);
});

test('footer CLS: vượt trần 0,1 hoặc chân trang hiện lúc chờ thì không đạt', () => {
  const over = footerClsVerdict(`${LOG}\nCLS /doi-rac = 0.1000 footerHiddenWhileLoading=true project=Web Customer`, 3);
  assert.equal(over.ok, false);
  assert.deepEqual(over.bad.map((r) => r.path), ['/doi-rac']);
  const shown = footerClsVerdict(`${LOG}\nCLS /tai-khoan/thong-bao = 0.0000 footerHiddenWhileLoading=false project=Web Customer Mobile`, 3);
  assert.equal(shown.ok, false);
});

test('footer CLS: dòng có `max=` (trần riêng của trang) xét theo trần đó, không theo trần chung', () => {
  const tight = [
    'CLS /tai-khoan/diem-xanh = 0.0283 footerHiddenWhileLoading=true project=Web Customer max=0.03',
    'CLS /tai-khoan/thong-bao = 0.0300 footerHiddenWhileLoading=true project=Web Customer Mobile max=0.03',
    'CLS /doi-rac = 0.0400 footerHiddenWhileLoading=true project=Web Customer max=0.1',
  ].join('\n');
  const v = footerClsVerdict(tight, 3);
  assert.equal(v.ok, false);
  assert.deepEqual(v.rows.map((r) => [r.path, r.project, r.max]), [
    ['/doi-rac', 'Web Customer', 0.1],
    ['/tai-khoan/diem-xanh', 'Web Customer', 0.03],
    ['/tai-khoan/thong-bao', 'Web Customer Mobile', 0.03],
  ]);
  assert.deepEqual(v.bad.map((r) => r.path), ['/tai-khoan/thong-bao']);
  // Dòng cũ không có `max=` vẫn theo trần chung.
  assert.equal(footerClsVerdict(LOG, 3).rows.every((r) => r.max === 0.1), true);
});

test('footer CLS: lệnh CLI in từng dòng số, thoát 1 khi chưa có log pw-web', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pre-submit-lib-'));
  const file = join(dir, 'pw-web.txt');
  writeFileSync(file, LOG);
  const ok = spawnSync(process.execPath, [LIB, 'footer-cls', file, '3'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /\/doi-rac \[Web Customer\] CLS 0\.0400/);
  assert.match(ok.stdout, /^ĐẠT {2}footer CLS 3 lượt đo, cao nhất 0\.0400/m);
  const missing = spawnSync(process.execPath, [LIB, 'footer-cls', join(dir, 'khong-co.txt'), '3'], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /bước pw-web chưa chạy/);
});

test('tổng Mini: mốc là 2.420.000 B; baseline còn trên mốc thì chỉ được giữ hoặc giảm', () => {
  assert.equal(MINI_TOTAL_TARGET_BYTES, 2_420_000);
  assert.equal(miniTotalVerdict(2_433_358, 2_433_358).ok, true);
  assert.equal(miniTotalVerdict(2_433_359, 2_433_358).ok, false);
  assert.equal(miniTotalVerdict(2_395_552, 2_433_358).ok, true);
  assert.match(miniTotalVerdict(2_433_358, 2_433_358).line, /đang nợ 13358 B so với mốc 2420000 B/);
});

test('tổng Mini: baseline đã dưới mốc thì khoá ở mốc, được nhích trong mốc, không được vượt lại', () => {
  assert.equal(miniTotalVerdict(2_400_000, 2_395_552).ok, true);
  assert.equal(miniTotalVerdict(2_420_000, 2_395_552).ok, true);
  assert.equal(miniTotalVerdict(2_420_001, 2_395_552).ok, false);
  assert.match(miniTotalVerdict(2_395_552, 2_395_552).line, /còn 24448 B tới mốc/);
});

function miniWww(entryBytes, extraBytes) {
  const dir = mkdtempSync(join(tmpdir(), 'mini-www-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'entry.js'), 'x'.repeat(entryBytes));
  writeFileSync(join(dir, 'assets', 'rest.bin'), 'y'.repeat(extraBytes));
  const html = '<script type="module" src="./assets/entry.js"></script>';
  writeFileSync(join(dir, 'index.html'), html);
  return { dir, total: entryBytes + extraBytes + html.length };
}

test('tổng Mini: lệnh entry thoát 1 khi tổng tăng dù entry khớp, và từ chối ghi baseline cao hơn', () => {
  const { dir, total } = miniWww(100, 900);
  const baseline = join(mkdtempSync(join(tmpdir(), 'mini-base-')), 'baseline.json');
  const write = (totalBytes) => writeFileSync(baseline, JSON.stringify({ entryBytes: 100, totalBytes }));
  const run = (env = {}) => spawnSync(process.execPath, [LIB, 'entry', dir, baseline], { encoding: 'utf8', env: { ...process.env, UPDATE_MINI_ENTRY_BASELINE: '', ...env } });

  write(MINI_TOTAL_TARGET_BYTES + 5_000);
  assert.equal(run().status, 0, 'tổng nhỏ hơn baseline đang nợ: đạt');

  write(total - 1);
  assert.equal(run().status, 0, 'baseline dưới mốc, tổng mới vẫn dưới mốc: đạt');

  const big = miniWww(100, MINI_TOTAL_TARGET_BYTES + 10_000);
  const runBig = (env = {}) => spawnSync(process.execPath, [LIB, 'entry', big.dir, baseline], { encoding: 'utf8', env: { ...process.env, UPDATE_MINI_ENTRY_BASELINE: '', ...env } });
  write(MINI_TOTAL_TARGET_BYTES - 1);
  assert.equal(runBig().status, 1, 'baseline dưới mốc mà tổng vượt mốc: không đạt');
  write(big.total - 1);
  assert.equal(runBig().status, 1, 'đang nợ mà tổng còn tăng: không đạt');
  const refused = runBig({ UPDATE_MINI_ENTRY_BASELINE: '1' });
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /KHÔNG ghi baseline/);
  assert.equal(JSON.parse(readFileSync(baseline, 'utf8')).totalBytes, big.total - 1, 'baseline giữ nguyên');

  write(big.total + 10);
  assert.equal(runBig({ UPDATE_MINI_ENTRY_BASELINE: '1' }).status, 0, 'tổng giảm thì ghi được baseline mới');
  assert.equal(JSON.parse(readFileSync(baseline, 'utf8')).totalBytes, big.total);
});
