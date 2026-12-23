// node --test scripts/ops/build-blog-article-redirects.test.mjs  (không gọi mạng). Chuyển hướng hai tên miền: apps/web/src/lib/blog-migrated-posts.spec.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildRules, parseStatus, renderHtaccess, renderNginx } from './build-blog-article-redirects.mjs';

const SCRIPT = fileURLToPath(new URL('./build-blog-article-redirects.mjs', import.meta.url));

test('tệp trong ops/blog-wp trùng byte với bản sinh lại', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('bài gộp vào bài Cẩm nang khác slug vẫn sinh đúng đích', () => {
  const rules = buildRules({ '/2021/06/22/bai-cu': 'bai-moi' });
  assert.ok(renderHtaccess(rules).includes('RewriteRule ^(?:2021/06/22/)?bai-cu(?:/.*)?$ https://tubutree.com/cam-nang/bai-moi [NC,R=301,L,E=BLOGARTICLE:1]\n'));
  assert.ok(renderNginx(rules).includes('return 301 https://tubutree.com/cam-nang/bai-moi$is_args$args;'));
});

test('từ chối khoá hoặc đích có thể chèn cú pháp vào cấu hình máy chủ', () => {
  for (const table of [{ '/2021/06/22/.*': 'a' }, { '/bai-cu': 'a' }, { '/2021/06/22/a b': 'a' }, { '/2021/06/22/a': 'x;}' }, { '/2021/06/22/a': 'x y' }, { '/2021/06/22/a': '' }]) assert.throws(() => buildRules(table), /không hợp lệ/);
});

test('bản thử 302 in được cho cả nginx lẫn htaccess, không ghi tệp', () => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  const nginx = run('--status', '302', '--format', 'nginx');
  assert.equal(nginx.status, 0, nginx.stderr);
  assert.match(nginx.stdout, /^# BEGIN TUBU CAM NANG$[\s\S]*^location ~\* [\s\S]*return 302 [\s\S]*^# END TUBU CAM NANG$/m);
  assert.doesNotMatch(nginx.stdout, /return 301|RewriteRule/);
  assert.match(run('--status', '302').stdout, /R=302/);
  assert.equal(run('--status', '302', '--format', 'iis').status, 2);
  assert.equal(run('--check').status, 0);
});

test('--status chỉ nhận 301, 302', () => {
  assert.equal(parseStatus([]), 301);
  assert.equal(parseStatus(['--status', '302']), 302);
  assert.throws(() => parseStatus(['--status', '200']));
});
