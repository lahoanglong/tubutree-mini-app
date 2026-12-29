// node --test scripts/ops/check-chu-sai.test.mjs  (không gọi mạng)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findBadWords, settle } from './check-chu-sai.mjs';

const SCRIPT = fileURLToPath(new URL('./check-chu-sai.mjs', import.meta.url));
const at = (path, text) => findBadWords([{ path, text }]).map((v) => `${v.rule}:${v.line}`);

test('cây thật của repo trả 0', () => {
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('bắt cả hai cách bỏ dấu, chữ hoa và chữ dạng dấu tách rời', () => {
  const src = 'apps/web/src/x.ts';
  assert.deepEqual(at(src, `const a = 'Đường hoa dừa - Hủ thủy tinh 150g';\nconst b = 'HỦ THUỶ TINH';`), ['hu-thuy-tinh:1', 'hu-thuy-tinh:2']);
  assert.deepEqual(at(src, `const a = 'Hủ thủy tinh';`.normalize('NFD')), ['hu-thuy-tinh:1']);
  assert.deepEqual(at(src, `const a = 'Trứng gà vĩ 10 quả';`), ['vi-trung:1']);
});

test('chữ đúng không bị bắt', () => {
  assert.deepEqual(at('apps/web/src/x.ts', `const a = 'Hũ thủy tinh 150g, vỉ 10 quả, vĩ độ 10';`), []);
});

test('tên tỉnh cũ chỉ bị bắt ở ô tên tỉnh', () => {
  const src = 'packages/app-core/src/x.ts';
  assert.deepEqual(at(src, `province: 'Bến Tre',\n"province": "Quảng Nam",\nprovince: "Bà Rịa - Vũng Tàu"`), ['tinh-cu:1', 'tinh-cu:2', 'tinh-cu:3']);
  assert.deepEqual(at(src, `province: 'Vĩnh Long',\nformerProvince: 'Bến Tre',\nstory: 'vương quốc dừa Bến Tre',\nprovince: 'Quảng Ninh'`), []);
});

test('ca kiểm và bản chép dữ liệu nguồn được giữ nguyên chữ của nguồn', () => {
  for (const p of ['apps/api/src/a.spec.ts', 'apps/api/test/fixtures/a.json', 'packages/app-core/src/a.fixture.ts', 'docs/a.csv']) assert.deepEqual(at(p, 'Hủ thủy tinh'), [], p);
});

test('dòng chờ: đủ số thì tha, thêm chỗ sai mới thì đỏ, sửa bớt thì đòi gỡ', () => {
  const v = (line) => ({ path: 'a.ts', line, rule: 'tinh-cu' });
  const waiting = [{ file: 'a.ts', rule: 'tinh-cu', count: 2, branch: 'fix/x' }];
  assert.deepEqual(settle([v(1), v(2)], waiting), { bad: [], stale: [] });
  assert.equal(settle([v(1), v(2), v(3)], waiting).bad.length, 3);
  assert.equal(settle([v(1)], waiting).stale[0].left, 1);
  assert.equal(settle([], waiting).stale[0].left, 0);
});
