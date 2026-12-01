// Test các phép kiểm có số của pre-submit-lib.mjs (không chạy Playwright, chỉ đọc log mẫu).
//   node --test scripts/release/pre-submit-lib.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { footerClsVerdict } from './pre-submit-lib.mjs';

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
