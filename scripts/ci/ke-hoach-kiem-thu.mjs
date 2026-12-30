/**
 * Quyết định một lượt CI chạy gì (ke-hoach), rồi đối chiếu kết quả với kế hoạch đó (tong-ket). Gọi từ .github/workflows/ci.yml.
 *
 * Nguyên tắc: PR chạy đủ khi và chỉ khi có nhãn `full`; chưa gắn thì kiểm nhanh, hoặc một phần nếu chỉ đụng apps/web hay apps/miniapp.
 * Ngoài PR thì chạy đủ, trừ push main trên SHA đã có dấu xanh đủ.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Tên job và tên bước trong ci.yml mà push main dò lại qua API; test giữ hai bên khớp nhau. */
export const SUMMARY_JOB = 'Tổng kết kiểm thử';
export const FULL_MARK_STEP = 'Dấu xanh đủ trên đúng SHA';
export const unitJobName = (name) => `Test (${name})`;
export const e2eJobName = (name) => `Playwright E2E Tests / test (${name})`;

// Số mảnh tính theo trần 20 job cùng lúc: 16 e2e + 3 Test + kiểm nhanh mở ngay; build chờ kiểm nhanh. Tệp nào vào mảnh nào do chia-e2e.mjs quyết theo thời gian đo.
const shards = (split, n, args = '') => Array.from({ length: n }, (_, i) => ({ name: `${split} ${i + 1}/${n}`, split, zones: '', chia: `${i + 1}/${n}`, args }));
const dbJob = (name, specs) => ({ name, split: 'db', zones: '', chia: '', args: specs.map((s) => `/${s}\\.web\\.spec\\.ts$`).join(' ') });
const E2E_WEB = [
  ...shards('web', 7),
  // Chuỗi ghi DB chạy giao diện web trên API thật nên đi cùng nhóm web. Hai job, mỗi job một DB; trong job vẫn chạy nối tiếp theo thứ tự project.
  // Spec thêm vào DB_SPECS phải vào một trong hai danh sách (test canh).
  dbJob('db 1/2', ['pdp-flash-cls', 'lcp-priority-db', 'home-brand-rails-db']),
  dbJob('db 2/2', ['w181-pdp-media-db', 'event-wheel-real-api', 'eco-swap-pdp-db', 'revenue-guard-real-api', 'pdp-served-fields-db']),
  // Khu Thực phẩm + Hoa BẬT, trên runner và DB riêng: các việc trên vẫn kiểm lúc khu tắt.
  { name: 'khu hoa', split: 'web', zones: '1', chia: '', args: 'tests/guest-flower-checkout.web.spec.ts' },
];
// Ca Mini mock toàn bộ API nên chạy 2 luồng được (web và db dùng chung DB, giữ 1 của playwright.config.ts).
// Mảnh Mini có dòng "N flaky" mà chạy 1 luồng không bị thì bỏ '--workers=2'.
const E2E_MINI = shards('mini', 6, '--workers=2');

const UNIT_SHARDS = 3;
// Mỗi mảnh chạy --shard trên cả bốn gói lớn; các gói chỉ có vài tệp chạy trọn ở mảnh đầu.
const UNIT = Array.from({ length: UNIT_SHARDS }, (_, i) => ({ name: `${i + 1}/${UNIT_SHARDS}`, small: i === 0 }));

function plan(mode, reason, { web, mini, api }) {
  const test = web || mini;
  const e2e = [...(web ? E2E_WEB : []), ...(mini ? E2E_MINI : [])];
  // Dockerfile của api COPY vài tệp trong apps/web/src/lib, nên đổi web cũng có thể làm hỏng image api.
  const docker = [...(api || web ? ['api'] : []), ...(web ? ['web'] : []), ...(api ? ['zalo-bridge'] : [])];
  return {
    mode,
    reason,
    web,
    mini,
    unit: test ? UNIT : [],
    e2e,
    docker,
    // Khoá là id job trong ci.yml.
    jobs: { quick: mode !== 'reuse', unit: test, build: test, e2e: e2e.length > 0, race: api, docker: docker.length > 0 },
  };
}
const full = (reason) => plan('full', reason, { web: true, mini: true, api: true });

/**
 * @param {{ event: string, branch?: string, labels?: string[], draft?: boolean, files?: string[] | null, provenRun?: string | null }} ctx
 * files: đường dẫn đã đổi, null khi không đọc được. provenRun: lượt đã xanh đủ trên đúng SHA này (chỉ dùng cho push).
 */
export function makePlan({ event, branch = '', labels = [], draft = false, files = null, provenRun = null }) {
  if (event === 'push' && provenRun) return plan('reuse', `SHA này đã xanh đủ ở ${provenRun}`, { web: false, mini: false, api: false });
  if (event !== 'pull_request') return full(`sự kiện ${event}`);
  // PR chỉ chạy đủ khi có nhãn `full`: gắn một lần sau khi reviewer GO. Cổng lên bản đòi dấu xanh đủ trên đúng SHA nên lượt kiểm nhanh không lọt.
  if (labels.some((l) => l.toLowerCase() === 'full')) return full('nhãn full');
  const quick = (reason) => plan('quick', reason, { web: false, mini: false, api: false });
  if (/release/i.test(branch)) return quick('nhánh release chưa gắn nhãn full');
  if (draft === true) return quick('PR nháp của nhánh lẻ');
  if (!files?.length) return quick('không đọc được danh sách tệp đổi, chưa gắn nhãn full');

  const web = files.some((f) => f.startsWith('apps/web/'));
  const mini = files.some((f) => f.startsWith('apps/miniapp/'));
  const other = files.find((f) => !f.startsWith('apps/web/') && !f.startsWith('apps/miniapp/'));
  if (other) return quick(`có đổi ngoài apps/web và apps/miniapp, chưa gắn nhãn full: ${other}`);
  return plan('partial', `chỉ đổi ${[web && 'apps/web', mini && 'apps/miniapp'].filter(Boolean).join(' và ')}`, { web, mini, api: false });
}

/**
 * Lỗi của lượt; mảng rỗng là xanh. Job cần chạy phải success, job không cần phải skipped: bỏ qua ngoài kế hoạch là lỗi.
 * @param {ReturnType<typeof makePlan> | null} p
 * @param {Record<string, { result: string }>} needs context `needs` của job tổng kết
 */
export function findFailures(p, needs) {
  if (needs.plan?.result !== 'success' || !p?.jobs) return [`plan: ${needs.plan?.result ?? 'không có kết quả'}, không có kế hoạch để đối chiếu`];
  const failures = [];
  for (const [job, required] of Object.entries(p.jobs)) {
    const result = needs[job]?.result ?? 'không có kết quả';
    const expected = required ? 'success' : 'skipped';
    if (result !== expected) failures.push(`${job}: ${result}, phải là ${expected}`);
  }
  for (const job of Object.keys(needs)) if (job !== 'plan' && !(job in p.jobs)) failures.push(`${job}: không có trong kế hoạch`);
  return failures;
}

/**
 * Lỗi theo từng mảnh Test và e2e. `needs.unit`, `needs.e2e` chỉ có một kết quả gộp cho cả ma trận, nên ma trận thiếu mảnh vẫn báo success.
 * @param {ReturnType<typeof makePlan>} p
 * @param {{ name: string, conclusion: string | null }[]} jobs các job của lượt này, đọc từ API
 */
export function findShardFailures(p, jobs) {
  const expected = [...p.unit.map((s) => unitJobName(s.name)), ...p.e2e.map((s) => e2eJobName(s.name))];
  if (!expected.length) return [];
  const failures = [];
  for (const name of expected) {
    const found = jobs.filter((j) => j.name === name);
    if (found.length !== 1) failures.push(`${name}: có ${found.length} job, phải đúng 1`);
    else if (found[0].conclusion !== 'success') failures.push(`${name}: ${found[0].conclusion ?? 'chưa có kết quả'}, phải là success`);
  }
  const isShard = (name) => name.startsWith('Test (') || name.startsWith(e2eJobName('').slice(0, -1));
  for (const j of jobs) if (isShard(j.name) && !expected.includes(j.name)) failures.push(`${j.name}: mảnh không có trong kế hoạch`);
  return failures;
}

/**
 * Tìm lượt ci.yml đã xanh đủ trên đúng SHA. Dấu là một bước chỉ chạy khi lượt đủ, xanh, và cây mã đã kiểm trùng cây của SHA đó.
 * @param {(path: string) => Promise<any>} getJson
 */
export async function findProvenRun(getJson, repo, sha) {
  const { workflow_runs: runs } = await getJson(`/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&status=success&per_page=50`);
  for (const run of runs) {
    if (run.head_sha !== sha || run.head_repository?.full_name !== repo) continue;
    const { jobs } = await getJson(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`);
    const summary = jobs.find((j) => j.name === SUMMARY_JOB && j.conclusion === 'success');
    if (summary?.steps?.some((s) => s.name === FULL_MARK_STEP && s.conclusion === 'success')) return run.html_url;
  }
  return null;
}

/** Commit đang checkout là commit gộp của PR (fetch-depth 2), cha thứ nhất là nhánh gốc. --no-renames để tệp dời đi vẫn hiện đường dẫn cũ. */
function changedFiles() {
  try {
    return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split('\0')
      .filter(Boolean);
  } catch (e) {
    console.log(`::warning::Không đọc được tệp đổi, chạy đủ: ${e.message}`);
    return null;
  }
}

async function getJson(path) {
  const res = await fetch(`${process.env.GITHUB_API_URL}${path}`, {
    headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

/**
 * Trạng thái nháp và nhãn HIỆN TẠI của PR. Payload giữ nguyên lúc sự kiện nổ: chạy lại một lượt nháp cũ, hoặc `opened` tới sau `labeled`,
 * sẽ chọn mức thấp hơn mức PR đang cần. Không gọi được API thì dùng payload.
 * @param {(path: string) => Promise<any>} getJson
 */
export async function currentPr(getJson, repo, pr) {
  try {
    const { draft, labels } = await getJson(`/repos/${repo}/pulls/${pr.number}`);
    return { ...pr, draft, labels };
  } catch (e) {
    console.log(`::warning::Không đọc được trạng thái PR hiện tại, dùng payload của sự kiện: ${e.message}`);
    return pr;
  }
}

const report = (line) => {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n`);
};
const describe = (p) => `Mức ${p.mode} (${p.reason}). Chạy: ${Object.keys(p.jobs).filter((j) => p.jobs[j]).join(', ') || 'không job nào'}.`;

async function main(command) {
  if (command === 'ke-hoach') {
    const event = process.env.GITHUB_EVENT_NAME;
    const payload = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).pull_request;
    const pr = payload && (await currentPr(getJson, process.env.GITHUB_REPOSITORY, payload));
    let provenRun = null;
    if (event === 'push') {
      try {
        provenRun = await findProvenRun(getJson, process.env.GITHUB_REPOSITORY, process.env.GITHUB_SHA);
      } catch (e) {
        console.log(`::warning::Không xác nhận được lượt xanh cũ, chạy đủ: ${e.message}`);
      }
    }
    const p = makePlan({
      event,
      branch: pr?.head.ref,
      labels: pr?.labels.map((l) => l.name),
      draft: pr?.draft,
      files: pr ? changedFiles() : null,
      provenRun,
    });
    report(describe(p));
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `plan=${JSON.stringify(p)}\n`);
    return;
  }
  if (command === 'tong-ket') {
    const p = process.env.PLAN ? JSON.parse(process.env.PLAN) : null;
    const failures = findFailures(p, JSON.parse(process.env.NEEDS));
    if (p?.unit?.length) {
      try {
        const { jobs } = await getJson(`/repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}/jobs?per_page=100`);
        failures.push(...findShardFailures(p, jobs));
      } catch (e) {
        failures.push(`không đọc được kết quả từng mảnh (chỉ job này đỏ thì bấm "Re-run failed jobs"): ${e.message}`);
      }
    }
    if (p) report(describe(p));
    if (p?.mode === 'quick') console.log('::notice title=Chỉ kiểm nhanh::PR nháp: chưa chạy test nào. Xanh ở đây không có nghĩa là test đã qua.');
    for (const f of failures) {
      console.log(`::error title=${SUMMARY_JOB}::${f}`);
      report(`ĐỎ: ${f}`);
    }
    if (failures.length) process.exitCode = 1;
    else report('XANH theo đúng kế hoạch.');
    return;
  }
  throw new Error(`Lệnh lạ "${command}", chỉ nhận: ke-hoach, tong-ket`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2]);
