#!/usr/bin/env node
/**
 * Chia byte ĐÃ NÉN-GỌN (minified, raw) của một chunk Mini App theo mô-đun nguồn, dựa vào sourcemap (build với `--sourcemap`).
 * Dùng để biết mô-đun nào thật sự chiếm chỗ trong gói đầu (kích thước nguồn không nói được điều đó vì tree-shaking).
 *
 *   node scripts/perf/attribute-bundle.mjs <thư mục build có .map> <tiền tố chunk, vd index> [số dòng]
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { decode } = require(require.resolve('@jridgewell/sourcemap-codec', { paths: [process.cwd(), join(process.cwd(), 'node_modules/.pnpm/node_modules')] }));

const [dir, prefix = 'index', topArg = '30'] = process.argv.slice(2);
if (!dir) {
  console.error('dùng: node scripts/perf/attribute-bundle.mjs <thư mục build> <tiền tố chunk> [số dòng]');
  process.exit(2);
}
const assets = join(dir, 'assets');
const mapFile = readdirSync(assets).find((f) => f.startsWith(`${prefix}.`) && f.endsWith('.module.js.map'));
if (!mapFile) {
  console.error(`không thấy sourcemap của chunk "${prefix}" trong ${assets} (build bằng --sourcemap)`);
  process.exit(1);
}
const map = JSON.parse(readFileSync(join(assets, mapFile), 'utf8'));
const code = readFileSync(join(assets, mapFile.replace(/\.map$/, '')), 'utf8');
const lines = code.split('\n');
const per = new Map();
const decoded = decode(map.mappings);
decoded.forEach((segs, li) => {
  const lineLen = (lines[li] ?? '').length;
  segs.forEach((seg, i) => {
    if (seg.length < 4) return;
    const next = segs[i + 1];
    const end = next ? next[0] : lineLen;
    const src = map.sources[seg[1]];
    per.set(src, (per.get(src) ?? 0) + Math.max(0, end - seg[0]));
  });
});
const label = (s) => {
  if (process.env.ATTR_RAW) return s.split('node_modules/').pop();
  const nm = s.split('node_modules/').pop();
  if (s.includes('node_modules/')) return `npm:${nm.split('/').slice(0, nm.startsWith('@') ? 2 : 1).join('/')}`;
  const m = s.match(/(apps\/miniapp\/src\/.*|packages\/[^/]+\/src\/.*)$/);
  return m ? m[1] : s;
};
const byFile = new Map();
for (const [s, n] of per) byFile.set(label(s), (byFile.get(label(s)) ?? 0) + n);
const total = [...byFile.values()].reduce((a, b) => a + b, 0);
console.log(`${mapFile.replace(/\.map$/, '')}: ${total} ký tự đã ánh xạ (${code.length} tổng)`);
for (const [k, v] of [...byFile].sort((a, b) => b[1] - a[1]).slice(0, Number(topArg))) console.log(`${String(v).padStart(7)}  ${k}`);
