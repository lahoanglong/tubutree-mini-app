import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chia, demCa, thamSo } from './chia-e2e.mjs';

const weights = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'e2e-thoi-gian.json'), 'utf8'));
const files = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${String(i).padStart(2, '0')}.web.spec.ts`, i + 1]));

test('mỗi tệp vào đúng một mảnh, không mảnh nào rỗng, đảo thứ tự đầu vào vẫn chia như cũ', () => {
  for (const n of [1, 2, 7]) {
    const count = files(23);
    const parts = chia(count, {}, n);
    assert.equal(parts.length, n);
    assert.ok(parts.every((p) => p.length > 0));
    assert.deepEqual(parts.flat().sort(), Object.keys(count));
    assert.deepEqual(chia(Object.fromEntries(Object.entries(count).reverse()), {}, n), parts);
  }
});

test('cân theo thời gian đo, không theo số ca; tệp chưa đo tính theo số ca', () => {
  const count = { 'cham.web.spec.ts': 2, 'a.web.spec.ts': 50, 'b.web.spec.ts': 50, 'c.web.spec.ts': 50 };
  const parts = chia(count, { 'cham.web.spec.ts': 300, 'a.web.spec.ts': 100, 'b.web.spec.ts': 100, 'c.web.spec.ts': 100 }, 2);
  assert.deepEqual(parts.find((p) => p.includes('cham.web.spec.ts')), ['cham.web.spec.ts']);
  const unmeasured = chia({ 'a.ts': 1, 'b.ts': 1, 'moi.ts': 100 }, { 'a.ts': 10, 'b.ts': 10 }, 2);
  assert.deepEqual(unmeasured.find((p) => p.includes('moi.ts')), ['moi.ts']);
});

test('ít tệp hơn số mảnh thì báo lỗi: danh sách rỗng làm Playwright chạy cả bộ', () => {
  assert.throws(() => chia(files(2), {}, 3));
});

test('tham số tệp khớp đúng một tệp', () => {
  const re = new RegExp(thamSo('admin.spec.ts'));
  assert.ok(re.test('/w/apps/e2e/tests/admin.spec.ts'));
  assert.ok(!re.test('/w/apps/e2e/tests/w1-admin.spec.ts'));
  assert.ok(!re.test('/w/apps/e2e/tests/adminXspecXts'));
});

test('đếm ca từ báo cáo --list, kể cả describe lồng nhau và nhiều project', () => {
  const spec = (n) => ({ tests: Array.from({ length: n }, () => ({})) });
  const report = { suites: [{ file: 'a.ts', specs: [spec(2)], suites: [{ file: 'a.ts', specs: [spec(1)] }] }, { file: 'b.ts', specs: [spec(3)] }] };
  assert.deepEqual(demCa(report), { 'a.ts': 3, 'b.ts': 3 });
});

test('mảnh tính theo thời gian đo lệch nhau không quá 5%', () => {
  for (const [split, n] of [['web', 7], ['mini', 6]]) {
    const w = weights[split];
    const count = Object.fromEntries(Object.keys(w).map((f) => [f, 1]));
    const sums = chia(count, w, n).map((p) => p.reduce((s, f) => s + w[f], 0));
    assert.ok(Math.max(...sums) / Math.min(...sums) < 1.05, `${split}: ${sums}`);
  }
});
