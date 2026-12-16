// Test cổng ca bỏ qua của pw-web (pw-skip-gate.mjs) trên báo cáo JSON mẫu, không chạy Playwright.
//   node --test scripts/release/pw-skip-gate.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { classify, collectTests, tally, verdict } from './pw-skip-gate.mjs';

const CLI = fileURLToPath(new URL('./pw-skip-gate.mjs', import.meta.url));
const RULES = JSON.parse(readFileSync(fileURLToPath(new URL('../../apps/e2e/skip-rules.json', import.meta.url)), 'utf8'));
const FIXTURE_REASON = 'Next không đọc API giả cam-nang-fixture-api.mjs (xem đầu file spec)';
const VIEWPORT_REASON = 'Khổ do spec tự đặt: một project là đủ';

const t = (file, status, reason = '', project = 'Web Customer') => ({ file, title: `ca ${Math.random()}`, project, status, reason });
const report = (tests) => ({
  suites: tests.map((x) => ({
    specs: [{ file: x.file, title: x.title, tests: [{ projectName: x.project, status: x.status, annotations: x.reason ? [{ type: 'skip', description: x.reason }] : [], results: [{ annotations: [] }] }] }],
  })),
});

const main = [t('a.web.spec.ts', 'expected'), t('a.web.spec.ts', 'skipped', VIEWPORT_REASON), t('cam-nang.web.spec.ts', 'skipped', FIXTURE_REASON)];
const baseline = { total: 2, byGroup: { a: 1, b: 1, c: 0 }, bySpec: { 'a.web.spec.ts': 1, 'cam-nang.web.spec.ts': 1 } };
const envOk = [t('cam-nang.web.spec.ts', 'expected')];

test('collectTests đọc lý do bỏ qua từ annotation của báo cáo', () => {
  const rows = collectTests(report(main));
  assert.equal(rows.length, 3);
  assert.equal(rows[2].reason, FIXTURE_REASON);
  assert.equal(rows[0].status, 'expected');
});

test('classify: lý do thiếu môi trường là nhóm b, khổ màn là a, lạ là c', () => {
  assert.equal(classify(FIXTURE_REASON, RULES).group, 'b');
  assert.equal(classify('Cần E2E_ZONES_ON=1 (web-gate.sh)', RULES).group, 'b');
  assert.equal(classify('Bản build web không bật Cloudinary (thiếu NEXT_PUBLIC_CLOUDINARY_*)', RULES).group, 'b');
  assert.equal(classify(VIEWPORT_REASON, RULES).group, 'a');
  assert.equal(classify('đặt AUDIT375_OUT=<thư mục> để chạy rà 375px', RULES).group, 'a');
  assert.equal(classify('lý do chưa ai phân loại', RULES).group, 'c');
});

test('đạt: nhóm b có lượt riêng chạy được, số bỏ qua không vượt mốc', () => {
  const v = verdict({ main, envRuns: [envOk], baseline, rules: RULES });
  assert.deepEqual(v.problems, []);
  assert.equal(v.ok, true);
});

test('ĐỎ: ca nhóm b bỏ qua ở lượt chính mà không lượt riêng nào chạy spec đó', () => {
  const v = verdict({ main, envRuns: [], baseline, rules: RULES });
  assert.equal(v.ok, false);
  assert.match(v.problems.join('\n'), /nhóm b chưa có lượt chạy riêng: cam-nang\.web\.spec\.ts/);
});

test('ĐỎ: ca nhóm b vẫn bỏ qua ngay trong lượt riêng (API giả không được Next đọc)', () => {
  const v = verdict({ main, envRuns: [[t('cam-nang.web.spec.ts', 'expected'), t('cam-nang.web.spec.ts', 'skipped', FIXTURE_REASON)]], baseline, rules: RULES });
  assert.equal(v.ok, false);
  assert.match(v.problems.join('\n'), /nhóm b vẫn bỏ qua trong lượt riêng: cam-nang\.web\.spec\.ts/);
});

test('ĐỎ: ca lỗi trong lượt riêng', () => {
  const v = verdict({ main, envRuns: [[...envOk, t('cam-nang.web.spec.ts', 'unexpected')]], baseline, rules: RULES });
  assert.equal(v.ok, false);
  assert.match(v.problems.join('\n'), /1 ca lỗi trong lượt riêng nhóm b/);
});

test('ĐỎ: tổng bỏ qua, bỏ qua của một spec hay nhóm c tăng so với mốc', () => {
  const more = [...main, t('a.web.spec.ts', 'skipped', VIEWPORT_REASON), t('moi.web.spec.ts', 'skipped', 'lý do chưa ai phân loại')];
  const v = verdict({ main: more, envRuns: [envOk], baseline, rules: RULES });
  const text = v.problems.join('\n');
  assert.equal(v.ok, false);
  assert.match(text, /tổng ca bỏ qua 4 > mốc 2/);
  assert.match(text, /a\.web\.spec\.ts: bỏ qua 2 ca > mốc 1/);
  assert.match(text, /moi\.web\.spec\.ts: bỏ qua 1 ca > mốc 0/);
  assert.match(text, /nhóm c\) 1 > mốc 0/);
});

test('ĐỎ: lượt chính không chạy ca nào (báo cáo rỗng không được xanh giả)', () => {
  const v = verdict({ main: [], envRuns: [envOk], baseline, rules: RULES });
  assert.equal(v.ok, false);
  assert.match(v.problems.join('\n'), /không có ca nào chạy/);
});

test('tally đếm theo spec và nhóm', () => {
  const x = tally(main, RULES);
  assert.deepEqual(x.byGroup, { a: 1, b: 1, c: 0 });
  assert.equal(x.ran, 1);
});

test('CLI: một ca cố tình thiếu môi trường làm lệnh thoát 1; có lượt riêng chạy được thì thoát 0; record rồi check ra 0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pw-skip-'));
  const write = (name, obj) => {
    const f = join(dir, name);
    writeFileSync(f, JSON.stringify(obj));
    return f;
  };
  const rules = join(fileURLToPath(new URL('../../apps/e2e', import.meta.url)), 'skip-rules.json');
  const mainF = write('main.json', report(main));
  const baseF = write('base.json', baseline);
  const envF = write('env.json', report(envOk));
  const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8' });
  const red = run('check', mainF, rules, baseF);
  assert.equal(red.status, 1, red.stdout);
  assert.match(red.stdout, /KHÔNG ĐẠT/);
  const green = run('check', mainF, rules, baseF, envF);
  assert.equal(green.status, 0, green.stdout);
  const recF = join(dir, 'rec.json');
  assert.equal(run('record', mainF, rules, recF).status, 0);
  assert.equal(run('check', mainF, rules, recF, envF).status, 0);
  assert.equal(run('lệnh-lạ').status, 2);
});
