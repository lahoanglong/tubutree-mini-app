#!/usr/bin/env node
/**
 * Đo gói Mini App (tubu-w110), chạy được trong worktree không có `.env.production`.
 *
 *   node scripts/perf/measure-mini.mjs                 # build vào .perf/mini-www rồi đo
 *   node scripts/perf/measure-mini.mjs --dir <build>   # chỉ đo thư mục đã build
 *   node scripts/perf/measure-mini.mjs --out a.json    # ghi số đo (JSON) để so trước/sau
 *   node scripts/perf/measure-mini.mjs --diff a.json b.json
 *
 * Build production của Mini App từ chối chạy khi thiếu `VITE_API_BASE_URL` https thật (vite.config.mts assertMiniappBuildEnv), nên worktree
 * mới không build được. Để ĐO (không phát hành) script đặt `https://perf-measure.invalid/api`: tên miền `.invalid` không bao giờ phân giải,
 * nên gói đo không thể gọi nhầm API thật; byte của gói đổi chừng chục byte so với gói phát hành. KHÔNG đưa gói này lên Zalo.
 *
 * Số đo: tổng và entry (cùng ngưỡng với scripts/ci/bundle-budget.cjs), GÓI KHỞI ĐỘNG (entry + mọi chunk entry import tĩnh + CSS đầu trang;
 * raw và gzip), số chunk, và các chunk trang chính. Thời gian mở thật chỉ đo được trong Zalo; ở trình duyệt thường app dừng ở khung vỏ (cần
 * ZMP host), nên báo cáo chỉ dùng số byte và số chunk làm đại diện ổn định.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const root = resolve(new URL('../..', import.meta.url).pathname);

if (args[0] === '--diff') {
  const [a, b] = [JSON.parse(readFileSync(args[1], 'utf8')), JSON.parse(readFileSync(args[2], 'utf8'))];
  const row = (label, x, y) => console.log(`${label.padEnd(34)} ${String(x).padStart(9)} -> ${String(y).padStart(9)}  (${y - x >= 0 ? '+' : ''}${y - x})`);
  row('tổng raw (B)', a.totalRaw, b.totalRaw);
  row('tổng tệp JS', a.jsFiles, b.jsFiles);
  row('entry raw (B)', a.entryRaw, b.entryRaw);
  row('entry gzip (B)', a.entryGzip, b.entryGzip);
  row('khởi động JS raw (B)', a.startupJsRaw, b.startupJsRaw);
  row('khởi động JS gzip (B)', a.startupJsGzip, b.startupJsGzip);
  row('khởi động CSS gzip (B)', a.startupCssGzip, b.startupCssGzip);
  for (const k of Object.keys(b.pages)) row(`trang ${k} raw (B)`, a.pages[k] ?? 0, b.pages[k]);
  process.exit(0);
}

let dir = flag('--dir');
if (!dir) {
  dir = join(root, '.perf/mini-www');
  execFileSync('npx', ['vite', 'build', '--outDir', dir, '--emptyOutDir'], {
    cwd: join(root, 'apps/miniapp'),
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, VITE_API_BASE_URL: process.env.VITE_API_BASE_URL ?? 'https://perf-measure.invalid/api', NODE_OPTIONS: process.env.NODE_OPTIONS ?? '--max-old-space-size=4096' },
  });
}
const assets = join(dir, 'assets');
const files = readdirSync(assets);
const read = (f) => readFileSync(join(assets, f));
const gz = (buf) => gzipSync(buf, { level: 9 }).length;

const html = readFileSync(join(dir, 'index.html'), 'utf8');
const entry = html.match(/<script[^>]+src="\.\/assets\/([^"]+)"/)?.[1];
const css = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\.\/assets\/([^"]+)"/g)].map((m) => m[1]);
if (!entry) throw new Error('index.html không có script entry');

const staticImports = (f) => [...read(f).toString('utf8').matchAll(/(?:^|[;}\s,])(?:import|export)(?:[^"'`;()]*?from)?\s*"\.\/([^"]+\.js)"/g)].map((m) => m[1]);
const closure = new Set();
const queue = [entry];
while (queue.length) {
  const f = queue.pop();
  if (closure.has(f) || !files.includes(f)) continue;
  closure.add(f);
  queue.push(...staticImports(f));
}
// Mỗi chunk `modulepreload` trong index.html cũng nằm ở đường khởi động.
for (const m of html.matchAll(/rel="modulepreload"[^>]+href="\.\/assets\/([^"]+)"/g)) closure.add(m[1]);
const sum = (list, fn) => list.reduce((a, f) => a + fn(read(f)), 0);
const js = files.filter((f) => f.endsWith('.js'));
const pageChunk = (name) => files.find((f) => f.startsWith(`${name}.`) && f.endsWith('.js'));
const pages = {};
for (const p of ['home-below', 'browse', 'product-detail', 'cart', 'checkout', 'profile', 'order-detail', 'game']) {
  const f = pageChunk(p);
  if (f) pages[p] = read(f).length;
}
const total = files.reduce((a, f) => a + statSync(join(assets, f)).size, 0);
const result = {
  entry,
  totalRaw: total,
  jsFiles: js.length,
  entryRaw: read(entry).length,
  entryGzip: gz(read(entry)),
  startupChunks: [...closure].sort(),
  startupJsRaw: sum([...closure], (b) => b.length),
  startupJsGzip: sum([...closure], gz),
  startupCssGzip: sum(css, gz),
  startupCssRaw: sum(css, (b) => b.length),
  pages,
};
if (flag('--out')) writeFileSync(flag('--out'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ ...result, startupChunks: result.startupChunks.length }, null, 2));
if (existsSync(join(root, 'scripts/ci/bundle-budget.cjs'))) {
  try {
    execFileSync('node', ['scripts/ci/bundle-budget.cjs', dir], { cwd: root, stdio: 'inherit' });
  } catch {
    /* bundle-budget tự in lý do; số đo ở trên vẫn dùng được */
  }
}
