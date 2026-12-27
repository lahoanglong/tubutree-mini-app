import type { Page } from '@playwright/test';
import { test, expect, type MockApi } from './support/mock-api';
import { PURCHASE_FUNNEL_STEPS, RECYCLE_FUNNEL_STEPS, type LaunchWatchDTO, type LaunchWatchFraud, type PurchaseFunnelDTO } from '@tubutree/shared-types';

/**
 * Admin: sáu khối của màn "Theo dõi 72h" cũ ở chỗ mới. Hai phễu mua và Phễu Đổi rác ở Báo cáo, tab Phễu mua (link cũ `?tab=launchWatch` mở đúng kỳ
 * 72 giờ); đơn thứ hai ở tab Khách quay lại; chống gian lận và webhook bị từ chối ở Sức khoẻ hệ thống, có ô đỏ thì Hôm nay thêm một dòng.
 * Mock mọi lệnh gọi /api/ nên KHÔNG cần API/DB.
 */

const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

function mockAdminSession(api: MockApi) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
}

const funnel = (enter: [number, number, number], submitted: [number, number, number]) => ({
  rows: RECYCLE_FUNNEL_STEPS.map((step) => {
    const [web, miniapp, total] = step === 'enter' ? enter : step === 'submitted' ? submitted : [0, 0, 0];
    return { step, web, miniapp, total };
  }),
  confirmedRequests: 3,
  confirmedUsers: 2,
});

const fraud = (over: Partial<LaunchWatchFraud> = {}): LaunchWatchFraud => ({
  unverifiedPhone: { totalRequests: 10, requests: 4, users: 2, pointsAwarded: 35 },
  zeroGift: { attached: 3, accounts: 2, maxPerAccount: 2, ordersOverOne: 0, ordersBelowMin: 0, countedSince: '2026-11-16T08:17:00.000Z' },
  freeShipRecycle: { orders: 3, users: 2, totalOrders: 5, shareOfOrdersPct: 60, withConfirmedWaste: 2 },
  ...over,
});

const SNAPSHOT: LaunchWatchDTO = {
  generatedAt: '2026-11-16T07:05:00.000Z',
  windows: {
    h72: { funnel: funnel([6, 5, 8], [2, 2, 3]), fraud: fraud() },
    d7: { funnel: funnel([60, 50, 80], [20, 20, 40]), fraud: fraud({ zeroGift: { attached: 6, accounts: 2, maxPerAccount: 3, ordersOverOne: 1, ordersBelowMin: 0, countedSince: '2026-11-16T08:17:00.000Z' } }) },
    d30: { funnel: funnel([600, 500, 1234], [200, 200, 400]), fraud: fraud() },
  },
  secondOrder: { windowDays: 14, matured: { customers: 8, withSecond: 3 }, pending: { customers: 5, withSecond: 2 } },
  webhookRejects: {
    thresholdPerHour: 10,
    sources: [
      { source: 'pancake', lastHour: 52, last24h: 600, peakPerHour: 52, lastAt: '2026-11-16T07:00:00.000Z', alert: true },
      { source: 'gomdon', lastHour: 0, last24h: 0, peakPerHour: 0, lastAt: null, alert: false },
    ],
  },
};

const purchaseWindow = (scale: number) => ({
  rows: PURCHASE_FUNNEL_STEPS.map((step, i) => ({ step, web: (5 - i) * scale, miniapp: (4 - i) * scale, total: (9 - 2 * i) * scale })),
  sessions: { web: 12 * scale, miniapp: 8 * scale, total: 20 * scale },
});
const PURCHASE_FUNNEL: PurchaseFunnelDTO = {
  generatedAt: '2026-11-16T07:05:00.000Z',
  windows: { h72: purchaseWindow(1), d7: purchaseWindow(10), d30: purchaseWindow(100) },
};

const RED: LaunchWatchDTO = { ...SNAPSHOT, windows: { ...SNAPSHOT.windows, h72: SNAPSHOT.windows.d7 } };
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('Admin: sáu khối của màn 72 giờ cũ', () => {
  test.beforeEach(async ({ page, api }) => {
    mockAdminSession(api);
    await page.addInitScript(() => {
      window.localStorage.setItem('tubu_web_session', '1');
    });
    api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
    api.get('/admin/config', []);
    api.get('/admin/analytics/launch-watch', SNAPSHOT);
    api.get('/admin/analytics/purchase-funnel', PURCHASE_FUNNEL);
    api.get('/admin/analytics/funnel-by-source', { generatedAt: PURCHASE_FUNNEL.generatedAt, window: 'h72', dimension: 'source', rows: [], other: null });
    // Khối khác của ba màn mới không thuộc phạm vi ca này.
    api.allowUnmocked('GET /admin/:a', 'GET /admin/:a/:b', 'GET /admin/:a/:b/:c', 'GET /config/public');
  });

  test('link cũ mở Phễu mua kỳ 72 giờ; đổi 7 ngày thì cả phễu mua và phễu Đổi rác đổi số', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/admin?tab=launchWatch');

    const recycle = page.getByRole('region', { name: 'Phễu Đổi rác', exact: true });
    await expect(recycle.getByRole('table')).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/tab=reportFunnel/);
    const period = page.getByRole('combobox', { name: 'Kỳ xem' });
    await expect(period.locator('option:checked')).toHaveText('72 giờ');
    const purchase = page.getByRole('region', { name: 'Phễu mua', exact: true });
    await expect(purchase.getByRole('row', { name: /Xem trang sản phẩm/ })).toContainText('9');
    await expect(purchase).toContainText('Tổng số phiên: 20 (web 12 · Mini App 8)');
    await expect(page.getByRole('region', { name: 'Phễu mua theo kênh' })).toBeVisible();

    await period.selectOption('7');
    await expect(purchase).toContainText('Tổng số phiên: 200 (web 120 · Mini App 80)');
    await expect(recycle).toContainText('80');
  });

  test('Khách quay lại có khối đơn thứ hai', async ({ page }) => {
    await page.goto('/admin?tab=analytics');
    await expect(page.getByRole('region', { name: 'Khách đặt đơn thứ 2 trong 14 ngày' })).toContainText('3 / 8 khách', { timeout: 15_000 });
  });

  test('có ô đỏ: Hôm nay thêm một dòng, bấm sang tab Gian lận; webhook bị từ chối ở tab Kết nối', async ({ page, api }) => {
    api.get('/admin/analytics/launch-watch', RED);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/admin');
    await page.getByRole('button', { name: 'Chống gian lận: 1 ô đỏ trong 72 giờ qua' }).click({ timeout: 15_000 });
    await expect(page).toHaveURL(/tab=opsHealth#gian-lan$/);
    await expect(page.getByRole('tab', { name: 'Gian lận' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('group', { name: 'Quà 0đ gắn đơn' })).toContainText('1 đơn mang hơn 1 quà 0đ');

    await page.getByRole('tab', { name: 'Kết nối' }).click();
    const webhook = page.getByRole('region', { name: 'Cảnh báo webhook' });
    await expect(webhook).toContainText('Webhook Pancake đang bị từ chối');
    await expect(webhook).toContainText('52 lần trong 1 giờ qua (24 giờ: 600)');
    await expect(webhook).not.toContainText('Gomdon');
  });

  test('không có ô đỏ: Hôm nay không có dòng gian lận', async ({ page }) => {
    const read = page.waitForResponse((r) => r.url().includes('/admin/analytics/launch-watch'));
    await page.goto('/admin');
    await read;
    await expect(page.getByRole('heading', { name: /Việc đang chờ/ })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-inbox-fraud]')).toHaveCount(0);
  });

  test('375px: Phễu mua và Gian lận không tràn ngang', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/admin?tab=launchWatch');
    await expect(page.getByRole('region', { name: 'Phễu Đổi rác', exact: true }).getByRole('table')).toBeVisible({ timeout: 15_000 });
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.goto('/admin?tab=opsHealth#gian-lan');
    await expect(page.getByRole('group', { name: 'Quà 0đ gắn đơn' })).toBeVisible({ timeout: 15_000 });
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
});
