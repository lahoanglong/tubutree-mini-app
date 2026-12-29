import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cham, veBang } from './bang-thu.mjs';

const root = path.join(import.meta.dirname, '../..');
const bang = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'bang-thu.json'), 'utf8'));
const ca = (status, images = [], key = 'a.web.spec.ts :: ca một') => ({ key, project: 'Web Customer', status, images });
const dong = { so: 1, ten: 'Tìm', ca: ['a.web.spec.ts :: ca một'] };

test('đủ ca xanh thì Đạt; một project đỏ thì Hỏng kèm ảnh', () => {
  assert.equal(cham(dong, [ca('passed')]).muc, 'dat');
  const hong = cham(dong, [ca('passed'), ca('failed', ['x.png'])]);
  assert.equal(hong.muc, 'hong');
  assert.deepEqual(hong.anh, ['x.png']);
});

test('ca không chạy hoặc bị bỏ qua thì không được tính Đạt', () => {
  assert.equal(cham(dong, []).muc, 'chuaChay');
  assert.equal(cham(dong, [ca('skipped')]).muc, 'chuaChay');
  assert.equal(cham({ ...dong, ca: [...dong.ca, 'b.web.spec.ts :: ca hai'] }, [ca('passed')]).muc, 'chuaChay');
});

test('dòng cần người không bao giờ tính là máy đã thử, dù ca máy xanh; ca đỏ vẫn báo Hỏng', () => {
  const nguoi = { ...dong, nguoi: 'phải mở Zalo thật' };
  assert.equal(cham(nguoi, [ca('passed')]).muc, 'nguoi');
  assert.equal(cham(nguoi, [ca('failed')]).muc, 'hong');
  assert.equal(cham({ so: 2, ten: 'x', nguoi: 'y' }, []).muc, 'nguoi');
});

test('bảng in đủ số đếm và lý do', () => {
  const md = veBang([dong, { so: 2, ten: 'Zalo', nguoi: 'phải mở Zalo thật' }], [ca('passed')]);
  assert.match(md, /Máy tự thử: 1\/2/);
  assert.match(md, /phải mở Zalo thật/);
});

test('mục 12 đường chính liệt kê từng ca đường kèm trạng thái, ca hỏng kèm ảnh', () => {
  const duong = (ten) => `bang-thu-duong.web.spec.ts :: ${ten}`;
  const md = veBang([dong], [
    ca('passed', [], duong('tìm món')),
    ca('passed', [], duong('giỏ')),
    ca('failed', ['1-2.png'], duong('giỏ')),
    ca('skipped', [], duong('đăng nhập')),
    ca('passed'),
  ]);
  const muc = md.slice(md.indexOf('## 12 đường chính'));
  assert.match(muc, /\| tìm món \| Đạt \|  \|/);
  assert.match(muc, /\| giỏ \| HỎNG \| Web Customer · ảnh: 1-2\.png \|/);
  assert.match(muc, /\| đăng nhập \| CHƯA CHẠY \|/);
  assert.doesNotMatch(muc, /ca một/);
});

test('chưa có ca đường nào chạy thì mục 12 đường chính ghi rõ', () => {
  assert.match(veBang([dong], [ca('passed')]), /## 12 đường chính\n\nCHƯA CHẠY/);
});

test('bang-thu.json đủ 64 dòng, mỗi dòng có ca hoặc lý do cần người', () => {
  assert.deepEqual(bang.map((d) => d.so), Array.from({ length: 64 }, (_, i) => i + 1));
  for (const d of bang) assert.ok(d.ca?.length || d.nguoi, `dòng ${d.so} không có ca và không có lý do`);
});

// Tên ca dựng bằng template (`... ${w}px ...`) chỉ có dạng mở rộng trong kết quả chạy: so theo mẫu, phần chữ cố định phải còn nguyên.
function conTen(src, part) {
  if (src.includes(part)) return true;
  return [...src.matchAll(/`([^`\n]*\$\{[^`\n]*)`/g)].some(([, mau]) => {
    const chu = mau.split(/\$\{[^}]*\}/);
    if (chu.join('').length < 8) return false;
    return new RegExp(`^${chu.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`).test(part);
  });
}

test('so tên ca: nhận tên mở rộng từ template, không nhận tên đã đổi', () => {
  const src = 'test(`thẻ mở đúng danh sách (${w} px)`, f); test(`${ten}`, f); test(\'ca thường\', f)';
  assert.ok(conTen(src, 'thẻ mở đúng danh sách (375 px)'));
  assert.ok(conTen(src, 'ca thường'));
  assert.ok(!conTen(src, 'thẻ mở sai danh sách (375 px)'));
});

// Đổi tên ca mà quên sửa bảng thì dòng đó rơi khỏi "máy tự thử" không ai thấy.
test('mọi ca ghi trong bang-thu.json còn trong tệp spec', () => {
  const norm = (s) => s.replace(/\\(['"])/g, '$1');
  for (const d of bang) {
    for (const key of d.ca ?? []) {
      const [file, title] = key.split(' :: ');
      const src = norm(fs.readFileSync(path.join(root, 'apps/e2e/tests', file), 'utf8'));
      for (const part of title.split(' › ')) assert.ok(conTen(src, part), `dòng ${d.so}: ${file} không còn "${part}"`);
    }
  }
});
