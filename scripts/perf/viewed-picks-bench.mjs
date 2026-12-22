#!/usr/bin/env node
/**
 * Đo thời gian `GET /products/viewed-picks` từ phía khách (scripts/perf/viewed-picks-p95.sh dựng API + DB tạm rồi gọi tệp này).
 *   node viewed-picks-bench.mjs <API_BASE> <slugs.json> <out.json>
 * Ba lượt:
 *   cold   : tuần tự, mỗi lần một chuỗi slug KHÁC nhau (1–8 slug, trộn danh mục to/nhỏ và hàng khu), nên cache RAM (khoá theo chuỗi slug) luôn trượt;
 *   warm   : tuần tự, lặp lại 20 chuỗi slug (khách Back về Trang chủ, nhiều khách cùng lịch sử);
 *   conc8  : 8 luồng song song, chuỗi slug khác nhau (giờ cao điểm, cache trượt).
 * In p50/p95/p99/max (ms) và số thẻ trả về trung bình. Header x-throttle-bypass (BYPASS) để không chạm trần 300 lượt/phút của khách.
 */
import fs from 'node:fs';

const [base, slugFile, out] = process.argv.slice(2);
const { own, zone } = JSON.parse(fs.readFileSync(slugFile, 'utf8'));
const headers = process.env.BYPASS ? { 'x-throttle-bypass': process.env.BYPASS } : {};
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
function combo() {
  const n = 1 + Math.floor(rand() * 8);
  const s = new Set();
  while (s.size < n) s.add(rand() < 0.2 && zone.length ? pick(zone) : pick(own));
  return [...s].join(',');
}

async function call(slugs) {
  const t = performance.now();
  const res = await fetch(`${base}/products/viewed-picks?slugs=${encodeURIComponent(slugs)}`, { headers });
  const body = await res.json();
  const ms = performance.now() - t;
  if (res.status !== 200) throw new Error(`HTTP ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
  return { ms, n: Array.isArray(body) ? body.length : -1 };
}

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const summary = (rows) => {
  const ms = rows.map((r) => r.ms);
  const r1 = (x) => Math.round(x * 10) / 10;
  return { n: rows.length, p50: r1(pct(ms, 50)), p95: r1(pct(ms, 95)), p99: r1(pct(ms, 99)), max: r1(Math.max(...ms)), avgCards: r1(rows.reduce((a, r) => a + r.n, 0) / rows.length), empty: rows.filter((r) => r.n === 0).length };
};

// Khởi động: JIT, kết nối pool, cấu hình hệ thống vào cache.
for (let i = 0; i < 20; i++) await call(combo());

const cold = [];
for (let i = 0; i < 400; i++) cold.push(await call(combo()));

const keys = Array.from({ length: 20 }, combo);
const warm = [];
for (let i = 0; i < 400; i++) warm.push(await call(keys[i % keys.length]));

const conc = [];
await Promise.all(
  Array.from({ length: 8 }, async () => {
    for (let i = 0; i < 60; i++) conc.push(await call(combo()));
  }),
);

const result = { at: new Date().toISOString(), cold: summary(cold), warm: summary(warm), conc8: summary(conc) };
fs.writeFileSync(out, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
