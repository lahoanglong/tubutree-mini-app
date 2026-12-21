#!/usr/bin/env node
/**
 * Kiểm sẵn sàng gửi duyệt Zalo Mini App Pro, chạy sau `pnpm --filter @tubutree/miniapp build`:
 *   node scripts/zalo-review/check-pro-readiness.mjs [--bundle apps/miniapp/www] [--max-bytes N] [--skip-bundle] [--json]
 *
 * Ba nhóm, không gọi mạng, không ghi tệp:
 * - Dung lượng: tổng byte bản build V44 không vượt trần (mặc định 2.442.240 B = 2385 KiB, đúng trần của scripts/ci/bundle-budget.cjs) và
 *   entry không vượt 312 KiB. Trần 2,42 MB của đợt V44 nhỏ hơn trần dự án 22.240 B: in kèm số byte còn/vượt so với mốc đó (chỉ báo, không chặn).
 * - Checkout SDK: máy chủ ký createOrder bằng HMAC-SHA256 và khoá riêng chỉ nằm phía máy chủ, callback kiểm đủ `mac` + `overallMac` bằng so sánh
 *   thời gian không đổi, đủ các route session/sync/bind/config/webhook. Mini App tạm KHÔNG tích hợp SDK (lệnh chủ 20/12): kiểm mã Mini không dùng
 *   CheckoutSDK, không gọi /payments/zalo-checkout/ và zalo-permissions.json không khai CheckoutSDK.
 * - Hồ sơ: check-submission.mjs xanh và có runbook một trang.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSubmission, diskFiles, sdkImports } from './check-submission.mjs';

export const TOTAL_CAP_BYTES = 2385 * 1024;
export const ENTRY_CAP_BYTES = 312 * 1024;
export const V44_TARGET_BYTES = 2_420_000;
export const RUNBOOK = 'docs/zalo-pro-submission/RUNBOOK.md';
export const RUNBOOK_MAX_LINES = 70;

export const FILES = {
  service: 'apps/api/src/modules/integrations/payment/zalo-checkout.service.ts',
  controller: 'apps/api/src/modules/integrations/payment/payment.controller.ts',
  env: 'apps/api/src/config/env.validation.ts',
  miniPermissions: 'apps/miniapp/zalo-permissions.json',
};
const MINI_SRC = 'apps/miniapp/src';
/** API thanh toán zmp-sdk/apis (2.51.x export cả ở ngoài cùng lẫn trong CheckoutSDK): Mini App không được import hay khai quyền cái nào. */
export const PAYMENT_APIS = new Set(['CheckoutSDK', 'CheckoutKit', 'Payment', 'createOrder', 'checkTransaction', 'selectPaymentMethod', 'createOrderIAP', 'purchase']);
const KEY_NAME = 'ZALO_CHECKOUT_PRIVATE_KEY';

const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const has = (src, re) => re.test(src);

/** Mọi tệp .js ở `dir` (đệ quy) kèm kích thước; null khi thư mục không có. */
export function measureBundle(dir) {
  if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) return null;
  const rows = [];
  (function walk(d) {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else rows.push({ file: p.slice(dir.length + 1), bytes: statSync(p).size });
    }
  })(dir);
  const js = rows.filter((r) => /\.(m?js)$/.test(r.file));
  const entry = js.reduce((m, r) => (r.bytes > (m?.bytes ?? -1) ? r : m), null);
  return { total: rows.reduce((s, r) => s + r.bytes, 0), files: rows.length, entry };
}

export function checkBundle({ bundleDir, maxBytes = TOTAL_CAP_BYTES, skip = false }) {
  const G = 'Dung lượng V44';
  if (skip) return [{ group: G, id: 'bundle.skipped', ok: true, detail: 'bỏ qua theo --skip-bundle (chưa build); KHÔNG dùng khi gửi duyệt thật' }];
  const m = measureBundle(bundleDir);
  if (!m || m.files === 0) return [{ group: G, id: 'bundle.exists', ok: false, detail: `không thấy bản build ở ${bundleDir}; chạy build Mini App trước hoặc đặt --bundle` }];
  const left = maxBytes - m.total;
  const vsTarget = V44_TARGET_BYTES - m.total;
  return [
    {
      group: G,
      id: 'bundle.total',
      ok: left >= 0,
      detail: `${m.total} B / ${m.files} tệp, ${left >= 0 ? `còn ${left} B` : `vượt ${-left} B`} tới trần ${maxBytes} B; so mốc 2,42 MB (${V44_TARGET_BYTES} B): ${vsTarget >= 0 ? `còn ${vsTarget} B` : `vượt ${-vsTarget} B (chỉ báo)`}`,
    },
    {
      group: G,
      id: 'bundle.entry',
      ok: !m.entry || m.entry.bytes <= ENTRY_CAP_BYTES,
      detail: m.entry ? `entry ${m.entry.file} ${m.entry.bytes} B, trần ${ENTRY_CAP_BYTES} B` : 'không thấy tệp JS nào',
    },
  ];
}

export function checkCheckoutSdk(files) {
  const G = 'Checkout SDK';
  const out = [];
  const add = (id, ok, detail) => out.push({ group: G, id, ok, detail });
  const read = (k) => files.read(FILES[k]);
  const svcRaw = read('service');
  const ctlRaw = read('controller');
  const permsRaw = read('miniPermissions');
  const envRaw = read('env');
  if (!svcRaw || !ctlRaw || !permsRaw || !envRaw) {
    const missing = Object.keys(FILES).filter((k) => !read(k)).map((k) => FILES[k]);
    add('sdk.files', false, `thiếu tệp: ${missing.join(', ')}`);
    return out;
  }
  const svc = strip(svcRaw);
  const ctl = strip(ctlRaw);

  add('hmac.sign', has(svc, /createHmac\(\s*['"]sha256['"]\s*,\s*this\.privateKey\s*\)/) && has(svc, /static\s+createOrderMacData[\s\S]*?\.sort\(\)/), 'createOrder ký HMAC-SHA256 bằng khoá riêng, tham số sắp khoá tăng dần');
  add('hmac.session', has(svc, /createSession[\s\S]*?this\.hmac\(\s*ZaloCheckoutService\.createOrderMacData/), 'createSession ký mac phía máy chủ, số tiền lấy từ đơn');
  add(
    'hmac.callback',
    has(svc, /handleCallback[\s\S]*?overallMac[\s\S]*?this\.safeEqual\([^\n]{0,80}?,\s*overallMac\)[\s\S]*?this\.safeEqual\([^\n]{0,80}?,\s*mac\)/) && has(svc, /UnauthorizedException\(\s*['"`]Sai chữ ký/),
    'callback kiểm cả overallMac và mac bằng so sánh thời gian không đổi, sai thì 401',
  );
  add('hmac.safe-equal', has(svc, /safeEqualStrings/) && !has(svc, /[!=]==\s*(?:overallMac|mac)\b|\b(?:overallMac|mac)\s*[!=]==\s*(?:this\.hmac|computed)/), 'so chữ ký qua safeEqualStrings, không dùng === trên mac');
  add('hmac.app-id', has(svc, /String\(d\.appId\)\s*!==\s*this\.appId/), 'callback chặn appId không phải của Mini App này');
  add('hmac.ack', has(svc, /returnCode:\s*1,\s*returnMessage:\s*['"]success['"]/), 'callback trả {returnCode:1, returnMessage:"success"} để Zalo thôi gọi lại');
  add('key.server-only', has(envRaw, new RegExp(`${KEY_NAME}\\s*:`)) && !has(svc, /console\.log\([^)]*privateKey/), `${KEY_NAME} khai trong env validation, không in ra log`);

  const miniFiles = files.list(MINI_SRC).filter((p) => /\.(ts|tsx)$/.test(p) && !/\.spec\./.test(p));
  const leak = miniFiles.filter((p) => (files.read(p) ?? '').includes(KEY_NAME));
  add('key.not-in-mini', leak.length === 0, leak.length === 0 ? `không tệp nào trong ${MINI_SRC} nhắc ${KEY_NAME}` : `khoá riêng xuất hiện ở Mini App: ${leak.join(', ')}`);

  const routes = [
    ['config', /@Get\(\s*['"]payments\/zalo-checkout\/config['"]/],
    ['session', /@Post\(\s*['"]payments\/zalo-checkout\/session['"]/],
    ['sync', /@Post\(\s*['"]payments\/zalo-checkout\/sync['"]/],
    ['bind', /@Post\(\s*['"]payments\/zalo-checkout\/bind['"]/],
    ['webhook', /@Post\(\s*['"]webhooks\/zalo-checkout['"]/],
  ];
  const lost = routes.filter(([, re]) => !re.test(ctl)).map(([n]) => n);
  add('route.all', lost.length === 0, lost.length === 0 ? 'đủ 5 route: config, session, sync, bind, webhook' : `thiếu route: ${lost.join(', ')}`);
  add('route.webhook-public', has(ctl, /@Public\(\)[\s\S]{0,80}?@HttpCode\(\s*200\s*\)[\s\S]{0,40}?@Post\(\s*['"]webhooks\/zalo-checkout['"]/), 'webhook công khai (Zalo gọi server-to-server) trả 200, chữ ký là lớp chặn');

  // Checkout tạm gỡ khỏi Mini App theo lệnh chủ 20/12 (Zalo từ chối bản có SDK mà chưa ghi nhận thanh toán qua SDK); bật lại khi có merchant ZaloPay.
  // Máy chủ giữ nguyên nên các mục hmac/route/key ở trên vẫn kiểm; phía Mini App kiểm ngược: mã chạy được (bỏ chú thích, bỏ spec) không còn SDK.
  const miniCode = miniFiles.map((p) => [p, files.read(p) ?? '']);
  const sdkUse = miniCode.flatMap(([p, raw]) => {
    const apis = sdkImports(p, raw).named.map((n) => n.api).filter((a) => PAYMENT_APIS.has(a));
    if (/\bCheckoutSDK\b/.test(strip(raw)) && !apis.includes('CheckoutSDK')) apis.push('CheckoutSDK');
    return apis.length ? [`${p} (${[...new Set(apis)].join(', ')})`] : [];
  });
  add('mini.no-sdk', sdkUse.length === 0, sdkUse.length === 0 ? `không tệp nào trong ${MINI_SRC} dùng API thanh toán của zmp-sdk` : `Mini App còn dùng API thanh toán: ${sdkUse.join('; ')}`);
  const endpointUse = miniCode.filter(([, raw]) => strip(raw).includes('/payments/zalo-checkout/')).map(([p]) => p);
  add('mini.no-endpoints', endpointUse.length === 0, endpointUse.length === 0 ? 'Mini App không gọi /payments/zalo-checkout/*' : `Mini App còn gọi /payments/zalo-checkout/: ${endpointUse.join(', ')}`);
  let declared;
  try {
    const perms = JSON.parse(permsRaw);
    declared = [...Object.keys(perms.noScopeApis ?? {}), ...Object.values(perms.scopes ?? {}).flatMap((s) => s?.apis ?? [])];
  } catch {
    declared = null;
  }
  const permPay = (declared ?? []).filter((a) => PAYMENT_APIS.has(a));
  add(
    'mini.permissions',
    declared !== null && permPay.length === 0,
    declared === null ? `${FILES.miniPermissions} không phải JSON hợp lệ` : permPay.length === 0 ? `${FILES.miniPermissions} không khai API thanh toán` : `${FILES.miniPermissions} còn khai: ${permPay.join(', ')}`,
  );
  return out;
}

export function checkDossier(files, root) {
  const G = 'Hồ sơ';
  const out = [];
  const { checks, failed } = checkSubmission(diskFiles(root));
  out.push({ group: G, id: 'submission', ok: failed === 0, detail: failed === 0 ? `check-submission xanh ${checks.length}/${checks.length}` : `check-submission đỏ: ${checks.filter((c) => !c.ok).map((c) => c.id).join(', ')}` });
  const rb = files.read(RUNBOOK);
  const lines = rb ? rb.trimEnd().split('\n').length : 0;
  out.push({
    group: G,
    id: 'runbook',
    ok: !!rb && lines <= RUNBOOK_MAX_LINES && rb.includes('check-pro-readiness'),
    detail: rb ? `${RUNBOOK} ${lines}/${RUNBOOK_MAX_LINES} dòng${rb.includes('check-pro-readiness') ? '' : ', thiếu lệnh check-pro-readiness'}` : `thiếu ${RUNBOOK}`,
  });
  return out;
}

export function checkProReadiness({ root, files = diskFiles(root), bundleDir, maxBytes, skipBundle = false, dossier = true }) {
  const checks = [...checkBundle({ bundleDir, maxBytes, skip: skipBundle }), ...checkCheckoutSdk(files), ...(dossier ? checkDossier(files, root) : [])];
  return { checks, failed: checks.filter((c) => !c.ok).length };
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const argv = process.argv.slice(2);
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const bundleDir = resolve(root, opt('--bundle') ?? 'apps/miniapp/www');
  const maxBytes = opt('--max-bytes') ? Number(opt('--max-bytes')) : TOTAL_CAP_BYTES;
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    console.error('--max-bytes phải là số byte dương');
    process.exit(2);
  }
  const { checks, failed } = checkProReadiness({ root, bundleDir, maxBytes, skipBundle: argv.includes('--skip-bundle') });
  if (argv.includes('--json')) console.log(JSON.stringify({ checks, failed }, null, 2));
  else {
    console.log('Kiểm sẵn sàng gửi duyệt Zalo Mini App Pro');
    let group = '';
    for (const c of checks) {
      if (c.group !== group) {
        group = c.group;
        console.log(`\n[${group}]`);
      }
      console.log(`  ${c.ok ? 'ĐẠT' : 'LỖI'}  ${c.id}: ${c.detail}`);
    }
    console.log(failed === 0 ? `\ncheck-pro-readiness xanh: ${checks.length}/${checks.length}` : `\ncheck-pro-readiness đỏ: ${failed}/${checks.length} mục lỗi`);
  }
  process.exit(failed === 0 ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
