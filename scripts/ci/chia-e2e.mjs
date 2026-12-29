/**
 * Chia spec e2e cho các mảnh CI theo THỜI GIAN đo được (e2e-thoi-gian.json, giây mỗi tệp). `--shard` của Playwright chia theo số ca nên mảnh
 * Mini lệch nhau gần gấp đôi. Danh sách tệp lấy từ `playwright test --list`, nên tệp mới tự vào một mảnh dù chưa có số đo.
 * Dùng trong e2e.yml: `node scripts/ci/chia-e2e.mjs <web|mini> <i/n>` in ra tham số tệp cho `playwright test`.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Xếp tệp nặng trước, mỗi tệp vào mảnh đang nhẹ nhất. Mọi mảnh chạy riêng phải tính ra cùng một kết quả.
 * @param {Record<string, number>} count số ca của từng tệp
 * @param {Record<string, number>} seconds số đo; tệp chưa đo tính số ca nhân thời gian trung bình một ca
 * @returns {string[][]}
 */
export function chia(count, seconds, n) {
  const names = Object.keys(count);
  if (names.length < n) throw new Error(`Chỉ có ${names.length} tệp cho ${n} mảnh`);
  const measured = names.filter((f) => f in seconds);
  const perTest = measured.length ? measured.reduce((s, f) => s + seconds[f], 0) / measured.reduce((s, f) => s + count[f], 0) : 1;
  const weight = (f) => seconds[f] ?? count[f] * perTest;
  const bins = Array.from({ length: n }, () => ({ total: 0, files: [] }));
  for (const f of names.sort((a, b) => weight(b) - weight(a) || byName(a, b))) {
    const bin = bins.reduce((min, b) => (b.total < min.total || (b.total === min.total && b.files.length < min.files.length) ? b : min));
    bin.total += weight(f);
    bin.files.push(f);
  }
  return bins.map((b) => b.files.sort(byName));
}

/** Playwright coi tham số là regex khớp vào đường dẫn tuyệt đối. */
export const thamSo = (file) => `/${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;

/** Số ca của từng tệp trong báo cáo `--list --reporter=json`. */
export function demCa(report) {
  const count = {};
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) count[suite.file] = (count[suite.file] ?? 0) + spec.tests.length;
    for (const child of suite.suites ?? []) walk(child);
  };
  report.suites.forEach(walk);
  return count;
}

function main(split, shard) {
  const [i, n] = (shard ?? '').split('/').map(Number);
  if (!(i >= 1 && i <= n)) throw new Error(`Mảnh lạ "${shard}", cần dạng i/n`);
  const out = execFileSync('pnpm', ['--filter', '@tubutree/e2e', 'exec', 'playwright', 'test', '--list', '--reporter=json'], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, E2E_SPLIT: split },
  });
  const report = JSON.parse(out);
  if (report.errors?.length) throw new Error(`playwright --list lỗi: ${report.errors[0].message}`);
  const count = demCa(report);
  const seconds = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'e2e-thoi-gian.json'), 'utf8'))[split] ?? {};
  const files = chia(count, seconds, n)[i - 1];
  console.error(`Mảnh ${split} ${shard}: ${files.length} tệp, ${files.reduce((s, f) => s + count[f], 0)} ca`);
  console.log(files.map(thamSo).join(' '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv[2], process.argv[3]);
