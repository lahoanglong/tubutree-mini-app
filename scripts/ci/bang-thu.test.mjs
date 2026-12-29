import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import BangThuReporter from '../../apps/e2e/scripts/bang-thu-reporter.mjs';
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

test('reporter: ảnh man-*.png giữ nguyên tên và không lẫn vào ảnh của ca hỏng', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bang-thu-reporter-'));
  const reporter = new BangThuReporter({ outputDir: dir });
  const anh = (name) => ({ name, contentType: 'image/png', body: Buffer.from(name) });
  const chay = (ten, outcome) => ({ titlePath: () => ['', 'Web Customer', 'x.web.spec.ts', ten], outcome: () => outcome });
  reporter.onTestEnd(chay('ca xanh', 'expected'), { attachments: [anh('man-a-390.png'), anh('khac.png')] });
  reporter.onTestEnd(chay('ca hỏng', 'unexpected'), { attachments: [anh('man-b-390.png'), anh('screenshot')] });
  reporter.onEnd();
  const ketQua = fs.readdirSync(dir).find((f) => f.startsWith('ket-qua-'));
  const [xanh, hong] = JSON.parse(fs.readFileSync(path.join(dir, ketQua), 'utf8'));
  assert.deepEqual(xanh.images, []);
  assert.equal(hong.images.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, hong.images[0]), 'utf8'), 'screenshot');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('man-')).sort(), ['man-a-390.png', 'man-b-390.png']);
  fs.rmSync(dir, { recursive: true });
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

const doc = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('main không bao giờ ném: tệp kết quả hỏng hay thư mục không dùng được chỉ in lời báo', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bang-thu-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const chay = (dir) =>
    spawnSync(process.execPath, [path.join(import.meta.dirname, 'bang-thu.mjs'), dir], { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' } });
  fs.writeFileSync(path.join(tmp, 'ket-qua-1.json'), '{hỏng');
  const hong = chay(tmp);
  assert.equal(hong.status, 0, hong.stderr);
  assert.match(hong.stdout, /Không đọc được ket-qua-1\.json/);
  assert.match(hong.stdout, /## Bảng thử website/);
  const rong = chay(path.join(tmp, 'chua-co'));
  assert.equal(rong.status, 0, rong.stderr);
  assert.match(rong.stdout, /Không thấy tệp kết quả/);
  const laTep = chay(path.join(tmp, 'ket-qua-1.json'));
  assert.equal(laTep.status, 0, laTep.stderr);
  assert.match(laTep.stdout, /Không dựng được bảng/);
});

test('ci.yml: bảng thử đứng sau Dấu xanh đủ, vẫn chạy khi e2e đỏ, tên tệp ra không khớp mẫu tải vào', () => {
  const ci = doc('.github/workflows/ci.yml');
  const tai = ci.indexOf('- name: Lấy kết quả ca e2e cho bảng thử website');
  assert.ok(tai > ci.indexOf('- name: Dấu xanh đủ trên đúng SHA'), 'các bước bảng thử phải đứng cuối job tổng kết');
  const phan = ci.slice(tai);
  assert.equal(phan.match(/if: \$\{\{ !cancelled\(\) && env\.NO_CHANGE == 'false'/g)?.length, 3);
  const mau = /pattern: (\S+)\*/.exec(phan)[1];
  const ra = /upload-artifact@v4\n(?:.*\n)*?\s+name: (\S+)/.exec(phan)[1];
  assert.ok(!ra.startsWith(mau), `${ra} khớp mẫu ${mau}*`);
});

test('dòng có lỗi đã biết hay phần chưa kiểm thì ghi lý do cần người', () => {
  for (const so of [33, 35, 40, 44, 47]) assert.ok(bang[so - 1].nguoi, `dòng ${so}`);
  assert.ok(!bang[32].ca.some((k) => k.startsWith('admin-uat-r3')), 'ca bị bỏ qua trên GitHub không được ghi ở dòng 33');
});

test('tệp bang-thu có số đo thời gian, và hai tệp tự đặt khổ không chạy lại ở project điện thoại', () => {
  const web = JSON.parse(doc('scripts/ci/e2e-thoi-gian.json')).web;
  const tep = fs.readdirSync(path.join(root, 'apps/e2e/tests')).filter((f) => /^bang-thu.*\.spec\.ts$/.test(f));
  assert.deepEqual(tep.filter((f) => !(f in web)), []);
  const chiMayTinh = /const DESKTOP_ONLY_WEB = \[(.*)\];/.exec(doc('apps/e2e/playwright.config.ts'))[1];
  for (const f of ['bang-thu-bo-sung\\.web\\.spec', 'bang-thu-duong\\.web\\.spec']) assert.ok(chiMayTinh.includes(f), f);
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
