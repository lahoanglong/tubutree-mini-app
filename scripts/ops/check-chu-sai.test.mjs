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

test('khoảng trắng lạ, chữ "tỉnh" đứng trước và phần chú thích trong ngoặc không che được lỗi', () => {
  const src = 'packages/app-core/src/x.ts';
  assert.deepEqual(at(src, `a: 'Hủ  thủy\u00a0tinh',\nb: 'vĩ\u00a010 quả'`), ['hu-thuy-tinh:1', 'vi-trung:2']);
  assert.deepEqual(at(src, `province: 'Bến Tre (Mỏ Cày)',\nprovince: 'tỉnh Bến Tre',\nprovince: 'Trà Vinh, Vĩnh Long'`), ['tinh-cu:1', 'tinh-cu:2', 'tinh-cu:3']);
  assert.deepEqual(at(src, `province: 'Lâm Đồng (Cầu Đất)',\nprovince: 'Khánh Hòa (Nha Trang)'`), []);
});

test('dòng chờ: đúng chữ thì tha, chỗ sai khác thì đỏ kể cả khi tổng số không đổi, sửa rồi thì đòi gỡ', () => {
  const v = (line, text) => ({ path: 'a.ts', line, rule: 'tinh-cu', text });
  const [a, b, c] = [v(1, "'Bến Tre'"), v(2, "'Trà Vinh'"), v(3, "'Long An'")];
  const waiting = [{ file: 'a.ts', rule: 'tinh-cu', texts: ["'Bến Tre'", "'Trà Vinh'"], branch: 'fix/x' }];
  assert.deepEqual(settle([a, b], waiting), { bad: [], stale: [] });
  assert.deepEqual(settle([a, b, c], waiting).bad, [c]);
  assert.deepEqual(settle([a, a, b], waiting).stale, []);
  const swapped = settle([a, c], waiting);
  assert.deepEqual(swapped.bad, [c]);
  assert.deepEqual(swapped.stale.map((s) => s.text), ["'Trà Vinh'"]);
});
