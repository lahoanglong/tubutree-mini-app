// node --test scripts/zalo-review/check-pro-readiness.test.mjs  (không gọi mạng)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { diskFiles } from './check-submission.mjs';
import { ENTRY_CAP_BYTES, FILES, GUARDED_ROUTES, RUNBOOK, TOTAL_CAP_BYTES, WASTE_FEE_FILE, checkBundle, checkCheckoutSdk, checkProReadiness, measureBundle } from './check-pro-readiness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = fileURLToPath(new URL('./check-pro-readiness.mjs', import.meta.url));
const real = diskFiles(ROOT);

/** Bản đọc tệp thật, riêng `file` bị thay bằng `edit(nội dung cũ)`. */
const patched = (file, edit) => ({ ...real, read: (p) => (p === file ? edit(real.read(p) ?? '') : real.read(p)) });
const failedIds = (checks) => checks.filter((c) => !c.ok).map((c) => c.id);

function bundle(sizes) {
  const dir = mkdtempSync(path.join(tmpdir(), 'zpro-'));
  mkdirSync(path.join(dir, 'assets'));
  for (const [name, n] of Object.entries(sizes)) writeFileSync(path.join(dir, name), Buffer.alloc(n, 97));
  return dir;
}

test('repo thật: máy chủ Checkout, Mini App bắt buộc qua SDK và hồ sơ đạt hết', () => {
  const { checks, failed } = checkProReadiness({ root: ROOT, bundleDir: ROOT, skipBundle: true });
  assert.deepEqual(failedIds(checks), []);
  assert.equal(failed, 0);
  assert.ok(checks.length >= 16);
  assert.deepEqual(
    checks.filter((c) => c.id.startsWith('mini.')).map((c) => c.id),
    ['mini.sdk', 'mini.sdk-one-place', 'mini.endpoints', 'mini.flow', 'mini.no-bypass', 'mini.permissions'],
  );
});

test('bundle: dưới trần thì đạt và in số byte còn lại', () => {
  const dir = bundle({ 'index.js': 1000, 'assets/a.js': 500, 'assets/b.css': 100 });
  try {
    const m = measureBundle(dir);
    assert.equal(m.total, 1600);
    assert.equal(m.entry.file, 'index.js');
    const checks = checkBundle({ bundleDir: dir });
    assert.deepEqual(failedIds(checks), []);
    assert.match(checks[0].detail, new RegExp(`còn ${TOTAL_CAP_BYTES - 1600} B`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bundle: tổng vượt trần là lỗi, đúng ranh giới byte', () => {
  const dir = bundle({ 'index.js': 100, 'assets/pad.bin': 900 });
  try {
    assert.deepEqual(failedIds(checkBundle({ bundleDir: dir, maxBytes: 1000 })), []);
    const over = checkBundle({ bundleDir: dir, maxBytes: 999 });
    assert.deepEqual(failedIds(over), ['bundle.total']);
    assert.match(over[0].detail, /vượt 1 B/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bundle: entry vượt 312 KiB là lỗi', () => {
  const dir = bundle({ 'index.js': ENTRY_CAP_BYTES + 1 });
  try {
    assert.deepEqual(failedIds(checkBundle({ bundleDir: dir })), ['bundle.entry']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bundle: thiếu thư mục build là lỗi, --skip-bundle thì bỏ qua', () => {
  assert.deepEqual(failedIds(checkBundle({ bundleDir: path.join(tmpdir(), 'zpro-khong-co') })), ['bundle.exists']);
  assert.deepEqual(failedIds(checkBundle({ bundleDir: undefined, skip: true })), []);
});

test('callback chỉ kiểm mac mà thiếu overallMac thì đỏ hmac.callback', () => {
  const f = patched(FILES.service, (s) => s.replace('!this.client.verify(overallData, overallMac) || ', ''));
  assert.deepEqual(failedIds(checkCheckoutSdk(f)), ['hmac.callback']);
});

test('so mac bằng === thì đỏ hmac.safe-equal', () => {
  const f = patched(FILES.service, (s) => `${s}\nconst bad = (x: string, mac: string) => x === mac;`);
  assert.deepEqual(failedIds(checkCheckoutSdk(f)), ['hmac.safe-equal']);
});

test('đổi thuật toán ký khỏi sha256 thì đỏ hmac.sign', () => {
  const f = patched(FILES.client, (s) => s.replace("createHmac('sha256'", "createHmac('sha1'"));
  assert.ok(failedIds(checkCheckoutSdk(f)).includes('hmac.sign'));
});

test('mất route webhook hoặc bind thì đỏ route.all', () => {
  const f = patched(FILES.controller, (s) => s.replace("'webhooks/zalo-checkout'", "'webhooks/khac'").replace("'payments/zalo-checkout/bind'", "'payments/zalo-checkout/x'"));
  const bad = checkCheckoutSdk(f).find((c) => c.id === 'route.all');
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /bind.*webhook|webhook.*bind/);
});

test('webhook mất @Public thì đỏ route.webhook-public', () => {
  const f = patched(FILES.controller, (s) => s.replace(/@Public\(\)\n\s*@SkipThrottle\(\)\n\s*@HttpCode\(200\)\n\s*@Post\('webhooks\/zalo-checkout'\)/, "@Post('webhooks/zalo-checkout')"));
  assert.deepEqual(failedIds(checkCheckoutSdk(f)), ['route.webhook-public']);
});

test('khoá riêng lọt vào Mini App thì đỏ key.not-in-mini', () => {
  const leak = 'apps/miniapp/src/leak.ts';
  const f = { read: (p) => (p === leak ? 'const k = "ZALO_CHECKOUT_PRIVATE_KEY";' : real.read(p)), list: (d) => [...real.list(d), ...(d === 'apps/miniapp/src' ? [leak] : [])] };
  const bad = checkCheckoutSdk(f).find((c) => c.id === 'key.not-in-mini');
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /leak\.ts/);
});

/** Bản đọc tệp thật có thêm một tệp nguồn Mini App `file` với nội dung `src`. */
const withMiniFile = (file, src) => ({ read: (p) => (p === file ? src : real.read(p)), list: (d) => [...real.list(d), ...(d === 'apps/miniapp/src' ? [file] : [])] });

test('CheckoutSDK dùng ngoài services/zalo-checkout.ts thì đỏ mini.sdk-one-place, chỉ đúng tệp đó', () => {
  const bad = checkCheckoutSdk(withMiniFile('apps/miniapp/src/services/pay.ts', "import { CheckoutSDK } from 'zmp-sdk/apis';\nCheckoutSDK.createOrder({});"));
  assert.deepEqual(failedIds(bad), ['mini.sdk-one-place']);
  assert.match(bad.find((c) => c.id === 'mini.sdk-one-place').detail, /services\/pay\.ts/);
});

test('luồng SDK mất createOrder, checkTransaction, sự kiện hay bước hỏi máy chủ thì đỏ mini.sdk', () => {
  for (const [cut, name] of [
    [/CheckoutSDK\.createOrder\(/g, 'createOrder'],
    [/CheckoutSDK\.checkTransaction\(/g, 'checkTransaction'],
    [/events\.on\(EventName\.PaymentDone/g, 'PaymentDone'],
    [/events\.on\(EventName\.OpenApp/g, 'OpenApp'],
    [/syncZaloCheckout\(/g, 'hỏi kết quả'],
  ]) {
    const bad = checkCheckoutSdk(patched(FILES.miniSdk, (s) => s.replace(cut, 'boQua(')));
    assert.deepEqual(failedIds(bad), ['mini.sdk'], name);
    assert.match(bad.find((c) => c.id === 'mini.sdk').detail, new RegExp(name));
  }
});

test('gỡ hẳn Checkout SDK khỏi Mini App (như bản 46 bị từ chối) thì đỏ', () => {
  assert.deepEqual(failedIds(checkCheckoutSdk(patched(FILES.miniSdk, () => 'export {};'))), ['mini.sdk']);
  assert.deepEqual(failedIds(checkCheckoutSdk(patched(FILES.miniSdk, () => null))), ['sdk.files']);
});

test('Mini App không gọi session hay bind thì đỏ mini.endpoints', () => {
  const bad = checkCheckoutSdk(patched(FILES.miniApi, (s) => s.replaceAll('/payments/zalo-checkout/session', '/x').replaceAll('/payments/zalo-checkout/bind', '/y')));
  assert.deepEqual(failedIds(bad), ['mini.endpoints']);
  assert.match(bad.find((c) => c.id === 'mini.endpoints').detail, /session, bind/);
});

test('mở thêm cách trả tiền, bỏ route hay bỏ bước chuyển sang SDK thì đỏ mini.flow', () => {
  assert.deepEqual(failedIds(checkCheckoutSdk(patched(FILES.miniRules, (s) => s.replace("CHECKOUT_PAYMENT_METHODS = ['COD']", "CHECKOUT_PAYMENT_METHODS = ['COD', 'BANK_TRANSFER']")))), ['mini.flow']);
  assert.deepEqual(failedIds(checkCheckoutSdk(patched(FILES.miniRoutes, (s) => s.replace('/zalo-payment/:code', '/khac/:code')))), ['mini.flow']);
  assert.deepEqual(failedIds(checkCheckoutSdk(patched(FILES.miniCheckout, (s) => s.replace("o.status === 'PENDING_PAYMENT'", 'false')))), ['mini.flow']);
});

test('mỗi lối trả tiền ngoài SDK thêm lại vào Mini App đều đỏ mini.no-bypass', () => {
  for (const src of [
    'navigate(`/bank-payment/${code}`);',
    'api.get(`/payments/bank-qr/${code}`);',
    "api.post('/payments/zalopay/create', {});",
    'api.post(`/orders/${code}/switch-to-cod`, {});',
    "api.post('/dealer/orders', { items });",
    "api.post<CtvOrderResult>('/affiliate/orders', dto);",
    'api.get(`/waste/requests/${id}/fee-qr`);',
    "setHomePickup({ payment: 'WALLET' });",
  ]) {
    assert.deepEqual(failedIds(checkCheckoutSdk(withMiniFile('apps/miniapp/src/pages/x.tsx', src))), ['mini.no-bypass'], src);
  }
  assert.deepEqual(failedIds(checkCheckoutSdk(withMiniFile('apps/miniapp/src/pages/x.tsx', 'setHomePickup({ payment: null });'))), []);
  assert.deepEqual(failedIds(checkCheckoutSdk(patched(FILES.features, (s) => s.replace(/SUBSCRIPTIONS_IN_MINIAPP(.*)= false/, 'SUBSCRIPTIONS_IN_MINIAPP$1= true')))), ['mini.no-bypass']);
});

test('máy chủ bỏ chốt đơn Mini App thì đỏ server.gate', () => {
  assert.deepEqual(failedIds(checkCheckoutSdk(patched(FILES.checkoutService, (s) => s.replace('zaloCheckout !== null && computed.total > 0', 'false')))), ['server.gate']);
  assert.deepEqual(failedIds(checkCheckoutSdk(patched(FILES.hold, (s) => s.replace("MINI_CHECKOUT_METHODS = ['COD']", "MINI_CHECKOUT_METHODS = ['COD', 'WALLET']")))), ['server.gate']);
});

test('mỗi route tạo đơn hay thu tiền ngoài SDK mất chốt đều đỏ server.bypass', () => {
  for (const file of [...new Set(GUARDED_ROUTES.map(([f]) => f)), WASTE_FEE_FILE]) {
    const bad = checkCheckoutSdk(patched(file, (s) => s.replaceAll('assertWebOrderPath();', '')));
    assert.deepEqual(failedIds(bad), ['server.bypass'], file);
  }
});

test('notify không kiểm mac, hoặc ghi COD là đã trả tiền, thì đỏ', () => {
  assert.deepEqual(failedIds(checkCheckoutSdk(patched(FILES.cod, (s) => s.replace('if (!this.client.verify(', 'if (false && this.client.verify(')))), ['hmac.notify']);
  assert.deepEqual(failedIds(checkCheckoutSdk(patched(FILES.cod, (s) => `${s}\nconst x = { paymentStatus: 'PAID' };`))), ['cod.never-paid']);
});

test('ghi khoá, mac hay thân webhook vào log thì đỏ key.server-only', () => {
  for (const line of ['this.logger.warn(`sai ${mac}`);', "this.logger.warn('sai', mac);", 'this.logger.log(body);', 'console.log(this.privateKey);']) {
    assert.deepEqual(failedIds(checkCheckoutSdk(patched(FILES.cod, (s) => `${s}\n${line}`))), ['key.server-only'], line);
  }
});

test('chữ CheckoutSDK chỉ trong chú thích hoặc spec thì không tính', () => {
  assert.deepEqual(failedIds(checkCheckoutSdk(withMiniFile('apps/miniapp/src/a.ts', '// CheckoutSDK.createOrder đã gỡ\nexport const a = 1;'))), []);
  assert.deepEqual(failedIds(checkCheckoutSdk(withMiniFile('apps/miniapp/src/a.spec.ts', "vi.mock('zmp-sdk/apis', () => ({ CheckoutSDK: {} }));"))), []);
});

test('Mini App import API thanh toán ở ngoài cùng của zmp-sdk (createOrder, đổi tên) thì đỏ mini.sdk-one-place', () => {
  const bad = checkCheckoutSdk(withMiniFile('apps/miniapp/src/services/pay.ts', "import { createOrder as mk, checkTransaction } from 'zmp-sdk/apis';\nmk({}); checkTransaction({});"));
  assert.deepEqual(failedIds(bad), ['mini.sdk-one-place']);
  assert.match(bad.find((c) => c.id === 'mini.sdk-one-place').detail, /createOrder/);
});

test('zalo-permissions.json không khai CheckoutSDK thì đỏ mini.permissions', () => {
  const f = patched(FILES.miniPermissions, (s) => s.replace('"CheckoutSDK":', '"khac":'));
  assert.deepEqual(failedIds(checkCheckoutSdk(f)), ['mini.permissions']);
});

test('API thanh toán khai trong mảng apis của một scope cũng đỏ mini.permissions', () => {
  const f = patched(FILES.miniPermissions, (s) => s.replace('"apis": ["getPhoneNumber"]', '"apis": ["getPhoneNumber", "createOrder"]'));
  const bad = checkCheckoutSdk(f).find((c) => c.id === 'mini.permissions');
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /createOrder/);
});

test('thiếu tệp nguồn thì báo rõ tệp nào', () => {
  const f = patched(FILES.env, () => null);
  const [c] = checkCheckoutSdk({ ...f, read: (p) => (p === FILES.env ? null : real.read(p)) });
  assert.equal(c.id, 'sdk.files');
  assert.match(c.detail, /env\.validation\.ts/);
});

test('thiếu runbook hoặc runbook không nhắc lệnh thì đỏ', () => {
  const none = checkProReadiness({ root: ROOT, files: patched(RUNBOOK, () => null), bundleDir: ROOT, skipBundle: true });
  assert.deepEqual(failedIds(none.checks), ['runbook']);
  const long = checkProReadiness({ root: ROOT, files: patched(RUNBOOK, (s) => `${s}${'x\n'.repeat(80)}`), bundleDir: ROOT, skipBundle: true });
  assert.deepEqual(failedIds(long.checks), ['runbook']);
});

test('CLI: --skip-bundle thoát 0, thiếu build thoát 1, --json hợp lệ, --max-bytes sai thoát 2', () => {
  const run = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: 'utf8' });
  assert.equal(run('--skip-bundle').status, 0);
  const missing = run('--bundle', path.join(tmpdir(), 'zpro-khong-co'));
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /bundle\.exists/);
  assert.equal(JSON.parse(run('--skip-bundle', '--json').stdout).failed, 0);
  assert.equal(run('--skip-bundle', '--max-bytes', 'abc').status, 2);
});
