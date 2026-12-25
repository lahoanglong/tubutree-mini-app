import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FULL_MARK_STEP, SUMMARY_JOB, currentPr, findFailures, findProvenRun, makePlan } from './ke-hoach-kiem-thu.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
const SCRIPT = path.join(root, 'scripts/ci/ke-hoach-kiem-thu.mjs');
const workflow = (name) => fs.readFileSync(path.join(root, '.github/workflows', name), 'utf8');

const WEB = 'apps/web/src/app/page.tsx';
const MINI = 'apps/miniapp/src/app.ts';
const pr = (over) => ({ event: 'pull_request', branch: 'fix/tubu-gio-hang', labels: [], draft: false, files: [WEB], ...over });
const e2eNames = (p) => p.e2e.map((x) => x.name);
const ALL_JOBS = { quick: true, verify: true, e2e: true, race: true, docker: true };

function assertFull(p, why) {
  assert.equal(p.mode, 'full', why);
  assert.deepEqual(p.jobs, ALL_JOBS);
  assert.equal(p.e2e.length, 14);
  assert.deepEqual(p.docker, ['api', 'web', 'zalo-bridge']);
  assert.ok(p.web && p.mini);
}

test('PR nháp của nhánh lẻ: chỉ kiểm nhanh, dù đổi tệp nào', () => {
  for (const files of [[WEB], ['apps/api/src/main.ts'], ['pnpm-lock.yaml'], null]) {
    const p = makePlan(pr({ draft: true, files }));
    assert.equal(p.mode, 'quick');
    assert.deepEqual(p.jobs, { quick: true, verify: false, e2e: false, race: false, docker: false });
  }
});

test('nhánh release và nhãn full chạy đủ, kể cả còn nháp và chỉ đổi web', () => {
  assertFull(makePlan(pr({ branch: 'feat/tubu-release-26-12-a', draft: true })));
  assertFull(makePlan(pr({ branch: 'Release/x', draft: true })));
  assertFull(makePlan(pr({ labels: ['bug', 'full'], draft: true })));
  assertFull(makePlan(pr({ labels: ['Full'] })));
  assert.equal(makePlan(pr({ labels: ['bug'], draft: true })).mode, 'quick');
  assert.equal(makePlan(pr({ labels: ['full-width'], draft: true })).mode, 'quick');
});

test('hết nháp, chỉ web: bỏ e2e Mini, race và image zalo-bridge', () => {
  const p = makePlan(pr({ files: [WEB, 'apps/web/package.json'] }));
  assert.equal(p.mode, 'partial');
  assert.deepEqual(e2eNames(p), ['web 1/6', 'web 2/6', 'web 3/6', 'web 4/6', 'web 5/6', 'web 6/6', 'db', 'khu hoa']);
  assert.deepEqual(p.docker, ['api', 'web']);
  assert.deepEqual(p.jobs, { quick: true, verify: true, e2e: true, race: false, docker: true });
  assert.deepEqual([p.web, p.mini], [true, false]);
});

test('hết nháp, chỉ Mini: bỏ e2e web, race và docker', () => {
  const p = makePlan(pr({ files: [MINI] }));
  assert.equal(p.mode, 'partial');
  assert.deepEqual(e2eNames(p), ['mini 1/6', 'mini 2/6', 'mini 3/6', 'mini 4/6', 'mini 5/6', 'mini 6/6']);
  assert.deepEqual(p.docker, []);
  assert.deepEqual(p.jobs, { quick: true, verify: true, e2e: true, race: false, docker: false });
  assert.deepEqual([p.web, p.mini], [false, true]);
});

test('hết nháp, cả web và Mini: đủ e2e, không race', () => {
  const p = makePlan(pr({ files: [WEB, MINI] }));
  assert.equal(p.mode, 'partial');
  assert.equal(p.e2e.length, 14);
  assert.equal(p.jobs.race, false);
});

test('hết nháp, đụng API, packages, prisma hoặc đường dẫn lạ: chạy đủ', () => {
  for (const file of [
    'apps/api/src/main.ts',
    'apps/api/prisma/schema.prisma',
    'packages/app-core/src/shop-copy.ts',
    'apps/e2e/tests/cart.web.spec.ts',
    'apps/zalo-bridge/src/server.ts',
    'pnpm-lock.yaml',
    '.github/workflows/ci.yml',
    'docs/launch/x.md',
    'apps/web-moi/x.ts',
    'apps/webhook.ts',
    'tệp lạ.txt',
  ])
    assertFull(makePlan(pr({ files: [WEB, file] })), file);
});

test('không đọc được tệp đổi, danh sách rỗng, sự kiện khác: chạy đủ', () => {
  assertFull(makePlan(pr({ files: null })));
  assertFull(makePlan(pr({ files: [] })));
  for (const event of ['push', 'schedule', 'workflow_dispatch', 'su_kien_la']) assertFull(makePlan({ event }), event);
});

test('push main dùng lại lượt xanh đủ; lượt đêm và chạy tay thì không', () => {
  const provenRun = 'https://github.com/o/r/actions/runs/1';
  const p = makePlan({ event: 'push', provenRun });
  assert.equal(p.mode, 'reuse');
  assert.deepEqual(p.jobs, { quick: false, verify: false, e2e: false, race: false, docker: false });
  for (const event of ['schedule', 'workflow_dispatch']) assertFull(makePlan({ event, provenRun }));
});

const needsFor = (p, over = {}) => ({
  plan: { result: 'success' },
  ...Object.fromEntries(Object.entries(p.jobs).map(([job, on]) => [job, { result: on ? 'success' : 'skipped' }])),
  ...over,
});

test('tổng kết xanh khi mọi job khớp kế hoạch, ở cả bốn mức', () => {
  for (const p of [makePlan(pr({ draft: true })), makePlan(pr()), makePlan({ event: 'schedule' }), makePlan({ event: 'push', provenRun: 'x' })])
    assert.deepEqual(findFailures(p, needsFor(p)), [], p.mode);
});

test('tổng kết đỏ khi job cần thiết đỏ, bị huỷ, bị bỏ qua hoặc vắng', () => {
  const p = makePlan({ event: 'schedule' });
  for (const job of Object.keys(p.jobs)) {
    for (const result of ['failure', 'cancelled', 'skipped']) assert.equal(findFailures(p, needsFor(p, { [job]: { result } })).length, 1, `${job} ${result}`);
    const needs = needsFor(p);
    delete needs[job];
    assert.equal(findFailures(p, needs).length, 1, `${job} vắng`);
  }
});

test('tổng kết đỏ khi job chọn mức hỏng, thiếu kế hoạch, hoặc có job ngoài kế hoạch', () => {
  const p = makePlan(pr({ draft: true }));
  for (const result of ['failure', 'cancelled', 'skipped']) assert.equal(findFailures(p, needsFor(p, { plan: { result } })).length, 1);
  assert.equal(findFailures(null, needsFor(p)).length, 1);
  assert.equal(findFailures(p, needsFor(p, { moi: { result: 'success' } })).length, 1);
  assert.equal(findFailures(p, needsFor(p, { e2e: { result: 'failure' } })).length, 1);
});

test('findProvenRun chỉ nhận lượt có dấu xanh đủ, đúng SHA, đúng repo', async () => {
  const run = { id: 7, head_sha: 'abc', head_repository: { full_name: 'o/r' }, html_url: 'url7' };
  const job = { name: SUMMARY_JOB, conclusion: 'success', steps: [{ name: FULL_MARK_STEP, conclusion: 'success' }] };
  const find = (r, j) => findProvenRun(async (url) => (url.includes('/jobs') ? { jobs: [j] } : { workflow_runs: [r] }), 'o/r', 'abc');

  assert.equal(await find(run, job), 'url7');
  assert.equal(await find({ ...run, head_sha: 'khac' }, job), null);
  assert.equal(await find({ ...run, head_repository: { full_name: 'fork/r' } }, job), null);
  assert.equal(await find({ ...run, head_repository: null }, job), null);
  assert.equal(await find(run, { ...job, conclusion: 'failure' }), null);
  assert.equal(await find(run, { ...job, name: 'verify' }), null);
  assert.equal(await find(run, { ...job, steps: [{ name: FULL_MARK_STEP, conclusion: 'skipped' }] }), null);
  assert.equal(await find(run, { ...job, steps: [] }), null);
});

test('currentPr lấy trạng thái nháp và nhãn hiện tại, API hỏng thì giữ payload', async () => {
  const payload = { number: 5, draft: true, labels: [], head: { ref: 'fix/x' } };
  const now = await currentPr(async (url) => (assert.equal(url, '/repos/o/r/pulls/5'), { draft: false, labels: [{ name: 'full' }] }), 'o/r', payload);
  assert.deepEqual(now, { number: 5, draft: false, labels: [{ name: 'full' }], head: { ref: 'fix/x' } });
  assert.deepEqual(await currentPr(async () => { throw new Error('HTTP 500'); }, 'o/r', payload), payload);
});

test('lệnh ke-hoach đọc commit gộp thật: tệp dời từ API sang web vẫn tính là đụng API, tên tiếng Việt không vỡ', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ke-hoach-'));
  try {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    const write = (file, text) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), text);
    };
    const run = () => {
      const event = path.join(dir, '.git', 'event.json');
      const output = path.join(dir, '.git', 'output');
      fs.writeFileSync(event, JSON.stringify({ pull_request: { draft: false, labels: [], head: { ref: 'fix/x' } } }));
      fs.writeFileSync(output, '');
      const env = { ...process.env, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output, GITHUB_API_URL: 'http://127.0.0.1:1' };
      delete env.GITHUB_STEP_SUMMARY;
      const res = spawnSync('node', [SCRIPT, 'ke-hoach'], { cwd: dir, env, encoding: 'utf8' });
      assert.equal(res.status, 0, res.stderr);
      return JSON.parse(fs.readFileSync(output, 'utf8').replace(/^plan=/, ''));
    };
    git('init', '-q', '-b', 'main');
    write('apps/api/a.ts', 'nội dung đủ dài để git coi là dời tệp\n'.repeat(20));
    git('add', '.');
    git('commit', '-qm', 'gốc');
    assertFull(run(), 'commit gốc không có cha thì không so được');

    write('apps/web/ảnh bìa.ts', '1');
    git('add', '.');
    git('commit', '-qm', 'web');
    assert.equal(run().mode, 'partial');

    fs.renameSync(path.join(dir, 'apps/api/a.ts'), path.join(dir, 'apps/web/a.ts'));
    git('add', '-A');
    git('commit', '-qm', 'dời');
    assertFull(run(), 'dời khỏi apps/api');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lệnh tong-ket thoát 1 khi bỏ qua sai hoặc thiếu kế hoạch, thoát 0 khi khớp', () => {
  const p = makePlan(pr());
  const run = (PLAN, needs) => {
    const env = { ...process.env, PLAN, NEEDS: JSON.stringify(needs) };
    delete env.GITHUB_STEP_SUMMARY;
    return spawnSync('node', [SCRIPT, 'tong-ket'], { env, encoding: 'utf8' }).status;
  };
  assert.equal(run(JSON.stringify(p), needsFor(p)), 0);
  assert.equal(run(JSON.stringify(p), needsFor(p, { e2e: { result: 'skipped' } })), 1);
  assert.equal(run('', needsFor(p, { plan: { result: 'failure' } })), 1);
});

test('ci.yml khớp với script: tên job và bước, danh sách job, và là nơi duy nhất nhận PR, push', () => {
  const ci = workflow('ci.yml');
  assert.ok(ci.includes(`|| '${SUMMARY_JOB}' }}`));
  assert.ok(ci.includes(`- name: ${FULL_MARK_STEP}\n`));
  assert.ok(ci.includes(`needs: [plan, ${Object.keys(ALL_JOBS).join(', ')}]\n    if: always()`));
  for (const job of Object.keys(ALL_JOBS)) assert.match(ci, new RegExp(`\\n  ${job}:\\n(?:    .*\\n)*?    if: fromJSON\\(needs\\.plan\\.outputs\\.plan\\)\\.jobs\\.${job}\\n`));

  for (const name of ['e2e.yml', 'race.yml', 'docker-build.yml']) {
    const text = workflow(name);
    assert.doesNotMatch(text, /^ {2}(push|pull_request|schedule):/m, name);
    // Nhóm concurrency trong workflow được gọi sẽ huỷ chéo lượt của main.
    assert.doesNotMatch(text, /^concurrency:/m, name);
  }
});

test('biểu thức "sự kiện không đổi mức kiểm" giống hệt nhau ở cả bốn chỗ trong ci.yml', () => {
  const found = workflow('ci.yml').match(/\(github\.event\.action == 'labeled'.*?'full'\)\)\)/g);
  assert.equal(found?.length, 4);
  assert.equal(new Set(found).size, 1);
});
