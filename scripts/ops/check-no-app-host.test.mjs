// node --test scripts/ops/check-no-app-host.test.mjs  (không gọi mạng)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findViolations } from './check-no-app-host.mjs';

const SCRIPT = fileURLToPath(new URL('./check-no-app-host.mjs', import.meta.url));
const OLD = 'https://app.tubutree.com';
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

function withTree(files, fn) {
  const root = mkdtempSync(path.join(tmpdir(), 'no-app-host-'));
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

test('cây thật của repo (đã có TB-33 + TB-34) trả 0', () => {
  const r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^OK/);
});

test('chèn một chuỗi app.* mới vào mã → thoát 1 và in path:line', () => {
  withTree({ 'apps/web/src/lib/share.ts': `export const a = 1;\nexport const LINK = '${OLD}/product/x';\n` }, (root) => {
    const r = run('--root', root);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^apps\/web\/src\/lib\/share\.ts:2: /m);
  });
});

test('chữ gửi khách và cấu hình bị bắt; viết hoa/thường đều bị bắt', () => {
  const v = findViolations([
    { path: 'apps/miniapp/src/utils/x.ts', text: `const a = 'bản đầy đủ đăng tại APP.TubuTree.com/chinh-sach';\n` },
    { path: 'apps/web/.env.example', text: `NEXT_PUBLIC_SITE_URL=${OLD}\n` },
    { path: 'docker-compose.vietnix.yml', text: `    image: x # ghi chú ${OLD}\n    environment:\n      SITE_URL: ${OLD}\n` },
  ]);
  assert.deepEqual(v.map((x) => `${x.path}:${x.line}`), ['apps/miniapp/src/utils/x.ts:1', 'apps/web/.env.example:1', 'docker-compose.vietnix.yml:3']);
});

test('chỗ cố ý được phép: cors, tenant-subdomain, middleware, ALLOWED_HOSTS, CORS trong .env.example, docs, spec, ops, chú thích', () => {
  const v = findViolations([
    { path: 'apps/api/src/common/cors.ts', text: `export const F = ['${OLD}'];\n` },
    { path: 'apps/web/src/lib/tenant-subdomain.ts', text: `const h = '${OLD}';\n` },
    { path: 'apps/web/src/middleware.ts', text: `const h = '${OLD}';\n` },
    { path: 'scripts/zalo-review/check-submission.mjs', text: `  'app.tubutree.com': 'link chia sẻ',\n` },
    { path: 'apps/api/.env.example', text: `CORS_ORIGINS="https://tubutree.com,${OLD}"\n` },
    { path: 'docs/launch/x.md', text: `${OLD}\n` },
    { path: 'README.md', text: `${OLD}\n` },
    { path: 'apps/web/src/lib/x.spec.ts', text: `const h = '${OLD}';\n` },
    { path: 'apps/web/src/lib/y.test.tsx', text: `const h = '${OLD}';\n` },
    { path: 'ops/check-edge.sh', text: `APP_HOST=app.tubutree.com\n` },
    { path: 'apps/web/src/lib/z.ts', text: `// host cũ ${OLD}\n * ${OLD}\n/* ${OLD} */\n` },
  ]);
  assert.deepEqual(v, []);
});

test('ngoại lệ có giới hạn dòng: dòng khác trong cùng tệp vẫn bị bắt', () => {
  const v = findViolations([
    { path: 'scripts/zalo-review/check-submission.mjs', text: `const link = '${OLD}/gio-hang';\n` },
    { path: 'apps/api/.env.example', text: `PUBLIC_URL=${OLD}\n` },
  ]);
  assert.equal(v.length, 2);
});

test('script chỉ đọc: không import mạng, không ghi tệp', () => {
  const src = readFileSync(SCRIPT, 'utf8');
  assert.doesNotMatch(src, /node:https?|node:net|fetch\(|writeFileSync|appendFileSync|unlinkSync/);
});
