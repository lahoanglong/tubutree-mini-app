#!/usr/bin/env node
/**
 * Kiểm sẵn sàng gửi duyệt Zalo Mini App Pro, chạy sau `pnpm --filter @tubutree/miniapp build`:
 *   node scripts/zalo-review/check-pro-readiness.mjs [--bundle apps/miniapp/www] [--max-bytes N] [--skip-bundle] [--json]
 *
 * Ba nhóm, không gọi mạng, không ghi tệp:
 * - Dung lượng: tổng byte bản build V44 không vượt trần (mặc định 2.442.240 B = 2385 KiB, đúng trần của scripts/ci/bundle-budget.cjs) và
 *   entry không vượt 312 KiB. Trần 2,42 MB của đợt V44 nhỏ hơn trần dự án 22.240 B: in kèm số byte còn/vượt so với mốc đó (chỉ báo, không chặn).
 * - Checkout SDK: máy chủ ký createOrder bằng HMAC-SHA256 và khoá riêng chỉ nằm phía máy chủ, callback kiểm đủ `mac` + `overallMac` bằng so sánh
 *   thời gian không đổi, notify COD kiểm mac, đủ các route session/sync/bind/config/webhook/notify, có updateOrderStatus.
 * - Mini App (Zalo từ chối bản 46 ngày 23/12 vì có đơn phát sinh tiền mà chưa qua SDK): BẮT BUỘC có CheckoutSDK và CHẶN khi còn đường nào tạo đơn hay
 *   thu tiền mà không qua SDK, cả ở mã Mini App lẫn ở máy chủ.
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
  client: 'apps/api/src/modules/integrations/payment/zalo-checkout.client.ts',
  cod: 'apps/api/src/modules/integrations/payment/zalo-cod.service.ts',
  orderStatus: 'apps/api/src/modules/integrations/payment/zalo-order-status.service.ts',
  controller: 'apps/api/src/modules/integrations/payment/payment.controller.ts',
  checkoutService: 'apps/api/src/modules/checkout/checkout.service.ts',
  hold: 'apps/api/src/modules/orders/zalo-cod-hold.ts',
  env: 'apps/api/src/config/env.validation.ts',
  miniPermissions: 'apps/miniapp/zalo-permissions.json',
  miniSdk: 'apps/miniapp/src/services/zalo-checkout.ts',
  miniApi: 'apps/miniapp/src/services/payment-api.ts',
  miniRoutes: 'apps/miniapp/src/components/app.tsx',
  miniCheckout: 'apps/miniapp/src/pages/checkout.tsx',
  miniRules: 'apps/miniapp/src/utils/checkout-rules.ts',
  features: 'packages/app-core/src/features.ts',
};
const MINI_SRC = 'apps/miniapp/src';
/** Máy chủ: mỗi route tạo đơn hay thu tiền không mở được Checkout SDK phải gọi assertWebOrderPath() (403 khi lời gọi đến từ Mini App). */
export const GUARDED_ROUTES = [
  ['apps/api/src/modules/subscriptions/subscriptions.controller.ts', 'Post', ''],
  ['apps/api/src/modules/subscriptions/subscriptions.controller.ts', 'Post', ':id/run-now'],
  ['apps/api/src/modules/subscriptions/subscription-boxes.controller.ts', 'Post', ''],
  ['apps/api/src/modules/subscriptions/subscription-boxes.controller.ts', 'Post', ':id/run-now'],
  ['apps/api/src/modules/dealer/dealer.controller.ts', 'Post', 'orders'],
  ['apps/api/src/modules/dealer/dealer.controller.ts', 'Post', 'reorder-last-month'],
  ['apps/api/src/modules/affiliate/affiliate.controller.ts', 'Post', 'orders'],
  ['apps/api/src/modules/orders/orders.controller.ts', 'Post', ':code/switch-to-cod'],
];
export const WASTE_FEE_FILE = 'apps/api/src/modules/waste-exchange/home-pickup/waste-home-pickup-customer.service.ts';
/** Mã Mini App không được có các lối này: đường dẫn hay lời gọi tạo đơn, thu tiền ngoài Checkout SDK. */
export const BYPASS_PATTERNS = [
  ['màn chuyển khoản', /\/bank-payment\b|\/payments\/bank-qr\b|\/payments\/bank-preview\b/],
  ['cổng ZaloPay ngoài SDK', /\/payments\/zalopay\b/],
  ['đổi chuyển khoản sang COD', /switch-to-cod|switchOrderToCod/],
  ['đơn đại lý', /['"`]\/dealer\/orders['"`]\s*,/],
  ['lên đơn hộ', /['"`]\/affiliate\/orders['"`]/],
  ['phí lấy rác bằng chuyển khoản', /\/fee-qr\b/],
  ['phí lấy rác bằng Ví hoặc chuyển khoản', /setHomePickup\(\{\s*payment:(?!\s*null\b)/],
];
/** API thanh toán zmp-sdk/apis (2.51.x export cả ở ngoài cùng lẫn trong CheckoutSDK): chỉ services/zalo-checkout.ts được dùng, qua CheckoutSDK. */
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
  const missing = Object.keys(FILES).filter((k) => !read(k)).map((k) => FILES[k]);
  if (missing.length > 0) {
    add('sdk.files', false, `thiếu tệp: ${missing.join(', ')}`);
    return out;
  }
  const svc = strip(svcRaw);
  const ctl = strip(ctlRaw);
  const client = strip(read('client'));
  const cod = strip(read('cod'));
  const signing = [svc, client, cod];

  add('hmac.sign', has(client, /createHmac\(\s*['"]sha256['"]\s*,\s*this\.privateKey\s*\)/) && has(svc, /static\s+createOrderMacData[\s\S]*?\.sort\(\)/), 'createOrder ký HMAC-SHA256 bằng khoá riêng, tham số sắp khoá tăng dần');
  add(
    'hmac.session',
    has(svc, /createSession[\s\S]*?this\.client\.hmac\(\s*ZaloCheckoutService\.createOrderMacData/) &&
      has(cod, /this\.client\.hmac\(\s*`amount=\$\{amount\}&desc=\$\{desc\}&extradata=\$\{extradata\}&item=\$\{JSON\.stringify\(item\)\}&method=\$\{COD_METHOD\}`\s*\)/),
    'createSession ký mac phía máy chủ (gồm method COD), số tiền lấy từ đơn',
  );
  add(
    'hmac.callback',
    has(svc, /handleCallback[\s\S]*?!this\.client\.verify\([^\n]{0,80}?,\s*overallMac\)\s*\|\|\s*!this\.client\.verify\([^\n]{0,80}?,\s*mac\)/) && has(svc, /UnauthorizedException\(\s*['"`]Sai chữ ký/),
    'callback kiểm cả overallMac và mac bằng so sánh thời gian không đổi, sai thì 401',
  );
  add(
    'hmac.notify',
    has(cod, /handleNotify[\s\S]*?!this\.client\.verify\(\s*`appId=\$\{d\.appId\}&orderId=\$\{d\.orderId\}&method=\$\{d\.method\}`\s*,\s*mac\)[\s\S]{0,200}?UnauthorizedException\(\s*['"`]Sai chữ ký/),
    'notify COD kiểm mac trên appId, orderId, method; sai thì 401',
  );
  add(
    'hmac.safe-equal',
    has(client, /verify\([\s\S]{0,60}?\{\s*return\s+safeEqualStrings\(/) && !signing.some((s) => has(s, /[!=]==\s*(?:overallMac|mac)\b|\b(?:overallMac|mac)\s*[!=]==\s*(?:this\.|computed)/)),
    'so chữ ký qua safeEqualStrings, không dùng === trên mac',
  );
  add('hmac.app-id', [svc, cod].every((s) => has(s, /String\(d\.appId\)\s*!==\s*this\.client\.appId/)), 'callback và notify chặn appId không phải của Mini App này');
  add('hmac.ack', [svc, cod].every((s) => has(s, /returnCode:\s*1,\s*returnMessage:\s*['"]success['"]/)), 'callback và notify trả {returnCode:1, returnMessage:"success"} để Zalo thôi gọi lại');
  add('cod.never-paid', !has(cod, /paymentStatus:\s*['"]PAID['"]|markPaid|settlePaid/), 'xác nhận COD không bao giờ ghi đơn là đã trả tiền');
  add(
    'cod.order-status',
    has(client, /cod-callback-payment/) && has(strip(read('orderStatus')), /updateCodOrderStatus\(/),
    'báo trạng thái cuối của đơn COD về Zalo (updateOrderStatus: giao xong, huỷ, hoàn)',
  );
  add('key.server-only', has(envRaw, new RegExp(`${KEY_NAME}\\s*:`)) && !signing.some((s) => has(s, /(?:console|logger)\.\w+\((?:[^;\n]*\$\{[^}]*|\s*|[^;\n'"`]*,\s*|[^;\n]*['"`]\s*,\s*)(?:this\.)?(?:privateKey|mac|overallMac|body)\b/)), `${KEY_NAME} khai trong env validation, không in ra log`);

  const miniFiles = files.list(MINI_SRC).filter((p) => /\.(ts|tsx)$/.test(p) && !/\.spec\./.test(p));
  const leak = miniFiles.filter((p) => (files.read(p) ?? '').includes(KEY_NAME));
  add('key.not-in-mini', leak.length === 0, leak.length === 0 ? `không tệp nào trong ${MINI_SRC} nhắc ${KEY_NAME}` : `khoá riêng xuất hiện ở Mini App: ${leak.join(', ')}`);

  const routes = [
    ['config', /@Get\(\s*['"]payments\/zalo-checkout\/config['"]/],
    ['session', /@Post\(\s*['"]payments\/zalo-checkout\/session['"]/],
    ['sync', /@Post\(\s*['"]payments\/zalo-checkout\/sync['"]/],
    ['bind', /@Post\(\s*['"]payments\/zalo-checkout\/bind['"]/],
    ['webhook', /@Post\(\s*['"]webhooks\/zalo-checkout['"]/],
    ['notify', /@Post\(\s*['"]webhooks\/zalo-checkout\/notify['"]/],
  ];
  const lost = routes.filter(([, re]) => !re.test(ctl)).map(([n]) => n);
  add('route.all', lost.length === 0, lost.length === 0 ? 'đủ 6 route: config, session, sync, bind, webhook, notify' : `thiếu route: ${lost.join(', ')}`);
  const openHook = (path) => new RegExp(`@Public\\(\\)\\s*@SkipThrottle\\(\\)\\s*@HttpCode\\(\\s*200\\s*\\)\\s*@Post\\(\\s*['"]${path}['"]`).test(ctl);
  add('route.webhook-public', openHook('webhooks/zalo-checkout') && openHook('webhooks/zalo-checkout/notify'), 'webhook và notify công khai (Zalo gọi server-to-server) trả 200, chữ ký là lớp chặn');

  // Máy chủ là lớp chặn chính: bản Mini App cũ còn trên máy khách cũng không tạo được đơn có tiền ngoài SDK.
  const checkout = strip(read('checkoutService'));
  add(
    'server.gate',
    has(checkout, /const awaitZaloCod = zaloCheckout !== null && computed\.total > 0;[\s\S]*?MINI_CHECKOUT_METHODS[\s\S]*?!zaloCheckout\.configured[\s\S]*?throw new/) &&
      has(strip(read('hold')), /MINI_CHECKOUT_METHODS\s*=\s*\[\s*['"]COD['"]\s*\]\s*as const/) &&
      has(strip(read('hold')), /currentClientChannel\(\)\?\.miniapp\)\s*throw new ForbiddenException/),
    'đơn có tiền của Mini App chỉ nhận COD, chờ xác nhận qua SDK, chưa có khoá thì không tạo đơn',
  );
  const unguarded = GUARDED_ROUTES.filter(([file, verb, path]) => {
    const src = strip(files.read(file) ?? '');
    const at = src.search(new RegExp(`@${verb}\\(\\s*${path ? `['"]${path.replace(/[/]/g, '\\/')}['"]` : ''}\\s*\\)`));
    if (at < 0) return true;
    const next = src.slice(at + 1).search(/@(?:Get|Post|Patch|Put|Delete)\(/);
    return !/\bassertWebOrderPath\(\);/.test(next < 0 ? src.slice(at) : src.slice(at, at + 1 + next));
  }).map(([file, , path]) => `${file.split('/').pop()} ${path || '(gốc)'}`);
  if (!/if \(body\.shipFeePayment\) assertWebOrderPath\(\);/.test(strip(files.read(WASTE_FEE_FILE) ?? ''))) unguarded.push('phí lấy rác bằng tiền');
  add('server.bypass', unguarded.length === 0, unguarded.length === 0 ? `${GUARDED_ROUTES.length + 1} đường tạo đơn hay thu tiền ngoài SDK đều đóng với Mini App` : `chưa đóng với Mini App: ${unguarded.join(', ')}`);

  const miniCode = miniFiles.map((p) => [p, strip(files.read(p) ?? '')]);
  const sdk = strip(read('miniSdk'));
  const sdkApis = sdkImports(FILES.miniSdk, read('miniSdk')).named.map((n) => n.api);
  const parts = [
    ['import CheckoutSDK', sdkApis.includes('CheckoutSDK')],
    ['CheckoutSDK.createOrder', has(sdk, /CheckoutSDK\.createOrder\(/)],
    ['gửi method đã ký', has(sdk, /method:\s*session\.method/)],
    ['nghe PaymentDone', has(sdk, /events\.on\(\s*EventName\.PaymentDone/)],
    ['nghe OpenApp', has(sdk, /events\.on\(\s*EventName\.OpenApp/)],
    ['CheckoutSDK.checkTransaction', has(sdk, /CheckoutSDK\.checkTransaction\(/)],
    ['hỏi kết quả ở máy chủ', has(sdk, /syncZaloCheckout\(/)],
  ];
  const lacking = parts.filter(([, ok]) => !ok).map(([n]) => n);
  add('mini.sdk', lacking.length === 0, lacking.length === 0 ? `${FILES.miniSdk} mở đơn, nghe kết quả, kiểm giao dịch bằng CheckoutSDK rồi hỏi máy chủ` : `luồng Checkout SDK thiếu: ${lacking.join(', ')}`);
  const strayUse = miniCode.flatMap(([p, code]) => {
    if (p === FILES.miniSdk) return [];
    const apis = sdkImports(p, files.read(p) ?? '').named.map((n) => n.api).filter((a) => PAYMENT_APIS.has(a));
    if (/\bCheckoutSDK\b/.test(code) && !apis.includes('CheckoutSDK')) apis.push('CheckoutSDK');
    return apis.length ? [`${p} (${[...new Set(apis)].join(', ')})`] : [];
  });
  add('mini.sdk-one-place', strayUse.length === 0, strayUse.length === 0 ? `API thanh toán của zmp-sdk chỉ dùng ở ${FILES.miniSdk}` : `dùng API thanh toán ngoài ${FILES.miniSdk}: ${strayUse.join('; ')}`);
  const miniApi = strip(read('miniApi'));
  const noCall = ['config', 'session', 'sync', 'bind'].filter((r) => !miniApi.includes(`/payments/zalo-checkout/${r}`));
  add('mini.endpoints', noCall.length === 0, noCall.length === 0 ? 'Mini App gọi đủ config, session, sync, bind' : `Mini App chưa gọi: ${noCall.join(', ')}`);
  const flow = [
    ['route /zalo-payment/:code', has(strip(read('miniRoutes')), /<Route\s+path="\/zalo-payment\/:code"/)],
    ['đặt xong đơn chờ thì sang màn xác nhận', has(strip(read('miniCheckout')), /o\.status === 'PENDING_PAYMENT'[\s\S]{0,60}?navigate\(\s*`\/zalo-payment\/\$\{o\.code\}`/)],
    ['chưa mở SDK thì khoá nút đặt', has(strip(read('miniCheckout')), /zaloConfig\?\.enabled === false/)],
    ['chỉ chào COD', has(strip(read('miniRules')), /CHECKOUT_PAYMENT_METHODS\s*=\s*\[\s*['"]COD['"]\s*\]/)],
  ];
  const cut = flow.filter(([, ok]) => !ok).map(([n]) => n);
  add('mini.flow', cut.length === 0, cut.length === 0 ? 'mọi đơn có tiền đặt trong Mini App đi tới màn Checkout SDK, chỉ chào COD' : `đứt ở: ${cut.join(', ')}`);
  const bypass = miniCode.flatMap(([p, code]) => BYPASS_PATTERNS.filter(([, re]) => re.test(code)).map(([label]) => `${label} (${p})`));
  if (!has(strip(read('features')), /SUBSCRIPTIONS_IN_MINIAPP\s*(?::\s*boolean\s*)?=\s*false\b/)) bypass.push('đăng ký đặt định kỳ (SUBSCRIPTIONS_IN_MINIAPP phải là false)');
  add('mini.no-bypass', bypass.length === 0, bypass.length === 0 ? 'Mini App không còn lối tạo đơn hay thu tiền ngoài Checkout SDK' : `còn lối trả tiền ngoài Checkout SDK: ${bypass.join('; ')}`);
  let declared;
  try {
    const perms = JSON.parse(permsRaw);
    declared = [...Object.keys(perms.noScopeApis ?? {}), ...Object.values(perms.scopes ?? {}).flatMap((s) => s?.apis ?? [])];
  } catch {
    declared = null;
  }
  const permOther = (declared ?? []).filter((a) => PAYMENT_APIS.has(a) && a !== 'CheckoutSDK');
  const permSdk = (declared ?? []).includes('CheckoutSDK');
  add(
    'mini.permissions',
    permSdk && permOther.length === 0,
    declared === null
      ? `${FILES.miniPermissions} không phải JSON hợp lệ`
      : !permSdk
        ? `${FILES.miniPermissions} chưa khai CheckoutSDK`
        : permOther.length === 0
          ? `${FILES.miniPermissions} khai CheckoutSDK, không khai API thanh toán nào khác`
          : `${FILES.miniPermissions} khai thừa: ${permOther.join(', ')}`,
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
