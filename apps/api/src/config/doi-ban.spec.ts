import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = join(__dirname, '../../../..');
const repoFile = (rel: string) => readFileSync(join(REPO, rel), 'utf8');

const CUA_ENV = 'COMPOSE_PROFILES=cua\nAPI_HOST_PORT=\nWEB_HOST_PORT=\nAPI_INTERNAL_URL=http://cua:3001\n';

/**
 * `docker` giả có trạng thái: danh sách container web nằm trong tệp `web`, đích của cửa trong `web.conf`, mọi lệnh ghi vào `calls.log`.
 * `web.nap` là đích nginx đang dùng, chỉ đổi khi nạp lại. Tên có chữ `run` là container chạy tay của `docker compose run`.
 * Chạy với Docker và Apache thật, gồm bật, tắt cửa và các ca bị giết giữa chừng: tools/deploy/dien-tap/dien-tap.sh.
 */
const FAKE_DOCKER = `#!/usr/bin/env bash
S="$FAKE_STATE"
cuoi="\${@: -1}"
echo "$*" >> "$S/calls.log"
if [ -n "$FAKE_LOI_O" ]; then
  case "$*" in *"$FAKE_LOI_O"*) echo x >> "$S/lan-loi"; [ "$(grep -c x "$S/lan-loi")" != "\${FAKE_LOI_LAN:-1}" ] || exit 1;; esac
fi
if [ -n "$FAKE_KET" ] && grep -q web-9 "$S/web.nap"; then case "$*" in *"/cua-dich/.web.moi"*) exit 1;; esac; fi
case "$*" in
  *"ps "*" cua") [ -n "$FAKE_CUA_TAM" ] && echo cua-run-tam; [ -n "$FAKE_NO_CUA$FAKE_CUA_TAM" ] || echo cua-1;;
  *"ps -q --status running"*) ;;
  *"ps -aq"*" web"|*"ps -q web"*)
    echo x >> "$S/lan-ps"
    if [ -n "$FAKE_PS_LOI_SAU" ] && [ "$(grep -c x "$S/lan-ps")" -gt "$FAKE_PS_LOI_SAU" ]; then exit 1; fi
    if [ "$(grep -c x "$S/lan-ps")" = "$FAKE_PS_LOI_LAN" ]; then exit 1; fi
    cat "$S/web";;
  *"up -d"*"--scale web=1 "*) ;;
  *"up -d"*"--scale web="*) [ -n "$FAKE_UP_FAIL" ] || echo web-9 >> "$S/web";;
  *"up -d"*) ;;
  "port cua-1") printf '3000/tcp -> 127.0.0.1:14000\\n3001/tcp -> 127.0.0.1:14001\\n';;
  "port web-1") [ ! -e "$S/web-giu-cong" ] || echo '3000/tcp -> 127.0.0.1:14000';;
  "inspect -f {{index .Config.Labels"*) case "$cuoi" in *run*) echo True;; *) echo False;; esac;;
  "inspect -f {{.Name}} "*) echo "/$cuoi";;
  "inspect -f {{.Created}} "*) echo "2026-12-29T00:00:0\${cuoi##*-}Z";;
  "inspect -f {{.State.Running}} "*) grep -qxF "$cuoi" "$S/web" && echo true || exit 1;;
  "inspect -f {{.Id}} "*) grep -qxF "$cuoi" "$S/web" && echo "$cuoi" || exit 1;;
  "inspect -f {{.State.Health.Status}} "*) case "$cuoi" in *-9) echo "\${FAKE_HEALTH:-healthy}";; *) echo "\${FAKE_CU_HONG:-healthy}";; esac;;
  "inspect -f {{.RestartCount}} "*) echo 0;;
  "exec cua"*" cat "*) cat "$S/web.conf";;
  "exec cua"*" ps "*)
    printf 'nginx: worker process\\nnginx: worker process\\n'
    echo x >> "$S/lan-rut"
    [ "$(grep -c x "$S/lan-rut")" -gt "\${FAKE_CON_CU:-0}" ] || echo 'nginx: worker process is shutting down';;
  "exec -u 0 cua"*" sh -c "*) eval "$(printf '%s' "$cuoi" | sed "s#/cua-dich/#$S/#g")";;
  "exec cua"*" nginx"*" -t") if [ -n "$FAKE_NGINX_BAD" ] && grep -q web-9 "$S/web.conf"; then echo 'nginx: [emerg] hỏng'; exit 1; fi;;
  "exec cua"*" -s reload") [ -n "$FAKE_NAP_HONG" ] || cp "$S/web.conf" "$S/web.nap";;
  "exec cua"*"/dich") sed 's/^set .dich_web \\(.*\\)$/web=\\1/' "$S/web.nap";;
  "exec cua"*" wget"*)
    dich="$(sed 's/^set .dich_web \\(.*\\):3000;$/\\1/' "$S/web.nap")"
    grep -qxF "$dich" "$S/web" || exit 1
    if [ -n "$FAKE_CU_HONG" ] && [ "$dich" != web-9 ]; then exit 1; fi
    if [ -n "$FAKE_NO_PAGE" ] && [ "$dich" = web-9 ]; then exit 1; fi;;
  "stop "*) ;;
  "rm -f "*) grep -vxF "$cuoi" "$S/web" > "$S/web.tmp"; mv "$S/web.tmp" "$S/web";;
esac
exit 0
`;

type DoiBanOpts = { dotenv?: string; web?: string[]; dich?: string; nap?: string; meminfo?: string; giuCong?: boolean; matNguoiNghe?: boolean; env?: Record<string, string> };

function doiBan(args: string[], opts: DoiBanOpts = {}) {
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
    writeFileSync(join(dir, 'web.nap'), `set $dich_web ${opts.nap ?? opts.dich ?? 'web-1'}:3000;\n`);
    if (opts.giuCong) writeFileSync(join(dir, 'web-giu-cong'), '');
    writeFileSync(join(dir, 'meminfo'), opts.meminfo ?? 'MemAvailable: 3000000 kB\n');
    // matNguoiNghe: phía đọc đầu ra đóng ngay, như SSH rớt. Mã thoát vẫn là của script.
    const lenh = opts.matNguoiNghe ? ['-c', 'bash "$@" | exec <&-; exit "${PIPESTATUS[0]}"', '-'] : [];
    const res = spawnSync('bash', [...lenh, join(root, 'tools/deploy/doi-ban.sh'), ...args], {
      encoding: 'utf8',
      env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, FAKE_STATE: dir, MEMINFO: join(dir, 'meminfo'), KHOA_DIR: dir, CHO_RUT: '3', DEPLOY_HEALTH_TIMEOUT: '2', ...opts.env },
    });
    return {
      status: res.status,
      out: `${res.stdout}${res.stderr}`,
      calls: existsSync(join(dir, 'calls.log')) ? readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n') : [],
      web: readFileSync(join(dir, 'web'), 'utf8').trim().split('\n').filter(Boolean),
      dich: readFileSync(join(dir, 'web.conf'), 'utf8').trim(),
      nap: readFileSync(join(dir, 'web.nap'), 'utf8').trim(),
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
    const reload = r.calls.map((c) => c.includes('-s reload')).lastIndexOf(true);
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

  it('cửa chưa bật: thay thẳng như trước nay', () => {
    const r = doiBan(['web'], { dotenv: 'WEB_DOMAIN=example.test\n', env: { FAKE_NO_CUA: '1' } });
    expect(r.status).toBe(0);
    expect(at(r.calls, 'up -d --no-build --no-deps web')).toBeGreaterThan(-1);
    expect(r.calls.some((c) => c.includes('--scale') || /^(stop|exec) /.test(c))).toBe(false);
  });

  it('chỉ có cửa tạm của một lượt bật dở dang: không tưởng nhầm là cửa thật, không đụng web đang giữ cổng', () => {
    for (const lenh of ['web', 'kiem']) {
      const r = doiBan([lenh], { env: { FAKE_CUA_TAM: '1' } });
      expect(r.status).toBe(2);
      expect(r.web).toEqual(['web-1']);
      expect(r.out).toContain('tat');
    }
  });

  it('bật cửa bị giết trước lúc trao cổng (.env chưa đổi): lần thay sau dọn container thừa, giữ container đang giữ cổng', () => {
    const r = doiBan(['web'], { dotenv: 'WEB_DOMAIN=example.test\n', web: ['web-1', 'web-2'], giuCong: true, env: { FAKE_CUA_TAM: '1' } });
    expect(r.status).toBe(0);
    expect(r.web).toEqual(['web-1']);
    expect(at(r.calls, 'rm -f cua-tam')).toBeGreaterThan(-1);
  });

  it('`up -d` gõ tay đã xoá container mà cửa trỏ tới: `web` và `sua` tự trỏ về container đang chạy', () => {
    expect(doiBan(['web'], { web: ['web-1'], dich: 'web-4' })).toMatchObject({ status: 0, web: ['web-9'], dich: 'set $dich_web web-9:3000;' });
  }, 30_000);

  it('container chạy tay (backfill, đối soát) không bị dọn và không bị đếm vào số bản', () => {
    const r = doiBan(['web'], { web: ['web-1', 'web-run-5'] });
    expect(r.status).toBe(0);
    expect(at(r.calls, '--scale web=2 web')).toBeGreaterThan(-1);
    expect(r.web).toEqual(['web-run-5', 'web-9']);
  });

  it('lượt trước chết sau khi ghi đích, trước khi nạp lại: nạp lại rồi mới dọn bản mà nginx đang dùng', () => {
    const r = doiBan(['web'], { web: ['web-1', 'web-2'], dich: 'web-2', nap: 'web-1' });
    expect(r.status).toBe(0);
    expect(at(r.calls, '-s reload')).toBeGreaterThan(-1);
    expect(at(r.calls, '-s reload')).toBeLessThan(at(r.calls, 'stop -t 30 web-1'));
  });

  it('nạp lại báo xong mà nginx vẫn dùng đích cũ: không tắt bản cũ', () => {
    const r = doiBan(['web'], { env: { FAKE_NAP_HONG: '1' } });
    expect(r.status).toBe(1);
    expect(r.web).toEqual(['web-1']);
  }, 60_000);

  it('bản đang chạy hỏng: vẫn thay được bằng bản vá hoặc bản lùi', () => {
    expect(doiBan(['web'], { env: { FAKE_CU_HONG: 'unhealthy' } })).toMatchObject({ status: 0, web: ['web-9'], dich: 'set $dich_web web-9:3000;' });
  });

  it.each([1, 2, 3])('docker lỗi đúng một lần, ở lần hỏi danh sách container thứ %i: hỏi lại rồi đổi bản như thường', (lan) => {
    expect(doiBan(['web'], { env: { FAKE_PS_LOI_LAN: String(lan) } })).toMatchObject({ status: 0, web: ['web-9'], dich: 'set $dich_web web-9:3000;' });
  });

  it.each([1, 2])('docker chỉ trả được danh sách container %i lần rồi hỏng hẳn: không xoá container đang phục vụ', (lan) => {
    const r = doiBan(['web'], { env: { FAKE_PS_LOI_SAU: String(lan) } });
    expect(r.status).not.toBe(0);
    expect(r.web).toContain('web-1');
    expect(r.dich).toBe('set $dich_web web-1:3000;');
  }, 60_000);

  it.each(['cat /cua-dich/web.conf', '{{.State.Running}} web-1'])('còn bản thừa hỏng, docker lỗi đúng một lần ở `%s`: không trỏ khách sang bản thừa, không xoá bản lành', (lenh) => {
    const r = doiBan(['web'], { web: ['web-1', 'web-2'], env: { FAKE_LOI_O: lenh, FAKE_HEALTH: 'starting' } });
    expect(r).toMatchObject({ status: 1, web: ['web-1'], nap: 'set $dich_web web-1:3000;' });
  }, 30_000);

  it.each([1, 2, 3])('docker lỗi đúng một lần khi hỏi nhãn container chạy tay, lần %i: không xoá lượt backfill', (lan) => {
    const r = doiBan(['web'], { web: ['web-1', 'web-run-5'], env: { FAKE_LOI_O: 'oneoff"}} web-run-5', FAKE_LOI_LAN: String(lan) } });
    expect(r).toMatchObject({ status: 0, web: ['web-run-5', 'web-9'] });
  }, 30_000);

  it.each<[string, string, number]>([
    ['ghi lại đích', "echo 'set $dich_web web-1:3000;'", 1],
    ['nạp lại', '-s reload', 3],
  ])('bản mới không trả trang và docker lỗi đúng một lần lúc %s: vẫn trỏ được về bản cũ', (_name, lenh, lan) => {
    const r = doiBan(['web'], { env: { FAKE_NO_PAGE: '1', FAKE_LOI_O: lenh, FAKE_LOI_LAN: String(lan) } });
    expect(r).toMatchObject({ status: 1, web: ['web-1'], nap: 'set $dich_web web-1:3000;' });
  }, 60_000);

  it('bản mới không trả trang và cửa không trỏ lại được: giữ cả hai container, thoát 5, in lệnh cứu', () => {
    const r = doiBan(['web'], { env: { FAKE_NO_PAGE: '1', FAKE_KET: '1' } });
    expect(r).toMatchObject({ status: 5, web: ['web-1', 'web-9'] });
    expect(r.out).toContain('docker stop web-9 && bash tools/deploy/doi-ban.sh sua web');
  }, 60_000);

  it('chạy lại sau mã 5, cửa còn trỏ bản mới hỏng: không dọn bản cũ còn lành', () => {
    const r = doiBan(['web'], { web: ['web-1', 'web-9'], dich: 'web-9', env: { FAKE_NO_PAGE: '1' } });
    expect(r).toMatchObject({ status: 2, web: ['web-1', 'web-9'] });
    expect(r.out).toContain('docker stop web-9 && bash tools/deploy/doi-ban.sh sua web');
  }, 30_000);

  it('`sua web` chỉ sửa web, không vướng api đang hỏng; tên lạ thì từ chối', () => {
    expect(doiBan(['sua', 'web'], { dich: 'web-4' })).toMatchObject({ status: 0, web: ['web-1'], nap: 'set $dich_web web-1:3000;' });
    expect(doiBan(['sua', 'la'])).toMatchObject({ status: 2, calls: [] });
  }, 30_000);

  it('`sua` chờ tiến trình nginx cũ thoát rồi mới báo xong: nó còn gửi khách về container đã mất', () => {
    const r = doiBan(['sua', 'web'], { dich: 'web-4', env: { FAKE_CON_CU: '1', CHO_RUT: '10' } });
    expect(r.status).toBe(0);
    const hoi = r.calls.flatMap((c, i) => (c.includes(' ps -o args') ? [i] : []));
    expect(hoi).toHaveLength(2);
    expect(hoi[0]).toBeGreaterThan(at(r.calls, '-s reload'));
  }, 30_000);

  it('phía nhận đầu ra mất giữa chừng (SSH rớt): vẫn chạy tới cùng', () => {
    expect(doiBan(['web'], { matNguoiNghe: true })).toMatchObject({ status: 0, web: ['web-9'], dich: 'set $dich_web web-9:3000;' });
  });

  it('`sua` và `kiem` khi cửa chưa bật: không làm gì, thoát 0, nên runbook và dep2 gọi lúc nào cũng được', () => {
    for (const lenh of ['sua', 'kiem']) expect(doiBan([lenh], { dotenv: 'A=1\n' })).toMatchObject({ status: 0, calls: [] });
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

  it.each<[string, number, boolean]>([
    ['cửa hỏng: dừng trước khi dừng hay thay container nào', 2, false],
    ['cửa lành mà bản đang chạy hỏng: đi tiếp, chuyến này có thể là bản vá', 4, true],
  ])('.env đã bật cửa, %s', (_name, maKiem, diTiep) => {
    const dir = mkdtempSync(join(tmpdir(), 'tubu-dep2-'));
    try {
      const git = (...a: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...a], { cwd: dir, encoding: 'utf8' });
      git('init', '-q');
      git('commit', '-q', '--allow-empty', '-m', 'a');
      writeFileSync(join(dir, '.env'), CUA_ENV);
      writeFileSync(join(dir, '.pending-migrations'), '');
      mkdirSync(join(dir, 'tools/deploy'), { recursive: true });
      writeFileSync(join(dir, 'tools/deploy/doi-ban.sh'), `echo "doi-ban $*" >> calls.log\nexit ${maKiem}\n`);
      mkdirSync(join(dir, 'bin'));
      writeFileSync(join(dir, 'bin/docker'), `#!/usr/bin/env bash\necho "docker $*" >> "${dir}/calls.log"\n`);
      chmodSync(join(dir, 'bin/docker'), 0o755);
      const r = spawnSync('bash', ['-s', '--', git('rev-parse', 'HEAD').stdout.trim(), '0'], {
        input: dep2,
        encoding: 'utf8',
        env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, TUBU_DIR: dir },
      });
      const calls = readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n');
      expect(calls[0]).toBe('doi-ban kiem');
      expect(calls.length > 1).toBe(diTiep);
      if (!diTiep) expect(r).toMatchObject({ status: 1, stdout: expect.stringContaining('cửa không lành') });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('đường dừng API: chỉ trỏ lại api, web đang hỏng không chặn chuyến vá web', () => {
    expect(dep2).toContain('doi-ban.sh sua api </dev/null');
    expect(dep2).not.toMatch(/doi-ban\.sh sua </);
  });

  it('đổi api trước, web sau', () => {
    const api = dep2.indexOf('bash tools/deploy/doi-ban.sh api');
    expect(api).toBeGreaterThan(-1);
    expect(dep2.indexOf('bash tools/deploy/doi-ban.sh web')).toBeGreaterThan(api);
  });
});
