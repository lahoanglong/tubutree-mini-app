import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = join(__dirname, '../../../..');
const repoFile = (rel: string) => readFileSync(join(REPO, rel), 'utf8');

const CUA_ENV = 'COMPOSE_PROFILES=cua\nAPI_HOST_PORT=\nWEB_HOST_PORT=\nAPI_INTERNAL_URL=http://cua:3001\n';

/**
 * `docker` giả có trạng thái: danh sách container web nằm trong tệp `web`, đích của cửa trong `web.conf`, mọi lệnh ghi vào `calls.log`.
 * Chạy với Docker và Apache thật: tools/deploy/dien-tap/dien-tap.sh.
 */
const FAKE_DOCKER = `#!/usr/bin/env bash
S="$FAKE_STATE"
echo "$*" >> "$S/calls.log"
case "$*" in
  *"ps -q --status running cua"*) [ -n "$FAKE_NO_CUA" ] || echo cua-1;;
  *"ps -q --status running"*) ;;
  *"ps -aq"*|*"ps -q web"*) cat "$S/web";;
  *"up -d"*"--scale web="*) [ -n "$FAKE_UP_FAIL" ] || echo web-9 >> "$S/web";;
  *"up -d"*) ;;
  "inspect -f {{.Name}} "*) echo "/\${@: -1}";;
  "inspect -f {{.Id}} "*) grep -qxF "\${@: -1}" "$S/web" && echo "\${@: -1}" || exit 1;;
  "inspect -f {{.State.Health.Status}} "*) echo "\${FAKE_HEALTH:-healthy}";;
  "inspect -f {{.RestartCount}} "*) echo 0;;
  "exec cua-1 cat "*) cat "$S/web.conf";;
  "exec -u 0 cua-1 sh -c "*) eval "$(printf '%s' "\${@: -1}" | sed "s#/cua-dich/#$S/#g")";;
  "exec cua-1 nginx"*" -t") if [ -n "$FAKE_NGINX_BAD" ] && grep -q web-9 "$S/web.conf"; then echo 'nginx: [emerg] hỏng'; exit 1; fi;;
  "exec cua-1 wget"*) if [ -n "$FAKE_NO_PAGE" ] && grep -q web-9 "$S/web.conf"; then exit 1; fi;;
  "stop "*) ;;
  "rm -f "*) grep -vxF "\${@: -1}" "$S/web" > "$S/web.tmp"; mv "$S/web.tmp" "$S/web";;
esac
exit 0
`;

function doiBan(args: string[], opts: { dotenv?: string; web?: string[]; dich?: string; meminfo?: string; env?: Record<string, string> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tubu-doi-ban-'));
  try {
    const root = join(dir, 'repo');
    mkdirSync(join(root, 'tools/deploy'), { recursive: true });
    copyFileSync(join(REPO, 'tools/deploy/doi-ban.sh'), join(root, 'tools/deploy/doi-ban.sh'));
    writeFileSync(join(root, '.env'), opts.dotenv ?? CUA_ENV);
    writeFileSync(join(dir, 'docker'), FAKE_DOCKER);
    chmodSync(join(dir, 'docker'), 0o755);
    writeFileSync(join(dir, 'web'), (opts.web ?? ['web-1']).map((w) => `${w}\n`).join(''));
    writeFileSync(join(dir, 'web.conf'), `set $dich_web ${opts.dich ?? 'web-1'}:3000;\n`);
    writeFileSync(join(dir, 'meminfo'), opts.meminfo ?? 'MemAvailable: 3000000 kB\n');
    const res = spawnSync('bash', [join(root, 'tools/deploy/doi-ban.sh'), ...args], {
      encoding: 'utf8',
      env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, FAKE_STATE: dir, MEMINFO: join(dir, 'meminfo'), DEPLOY_HEALTH_TIMEOUT: '2', ...opts.env },
    });
    return {
      status: res.status,
      out: `${res.stdout}${res.stderr}`,
      calls: existsSync(join(dir, 'calls.log')) ? readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n') : [],
      web: readFileSync(join(dir, 'web'), 'utf8').trim().split('\n').filter(Boolean),
      dich: readFileSync(join(dir, 'web.conf'), 'utf8').trim(),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const at = (calls: string[], needle: string) => calls.findIndex((c) => c.includes(needle));

describe('tools/deploy/doi-ban.sh', () => {
  it('cửa đã bật: chạy bản mới cạnh bản cũ, nạp lại cửa, rồi mới tắt bản cũ', () => {
    const r = doiBan(['web']);
    expect({ status: r.status, out: r.out }).toMatchObject({ status: 0 });
    const up = at(r.calls, '--no-recreate --scale web=2 web');
    const reload = at(r.calls, '-s reload');
    const stop = at(r.calls, 'stop -t 30 web-1');
    expect(up).toBeGreaterThan(-1);
    expect(reload).toBeGreaterThan(up);
    expect(stop).toBeGreaterThan(reload);
    expect(r.web).toEqual(['web-9']);
    expect(r.dich).toBe('set $dich_web web-9:3000;');
  });

  it.each<[string, Record<string, string>]>([
    ['bản mới không khoẻ', { FAKE_HEALTH: 'starting' }],
    ['cửa từ chối cấu hình mới', { FAKE_NGINX_BAD: '1' }],
    ['bản mới khoẻ nhưng không trả trang qua cửa', { FAKE_NO_PAGE: '1' }],
  ])('%s: thoát 1, bỏ bản mới, bản cũ không bị đụng, cửa trỏ lại bản cũ', (_name, env) => {
    const r = doiBan(['web'], { env });
    expect(r.status).toBe(1);
    expect(r.calls.filter((c) => /^(stop|rm) .*web-1$/.test(c))).toEqual([]);
    expect(r.web).toEqual(['web-1']);
    expect(r.dich).toBe('set $dich_web web-1:3000;');
    expect(r.out).toContain('bản cũ vẫn phục vụ khách');
  }, 30_000);

  it('không dựng được container mới: thoát 1, bản cũ không bị đụng', () => {
    const r = doiBan(['web'], { env: { FAKE_UP_FAIL: '1' } });
    expect(r.status).toBe(1);
    expect(r.web).toEqual(['web-1']);
    expect(at(r.calls, 'stop ')).toBe(-1);
  });

  it('thiếu RAM: thoát 3 trước khi dựng gì', () => {
    const r = doiBan(['web'], { meminfo: 'MemAvailable: 204800 kB\n' });
    expect(r.status).toBe(3);
    expect(at(r.calls, 'up -d')).toBe(-1);
    expect(r.web).toEqual(['web-1']);
  });

  it('lần trước bị ngắt giữa chừng: dọn container cửa không trỏ tới, giữ đúng container đang phục vụ', () => {
    const r = doiBan(['web'], { web: ['web-1', 'web-2'], dich: 'web-2' });
    expect(r.status).toBe(0);
    expect(at(r.calls, 'stop -t 30 web-1')).toBeLessThan(at(r.calls, '--scale web=2'));
    expect(at(r.calls, 'stop -t 30 web-2')).toBeGreaterThan(at(r.calls, '-s reload'));
    expect(r.web).toEqual(['web-9']);
  });

  it('.env đã bật cửa mà container cua không chạy: dừng, chưa đụng gì', () => {
    const r = doiBan(['web'], { env: { FAKE_NO_CUA: '1' } });
    expect(r.status).toBe(2);
    expect(at(r.calls, 'up -d')).toBe(-1);
  });

  it('cửa chưa bật: thay thẳng như trước nay, không đụng cua', () => {
    const r = doiBan(['web'], { dotenv: 'WEB_DOMAIN=example.test\n' });
    expect(r.status).toBe(0);
    expect(at(r.calls, 'up -d --no-build --no-deps web')).toBeGreaterThan(-1);
    expect(r.calls.some((c) => c.includes('--scale') || c.includes('cua-1'))).toBe(false);
  });
});

describe('tools/deploy/giu-api-khi-migrate.sh', () => {
  const chay = (names: string[], env: Record<string, string> = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'tubu-giu-api-'));
    try {
      const file = join(dir, 'pending');
      writeFileSync(file, names.map((n) => `${n}\n`).join(''));
      const r = spawnSync('bash', [join(REPO, 'tools/deploy/giu-api-khi-migrate.sh'), file], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
      return { status: r.status, out: r.stdout };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('chỉ có migration image cũ chạy được và nhẹ: giữ API', () => {
    expect(chay(['20261228120000_merch_refill_shelf_flag']).status).toBe(0);
  });

  it.each([
    ['lạ', ['20261228120000_merch_refill_shelf_flag', '20990101000000_la']],
    ['đổi dữ liệu', ['20261018210000_points_1d']],
    ['image cũ chạy được nhưng khoá bảng lâu', ['20261020000000_waste_exchange']],
  ])('có migration %s: dừng API', (_name, names) => {
    expect(chay(names).status).toBe(1);
  });

  it('không đọc được danh sách trong mã: dừng API cho chắc', () => {
    expect(chay(['20261228120000_merch_refill_shelf_flag'], { DB_CHECKS: '/khong/co' }).status).toBe(1);
    expect(chay(['20261228120000_merch_refill_shelf_flag'], { DB_CHECKS: join(REPO, 'package.json') }).status).toBe(1);
  });
});

describe('cửa vào (service cua): docker-compose.vietnix.yml và ops/cua/nginx.conf', () => {
  const compose = repoFile('docker-compose.vietnix.yml');
  const conf = repoFile('ops/cua/nginx.conf')
    .split('\n')
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n');
  const seconds = (key: string) => Number(new RegExp(`\\b${key} (\\d+)s;`).exec(conf)?.[1]);

  it('tắt mặc định; .env chưa có biến mới thì api và web giữ đúng cổng cũ, và giá trị RỖNG có nghĩa (Docker tự chọn cổng)', () => {
    expect(compose).toMatch(/\n {2}cua:\n {4}profiles: \[cua\]\n/);
    expect(compose).toContain("- '127.0.0.1:${API_HOST_PORT-14001}:3001'");
    expect(compose).toContain("- '127.0.0.1:${WEB_HOST_PORT-14000}:3000'");
    expect(compose).toContain('API_BASE_URL: ${API_INTERNAL_URL:-http://api:3001}/api\n');
  });

  it('không đụng X-Forwarded-For: API lấy phần tử cuối làm IP khách, thêm một chặng là mọi khách chung một hạn mức', () => {
    expect(conf).not.toMatch(/x-forwarded|x-real-ip|proxy_add_x_forwarded_for|real_ip/i);
    expect(conf.match(/proxy_set_header/g)).toHaveLength(2);
    expect(conf).toContain('proxy_set_header Host $http_host;');
  });

  it('giữ kết nối rảnh lâu hơn ttl của Apache, cả lúc nạp lại; tiến trình cũ được sống lâu hơn mức đó', () => {
    const ttl = Number(/ProxyPass \/ http:\S+ ttl=(\d+)/.exec(repoFile('ops/vietnix-vhost-api.conf.phase2'))?.[1]);
    expect(ttl).toBe(30);
    expect(seconds('keepalive_timeout')).toBeGreaterThan(ttl);
    expect(seconds('keepalive_min_timeout')).toBeGreaterThan(ttl);
    expect(seconds('worker_shutdown_timeout')).toBeGreaterThan(seconds('keepalive_min_timeout'));
    expect(Number(/CHO_RUT:-(\d+)/.exec(repoFile('tools/deploy/doi-ban.sh'))?.[1])).toBeGreaterThan(seconds('worker_shutdown_timeout'));
  });

  it('đích là biến nên nginx tra DNS lúc chạy: container khởi động lại đổi IP vẫn tìm thấy', () => {
    expect(conf).toMatch(/resolver 127\.0\.0\.11 valid=\d+s/);
    expect(conf).toContain('proxy_pass http://$dich_web;');
    expect(conf).toContain('proxy_pass http://$dich_api;');
  });
});

describe('dep2-window.sh: bước thay container', () => {
  const dep2 = repoFile('docs/2026-10-28-review/tools/deploy/dep2-window.sh');

  it('cú pháp đúng, và mọi lời gọi script con có </dev/null (dep2 đọc chính nó từ stdin, script con nuốt mất phần còn lại)', () => {
    expect(spawnSync('bash', ['-n'], { input: dep2, encoding: 'utf8' })).toMatchObject({ status: 0, stderr: '' });
    const calls = dep2.match(/(?<![\w"])(?:[A-Z_]+=\S+ )*bash tools\/[^;&|]*/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(4);
    for (const call of calls) expect(call).toContain('</dev/null');
  });

  it('đổi api trước, web sau', () => {
    const api = dep2.indexOf('bash tools/deploy/doi-ban.sh api');
    expect(api).toBeGreaterThan(-1);
    expect(dep2.indexOf('bash tools/deploy/doi-ban.sh web')).toBeGreaterThan(api);
  });
});
