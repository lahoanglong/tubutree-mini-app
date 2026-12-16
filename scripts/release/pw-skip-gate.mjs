#!/usr/bin/env node
// Cổng "ca bị bỏ qua" của bước pw-web (scripts/release/pre-submit-check.sh). Playwright tính ca bỏ qua là "không lỗi", nên cổng đạt trong khi cả spec không chạy
// (cam-nang.web.spec tự bỏ qua khi Next không đọc API giả: 3 ca cũ hỏng từ 09/12 mà không ai thấy). Cổng đọc báo cáo JSON, xếp từng lý do vào nhóm theo
// apps/e2e/skip-rules.json (a = đúng ý, b = thiếu môi trường, c = không rõ) và đỏ khi:
//   1. có ca nhóm b bỏ qua trong lượt chạy riêng của nhóm b (bước pw-web-env: API giả, DB tạm + cờ, Cloudinary giả), hay ca nào ở đó lỗi;
//   2. lượt pw-web chính có ca nhóm b bỏ qua mà spec đó không chạy được (có ca đạt) ở lượt riêng nào: nhóm b mới xuất hiện chưa ai dựng môi trường;
//   3. tổng ca bỏ qua, hay số ca bỏ qua của một spec, hay số ca nhóm c vượt mốc ở apps/e2e/skip-baseline.json (ghi mốc mới có chủ đích bằng `record`).
//   node scripts/release/pw-skip-gate.mjs check <main.json> <skip-rules.json> <skip-baseline.json> [env1.json env2.json ...]
//   node scripts/release/pw-skip-gate.mjs record <main.json> <skip-rules.json> <skip-baseline.json>   (ghi mốc từ lượt chính hiện tại)
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Mọi ca của báo cáo JSON Playwright: { file, title, project, status, reason } (status: expected | skipped | unexpected | flaky). */
export function collectTests(report) {
  const rows = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const last = t.results?.[t.results.length - 1] ?? {};
        const note = [...(t.annotations ?? []), ...(last.annotations ?? [])].find((a) => a.type === 'skip' || a.type === 'fixme');
        rows.push({ file: spec.file, title: spec.title, project: t.projectName, status: t.status, reason: note?.description ?? '' });
      }
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const s of report.suites ?? []) walk(s);
  return rows;
}

/** Nhóm của một lý do: luật đầu khớp thì thắng; không luật nào khớp là nhóm c. */
export function classify(reason, rules) {
  for (const r of rules.rules) if (new RegExp(r.match).test(reason)) return { group: r.group, kind: r.kind, runner: r.runner ?? null };
  return { group: 'c', kind: 'khong-ro', runner: null };
}

const skippedOf = (tests) => tests.filter((t) => t.status === 'skipped');

/** Số bỏ qua của một lượt chính: tổng, theo spec, theo nhóm. */
export function tally(tests, rules) {
  const skipped = skippedOf(tests);
  const bySpec = {};
  const byGroup = { a: 0, b: 0, c: 0 };
  for (const t of skipped) {
    bySpec[t.file] = (bySpec[t.file] ?? 0) + 1;
    byGroup[classify(t.reason, rules).group] += 1;
  }
  return { total: skipped.length, ran: tests.length - skipped.length, bySpec, byGroup };
}

/** Phán quyết cổng. `envRuns`: mảng các danh sách ca của từng lượt riêng nhóm b. */
export function verdict({ main, envRuns, baseline, rules }) {
  const problems = [];
  const m = tally(main, rules);
  if (main.length === 0 || m.ran === 0) problems.push('lượt pw-web chính không có ca nào chạy');

  const env = envRuns.flat();
  const envBad = env.filter((t) => t.status === 'unexpected').length;
  const envSkippedB = skippedOf(env).filter((t) => classify(t.reason, rules).group === 'b');
  if (envBad > 0) problems.push(`${envBad} ca lỗi trong lượt riêng nhóm b`);
  for (const [file, n] of Object.entries(count(envSkippedB))) problems.push(`nhóm b vẫn bỏ qua trong lượt riêng: ${file} (${n} ca; lý do "${envSkippedB.find((t) => t.file === file).reason.slice(0, 80)}")`);

  const ranInEnv = new Set(env.filter((t) => t.status === 'expected').map((t) => t.file));
  const mainB = skippedOf(main).filter((t) => classify(t.reason, rules).group === 'b');
  const uncovered = Object.entries(count(mainB)).filter(([file]) => !ranInEnv.has(file));
  for (const [file, n] of uncovered) problems.push(`nhóm b chưa có lượt chạy riêng: ${file} (${n} ca bỏ qua ở lượt chính, không ca nào chạy ở lượt riêng)`);

  if (m.total > baseline.total) problems.push(`tổng ca bỏ qua ${m.total} > mốc ${baseline.total}`);
  if (m.byGroup.c > (baseline.byGroup?.c ?? 0)) problems.push(`ca bỏ qua không rõ lý do (nhóm c) ${m.byGroup.c} > mốc ${baseline.byGroup?.c ?? 0}`);
  for (const [file, n] of Object.entries(m.bySpec)) {
    const base = baseline.bySpec[file] ?? 0;
    if (n > base) problems.push(`${file}: bỏ qua ${n} ca > mốc ${base}`);
  }
  return { ok: problems.length === 0, problems, tally: m, envRan: ranInEnv.size, envSkippedB: envSkippedB.length };
}

function count(tests) {
  const r = {};
  for (const t of tests) r[t.file] = (r[t.file] ?? 0) + 1;
  return r;
}

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

function check(mainFile, rulesFile, baselineFile, ...envFiles) {
  const rules = readJson(rulesFile);
  const v = verdict({ main: collectTests(readJson(mainFile)), envRuns: envFiles.map((f) => collectTests(readJson(f))), baseline: readJson(baselineFile), rules });
  const t = v.tally;
  console.log(`  pw-web chính: ${t.ran} chạy, ${t.total} bỏ qua (a ${t.byGroup.a}, b ${t.byGroup.b}, c ${t.byGroup.c}); lượt riêng nhóm b: ${v.envRan} spec chạy được, ${v.envSkippedB} ca nhóm b còn bỏ qua`);
  for (const p of v.problems) console.log(`  - ${p}`);
  console.log(`${v.ok ? 'ĐẠT' : 'KHÔNG ĐẠT'}  ca bỏ qua pw-web: ${t.total}/${readJson(baselineFile).total} (mốc), ${v.problems.length} vấn đề`);
  return v.ok ? 0 : 1;
}

function record(mainFile, rulesFile, baselineFile) {
  const rules = readJson(rulesFile);
  const t = tally(collectTests(readJson(mainFile)), rules);
  const baseline = { comment: 'Mốc ca bỏ qua của lượt pw-web chính (pw-skip-gate.mjs record). Chỉ ghi mốc mới có chủ đích, kèm lý do ở waves/tubu/pw-web-bo-qua.md.', total: t.total, byGroup: t.byGroup, bySpec: Object.fromEntries(Object.entries(t.bySpec).sort()) };
  fs.writeFileSync(baselineFile, `${JSON.stringify(baseline, null, 2)}\n`);
  console.log(`đã ghi mốc ${t.total} ca bỏ qua (a ${t.byGroup.a}, b ${t.byGroup.b}, c ${t.byGroup.c}) vào ${baselineFile}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const [cmd, ...args] = process.argv.slice(2);
  const fn = { check, record }[cmd];
  if (!fn) {
    console.error('dùng: check <main.json> <skip-rules.json> <skip-baseline.json> [env.json...] | record <main.json> <skip-rules.json> <skip-baseline.json>');
    process.exit(2);
  }
  try {
    process.exit(fn(...args));
  } catch (e) {
    console.error(`KHÔNG ĐẠT  pw-skip-gate ${cmd}: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
