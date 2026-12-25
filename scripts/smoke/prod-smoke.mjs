#!/usr/bin/env node
// Khói PROD sau mỗi lần phát hành (tubu-w58-01). CHỈ ĐỌC: mọi lời gọi ra mạng là GET/HEAD, không đăng nhập, không ghi gì lên PROD.
// Trình duyệt thật (Playwright) mở từng trang ở 360 và 375px; mọi yêu cầu không phải GET/HEAD/OPTIONS bị CHẶN tại trình duyệt (không tới máy chủ) và chỉ được đếm.
//   node scripts/smoke/prod-smoke.mjs [--web https://tubutree.com] [--api https://api.tubutree.com] [--widths 360,375] [--expect <khoá>=<giá trị> ...]
// Kiểm:
//   Trang chủ, /dang-nhap (chạm được ô Email), /quet-ma, /vuon-xanh, một trang sản phẩm (lấy từ sitemap): HTTP 200, 0 lỗi console, 0 request hỏng
//     (kể cả HTTP >= 400), 0 cuộn ngang, ở từng khổ. Chunk `/_next/static/` và ảnh bị huỷ (ERR_ABORTED) được tải lại một lần bằng GET: tải được thì bỏ qua.
//   GET <api>/api/config/public: JSON, emailLoginConfigured (boolean), seasonalTheme (none|christmas|tet); --expect so giá trị.
//   GET <web>/sitemap.xml: urlset, đủ địa chỉ, cùng gốc với web, có trang chủ và sản phẩm.
//   zmp CLI: ghi số bản CLI nếu có. zmp 4.x không có lệnh chỉ đọc nào cho số bản Testing, nên mục này chỉ báo, không bao giờ làm đỏ.
// Thoát 0 khi mọi mục đạt, 1 khi có mục không đạt, 2 khi sai đối số. Cuối cùng in đúng 6 dòng tóm tắt. KHÔNG đọc `.env`, KHÔNG dùng ZMP_TOKEN.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_WEB = 'https://tubutree.com';
export const DEFAULT_API = 'https://api.tubutree.com';
export const DEFAULT_WIDTHS = [360, 375];
export const SEASONAL_THEMES = ['none', 'christmas', 'tet'];
/** Khoá cấu hình công khai được phép so bằng --expect (giá trị true/false là boolean, còn lại là chữ). */
export const EXPECT_KEYS = ['emailLoginConfigured', 'seasonalTheme', 'webGuestCheckoutEnabled'];
/** Sàn tối thiểu của sitemap: PROD có hàng trăm địa chỉ, dưới sàn này là sitemap hỏng hay rỗng chứ không phải catalogue nhỏ. */
export const MIN_SITEMAP_LOCS = 30;
/** Số ký tự chữ tối thiểu của một trang đã dựng (khung chờ hay lỗi dữ liệu thường ngắn hơn nhiều). */
export const MIN_PAGE_TEXT = 40;
const FETCH_TIMEOUT_MS = 20_000;
const NAV_TIMEOUT_MS = 45_000;
const IDLE_TIMEOUT_MS = 10_000;
const QUIET_MS = 500;
const TAP_TIMEOUT_MS = 5_000;
const NO_EMAIL_INPUT = 'không thấy ô Email (input[type=email])';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function parseArgs(argv) {
  const out = { web: DEFAULT_WEB, api: '', widths: DEFAULT_WIDTHS, expect: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--web') out.web = argv[++i] ?? '';
    else if (a === '--api') out.api = argv[++i] ?? '';
    else if (a === '--widths') {
      out.widths = String(argv[++i] ?? '')
        .split(',')
        .map((n) => Number(n));
      if (out.widths.length === 0 || out.widths.some((n) => !Number.isInteger(n) || n < 280 || n > 1024)) throw new Error('--widths cần dạng 360,375 (số nguyên 280..1024)');
    } else if (a === '--expect') {
      const raw = String(argv[++i] ?? '');
      const eq = raw.indexOf('=');
      const k = eq < 0 ? raw : raw.slice(0, eq);
      const v = eq < 0 ? '' : raw.slice(eq + 1);
      if (!EXPECT_KEYS.includes(k) || v === '') throw new Error(`--expect cần dạng <${EXPECT_KEYS.join('|')}>=<giá trị>, nhận "${raw}"`);
      out.expect[k] = v === 'true' ? true : v === 'false' ? false : v;
    } else throw new Error(`đối số không biết: ${a}`);
  }
  if (!/^https?:\/\//.test(out.web)) throw new Error('--web phải là url http(s)');
  out.web = out.web.replace(/\/+$/, '');
  // Web PROD và API PROD ở hai host; web khác (máy dev, bản xem thử) thì mặc định gọi API cùng host với web.
  out.api = (out.api || (out.web === DEFAULT_WEB ? DEFAULT_API : out.web)).replace(/\/+$/, '');
  if (!/^https?:\/\//.test(out.api)) throw new Error('--api phải là url http(s)');
  return out;
}

/** Địa chỉ trong `<loc>`: giải mã năm thực thể XML và bỏ khoảng trắng. */
export function parseSitemapLocs(xml) {
  const locs = [];
  for (const m of xml.matchAll(/<loc>\s*([^<]*?)\s*<\/loc>/g)) {
    locs.push(m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
  }
  return locs;
}

/** Trang sản phẩm đầu tiên trong sitemap (thứ tự sitemap cố định nên lần nào cũng chọn cùng một trang), hoặc null. */
export function pickPdpPath(locs) {
  for (const loc of locs) {
    try {
      const u = new URL(loc);
      if (/^\/san-pham\/[^/]+$/.test(u.pathname)) return u.pathname;
    } catch {
      // địa chỉ hỏng: bỏ, mục sitemap tự báo
    }
  }
  return null;
}

export function judgeSitemap(res, webOrigin) {
  if (res.status !== 200) return { ok: false, detail: `HTTP ${res.status}` };
  if (!/<urlset[\s>]/.test(res.text)) return { ok: false, detail: 'không có <urlset>' };
  const locs = parseSitemapLocs(res.text);
  const problems = [];
  if (locs.length < MIN_SITEMAP_LOCS) problems.push(`chỉ ${locs.length} địa chỉ (sàn ${MIN_SITEMAP_LOCS})`);
  const origin = new URL(webOrigin).origin;
  const foreign = locs.filter((l) => {
    try {
      return new URL(l).origin !== origin;
    } catch {
      return true;
    }
  });
  if (foreign.length > 0) problems.push(`${foreign.length} địa chỉ lệch gốc ${origin} (vd ${foreign[0]})`);
  const hasHome = locs.some((l) => l === origin || l === `${origin}/`);
  if (!hasHome) problems.push('thiếu trang chủ');
  const pdp = pickPdpPath(locs);
  if (!pdp) problems.push('không có trang sản phẩm /san-pham/<slug>');
  return {
    ok: problems.length === 0,
    detail: problems.length === 0 ? `${locs.length} địa chỉ, có trang chủ và sản phẩm (chọn ${pdp})` : problems.join('; '),
    count: locs.length,
    pdp,
  };
}

export function judgeConfig(res, expect = {}) {
  if (res.status !== 200) return { ok: false, detail: `HTTP ${res.status}` };
  let cfg;
  try {
    cfg = JSON.parse(res.text);
  } catch {
    return { ok: false, detail: 'thân không phải JSON' };
  }
  if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) return { ok: false, detail: 'thân JSON không phải đối tượng' };
  const want = { emailLoginConfigured: true, ...expect };
  const problems = [];
  if (typeof cfg.emailLoginConfigured !== 'boolean') problems.push(`emailLoginConfigured không phải boolean (${JSON.stringify(cfg.emailLoginConfigured)})`);
  if (typeof cfg.seasonalTheme !== 'string' || !SEASONAL_THEMES.includes(cfg.seasonalTheme)) problems.push(`seasonalTheme lạ (${JSON.stringify(cfg.seasonalTheme)})`);
  for (const [k, v] of Object.entries(want)) {
    if (cfg[k] !== v) problems.push(`${k}=${JSON.stringify(cfg[k])}, chờ ${JSON.stringify(v)}`);
  }
  const show = ['emailLoginConfigured', 'seasonalTheme', 'webGuestCheckoutEnabled'].map((k) => `${k}=${JSON.stringify(cfg[k])}`).join(', ');
  return { ok: problems.length === 0, detail: problems.length === 0 ? show : `${problems.join('; ')} | ${show}`, cfg };
}

/**
 * Phán một lượt mở trang. `audit` do `auditPage` đo: status, console, pageErrors, failed, bad, scrollWidth, clientWidth, emailForm.
 * `needEmailForm`: trang /dang-nhap phải có ô Email (khi cấu hình công khai báo đã cấu hình Email).
 */
/** Đường dẫn không dấu `/` cuối (trừ gốc), để so trang đã mở với trang trình duyệt dừng lại. */
export function pathOf(url) {
  const p = new URL(url).pathname;
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

export function judgePage(audit, { needEmailForm = false } = {}) {
  const problems = [];
  if (audit.status !== 200) problems.push(`HTTP ${audit.status}`);
  if (audit.console.length > 0) problems.push(`${audit.console.length} lỗi console: ${audit.console.slice(0, 3).join(' | ')}`);
  if (audit.pageErrors.length > 0) problems.push(`${audit.pageErrors.length} lỗi script: ${audit.pageErrors.slice(0, 3).join(' | ')}`);
  const bad = [...audit.failed, ...audit.bad];
  if (bad.length > 0) problems.push(`${bad.length} request hỏng: ${bad.slice(0, 3).join(' | ')}`);
  if (audit.scrollWidth > audit.clientWidth) problems.push(`cuộn ngang: rộng ${audit.scrollWidth}px > khung ${audit.clientWidth}px`);
  if (needEmailForm && !audit.emailForm) problems.push(audit.loginProblem || NO_EMAIL_INPUT);
  const wantPath = pathOf(audit.url);
  if (audit.finalPath !== wantPath) problems.push(`chuyển hướng: mở ${wantPath} nhưng dừng ở ${audit.finalPath}`);
  if (audit.textLength < MIN_PAGE_TEXT || audit.controls < 1) problems.push(`trang gần như trống: ${audit.textLength} ký tự chữ, ${audit.controls} điều khiển`);
  return { ok: problems.length === 0, problems };
}

/** Đúng 6 dòng chữ cho người đọc: dòng đầu là ngữ cảnh, dòng cuối là kết luận. */
export function summaryLines(opts, outcome, when) {
  const { results, facts } = outcome;
  const bad = results.filter((r) => r.ok === false).length;
  const p = facts.pages;
  const lines = [];
  lines.push(`Khói PROD chỉ đọc ${opts.web} lúc ${when}`);
  lines.push(
    `Trang: ${p.ok}/${p.total} lượt đạt (${p.paths} trang x khổ ${opts.widths.join(', ')}px); lỗi console ${p.console}, request hỏng ${p.failed}, cuộn ngang ${p.sideways}, ghi bị chặn ${p.blocked}`,
  );
  lines.push(`Cấu hình: ${facts.config || 'chưa đọc được'}`);
  lines.push(`Sitemap: ${facts.sitemap || 'chưa đọc được'}`);
  lines.push(`ZMP Testing: ${facts.zmp || 'chưa kiểm'}`);
  lines.push(bad === 0 ? `Kết quả: ĐẠT, ${results.filter((r) => r.ok === true).length} mục, thoát 0` : `Kết quả: KHÔNG ĐẠT, ${bad} mục đỏ, thoát 1`);
  return lines;
}

/** Lời gọi duy nhất ra mạng ngoài trình duyệt: luôn GET, không gửi thân hay cookie. Mặc định không theo chuyển hướng: cấu hình và sitemap phải trả lời đúng tại chỗ. */
export async function get(url, accept, redirect = 'manual') {
  const res = await fetch(url, {
    method: 'GET',
    redirect,
    headers: { accept, 'accept-encoding': 'identity', 'user-agent': 'tubu-prod-smoke/1 (read-only)' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const body = Buffer.from(await res.arrayBuffer());
  return { status: res.status, bytes: body.length, type: res.headers.get('content-type') ?? '', text: body.toString('utf8') };
}

/** zmp CLI: chỉ hỏi số bản (`zmp --version`), không đăng nhập, không đọc token. */
export function probeZmp(run = spawnSync) {
  const r = run('zmp', ['--version'], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, FORCE_COLOR: '0' } });
  if (r.error || r.status !== 0) return 'không có zmp CLI trên máy này: bỏ qua';
  const m = /Version:\s*(\S+)/.exec(String(r.stdout)) ?? /^\s*(\d+\.\d+\.\d+)\s*$/m.exec(String(r.stdout));
  return `zmp CLI ${m ? m[1] : 'có (không đọc được số bản)'}; zmp 4.x không có lệnh chỉ đọc cho số bản Testing nên bỏ qua`;
}

/** Tệp tĩnh của Next (chunk JS, CSS): `/_next/static/…` ở đường dẫn, không tính chuỗi đó nằm trong query. */
export function isNextStatic(url) {
  try {
    return new URL(url).pathname.startsWith('/_next/static/');
  } catch {
    return false;
  }
}

/**
 * Next huỷ yêu cầu nạp trước của <Link> khi liên kết trượt khỏi khung nhìn, trang chuyển cảnh hay smoke đóng trang: trình duyệt báo ERR_ABORTED dù máy
 * chủ không lỗi. Hai loại: dữ liệu RSC (`?_rsc=`) và chunk JS/CSS của route đích (`/_next/static/…`, nạp trước theo link trên trang). Chunk tĩnh
 * không được miễn thẳng: `recheckAborted` tải lại nó, cũng như ảnh bị huỷ. ERR_ABORTED của API vẫn tính là hỏng.
 */
export function isCancelledPrefetch(url, errorText) {
  if (!errorText.includes('ERR_ABORTED')) return false;
  return /[?&]_rsc=/.test(url) || isNextStatic(url);
}

function staticProblem(r) {
  return r.status === 200 ? null : `HTTP ${r.status}`;
}

function imageProblem(r) {
  if (r.status !== 200) return `HTTP ${r.status}`;
  if (!/^image\//i.test(r.type ?? '')) return `không phải ảnh (${r.type || 'không có content-type'})`;
  return r.bytes > 0 ? null : 'ảnh rỗng';
}

/**
 * Chunk `/_next/static/` hay ảnh bị huỷ chỉ được bỏ qua khi tải lại đúng địa chỉ đó (GET) ra 200, và với ảnh thì phải ra đúng một ảnh. Thứ trang cần mà
 * máy chủ treo hay mất thì lần tải lại cũng hỏng, và vẫn tính là request hỏng. `seen` giữ kết quả theo địa chỉ để mỗi địa chỉ chỉ tải lại một lần
 * trong cả lượt smoke. Ảnh đi theo chuyển hướng như trình duyệt, vì API ảnh trả 302 về ảnh gốc khi bận. Trả về số ảnh đã tải lại được.
 */
export async function recheckAborted(audit, fetchGet, seen = new Map()) {
  const recheck = (urls, accept, redirect, problemOf) =>
    Array.from(new Set(urls ?? []), (url) => {
      if (!seen.has(url)) seen.set(url, fetchGet(url, accept, redirect).then(problemOf, (e) => (e instanceof Error ? e.message : String(e))));
      return { url, why: seen.get(url) };
    });
  const failures = async (checks) => {
    let ok = 0;
    for (const { url, why } of checks) {
      const problem = await why;
      if (problem) audit.failed.push(`GET ${url} net::ERR_ABORTED, tải lại: ${problem}`);
      else ok++;
    }
    return ok;
  };
  const statics = recheck(audit.abortedStatic, '*/*', 'manual', staticProblem);
  const images = recheck(audit.abortedImages, 'image/avif,image/webp,image/*,*/*;q=0.8', 'follow', imageProblem);
  await failures(statics);
  return failures(images);
}

/**
 * Chờ tới khi không còn yêu cầu đọc nào đang bay suốt `QUIET_MS`, tối đa `IDLE_TIMEOUT_MS`. `waitForLoadState('networkidle')` trả về ngay khi trang đã
 * yên một lần từ trước, nên không thấy ảnh và API mà việc cuộn vừa gọi; rời trang lúc đó là chính smoke huỷ chúng.
 */
async function waitForReads(page, pending) {
  const end = Date.now() + IDLE_TIMEOUT_MS;
  let quietSince = Date.now();
  while (Date.now() < end) {
    if (pending.size > 0) quietSince = Date.now();
    else if (Date.now() - quietSince >= QUIET_MS) return;
    await page.waitForTimeout(50);
  }
}

/**
 * Khách có chạm được các lối đăng nhập không; trả về câu lỗi, '' là đạt. Ô Email hiện sẵn, hoặc sau khi bấm "Dùng email" (cờ `auth.login_zalo_first`).
 * Chạm thử (`trial`) chỉ kiểm nút không bị che, không phát click, nên không rời trang sang Zalo.
 */
async function loginProblemOf(page) {
  const input = page.locator('input[type="email"]').first();
  const opener = page.getByRole('button', { name: 'Dùng email', exact: true });
  const zalo = page.getByRole('button', { name: /^(Đăng nhập với Zalo|Thử đăng nhập Zalo)$/ }).first();
  const tap = (target, name, options = {}) => target.click({ timeout: TAP_TIMEOUT_MS, ...options }).then(() => '', () => `không chạm được ${name}`);
  const shown = await input.or(opener).first().waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false);
  if (!shown) return NO_EMAIL_INPUT;
  const zaloProblem = (await zalo.isVisible()) ? await tap(zalo, `nút "${(await zalo.innerText()).trim()}"`, { trial: true }) : '';
  if (zaloProblem) return zaloProblem;
  if (!(await input.isVisible())) {
    const openProblem = await tap(opener, 'nút "Dùng email"');
    if (openProblem) return openProblem;
    if (!(await input.waitFor({ state: 'visible', timeout: TAP_TIMEOUT_MS }).then(() => true, () => false))) return NO_EMAIL_INPUT;
  }
  return tap(input, 'ô Email (input[type=email])', { trial: true });
}

/**
 * Mở một trang trong `context` (đã chặn ghi) và đo. Mọi yêu cầu không phải GET/HEAD/OPTIONS đã bị route của context chặn, nên không bao giờ tới PROD.
 * `blocked` (Set các "METHOD url") để loại lỗi do chính ta chặn khỏi danh sách lỗi.
 */
export async function auditPage(context, blocked, url, { waitEmailForm = false } = {}) {
  const page = await context.newPage();
  const audit = { url, status: 0, console: [], pageErrors: [], failed: [], bad: [], abortedStatic: [], abortedImages: [], scrollWidth: 0, clientWidth: 0, emailForm: false, finalPath: '', textLength: 0, controls: 0 };
  const blockedUrls = () => new Set(Array.from(blocked, (k) => k.slice(k.indexOf(' ') + 1)));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const where = msg.location().url;
    if (/ERR_BLOCKED_BY_CLIENT/.test(msg.text()) && blockedUrls().has(where)) return;
    audit.console.push(`${msg.text().slice(0, 160)}${where ? ` (${where})` : ''}`);
  });
  page.on('pageerror', (e) => audit.pageErrors.push(String(e.message).slice(0, 200)));
  const pending = new Set();
  page.on('request', (req) => {
    if (SAFE_METHODS.has(req.method())) pending.add(req);
  });
  page.on('requestfinished', (req) => pending.delete(req));
  page.on('requestfailed', (req) => {
    pending.delete(req);
    const why = req.failure()?.errorText ?? '';
    if (why.includes('ERR_BLOCKED_BY_CLIENT') && blockedUrls().has(req.url())) return;
    // Mọi yêu cầu ghi đều bị ta chặn; lúc rời trang Chromium báo chúng ERR_ABORTED (fetch keepalive) thay vì ERR_BLOCKED_BY_CLIENT. Vẫn là ghi bị chặn, không phải trang hỏng.
    if (!SAFE_METHODS.has(req.method())) {
      blocked.add(`${req.method()} ${req.url()}`);
      return;
    }
    if (isCancelledPrefetch(req.url(), why)) {
      if (isNextStatic(req.url())) audit.abortedStatic.push(req.url());
      return;
    }
    if (why.includes('ERR_ABORTED') && req.method() === 'GET' && req.resourceType() === 'image') {
      audit.abortedImages.push(req.url());
      return;
    }
    audit.failed.push(`${req.method()} ${req.url()} ${why}`.trim());
  });
  page.on('response', (res) => {
    if (res.status() >= 400) audit.bad.push(`${res.status()} ${res.request().method()} ${res.url()}`);
  });
  try {
    const res = await page.goto(url, { waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
    audit.status = res ? res.status() : 0;
    await page.waitForLoadState('networkidle', { timeout: IDLE_TIMEOUT_MS }).catch(() => undefined);
    if (waitEmailForm) {
      audit.loginProblem = await loginProblemOf(page);
      audit.emailForm = audit.loginProblem === '';
    }
    // Kéo xuống đáy để ảnh và khối tải lười cũng phát request thật, rồi đo cuộn ngang sau cùng.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await waitForReads(page, pending);
    const m = await page.evaluate(() => ({
      scrollWidth: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0),
      clientWidth: document.documentElement.clientWidth,
    }));
    audit.scrollWidth = m.scrollWidth;
    audit.clientWidth = m.clientWidth;
    audit.finalPath = pathOf(page.url());
    // Trang 200 mà không dựng gì (lỗi dữ liệu phía máy chủ, khung chờ) vẫn không có lỗi console: đòi có chữ và có điều khiển nhìn thấy.
    const content = await page.evaluate(() => ({
      text: (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().length,
      controls: Array.from(document.querySelectorAll('a[href], button, input, select, textarea')).filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden';
      }).length,
    }));
    audit.textLength = content.text;
    audit.controls = content.controls;
  } finally {
    // Đóng thẳng một trang đang mở làm Playwright bỏ qua route cho yêu cầu phát ra lúc `pagehide` (sendBeacon của analytics, fetch keepalive).
    // Rời sang about:blank trước: `pagehide` bắn khi trang còn sống và route của context còn chặn ghi.
    await page.goto('about:blank').catch(() => undefined);
    await page.waitForTimeout(300).catch(() => undefined);
    await page.close().catch(() => undefined);
  }
  return audit;
}

/**
 * Chặn ghi ngay trong trang: fetch/XHR/sendBeacon không phải GET/HEAD/OPTIONS không rời trình duyệt và được báo qua `report(method, url)`.
 * Route của context không thấy yêu cầu `keepalive` phát ra lúc đóng trang khi máy nặng, nên đây là lớp chặn chắc chắn. Hàm phải tự đủ
 * (không dùng biến ngoài) vì được chép nguyên văn vào init script của trang.
 */
export function installWriteBlock(win, report) {
  const safe = (m) => ['GET', 'HEAD', 'OPTIONS'].indexOf(String(m || 'GET').toUpperCase()) >= 0;
  const note = (method, url) => {
    try {
      if (typeof report === 'function') report(String(method).toUpperCase(), String(url));
    } catch (e) {
      /* báo cáo hỏng không được làm trang hỏng theo */
    }
  };
  const wrap = (w) => {
    if (!w || w.__smokeWriteBlock) return;
    try {
      w.__smokeWriteBlock = true;
    } catch (e) {
      return;
    }
    const realFetch = w.fetch;
    if (typeof realFetch === 'function') {
      w.fetch = function (input, init) {
        const method = (init && init.method) || (input && typeof input === 'object' && input.method) || 'GET';
        if (safe(method)) return realFetch.apply(this, arguments);
        note(method, input && typeof input === 'object' && 'url' in input ? input.url : input);
        return Promise.reject(new TypeError('Failed to fetch'));
      };
    }
    const Xhr = w.XMLHttpRequest;
    if (Xhr && Xhr.prototype) {
      const realOpen = Xhr.prototype.open;
      const realSend = Xhr.prototype.send;
      Xhr.prototype.open = function (method, url) {
        this.__smokeMethod = method;
        this.__smokeUrl = url;
        return realOpen.apply(this, arguments);
      };
      Xhr.prototype.send = function () {
        if (safe(this.__smokeMethod)) return realSend.apply(this, arguments);
        note(this.__smokeMethod, this.__smokeUrl);
        return undefined;
      };
    }
    const beacon = function (url) {
      note('POST', url);
      return true;
    };
    if (w.navigator) w.navigator.sendBeacon = beacon;
    if (w.Navigator && w.Navigator.prototype) w.Navigator.prototype.sendBeacon = beacon;
  };
  wrap(win);
  // Khung con (vd. iframe about:blank mà thư viện lấy fetch gốc từ đó) cũng phải bị bọc ngay lúc trang đọc contentWindow.
  const Frame = win.HTMLIFrameElement;
  const desc = Frame && Frame.prototype && Object.getOwnPropertyDescriptor(Frame.prototype, 'contentWindow');
  if (desc && typeof desc.get === 'function') {
    const getter = desc.get;
    Object.defineProperty(Frame.prototype, 'contentWindow', {
      configurable: true,
      get: function () {
        const cw = getter.call(this);
        wrap(cw);
        return cw;
      },
    });
  }
}

/** Playwright nằm ở apps/e2e (pnpm không đưa lên gốc), nên nạp từ đó. */
function loadChromium() {
  const req = createRequire(path.join(ROOT, 'apps/e2e/package.json'));
  return req('@playwright/test').chromium;
}

/** Trình duyệt thật: mỗi khổ một context di động, mọi ghi bị chặn từ route của context. */
export async function openBrowser(widths) {
  const browser = await loadChromium().launch({ headless: true });
  const contexts = new Map();
  for (const width of widths) {
    const context = await browser.newContext({
      viewport: { width, height: 780 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'vi-VN',
      timezoneId: 'Asia/Ho_Chi_Minh',
      serviceWorkers: 'block',
    });
    // Lớp phòng thủ thứ hai ngoài route chặn ghi: web đọc `navigator.doNotTrack` để tắt analytics/vitals, và `sendBeacon` không gửi gì,
    // nên lượt khói không để lại sự kiện giả trên PROD ngay cả khi route bị bỏ qua lúc đóng trang.
    const blocked = new Set();
    await context.exposeFunction('__smokeBlockedWrite', (method, url) => {
      blocked.add(`${method} ${url}`);
    });
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'doNotTrack', { get: () => '1', configurable: true });
    });
    await context.addInitScript({ content: `(${installWriteBlock.toString()})(window, (m, u) => { if (window.__smokeBlockedWrite) window.__smokeBlockedWrite(m, u); });` });
    await context.route('**/*', (route) => {
      const req = route.request();
      if (SAFE_METHODS.has(req.method())) return route.continue();
      blocked.add(`${req.method()} ${req.url()}`);
      return route.abort('blockedbyclient');
    });
    contexts.set(width, { context, blocked });
  }
  return {
    audit: (width, url, extra) => {
      const c = contexts.get(width);
      return auditPage(c.context, c.blocked, url, extra);
    },
    blockedCount: () => Array.from(contexts.values()).reduce((n, c) => n + c.blocked.size, 0),
    blockedList: () => Array.from(contexts.values()).flatMap((c) => Array.from(c.blocked)),
    close: async () => {
      await browser.close().catch(() => undefined);
    },
  };
}

export async function runSmoke(opts, deps = {}) {
  const fetchGet = deps.fetchGet ?? get;
  const open = deps.openBrowser ?? openBrowser;
  const zmp = deps.probeZmp ?? probeZmp;
  const abortedChecks = new Map();
  const results = [];
  const facts = { pages: { total: 0, ok: 0, paths: 0, console: 0, failed: 0, sideways: 0, blocked: 0 }, config: '', sitemap: '', zmp: '' };
  const check = async (name, fn) => {
    try {
      const r = await fn();
      results.push({ name, ...r });
      return r;
    } catch (e) {
      const r = { ok: false, detail: e instanceof Error ? e.message : String(e) };
      results.push({ name, ...r });
      return r;
    }
  };

  const cfg = await check('GET /api/config/public', async () => judgeConfig(await fetchGet(`${opts.api}/api/config/public`, 'application/json'), opts.expect));
  facts.config = cfg.ok ? cfg.detail : `đỏ: ${cfg.detail}`;
  const smap = await check('GET /sitemap.xml', async () => judgeSitemap(await fetchGet(`${opts.web}/sitemap.xml`, 'application/xml'), opts.web));
  facts.sitemap = smap.ok ? smap.detail : `đỏ: ${smap.detail}`;
  facts.zmp = zmp();
  results.push({ name: 'zmp CLI', ok: null, detail: facts.zmp });

  const emailWanted = (opts.expect.emailLoginConfigured ?? true) === true;
  const paths = [
    { path: '/', name: 'Trang chủ' },
    { path: '/dang-nhap', name: 'Đăng nhập', waitEmailForm: emailWanted },
    { path: '/quet-ma', name: 'Quét mã' },
    { path: '/vuon-xanh', name: 'Vườn Xanh' },
  ];
  if (smap.pdp) paths.push({ path: smap.pdp, name: 'Sản phẩm' });
  else results.push({ name: 'Trang sản phẩm', ok: false, detail: 'sitemap không cho trang sản phẩm để mở' });
  facts.pages.paths = paths.length;

  let browser;
  try {
    browser = await open(opts.widths);
  } catch (e) {
    results.push({ name: 'Trình duyệt', ok: false, detail: `không mở được Chromium của Playwright: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}` });
    return { results, facts };
  }
  try {
    for (const width of opts.widths) {
      for (const p of paths) {
        const name = `${p.name} ${p.path} @${width}px`;
        facts.pages.total++;
        const r = await check(name, async () => {
          const audit = await browser.audit(width, `${opts.web}${p.path}`, { waitEmailForm: p.waitEmailForm });
          const reloaded = await recheckAborted(audit, fetchGet, abortedChecks);
          const verdict = judgePage(audit, { needEmailForm: p.waitEmailForm === true });
          facts.pages.console += audit.console.length + audit.pageErrors.length;
          facts.pages.failed += audit.failed.length + audit.bad.length;
          if (audit.scrollWidth > audit.clientWidth) facts.pages.sideways++;
          return { ok: verdict.ok, detail: verdict.ok ? `HTTP ${audit.status}, 0 lỗi console, 0 request hỏng, 0 cuộn ngang${reloaded > 0 ? ` (${reloaded} ảnh bị huỷ, tải lại được)` : ''}` : verdict.problems.join('; ') };
        });
        if (r.ok) facts.pages.ok++;
      }
    }
    facts.pages.blocked = browser.blockedCount();
    if (facts.pages.blocked > 0) results.push({ name: 'Ghi bị chặn tại trình duyệt', ok: null, detail: `${facts.pages.blocked} yêu cầu không phải GET (không tới PROD): ${browser.blockedList().slice(0, 3).join(' | ')}` });
  } finally {
    await browser.close();
  }
  return { results, facts };
}

// So đường thật: gọi qua symlink hay đường có dấu cách mà so chuỗi thô thì khối dưới không chạy và script thoát 0 không kiểm gì.
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(2);
  }
  const outcome = await runSmoke(opts);
  for (const r of outcome.results) console.log(`${r.ok === true ? 'ĐẠT      ' : r.ok === false ? 'KHÔNG ĐẠT' : 'GHI CHÚ  '}  ${r.name}: ${r.detail}`);
  console.log('');
  for (const l of summaryLines(opts, outcome, new Date().toISOString())) console.log(l);
  process.exit(outcome.results.some((r) => r.ok === false) ? 1 : 0);
}
