import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { FULL_MARK_STEP, SUMMARY_JOB, currentPr, findFailures, e2eJobName, findProvenRun, findShardFailures, makePlan, unitJobName } from './ke-hoach-kiem-thu.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
const SCRIPT = path.join(root, 'scripts/ci/ke-hoach-kiem-thu.mjs');
const workflow = (name) => fs.readFileSync(path.join(root, '.github/workflows', name), 'utf8');

const WEB = 'apps/web/src/app/page.tsx';
const MINI = 'apps/miniapp/src/app.ts';
const pr = (over) => ({ event: 'pull_request', branch: 'fix/tubu-gio-hang', labels: [], draft: false, files: [WEB], ...over });
const e2eNames = (p) => p.e2e.map((x) => x.name);
const ALL_JOBS = { quick: true, unit: true, build: true, e2e: true, race: true, docker: true };

function assertFull(p, why) {
  assert.equal(p.mode, 'full', why);
  assert.deepEqual(p.jobs, ALL_JOBS);
  assert.equal(p.e2e.length, 16);
  assert.equal(p.unit.length, 3);
  assert.deepEqual(p.docker, ['api', 'web', 'zalo-bridge']);
  assert.ok(p.web && p.mini);
}

test('PR nháp của nhánh lẻ: chỉ kiểm nhanh, dù đổi tệp nào', () => {
  for (const files of [[WEB], ['apps/api/src/main.ts'], ['pnpm-lock.yaml'], null]) {
    const p = makePlan(pr({ draft: true, files }));
    assert.equal(p.mode, 'quick');
    assert.deepEqual(p.jobs, { quick: true, unit: false, build: false, e2e: false, race: false, docker: false });
  }
});

test('nhánh release không nhãn full chỉ kiểm nhanh, kể cả hết nháp', () => {
  for (const branch of ['release/tubu-29-12-w', 'Release/x', 'feat/tubu-release-26-12-a'])
    for (const draft of [true, false]) assert.equal(makePlan(pr({ branch, draft })).mode, 'quick', `${branch} ${draft}`);
  assertFull(makePlan(pr({ branch: 'release/x', draft: true, labels: ['full'] })));
});

test('nhãn full chạy đủ, kể cả còn nháp và chỉ đổi web', () => {
  assertFull(makePlan(pr({ labels: ['bug', 'full'], draft: true })));
  assertFull(makePlan(pr({ labels: ['Full'] })));
  assert.equal(makePlan(pr({ labels: ['bug'], draft: true })).mode, 'quick');
  assert.equal(makePlan(pr({ labels: ['full-width'], draft: true })).mode, 'quick');
});

test('hết nháp, chỉ web: bỏ e2e Mini, race và image zalo-bridge', () => {
  const p = makePlan(pr({ files: [WEB, 'apps/web/package.json'] }));
  assert.equal(p.mode, 'partial');
  assert.deepEqual(e2eNames(p), ['web 1/7', 'web 2/7', 'web 3/7', 'web 4/7', 'web 5/7', 'web 6/7', 'web 7/7', 'db 1/2', 'db 2/2', 'khu hoa']);
  assert.deepEqual(p.docker, ['api', 'web']);
  assert.deepEqual(p.jobs, { quick: true, unit: true, build: true, e2e: true, race: false, docker: true });
  assert.deepEqual([p.web, p.mini], [true, false]);
});

test('hết nháp, chỉ Mini: bỏ e2e web, race và docker', () => {
  const p = makePlan(pr({ files: [MINI] }));
  assert.equal(p.mode, 'partial');
  assert.deepEqual(e2eNames(p), ['mini 1/6', 'mini 2/6', 'mini 3/6', 'mini 4/6', 'mini 5/6', 'mini 6/6']);
  assert.deepEqual(p.docker, []);
  assert.deepEqual(p.jobs, { quick: true, unit: true, build: true, e2e: true, race: false, docker: false });
  assert.deepEqual([p.web, p.mini], [false, true]);
});

test('chỉ mảnh Mini chạy 2 luồng, web và db giữ 1', () => {
  for (const j of makePlan({ event: 'schedule' }).e2e) assert.equal(j.args.includes('--workers=2'), j.split === 'mini', j.name);
});

test('hết nháp, cả web và Mini: đủ e2e, không race', () => {
  const p = makePlan(pr({ files: [WEB, MINI] }));
  assert.equal(p.mode, 'partial');
  assert.equal(p.e2e.length, 16);
  assert.equal(p.jobs.race, false);
});

test('hết nháp, đụng API, packages, prisma hoặc đường dẫn lạ mà chưa gắn nhãn full: chỉ kiểm nhanh', () => {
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
    assert.equal(makePlan(pr({ files: [WEB, file] })).mode, 'quick', file);
});

test('PR không đọc được tệp đổi: chỉ kiểm nhanh; sự kiện khác PR: chạy đủ', () => {
  assert.equal(makePlan(pr({ files: null })).mode, 'quick');
  assert.equal(makePlan(pr({ files: [] })).mode, 'quick');
  for (const event of ['push', 'schedule', 'workflow_dispatch', 'su_kien_la']) assertFull(makePlan({ event }), event);
});

test('push main dùng lại lượt xanh đủ; lượt đêm và chạy tay thì không', () => {
  const provenRun = 'https://github.com/o/r/actions/runs/1';
  const p = makePlan({ event: 'push', provenRun });
  assert.equal(p.mode, 'reuse');
  assert.deepEqual(p.jobs, { quick: false, unit: false, build: false, e2e: false, race: false, docker: false });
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
    assert.equal(run().mode, 'quick', 'commit gốc không có cha thì không so được');

    write('apps/web/ảnh bìa.ts', '1');
    git('add', '.');
    git('commit', '-qm', 'web');
    assert.equal(run().mode, 'partial');

    fs.renameSync(path.join(dir, 'apps/api/a.ts'), path.join(dir, 'apps/web/a.ts'));
    git('add', '-A');
    git('commit', '-qm', 'dời');
    assert.equal(run().mode, 'quick', 'dời khỏi apps/api');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const shardJobs = (p, over = {}) => [
  ...p.unit.map((s) => ({ name: unitJobName(s.name), conclusion: 'success', ...over[s.name] })),
  ...p.e2e.map((s) => ({ name: e2eJobName(s.name), conclusion: 'success', ...over[s.name] })),
];

test('các mảnh Test phủ đủ 1..N của cùng một N, gói nhỏ chạy đúng một lần', () => {
  for (const p of [makePlan({ event: 'schedule' }), makePlan(pr()), makePlan(pr({ files: [MINI] }))]) {
    assert.deepEqual(p.unit.map((s) => s.name), p.unit.map((_, i) => `${i + 1}/${p.unit.length}`));
    assert.equal(p.unit.filter((s) => s.small).length, 1);
  }
  assert.deepEqual(makePlan(pr({ draft: true })).unit, []);
});

test('từng mảnh Test và e2e: thiếu, đỏ, bị huỷ, bị bỏ qua, chưa xong, trùng hoặc lạ đều là lỗi', () => {
  const p = makePlan({ event: 'schedule' });
  const other = { name: 'Race suite / race (1)', conclusion: 'failure' };
  assert.deepEqual(findShardFailures(p, [...shardJobs(p), other]), []);
  const all = [...p.unit.map((s) => [s.name, unitJobName(s.name)]), ...p.e2e.map((s) => [s.name, e2eJobName(s.name)])];
  for (const [name, job] of all) {
    assert.equal(findShardFailures(p, shardJobs(p).filter((j) => j.name !== job)).length, 1, `bỏ mảnh ${name}`);
    for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out', null])
      assert.equal(findShardFailures(p, shardJobs(p, { [name]: { conclusion } })).length, 1, `${name} ${conclusion}`);
  }
  assert.equal(findShardFailures(p, []).length, p.unit.length + p.e2e.length);
  assert.equal(findShardFailures(p, [...shardJobs(p), { name: e2eJobName('web 9/9'), conclusion: 'success' }]).length, 1);
  assert.equal(findShardFailures(p, [...shardJobs(p), shardJobs(p)[0]]).length, 1);
  assert.equal(findShardFailures(p, [...shardJobs(p), { name: unitJobName('5/5'), conclusion: 'success' }]).length, 1);
  assert.deepEqual(findShardFailures(makePlan(pr({ draft: true })), []), []);
});

test('lệnh tong-ket: xanh khi đủ mảnh; đỏ khi bỏ, đỏ, huỷ một mảnh, không đọc được API, bỏ qua sai hoặc thiếu kế hoạch', async () => {
  const p = makePlan(pr());
  let jobs = null;
  const server = http.createServer((req, res) => {
    const ok = req.url === '/repos/o/r/actions/runs/9/jobs?per_page=100' && jobs;
    res.writeHead(ok ? 200 : 500).end(JSON.stringify({ jobs }));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const run = (plan, needs, runJobs) => {
    jobs = runJobs;
    const env = {
      ...process.env,
      PLAN: plan ? JSON.stringify(plan) : '',
      NEEDS: JSON.stringify(needs),
      GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_RUN_ID: '9',
    };
    delete env.GITHUB_STEP_SUMMARY;
    return new Promise((done) => execFile('node', [SCRIPT, 'tong-ket'], { env }, (e, stdout) => done({ code: e ? e.code : 0, stdout })));
  };
  try {
    assert.equal((await run(p, needsFor(p), shardJobs(p))).code, 0);

    // Kết quả gộp của ma trận vẫn success: chỉ phép đối chiếu từng mảnh bắt được.
    const missing = await run(p, needsFor(p), shardJobs(p).slice(1));
    assert.equal(missing.code, 1);
    assert.match(missing.stdout, /Test \(1\/3\): có 0 job/);
    for (const conclusion of ['failure', 'cancelled']) {
      const res = await run(p, needsFor(p, { unit: { result: conclusion } }), shardJobs(p, { '2/3': { conclusion } }));
      assert.equal(res.code, 1);
      assert.ok(res.stdout.includes(`Test (2/3): ${conclusion}`));
    }
    assert.equal((await run(p, needsFor(p), null)).code, 1, 'API lỗi');
    assert.equal((await run(p, needsFor(p, { e2e: { result: 'skipped' } }), shardJobs(p))).code, 1);
    assert.equal((await run(null, needsFor(p, { plan: { result: 'failure' } }), shardJobs(p))).code, 1);

    const draft = makePlan(pr({ draft: true }));
    assert.equal((await run(draft, needsFor(draft), null)).code, 0, 'PR nháp không có mảnh nào để đọc');
  } finally {
    server.close();
  }
});

test('ci.yml khớp với script: tên job và bước, danh sách job, và là nơi duy nhất nhận PR, push', () => {
  const ci = workflow('ci.yml');
  assert.ok(ci.includes(`|| '${SUMMARY_JOB}' }}`));
  assert.ok(ci.includes(`- name: ${FULL_MARK_STEP}\n`));
  assert.ok(ci.includes(`needs: [plan, ${Object.keys(ALL_JOBS).join(', ')}]\n    if: always()`));
  for (const job of Object.keys(ALL_JOBS)) assert.match(ci, new RegExp(`\\n  ${job}:\\n(?:    .*\\n)*?    if: .*fromJSON\\(needs\\.plan\\.outputs\\.plan\\)\\.jobs\\.${job}(?: }})?\\n`));
  assert.ok(ci.includes(`    name: ${unitJobName('${{ matrix.name }}')}\n`));
  assert.ok(ci.includes('include: ${{ fromJSON(needs.plan.outputs.plan).unit }}\n'));
  assert.ok(ci.includes('run: pnpm test:ci:goi-lon -- --shard=${{ matrix.name }}\n'));
  assert.ok(ci.includes('if: matrix.small\n        run: pnpm test:ci:goi-nho\n'));
  // continue-on-error làm job báo success dù test đỏ, tổng kết không thấy được.
  assert.doesNotMatch(ci, /^\s*(- )?continue-on-error:/m);
  const block = (job) => ci.slice(ci.indexOf(`\n  ${job}:\n`)).match(/^\n {2}\S+:\n(?: {4}.*\n|\n)*/)[0];
  assert.match(block('summary'), /\n {6}actions: read\n/);
  assert.match(block('summary'), /tong-ket\n(?: {8,}.*\n)*? {10}GH_TOKEN: /);
  for (const job of ['race', 'docker']) assert.match(block(job), /\n {4}if: \$\{\{ !cancelled\(\) && needs\.plan\.result == 'success' && /);

  for (const name of ['e2e.yml', 'race.yml', 'docker-build.yml']) {
    const text = workflow(name);
    assert.doesNotMatch(text, /^ {2}(push|pull_request|schedule):/m, name);
    // Nhóm concurrency trong workflow được gọi sẽ huỷ chéo lượt của main.
    assert.doesNotMatch(text, /^concurrency:/m, name);
  }
});

test('hai lệnh test của CI bù nhau: gói nhỏ loại đúng các gói mà gói lớn chạy, và e2e', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const filters = (name) => [...scripts[name].matchAll(/--filter=(\S+)/g)].map((m) => m[1]).sort();
  const big = filters('test:ci:goi-lon');
  assert.ok(big.length > 0 && big.every((f) => f.startsWith('@tubutree/')));
  assert.deepEqual(filters('test:ci:goi-nho'), [...big, '@tubutree/e2e'].map((f) => `!${f}`).sort());
});

test('lượt đủ không mở quá 20 job cùng lúc', () => {
  const p = makePlan({ event: 'schedule' });
  const ci = workflow('ci.yml');
  // e2e, Test và kiểm nhanh mở ngay; build và race chờ kiểm nhanh (race chờ cả build thì thành chuỗi dài nhất lượt), docker chờ kiểm nhanh và build.
  assert.ok(p.e2e.length + p.unit.length + 1 <= 20);
  assert.match(ci, /\n {2}build:\n(?: {4}.*\n)*? {4}needs: \[plan, quick\]\n(?: {4}.*\n)*? {4}if: \$\{\{ !cancelled\(\) && needs\.plan\.result == 'success' && fromJSON\(needs\.plan\.outputs\.plan\)\.jobs\.build \}\}\n/);
  assert.match(ci, /\n {2}race:\n(?: {4}.*\n)*? {4}needs: \[plan, quick\]\n/);
  assert.match(ci, /\n {2}docker:\n(?: {4}.*\n)*? {4}needs: \[plan, quick, build\]\n/);
  assert.match(workflow('docker-build.yml'), /\n {6}max-parallel: 2\n/);
  const raceShards = JSON.parse(workflow('race.yml').match(/shard: (\[.*\])/)[1]);
  assert.equal(raceShards.length, 3);
});

test('tên job e2e khớp với ci.yml và e2e.yml', () => {
  assert.ok(workflow('ci.yml').includes('  e2e:\n    name: Playwright E2E Tests\n'));
  assert.ok(workflow('e2e.yml').includes('    name: test (${{ matrix.name }})\n'));
  assert.equal(e2eJobName('web 1/7'), 'Playwright E2E Tests / test (web 1/7)');
});

test('mỗi spec ghi DB nằm trong đúng một job db', () => {
  const config = fs.readFileSync(path.join(root, 'apps/e2e/playwright.config.ts'), 'utf8');
  const names = config.match(/const DB_SPECS = \[(.*)\];/)[1].split(', ');
  const jobs = makePlan({ event: 'schedule' }).e2e.filter((j) => j.split === 'db');
  const patterns = names.map((n) => new RegExp(config.match(new RegExp(`const ${n} = /(.*)/;`))[1]));
  const files = fs.readdirSync(path.join(root, 'apps/e2e/tests')).filter((f) => patterns.some((re) => re.test(f)));
  assert.equal(files.length, names.length);
  for (const f of files) {
    const hits = jobs.filter((j) => j.args.split(' ').some((a) => new RegExp(a).test(`/x/apps/e2e/tests/${f}`)));
    assert.equal(hits.length, 1, f);
  }
});

test('biểu thức "sự kiện không đổi mức kiểm" giống hệt nhau ở cả bốn chỗ trong ci.yml', () => {
  const found = workflow('ci.yml').match(/\(github\.event\.action == 'labeled'.*?'full'\)\)\)/g);
  assert.equal(found?.length, 4);
  assert.equal(new Set(found).size, 1);
});
