import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const REPO = join(__dirname, '../../../..');
const SCRIPT = join(REPO, 'tools/deploy/giu-tep-ban-truoc.sh');
const NEXT = 'app/apps/web/.next';

/**
 * `docker` giả: image và container là thư mục thật, nên script chép tệp thật và mjs gộp tệp thật. `run` chạy node của máy này.
 * FAIL_ON: lệnh nào chứa chuỗi đó thì thoát 1. Mọi lệnh ghi vào calls.log.
 */
const FAKE_DOCKER = `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const S = process.env.FAKE_STATE, a = process.argv.slice(2), line = a.join(' ');
fs.appendFileSync(path.join(S, 'calls.log'), line + '\\n');
if (process.env.FAIL_ON && line.includes(process.env.FAIL_ON)) process.exit(1);
const dbf = path.join(S, 'db.json'), db = JSON.parse(fs.readFileSync(dbf, 'utf8'));
const save = () => fs.writeFileSync(dbf, JSON.stringify(db));
const norm = (r) => (r.startsWith('sha256:') || r.includes(':') ? r : r + ':latest');
const id = (r) => (db.images[r] ? r : db.tags[norm(r)]);
const need = (r) => { const i = id(r); if (!i || !db.images[i]) { console.error('No such image: ' + r); process.exit(1); } return i; };
const dir = (kind, i) => path.join(S, kind, i.replace(':', '_'));
const last = a[a.length - 1];
if (a[0] === 'compose') { if (db.web) console.log('web1'); }
else if (a[0] === 'inspect') console.log(line.includes('.Config.Image') ? 'tubutree-web' : line.includes('Labels') ? db.webLabel || '' : db.web);
else if (a[0] === 'image' && a[1] === 'inspect') {
  const i = need(last), f = a[3];
  if (f.includes('Labels')) console.log(db.images[i].label || '');
  else if (f.includes('RepoTags')) console.log(Object.keys(db.tags).filter((t) => db.tags[t] === i).length);
  else if (f.includes('RootFS')) console.log(db.images[i].layers.join(' ') + ' ');
  else if (f.includes('.Config.Cmd')) console.log('cfg');
  else console.log(i);
} else if (a[0] === 'images' && line.includes('dangling=true')) console.log(Object.keys(db.images).filter((i) => db.images[i].label && !Object.values(db.tags).includes(i)).join('\\n'));
else if (a[0] === 'images') console.log(Object.keys(db.tags).join('\\n'));
else if (a[0] === 'create') { const c = a[a.indexOf('--name') + 1]; if (db.ctr[c]) { console.error('name in use'); process.exit(1); } fs.cpSync(dir('img', need(last)), dir('ctr', c), { recursive: true }); db.ctr[c] = 1; save(); console.log(c); }
else if (a[0] === 'cp') {
  const p = (x) => { const m = /^(tubu-giu-tep|web1):(.*)$/.exec(x); return m ? (m[1] === 'web1' ? dir('img', db.web) : dir('ctr', m[1])) + m[2] : x; };
  const src = p(a[1]), dst = p(a[2]);
  if (!fs.existsSync(src)) { console.error('Could not find the file'); process.exit(1); }
  const into = !src.endsWith('/.') && fs.existsSync(dst) && fs.statSync(dst).isDirectory();
  fs.cpSync(src, into ? path.join(dst, path.basename(src)) : dst, { recursive: true });
} else if (a[0] === 'rm') { const c = last; fs.rmSync(dir('ctr', c), { recursive: true, force: true }); delete db.ctr[c]; save(); }
else if (a[0] === 'commit') {
  const i = 'sha256:new' + ++db.n, label = /tubu\\.web\\.goc=(\\S+)/.exec(line)[1];
  fs.cpSync(dir('ctr', a[a.length - 2]), dir('img', i), { recursive: true });
  db.images[i] = { label, layers: ['da-ghep', 'lop-' + i] }; db.tags[norm(last)] = i; save(); console.log(i);
} else if (a[0] === 'tag') { db.tags[norm(a[2])] = need(a[1]); save(); }
else if (a[0] === 'rmi') { const i = need(last); if (last.startsWith('sha256:')) { if (db.web === i) process.exit(1); delete db.images[i]; } else delete db.tags[norm(last)]; save(); }
else if (a[0] === 'run') {
  const v = line.match(/-v (\\S+):\\/viec/);
  if (v) {
    const e = a.filter((x, k) => a[k - 1] === '-e').map((x) => x.split('='));
    const r = cp.spawnSync(process.execPath, [path.join(v[1], 'gop.mjs'), v[1]], { stdio: 'inherit', env: { ...process.env, ...Object.fromEntries(e) } });
    process.exit(r.status);
  }
}
`;

type Db = { images: Record<string, { label?: string; layers: string[] }>; tags: Record<string, string>; ctr: Record<string, number>; n: number; web: string; webLabel?: string };

const HEX = (s: string) => Buffer.from(s.padEnd(8, '_')).toString('hex').slice(0, 16);
/** Tên tệp riêng của một bản. */
const own = (v: string) => `chunks/app/page-${HEX(v)}.js`;

class World {
  dir = mkdtempSync(join(tmpdir(), 'tubu-giu-tep-'));
  constructor() {
    writeFileSync(join(this.dir, 'docker'), FAKE_DOCKER);
    chmodSync(join(this.dir, 'docker'), 0o755);
    writeFileSync(join(this.dir, 'db.json'), JSON.stringify({ images: {}, tags: {}, ctr: {}, n: 0, web: '' }));
    writeFileSync(join(this.dir, 'calls.log'), '');
    mkdirSync(join(this.dir, 'tmp'));
  }
  get db(): Db {
    return JSON.parse(readFileSync(join(this.dir, 'db.json'), 'utf8')) as Db;
  }
  set(fn: (db: Db) => void) {
    const db = this.db;
    fn(db);
    writeFileSync(join(this.dir, 'db.json'), JSON.stringify(db));
  }
  root(id: string) {
    return join(this.dir, 'img', id.replace(':', '_'), NEXT);
  }
  /** Như `docker compose build web`: :latest thành ảnh gốc của bản v. */
  build(v: string, extra: Record<string, string> = {}, id = `sha256:goc-${v}`) {
    const files: Record<string, string> = {
      BUILD_ID: v,
      [`static/${own(v)}`]: `// ${v}`,
      'static/chunks/chung-0123456789abcdef.js': '// chung',
      [`static/${v}/_buildManifest.js`]: '// manifest',
      ...extra,
    };
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(dirname(join(this.root(id), f)), { recursive: true });
      writeFileSync(join(this.root(id), f), body);
    }
    this.set((db) => {
      db.images[id] = { layers: ['nen', `web-${v}`] };
      db.tags['tubutree-web:latest'] = id;
    });
    return id;
  }
  /** Như dep2: container web chạy :latest. */
  up() {
    this.set((db) => {
      db.web = this.latest();
      db.webLabel = db.images[db.web]?.label;
    });
  }
  run(env: Record<string, string> = {}) {
    const r = spawnSync('bash', [SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${this.dir}:${process.env.PATH}`, FAKE_STATE: this.dir, TMPDIR: join(this.dir, 'tmp'), REPO_DIR: this.dir, ...env },
    });
    return { status: r.status, out: r.stdout + r.stderr };
  }
  deploy(v: string, extra?: Record<string, string>, env?: Record<string, string>) {
    this.build(v, extra);
    const r = this.run(env);
    this.up();
    return r;
  }
  latest() {
    return this.db.tags['tubutree-web:latest'] ?? '';
  }
  has(f: string) {
    return existsSync(join(this.root(this.latest()), 'static', f));
  }
  calls() {
    return readFileSync(join(this.dir, 'calls.log'), 'utf8');
  }
}

describe('tools/deploy/giu-tep-ban-truoc.sh: ảnh web mới phục vụ được tệp tĩnh của 3 bản trước', () => {
  let w: World;
  beforeEach(() => {
    w = new World();
  });
  afterEach(() => rmSync(w.dir, { recursive: true, force: true }));

  it('lần đầu, ảnh đang chạy chưa có danh sách: vẫn giữ được tệp của nó; container và thẻ tạm được dọn', () => {
    w.build('v1');
    w.up();
    const r = w.deploy('v2');
    expect(r.out).toContain('giữ 1 bản trước');
    expect(r.status).toBe(0);
    expect(w.has(own('v1'))).toBe(true);
    expect(w.has(own('v2'))).toBe(true);
    expect(w.db.ctr).toEqual({});
    expect(Object.keys(w.db.tags)).toEqual(['tubutree-web:latest']);
    expect(readdirSync(join(w.dir, 'tmp'))).toEqual([]);
  });

  it('lên bản liên tiếp: đúng 3 bản trước, bản thứ 4 trở đi tự rơi', () => {
    for (const v of ['v1', 'v2', 'v3', 'v4', 'v5', 'v6']) expect(w.deploy(v).status).toBe(0);
    expect(['v1', 'v2', 'v3', 'v4', 'v5', 'v6'].map((v) => w.has(own(v)))).toEqual([false, false, true, true, true, true]);
  });

  it('kho ảnh containerd bỏ ảnh đang chạy khi :latest chuyển đi: vẫn lấy được tệp từ container', () => {
    const v1 = w.build('v1');
    w.up();
    w.build('v2');
    w.set((db) => {
      delete db.images[v1];
    });
    expect(w.run().status).toBe(0);
    expect(w.has(own('v1'))).toBe(true);
  });

  it('lần đầu lấy thêm bản cũ hơn từ các thẻ :prev-*', () => {
    const [a, b, c] = ['v1', 'v2', 'v3'].map((v) => w.build(v)) as [string, string, string];
    w.up();
    w.set((db) => {
      db.tags['tubutree-web:prev-aaaaaaaa'] = a;
      db.tags['tubutree-web:prev-bbbbbbbb'] = b;
      db.tags['tubutree-web:prev-cccccccc'] = c;
    });
    expect(w.deploy('v4').out).toContain('giữ 3 bản trước');
    expect(['v1', 'v2', 'v3'].map((v) => w.has(own(v)))).toEqual([true, true, true]);
    expect(Object.keys(w.db.tags)).toHaveLength(4);
  });

  it('chỉ chép tệp có mã băm, và không bao giờ ghi đè tệp của bản mới', () => {
    const chung = 'static/chunks/chung-0123456789abcdef.js';
    w.deploy('v1', { 'static/ghi-chu.txt': 'x', [chung]: 'cũ', 'static/media/logo.fc34cfbe.png': 'p' });
    w.deploy('v2', { [chung]: 'mới' });
    expect(w.has('media/logo.fc34cfbe.png')).toBe(true);
    expect(w.has('ghi-chu.txt')).toBe(false);
    expect(w.has('v1/_buildManifest.js')).toBe(false);
    expect(readFileSync(join(w.root(w.latest()), chung), 'utf8')).toBe('mới');
  });

  it('trần dung lượng chia cho 4 ảnh còn trên máy, mặc định 300 MB: vượt thì bỏ bản cũ nhất trước', () => {
    for (const v of ['v1', 'v2', 'v3']) w.deploy(v, { [`static/media/to-${HEX(v)}.png`]: 'x'.repeat(400 * 1024) });
    // 4 MB cho 4 ảnh = 1 MB mỗi ảnh: vừa 2 bản 400 KB.
    const r = w.deploy('v4', {}, { WEB_KEEP_MAX_MB: '4' });
    expect(r.status).toBe(0);
    expect(['v1', 'v2', 'v3'].map((v) => w.has(own(v)))).toEqual([false, true, true]);
    expect(w.calls()).toContain('WEB_KEEP_MAX_MB=300');
  });

  it('web không đổi (cùng lớp ảnh, dù build lại đổi id): dùng lại đúng ảnh đang chạy, web không bị tạo lại', () => {
    w.deploy('v1');
    w.deploy('v2');
    const running = w.db.web;
    const goc = w.build('v2', {}, 'sha256:goc-v2-lan-hai');
    expect(goc).not.toBe(running);
    expect(w.run().status).toBe(0);
    expect(w.latest()).toBe(running);
  });

  it('WEB_KEEP_RELEASES=0 (biến môi trường hoặc .env) tắt hẳn: :latest là ảnh vừa build', () => {
    w.deploy('v1');
    const goc = w.build('v2');
    expect(w.run({ WEB_KEEP_RELEASES: '0' }).status).toBe(0);
    expect(w.latest()).toBe(goc);
    for (const line of ['WEB_KEEP_RELEASES=0', 'WEB_KEEP_RELEASES="0"', "WEB_KEEP_RELEASES='0'"]) {
      writeFileSync(join(w.dir, '.env'), `${line}\n`);
      expect(w.run().out).toContain('đang tắt');
      expect(w.latest()).toBe(goc);
    }
  });

  it('chạy lại cùng một bản: không để lại ảnh ghép mồ côi, không gỡ ảnh đang chạy', () => {
    w.deploy('v1');
    w.deploy('v2');
    const running = w.db.web;
    for (let i = 0; i < 3; i++) {
      w.build('v3');
      expect(w.run().status).toBe(0);
    }
    const composed = Object.entries(w.db.images).filter(([, v]) => v.label);
    expect(composed.map(([id]) => id).sort()).toEqual([running, w.latest()].sort());
  });

  it('lần trước bị cắt ngang để lại container tạm: lần này tự dọn và vẫn ghép được', () => {
    w.deploy('v1');
    w.build('v2');
    w.set((db) => {
      db.ctr['tubu-giu-tep'] = 1;
    });
    expect(w.run().status).toBe(0);
    expect(w.has(own('v1'))).toBe(true);
    expect(w.db.ctr).toEqual({});
  });

  it('container tạm nhận ra bằng tên, không bằng nhãn: commit chép nhãn vào ảnh, dọn theo nhãn sẽ xoá cả container web', () => {
    w.deploy('v1');
    w.deploy('v2');
    expect(w.calls()).not.toMatch(/^(create|run) .*--label/m);
    expect(w.calls()).not.toMatch(/^rm .*web1/m);
  });

  it.each(['compose', 'create', 'cp ', 'run --rm', 'commit', 'tag tubutree-web:giu-tep-tam tubutree-web'])(
    'docker "%s" lỗi: :latest vẫn là ảnh vừa build, không để lại container hay tệp tạm',
    (failOn) => {
      w.deploy('v1');
      const goc = w.build('v2');
      const r = w.run({ FAIL_ON: failOn });
      expect(r.out).toContain('[giữ tệp cũ]');
      expect(w.latest()).toBe(goc);
      expect(w.db.images[goc]).toBeDefined();
      expect(w.db.ctr).toEqual({});
      expect(Object.keys(w.db.tags)).toEqual(['tubutree-web:latest']);
      expect(readdirSync(join(w.dir, 'tmp'))).toEqual([]);
    },
  );

  it('ảnh cũ hỏng (thiếu static) bị bỏ qua, ảnh còn lại vẫn được giữ', () => {
    const v1 = w.build('v1');
    w.build('v2');
    w.up();
    w.set((db) => {
      db.tags['tubutree-web:prev-aaaaaaaa'] = v1;
    });
    rmSync(join(w.root('sha256:goc-v2'), 'static'), { recursive: true });
    expect(w.deploy('v3').status).toBe(0);
    expect(w.has(own('v1'))).toBe(true);
  });
});

describe('nơi gọi giu-tep-ban-truoc.sh', () => {
  it.each(['tools/deploy/deploy.sh', 'docs/2026-10-28-review/tools/deploy/dep1-prepare.sh'])(
    '%s gọi ngay sau build, trước khi kiểm cấu hình, và lỗi không dừng lượt lên bản',
    (file) => {
      const src = readFileSync(join(REPO, file), 'utf8');
      const call = src.search(/giu-tep-ban-truoc\.sh"? <\/dev\/null \|\| /);
      expect(call).toBeGreaterThan(src.search(/^(dc|\$DC) build api web/m));
      expect(call).toBeLessThan(src.indexOf('node dist/config/check-env.js'));
    },
  );
});
