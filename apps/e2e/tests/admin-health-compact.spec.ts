import { EMPTY_LAUNCH_WATCH, test, expect, type MockApi } from './support/mock-api';

/**
 * Tab Sức khoẻ hệ thống: mở ra chỉ có chỗ lệch; bình thường thì một câu và giờ kiểm, gọn trong một màn. Phần còn lại sau hàng tab;
 * link cũ /admin/gio-g mở đúng tab. Mọi lệnh /api/ được giả nên không cần API hay DB.
 */
const T = '2026-12-26T03:00:00.000Z';
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Chủ Shop', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const STAFF_LOGIN = { ...ADMIN_LOGIN, user: { ...ADMIN_LOGIN.user, id: 'staff-1', role: 'STAFF', fullName: 'Nhân viên CSKH' } };

const HEALTH = {
  generatedAt: T,
  thresholds: { unsyncedMinutes: 30, stuckOrders: 1, webhookFailed: 1, queueFailed1h: 5, repeatHours: 6, gomdonBacklogMinutes: 15 },
  pancake: {
    configured: true, lastPushOkAt: T, lastWebhookAt: T, lastWebhookProcessedAt: T, webhookFailed24h: 0, webhookFailedOpen: 0, webhookStuck: 0,
    failedEvents: [], unsynced: 0, stuck: 0, stuckOrders: [], attention: 0, attentionOrders: [],
    pushErrors: { transient: 0, data: 0, rejected: 0, config: 0, configRecheck: 0 },
    catalog: { lastOkAt: T, lastErrorAt: null, lastError: null, detail: { count: 320, failed: 0 } },
  },
  gomdon: {
    configured: true, connection: { lastOkAt: T, lastErrorAt: null, lastError: null, credentialsRejected: false }, credentialsRejected: false,
    lastWebhookAt: T, webhookFailed24h: 0, webhookFailedOpen: 0, failedEvents: [], openAlerts: 0, alerts: [], attention: 0, backlog: 0, backlogOrders: [],
  },
  zns: { failed24h: 0, topError: null },
  alertChannels: {
    email: { state: 'READY', recipients: 2, issues: [], lastOkAt: T, lastErrorAt: null, lastError: null, lastErrorKind: null, lastErrorHint: null },
    webhook: { state: 'READY', lastOkAt: T, lastErrorAt: null, lastError: null, lastErrorKind: null, lastErrorHint: null },
  },
  queues: {
    ok: true,
    items: ['pancake-push', 'pancake-events', 'gomdon-push', 'gomdon-events', 'notifications', 'zalo-oa-events', 'support-chat-forward', 'support-chat-notify'].map((name) => ({ name, waiting: 0, active: 0, delayed: 0, failed: 0, failedLastHour: 0 })),
  },
  cronJobs: Array.from({ length: 40 }, (_, i) => ({ job: `jobs.task-${i}`, lastOutcome: 'OK', lastStartedAt: T, lastFinishedAt: T, lastSuccessAt: T, lastError: null, lastErrorAt: null, lastErrorCount: 0, consecutiveFailures: 0 })),
  orders: { deliveredEffectsPending: 0, deliveredEffectsStale: 0, deliveredEffectsOrders: [] },
  problems: [] as { key: string; message: string }[],
  mss: {
    configured: true,
    env: { MSS_BASE_URL: 'ok', MSS_KEY_ID: 'ok', MSS_OUTBOUND_SECRET: 'ok', MSS_INBOUND_SECRET: 'ok', MSS_INBOUND_SECRET_PREV: 'missing' },
    flags: ['catalogEnrichment', 'orderEvents', 'customerSync', 'orderPush', 'orderStatus', 'invoice', 'catalogShadow', 'stockSync'].map((flag) => ({ flag, key: `mss.${flag}`, enabled: false, capability: flag, capabilityPublished: null, effective: false })),
    orderEventsRolloutPct: 0, orderConsentPrechecked: false, catalogSource: 'pancake', polling: false, health: null,
    circuit: { state: 'closed', consecutiveFailures: 0, openUntil: null, lastFailureAt: null, lastFailureKind: null, sharedStore: 'ok' },
  },
};

const VITALS = {
  days: 7, minSamples: 50,
  rows: ['LCP', 'INP', 'CLS'].flatMap((name) => Array.from({ length: 8 }, (_, i) => ({ name, route: `/trang-${i}`, platform: 'web', viewport: 'mobile', p75: 1000, samples: 80, good: 70, needsImprovement: 5, poor: 5, rating: 'good', enoughSamples: true }))),
};
const VIEWS = { days: 30, from: T, since: T, screens: Array.from({ length: 20 }, (_, i) => ({ screen: `man-${i}`, views: 50 - i, lastDay: T, roles: [{ role: 'ADMIN', views: 50 - i }] })) };

function mock(api: MockApi, { health = HEALTH as object, staff = false } = {}) {
  api.post('/auth/refresh', staff ? STAFF_LOGIN : ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/ops/health', health);
  api.get('/admin/ops/access', { staffPermissions: ['CSKH'] });
  api.get('/admin/customer-refunds', { items: [], total: 0 });
  api.get('/admin/partner-b2c/failed-orders', { orders: [] });
  api.get('/admin/mss/order-events', { enabled: false, open: false, rolloutPct: 0, circuit: { state: 'closed' }, waiting: 0, awaitingResult: 0, sent24h: 0, failed24h: 0, fallbackZns24h: 0, recent: [] });
  api.get('/admin/mss/catalog', { enabled: false, effective: false, published: 0, unpublished: 0, removed: 0, pending: 0, lastRunAt: null, lastStatus: null, lastTrigger: null, lastStats: null, lastFullAt: null, lastError: null, push: null, stockSync: { enabled: false, effective: false } });
  api.get('/admin/perf/vitals', VITALS);
  api.get('/admin/screen-views', VIEWS);
  api.get('/admin/sold-sources', []);
  api.get('/admin/golive/cockpit', { generatedAt: T, phase: 'post-deploy', summary: { pass: 55, warn: 1, fail: 0 }, cards: [] });
  api.get('/admin/golive/pilot-orders', { marker: '[TEST]', confirmText: 'XOA DON THU', windowDays: 14, truncated: false, orders: [], counts: { CANCEL: 0, ARCHIVE: 0, MANUAL: 0, DONE: 0 } });
}

const SIZES = [{ width: 390, height: 844 }, { width: 912, height: 1000 }, { width: 1440, height: 900 }];
const session = (page: import('@playwright/test').Page) => page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));

for (const vp of SIZES) {
  test(`đo ${vp.width}px: trang Sức khoẻ khi bình thường`, async ({ page, api }) => {
    await page.setViewportSize(vp);
    mock(api);
    await session(page);
    await page.goto('/admin?tab=opsHealth');
    await expect(page.getByRole('heading', { name: 'Sức khoẻ hệ thống' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Mọi thứ bình thường · kiểm lúc/)).toBeVisible();
    const m = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, o: document.documentElement.scrollWidth - document.documentElement.clientWidth, words: (document.querySelector('main')?.innerText ?? '').split(/\s+/).filter(Boolean).length }));
    console.log(`MEASURE ${vp.width}`, JSON.stringify(m));
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/health-${vp.width}.png`, fullPage: true });
    expect(m.o).toBeLessThanOrEqual(0);
    // Đo đáy của câu báo chứ không đo cả trang: khung quản trị tự cao hơn màn điện thoại vài chục px dù tab ngắn.
    const sentence = (await page.getByText(/Mọi thứ bình thường · kiểm lúc/).boundingBox())!;
    console.log(`MEASURE ${vp.width} đáy nội dung`, Math.round(sentence.y + sentence.height));
    expect(sentence.y + sentence.height).toBeLessThanOrEqual(vp.height);
  });

  test(`có chỗ lệch ${vp.width}px: mỗi chỗ một dòng, bấm nút sang đúng tab, không tràn ngang`, async ({ page, api }) => {
    await page.setViewportSize(vp);
    mock(api, {
      health: {
        ...HEALTH,
        problems: [{ key: 'pancake.stuck', message: '1 đơn quá 30 phút chưa lên Pancake. Xem ở Sức khoẻ hệ thống.' }],
        cronJobs: [{ ...HEALTH.cronJobs[0], job: 'ops.daily-digest', lastOutcome: 'THREW', lastError: 'SMTP timeout khi gửi bản tin sáng cho chủ shop', lastErrorAt: T, consecutiveFailures: 3 }],
      },
    });
    await session(page);
    await page.goto('/admin?tab=opsHealth');
    await expect(page.locator('[data-health-line]')).toHaveCount(2, { timeout: 60_000 });
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/health-lech-${vp.width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.locator('[data-health-line="cron.ops.daily-digest"] button').click();
    await expect(page.getByRole('tab', { name: 'Việc tự chạy' })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/#viec-tu-chay$/);
  });

  test(`link cũ /admin/gio-g ${vp.width}px: mở tab Mở bán, link sửa sang đúng tab`, async ({ page, api }) => {
    await page.setViewportSize(vp);
    mock(api);
    api.get('/admin/golive/cockpit', {
      generatedAt: T,
      phase: 'post-deploy',
      summary: { pass: 1, warn: 1, fail: 0 },
      cards: [{ key: 'pancake', title: 'Pancake và kho', status: 'WARN', counts: { PASS: 1, WARN: 1, FAIL: 0 }, metrics: [], rows: [] }],
    });
    await session(page);
    await page.goto('/admin/gio-g');
    await expect(page.getByRole('tab', { name: 'Mở bán' })).toHaveAttribute('aria-selected', 'true', { timeout: 60_000 });
    await expect(page.getByTestId('gio-g-card-pancake')).toBeVisible();
    await expect(page).toHaveURL(/\/admin\?tab=opsHealth#mo-ban$/);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/health-mo-ban-${vp.width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.getByRole('link', { name: 'Mở Sức khoẻ hệ thống' }).click();
    await expect(page.getByRole('tab', { name: 'Kết nối' })).toHaveAttribute('aria-selected', 'true', { timeout: 60_000 });
  });
}

test('webhook bị từ chối: một dòng ở Cần xem, bấm sang Kết nối thấy chi tiết ở đầu tab', async ({ page, api }) => {
  await page.setViewportSize(SIZES[0]!);
  mock(api);
  api.get('/admin/analytics/launch-watch', {
    ...EMPTY_LAUNCH_WATCH,
    webhookRejects: {
      thresholdPerHour: 10,
      sources: [
        { source: 'pancake', lastHour: 52, last24h: 600, peakPerHour: 52, lastAt: T, alert: true },
        { source: 'gomdon', lastHour: 0, last24h: 0, peakPerHour: 0, lastAt: null, alert: false },
      ],
    },
  });
  await session(page);
  await page.goto('/admin?tab=opsHealth');
  await page.locator('[data-health-line="webhook_rejected.pancake"] button').click({ timeout: 60_000 });
  const webhook = page.getByRole('region', { name: 'Cảnh báo webhook' });
  await expect(webhook).toContainText('Webhook Pancake đang bị từ chối');
  await expect(webhook).toContainText('52 lần trong 1 giờ qua (24 giờ: 600)');
  await expect(webhook).not.toContainText('Gomdon');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('nhân viên CSKH: không có mục Sức khoẻ hệ thống, link cũ Giờ G vẫn từ chối', async ({ page, api }) => {
  mock(api, { staff: true });
  api.allowUnmocked();
  await session(page);
  await page.goto('/admin?tab=opsHealth');
  await expect(page.locator('nav[aria-label="Mục quản trị"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Sức khoẻ hệ thống' })).toHaveCount(0);
  await page.goto('/admin/gio-g');
  await expect(page.getByText('Chỉ quản trị viên mới xem được Bảng kiểm Giờ G.')).toBeVisible({ timeout: 60_000 });
});
