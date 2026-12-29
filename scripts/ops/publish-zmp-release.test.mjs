// Test publish-zmp-release.sh (không gọi mạng ra ngoài, không cần zmp CLI thật).
//   node --test scripts/ops/publish-zmp-release.test.mjs
// Nạp script bằng `source` với PUBLISH_ZMP_LIB_ONLY=1 rồi gọi deploy_staged trên một apps/miniapp giả; zmp giả ghi lại thư mục chạy, tham số,
// app-config.json nó thấy và việc có nhận được ZMP_TOKEN hay không (chỉ ghi khớp/không khớp, không ghi giá trị).
// Kiểm token (zmp_session_check) gọi một máy chủ HTTP giả trên 127.0.0.1 thay cho zmp-api của Zalo (ZMP_API_DOMAIN).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./publish-zmp-release.sh', import.meta.url));
const FILE_TOKEN = 'tok-from-file-9f3c1a';
const ENV_TOKEN = 'tok-from-env-77b2e0';
const SOURCE_CONFIG = JSON.stringify({ app: { title: 'Tubu Tree', appId: '1' }, listSyncCSS: [], listCSS: [], listSyncJS: [], listJS: [] }, null, 2);
const BUILT_CONFIG = JSON.stringify({ app: { title: 'Tubu Tree', appId: '1' }, listCSS: ['assets/index.css'], listSyncJS: ['assets/index.module.js'], listAsyncJS: [] });
const ENV_FILE = `APP_ID=1\nZMP_TOKEN="${FILE_TOKEN}"\n`;

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

/** apps/miniapp giả: app-config.json nguồn (listSyncJS rỗng), www/ đã build, .env có token; cùng một zmp giả ghi nhật ký vào `log/`. */
function fixture({ built = BUILT_CONFIG, envFile = ENV_FILE } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'zmp-release-test-'));
  const mini = join(root, 'apps/miniapp');
  mkdirSync(join(mini, 'www/assets'), { recursive: true });
  writeFileSync(join(mini, 'app-config.json'), SOURCE_CONFIG);
  writeFileSync(join(mini, 'package.json'), '{"name":"miniapp"}');
  writeFileSync(join(mini, 'zmp-cli.json'), '{"name":"tubutree"}');
  writeFileSync(join(mini, '.env'), envFile);
  writeFileSync(join(mini, 'www/index.html'), '<!doctype html>');
  writeFileSync(join(mini, 'www/assets/index.module.js'), 'console.log(1)');
  writeFileSync(join(mini, 'www/app-config.json'), built);
  const log = join(root, 'log');
  mkdirSync(log);
  const fake = join(root, 'fake-zmp');
  // zmp thật tạo .env rỗng ở thư mục chạy nếu chưa có: giả lập để chứng minh nó rơi vào thư mục tạm, không vào apps/miniapp.
  writeFileSync(
    fake,
    `#!/usr/bin/env bash
pwd -P > "$ZMP_TEST_LOG/cwd"
printf '%s\\n' "$@" > "$ZMP_TEST_LOG/args"
cp app-config.json "$ZMP_TEST_LOG/app-config.json"
ls www > "$ZMP_TEST_LOG/www"
[ -f package.json ] && [ -f zmp-cli.json ] && echo yes > "$ZMP_TEST_LOG/project-files"
if [ "\${ZMP_TOKEN:-}" = "$ZMP_TEST_EXPECT" ]; then echo match > "$ZMP_TEST_LOG/token"; else echo nomatch > "$ZMP_TEST_LOG/token"; fi
echo "\${APP_ID:-}" > "$ZMP_TEST_LOG/app-id"
[ -e .env ] || : > .env
exit "\${ZMP_TEST_EXIT:-0}"
`,
  );
  chmodSync(fake, 0o755);
  return { root, mini, log, fake };
}

function runDeploy(fx, { env = {}, expectToken = FILE_TOKEN } = {}) {
  // `source` không kèm tham số sẽ chuyển $@ của shell cho script (script coi là tham số lạ): giữ đường dẫn vào biến rồi xoá $@ trước khi nạp.
  const cmd = `set -u; s="$1" m="$2" z="$3"; set --; PUBLISH_ZMP_LIB_ONLY=1 source "$s"; ZMP_ENV_FILE="$m/.env"; ZMP_CMD=("$z"); deploy_staged "$m" "W45 thử"; echo "STAGE=$STAGE"`;
  const baseEnv = { ...process.env };
  delete baseEnv.ZMP_TOKEN;
  delete baseEnv.APP_ID;
  return spawnSync('bash', ['-c', cmd, 'test', SCRIPT, fx.mini, fx.fake], {
    encoding: 'utf8',
    env: { ...baseEnv, TMPDIR: fx.root, ZMP_TEST_LOG: fx.log, ZMP_TEST_EXPECT: expectToken, ...env },
  });
}

const read = (fx, name) => readFileSync(join(fx.log, name), 'utf8').trim();
const stagesLeft = (fx) => spawnSync('bash', ['-c', `ls -d "$1"/zmp-stage.* 2>/dev/null | wc -l`, 'x', fx.root], { encoding: 'utf8' }).stdout.trim();

test('deploy chạy ở thư mục tạm có app-config.json của www (listSyncJS đủ), apps/miniapp giữ nguyên, thư mục tạm bị xoá', (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.root, { recursive: true, force: true }));
  const before = sha(join(fx.mini, 'app-config.json'));
  const r = runDeploy(fx);
  assert.equal(r.status, 0, r.stderr);
  const stage = /STAGE=(.+)/.exec(r.stdout)?.[1] ?? '';
  assert.match(stage, /zmp-stage\./);
  assert.equal(read(fx, 'cwd'), join(realpathSync(fx.root), stage.split('/').pop()), 'zmp chạy trong thư mục tạm, không ở apps/miniapp');
  assert.deepEqual(read(fx, 'args').split('\n'), ['deploy', '-t', '-e', '-p', '-m', 'W45 thử']);
  assert.deepEqual(JSON.parse(read(fx, 'app-config.json')).listSyncJS, ['assets/index.module.js']);
  assert.deepEqual(read(fx, 'www').split('\n').sort(), ['app-config.json', 'assets', 'index.html']);
  assert.equal(read(fx, 'project-files'), 'yes');
  assert.equal(sha(join(fx.mini, 'app-config.json')), before, 'apps/miniapp/app-config.json không đổi');
  assert.equal(readFileSync(join(fx.mini, '.env'), 'utf8'), ENV_FILE, 'apps/miniapp/.env không đổi');
  assert.equal(existsSync(stage), false, 'thư mục tạm đã xoá khi thoát');
  assert.equal(stagesLeft(fx), '0');
});

test('ZMP_TOKEN đọc từ apps/miniapp/.env (bỏ nháy) và APP_ID đi kèm; không bao giờ in token', (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.root, { recursive: true, force: true }));
  const r = runDeploy(fx);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(fx, 'token'), 'match');
  assert.equal(read(fx, 'app-id'), '1');
  assert.equal(`${r.stdout}${r.stderr}`.includes(FILE_TOKEN), false);
});

test('.env có tiền tố export, khoảng trắng quanh dấu =, chú thích cuối dòng và dòng sau thắng: vẫn ra đúng token', (t) => {
  const envFile = `# zmp login\nexport ZMP_TOKEN=old-token\nexport APP_ID = 1 # app Tubu\nexport ZMP_TOKEN = ${FILE_TOKEN}   # ghi bởi zmp login\r\n`;
  const fx = fixture({ envFile });
  t.after(() => rmSync(fx.root, { recursive: true, force: true }));
  const r = runDeploy(fx);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(fx, 'token'), 'match');
  assert.equal(read(fx, 'app-id'), '1');
  assert.equal(`${r.stdout}${r.stderr}`.includes(FILE_TOKEN), false);
});

test("token trong nháy đơn: bỏ nháy và chú thích sau nháy", (t) => {
  const fx = fixture({ envFile: `APP_ID='1'\nZMP_TOKEN='${FILE_TOKEN}' # cmt\n` });
  t.after(() => rmSync(fx.root, { recursive: true, force: true }));
  const r = runDeploy(fx);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(fx, 'token'), 'match');
  assert.equal(read(fx, 'app-id'), '1');
});

test('ZMP_TOKEN trong môi trường thắng .env; không in token nào', (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.root, { recursive: true, force: true }));
  const r = runDeploy(fx, { env: { ZMP_TOKEN: ENV_TOKEN }, expectToken: ENV_TOKEN });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(fx, 'token'), 'match');
  assert.equal(`${r.stdout}${r.stderr}`.includes(ENV_TOKEN), false);
  assert.equal(`${r.stdout}${r.stderr}`.includes(FILE_TOKEN), false);
});

test('www/app-config.json có listSyncJS rỗng (build hỏng): dừng trước zmp, không deploy, thư mục tạm vẫn bị xoá', (t) => {
  const fx = fixture({ built: SOURCE_CONFIG });
  t.after(() => rmSync(fx.root, { recursive: true, force: true }));
  const r = runDeploy(fx);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /listSyncJS/);
  assert.equal(existsSync(join(fx.log, 'args')), false, 'zmp không được gọi');
  assert.equal(stagesLeft(fx), '0');
});

test('chưa build (thiếu www/app-config.json): dừng với lời nhắc, không gọi zmp', (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.root, { recursive: true, force: true }));
  rmSync(join(fx.mini, 'www/app-config.json'));
  const r = runDeploy(fx);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /chưa build Mini App/);
  assert.equal(existsSync(join(fx.log, 'args')), false);
});

test('zmp deploy lỗi: script thoát 1 và báo mã lỗi, không in token, thư mục tạm bị xoá', (t) => {
  const fx = fixture();
  t.after(() => rmSync(fx.root, { recursive: true, force: true }));
  const r = runDeploy(fx, { env: { ZMP_TEST_EXIT: '7' } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /zmp deploy lỗi \(mã 7\)/);
  assert.equal(`${r.stdout}${r.stderr}`.includes(FILE_TOKEN), false);
  assert.equal(stagesLeft(fx), '0');
});

// ── PATH ưu tiên Node 22 (zmp-cli@4.0.7 nằm ở đó) ──

/** Nạp script ở chế độ thư viện với PATH tối thiểu (không có zmp), in PATH và nơi `zmp` được tìm thấy. */
function sourcedPath(env) {
  const cmd = 'set -u; s="$1"; set --; PUBLISH_ZMP_LIB_ONLY=1 source "$s"; printf "%s\\n" "$PATH"; command -v zmp || echo none';
  const r = spawnSync('bash', ['-c', cmd, 'test', SCRIPT], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', ...env } });
  assert.equal(r.status, 0, r.stderr);
  const [path, zmp] = r.stdout.trim().split('\n');
  return { path, zmp };
}

function fakeNodeHome() {
  const home = mkdtempSync(join(tmpdir(), 'zmp-home-'));
  const bin = join(home, '.local/node/node-v22.23.3-darwin-arm64/bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'zmp'), '#!/usr/bin/env bash\nexit 0\n');
  chmodSync(join(bin, 'zmp'), 0o755);
  return { home, bin };
}

test('shell không tương tác (PATH chỉ có /usr/bin:/bin): bin Node 22 ở ~/.local/node lên ĐẦU PATH, `zmp` tìm thấy ở đó', (t) => {
  const { home, bin } = fakeNodeHome();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const r = sourcedPath({ HOME: home });
  assert.equal(r.path.split(':')[0], bin);
  assert.equal(r.zmp, join(bin, 'zmp'));
});

test('NODE22_BIN ghi đè được; bin đã nằm sau Node 20 trong PATH vẫn được đưa lên đầu', (t) => {
  const { home, bin } = fakeNodeHome();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const r = sourcedPath({ HOME: '/nonexistent', NODE22_BIN: bin, PATH: `/usr/bin:/bin:${bin}` });
  assert.equal(r.path.split(':')[0], bin);
});

test('máy không có bin Node 22: PATH giữ nguyên, không thêm thư mục không tồn tại', () => {
  const r = sourcedPath({ HOME: '/nonexistent-home-zmp' });
  assert.equal(r.path, '/usr/bin:/bin');
  assert.equal(r.zmp, 'none');
});

// ── Kiểm token với máy chủ Zalo (giả) ──

/** Máy chủ giả: `/health` cho bước kiểm API, `/app/get-info` trả `reply(req)`; ghi lại header Authorization và appId nó nhận. */
async function fakeServer(reply) {
  const seen = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":"ok","db":"up","redis":"up"}');
      return;
    }
    seen.push({ path: url.pathname, appId: url.searchParams.get('appId'), auth: req.headers.authorization ?? null });
    const { status = 200, body } = reply(req);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}/`;
  return { base, seen, close: () => new Promise((ok) => server.close(ok)) };
}

/** spawn bất đồng bộ (máy chủ giả chạy cùng tiến trình nên không dùng spawnSync, sẽ chặn vòng lặp sự kiện). */
function run(args, env) {
  return new Promise((resolve) => {
    const child = spawn('bash', args, { env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

const cleanEnv = (extra) => {
  const env = { ...process.env, CURL_TIMEOUT: '5', ...extra };
  for (const k of ['ZMP_TOKEN', 'APP_ID']) if (!(k in extra)) delete env[k];
  return env;
};

/** Gọi zmp_session_check trên apps/miniapp giả; in mã trả và ZMP_REASON. */
async function sessionCheck(fx, domain, env = {}) {
  const cmd = 'set -u; s="$1" m="$2"; set --; PUBLISH_ZMP_LIB_ONLY=1 source "$s"; ZMP_ENV_FILE="$m/.env"; zmp_session_check; echo "RC=$?"; echo "REASON=$ZMP_REASON"';
  return run(['-c', cmd, 'test', SCRIPT, fx.mini], cleanEnv({ ZMP_API_DOMAIN: domain, ...env }));
}

test('token còn sống: gửi đúng Bearer token (đọc từ apps/miniapp/.env) và appId, trả 0, không in token', async (t) => {
  const fx = fixture();
  const srv = await fakeServer(() => ({ body: { err: 0, msg: 'Success', data: { appId: '1', name: 'Tubu Tree' } } }));
  t.after(async () => {
    await srv.close();
    rmSync(fx.root, { recursive: true, force: true });
  });
  const r = await sessionCheck(fx, srv.base);
  assert.match(r.stdout, /RC=0/, r.stderr);
  assert.deepEqual(srv.seen, [{ path: '/app/get-info', appId: '1', auth: `Bearer ${FILE_TOKEN}` }]);
  assert.equal(`${r.stdout}${r.stderr}`.includes(FILE_TOKEN), false);
});

test('token hết hạn (Zalo trả err -2001 "Permission denied"): trả 1, lý do nói rõ hết hạn', async (t) => {
  const fx = fixture();
  const srv = await fakeServer(() => ({ body: { err: -2001, msg: 'Permission denied' } }));
  t.after(async () => {
    await srv.close();
    rmSync(fx.root, { recursive: true, force: true });
  });
  const r = await sessionCheck(fx, srv.base, { ZMP_TOKEN: ENV_TOKEN, APP_ID: '1' });
  assert.match(r.stdout, /RC=1/);
  assert.match(r.stdout, /REASON=token zmp hết hạn hoặc bị thu hồi \(zmp-api: -2001 Permission denied\)/);
  assert.equal(srv.seen[0].auth, `Bearer ${ENV_TOKEN}`, 'ZMP_TOKEN trong môi trường thắng .env');
  assert.equal(`${r.stdout}${r.stderr}`.includes(ENV_TOKEN), false);
});

test('HTTP 401 cũng là token hết hạn; mã lỗi âm khác -2001 là "chưa biết", không bảo đăng nhập lại', async (t) => {
  const fx = fixture();
  let mode = 401;
  const srv = await fakeServer(() => (mode === 401 ? { status: 401, body: { error: 'unauthorized' } } : { body: { err: -1400, msg: 'App not found' } }));
  t.after(async () => {
    await srv.close();
    rmSync(fx.root, { recursive: true, force: true });
  });
  let r = await sessionCheck(fx, srv.base);
  assert.match(r.stdout, /RC=1/);
  assert.match(r.stdout, /HTTP 401/);
  mode = 200;
  r = await sessionCheck(fx, srv.base);
  assert.match(r.stdout, /RC=2/);
  assert.match(r.stdout, /-1400 App not found/);
});

test('không gọi được zmp-api hoặc thân lạ: trả 2 (không đổ cho token)', async (t) => {
  const fx = fixture();
  const srv = await fakeServer(() => ({ body: '<html>bad gateway</html>' }));
  t.after(async () => {
    await srv.close();
    rmSync(fx.root, { recursive: true, force: true });
  });
  let r = await sessionCheck(fx, srv.base);
  assert.match(r.stdout, /RC=2/);
  const dead = await fakeServer(() => ({ body: {} }));
  const deadBase = dead.base;
  await dead.close();
  r = await sessionCheck(fx, deadBase);
  assert.match(r.stdout, /RC=2/);
  assert.match(r.stdout, /không gọi được/);
});

test('thiếu token hoặc thiếu APP_ID: trả 1 mà không gọi mạng', async (t) => {
  const noToken = fixture({ envFile: 'APP_ID=1\n' });
  const noApp = fixture({ envFile: `ZMP_TOKEN=${FILE_TOKEN}\n` });
  const srv = await fakeServer(() => ({ body: { err: 0 } }));
  t.after(async () => {
    await srv.close();
    rmSync(noToken.root, { recursive: true, force: true });
    rmSync(noApp.root, { recursive: true, force: true });
  });
  let r = await sessionCheck(noToken, srv.base);
  assert.match(r.stdout, /RC=1/);
  assert.match(r.stdout, /chưa đăng nhập zmp/);
  r = await sessionCheck(noApp, srv.base);
  assert.match(r.stdout, /RC=1/);
  assert.match(r.stdout, /thiếu APP_ID/);
  assert.equal(srv.seen.length, 0);
});

// ── Chạy cả script: token hết hạn phải dừng TRƯỚC khi build ──

test('--testing với token hết hạn: thoát 3 trước mọi bước build, in đúng lệnh `zmp login` (đường dẫn tuyệt đối, PATH Node 22), không in token', async (t) => {
  const { home, bin } = fakeNodeHome();
  const srv = await fakeServer(() => ({ body: { err: -2001, msg: 'Permission denied' } }));
  t.after(async () => {
    await srv.close();
    rmSync(home, { recursive: true, force: true });
  });
  const r = await run(
    [SCRIPT, '--testing', 'W70 thử'],
    cleanEnv({
      HOME: home,
      PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
      API_HEALTH_URL: `${srv.base}api/health`,
      ZMP_API_DOMAIN: srv.base,
      ZMP_TOKEN: ENV_TOKEN,
      APP_ID: '1',
    }),
  );
  assert.equal(r.status, 3, `${r.stdout}\n${r.stderr}`);
  assert.doesNotMatch(r.stdout, /\[1\/\d\]/, 'chưa chạy bước build nào');
  assert.match(r.stderr, /token zmp hết hạn hoặc bị thu hồi/);
  const miniDir = join(dirname(dirname(dirname(SCRIPT))), 'apps/miniapp');
  assert.ok(r.stderr.includes(`cd "${miniDir}" && PATH="${bin}:$PATH" zmp login`), r.stderr);
  assert.ok(r.stderr.includes('--testing "W70 thử"'), r.stderr);
  assert.equal(`${r.stdout}${r.stderr}`.includes(ENV_TOKEN), false);
});

test('lệnh chạy lại in ra thoát nháy kép, $, ` và \\ trong mô tả: chép dán vào bash ra đúng mô tả', () => {
  const desc = 'fix "giỏ" $5 `x` a\\b';
  const cmd = 'set -u; s="$1"; d="$2"; set --; PUBLISH_ZMP_LIB_ONLY=1 source "$s"; MESSAGE="$d"; ZMP_REASON=x; print_zmp_help "T" 2>&1';
  const r = spawnSync('bash', ['-c', cmd, 'test', SCRIPT, desc], { encoding: 'utf8' });
  const line = r.stdout.split('\n').find((l) => l.includes('--testing'));
  assert.ok(line, r.stdout);
  const quoted = line.slice(line.indexOf('--testing ') + '--testing '.length);
  const back = spawnSync('bash', ['-c', `printf '%s' ${quoted}`], { encoding: 'utf8' });
  assert.equal(back.stdout, desc);
});

test('--testing khi zmp-api không gọi được: thoát 1 trước build, không bảo đăng nhập lại', async (t) => {
  const { home } = fakeNodeHome();
  const health = await fakeServer(() => ({ body: {} }));
  const dead = await fakeServer(() => ({ body: {} }));
  const deadBase = dead.base;
  await dead.close();
  t.after(async () => {
    await health.close();
    rmSync(home, { recursive: true, force: true });
  });
  const r = await run(
    [SCRIPT, '--testing', 'W70 thử'],
    cleanEnv({
      HOME: home,
      PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
      API_HEALTH_URL: `${health.base}api/health`,
      ZMP_API_DOMAIN: deadBase,
      ZMP_TOKEN: ENV_TOKEN,
      APP_ID: '1',
    }),
  );
  assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`);
  assert.doesNotMatch(r.stdout, /\[1\/\d\]/);
  assert.match(r.stderr, /chưa kiểm được phiên zmp: không gọi được/);
  assert.doesNotMatch(r.stderr, /zmp login/);
});

test('bước build đặt cả API và web chính thức, để .env.production cũ trên máy không lọt tên miền cũ vào gói', async (t) => {
  const health = await fakeServer(() => ({ body: {} }));
  const dir = mkdtempSync(join(tmpdir(), 'zmp-build-env-'));
  t.after(async () => {
    await health.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const log = join(dir, 'build-env.txt');
  // pnpm giả: ba bước đầu qua, bước build ghi biến rồi thoát 9 để script dừng ở đó.
  writeFileSync(
    join(dir, 'pnpm'),
    `#!/bin/bash\n[ "$2 $3" = "@tubutree/miniapp build" ] || exit 0\nprintf '%s\\n%s\\n' "$VITE_API_BASE_URL" "$VITE_WEB_BASE_URL" > "${log}"\nexit 9\n`,
  );
  chmodSync(join(dir, 'pnpm'), 0o755);
  const r = await run([SCRIPT], cleanEnv({ NODE22_BIN: dir, API_HEALTH_URL: `${health.base}api/health`, VITE_WEB_BASE_URL: 'https://app.tubutree.com' }));
  assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`);
  assert.equal(readFileSync(log, 'utf8'), 'https://api.tubutree.com/api\nhttps://tubutree.com\n');
});

test('chế độ chỉ kiểm (không --testing) mà zmp-api không gọi được: báo chưa xác nhận, thoát 3 chứ không 1', async (t) => {
  const fx = fixture();
  const dead = await fakeServer(() => ({ body: {} }));
  const deadBase = dead.base;
  await dead.close();
  t.after(() => rmSync(fx.root, { recursive: true, force: true }));
  const cmd = 'set -u; s="$1" m="$2" z="$3"; set --; PUBLISH_ZMP_LIB_ONLY=1 source "$s"; ZMP_ENV_FILE="$m/.env"; zmp_status() { ZMP_CMD=("$z"); return 0; }; require_zmp_session "Bản build đã kiểm xong nhưng"; echo after';
  const r = await run(['-c', cmd, 'test', SCRIPT, fx.mini, fx.fake], cleanEnv({ ZMP_API_DOMAIN: deadBase }));
  assert.equal(r.status, 3, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /CHƯA xác nhận được phiên zmp: không gọi được/);
  assert.doesNotMatch(r.stderr, /zmp login/);
  assert.doesNotMatch(r.stdout, /after/);
});
