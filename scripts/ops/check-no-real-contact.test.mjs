// node --test scripts/ops/check-no-real-contact.test.mjs  (không gọi mạng)
// Số và IP "như thật" được ghép từ mảnh để chính tệp này không bị cổng bắt. Đều là số bịa.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALLOW_MASKED, PUBLIC_NUMBERS, findViolations, maskPhone } from './check-no-real-contact.mjs';

const SCRIPT = fileURLToPath(new URL('./check-no-real-contact.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const NINE = ['93', '270', '4185'].join('');
const PHONE = `0${NINE}`;
const IP = ['45', '77', '31', '92'].join('.');
const scan = (text, file = 'docs/x.md') => findViolations([{ path: file, text }]);

function withTree(files, fn) {
  const root = mkdtempSync(path.join(tmpdir(), 'no-real-contact-'));
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      writeFileSync(path.join(root, rel), text);
    }
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('cây thật của repo sạch', () => {
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^OK/);
});

test('thêm một số và một IP như thật: thoát 1, in path:line, không in nguyên giá trị', () => {
  withTree({ 'scripts/uiux/lib/sessions.mjs': `const a = 1;\nconst admin = { phone: '${PHONE}' };\n`, 'docs/run.md': `ssh root@${IP}\n` }, (root) => {
    const r = run('--root', root);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^scripts\/uiux\/lib\/sessions\.mjs:2: số điện thoại /m);
    assert.match(r.stderr, /^docs\/run\.md:1: địa chỉ IP /m);
    assert.ok(!(r.stdout + r.stderr).includes(PHONE) && !(r.stdout + r.stderr).includes(IP));
  });
});

test('bắt mọi cách viết số', () => {
  const [a, b, c] = [NINE.slice(0, 2), NINE.slice(2, 5), NINE.slice(5)];
  for (const s of [PHONE, `+84${NINE}`, `84${NINE}`, `0084${NINE}`, `0${a} ${b} ${c}`, `0${a}.${b}.${c}`, `0${a}-${b}-${c}`, `+84 ${a} ${b} ${c}`, `https://zalo.me/${PHONE}`, `tel:+84${NINE}`, `"\\n${PHONE}"`, `_${PHONE}_`, `12,${PHONE},Nguyen Van A`, `[1,${PHONE}]`, `https://zalo.me%2F${PHONE}`, `text=%2B84${NINE}`, `0${a}\u200b${b}\u2060${c}`, `0${a}\\u200b${b}\\u2060${c}`, `\\ufeff0${a}\u00a0${b}\\u00a0${c}`]) {
    assert.equal(scan(`x ${s} y`).length, 1, s);
  }
});

test('bắt IP trong lệnh, URL, CIDR và regex đã thoát dấu chấm', () => {
  for (const s of [IP, `root@${IP}`, `http://${IP}:8080/`, `${IP}/32`, `"\\n${IP}"`, `/dev/tcp/${IP}/22`, `u=http%3A%2F%2F${IP}`, IP.replaceAll('.', '\\.'), IP.replaceAll('.', '\\\\.')]) assert.equal(scan(`x ${s} y`).length, 1, s);
});

test('không bắt nhầm: số cửa hàng, dải giả, IP nội bộ và tài liệu, phiên bản trình duyệt, số tiền, SVG, ngày giờ', () => {
  const ok = [
    ...PUBLIC_NUMBERS.keys(), '0984 606 774', '+84984606774', '0900000123', '0912345678', '0901234567', '0912333444',
    '127.0.0.1', '10.1.20.30', '172.20.5.6', '192.168.1.20', '203.0.113.10', '1.2.3.4', 'Chrome/130.0.6723.58', '1.200.000.000 đ',
    'M9 0 52-90 12-34 56z', '07-12-2026 20:30', `a${PHONE}`, `1${PHONE}`, `0.${NINE}1`,
  ];
  for (const s of ok) assert.deepEqual(scan(`x ${s} y`), [], s);
});

test('ngoại lệ chỉ có hiệu lực ở đúng tệp và không chứa số nguyên vẹn', () => {
  const sameMask = ['096', '27083', '41'].join('');
  assert.equal(maskPhone(sameMask), '096*****41');
  const migration = 'apps/api/prisma/migrations/20261018200000_launch_owner_config/migration.sql';
  assert.equal(scan(sameMask, migration).length, 0);
  assert.equal(scan(sameMask, 'apps/api/prisma/migrations/20270101000000_moi/migration.sql').length, 1);
  assert.equal(scan(sameMask).length, 1);
  for (const r of ALLOW_MASKED) for (const m of r.masked) assert.match(m, /^\d{3}\*{5}\d{2}$/);
});

test('thư mục trống hoặc không đọc được: thoát 2, không báo sạch', () => {
  withTree({}, (root) => assert.equal(run('--root', root).status, 2));
});

test('job Kiểm nhanh của CI có gọi cổng này', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const quick = ci.slice(ci.indexOf('\n  quick:'), ci.indexOf('\n  unit:'));
  assert.match(quick, /run: node scripts\/ops\/check-no-real-contact\.mjs/);
});
