import { test, expect, type MockApi } from './support/mock-api';
import { PURCHASE_FUNNEL_STEPS, RECYCLE_FUNNEL_STEPS, WEB_TO_MINI_VIAS, type LaunchWatchDTO, type LaunchWatchFraud, type PurchaseFunnelDTO, type WebToMiniFunnelDTO } from '@tubutree/shared-types';

/**
 * Admin — tab "Theo dõi 72h sau launch": phễu Đổi rác, chống gian lận, tỉ lệ đơn thứ hai. Mock mọi lệnh gọi /api/ nên KHÔNG cần API/DB.
 * Mở thẳng `/admin?tab=launchWatch`.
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

const webToMini = (window: WebToMiniFunnelDTO['window']): WebToMiniFunnelDTO => {
  const scale = window === 'h72' ? 1 : 10;
  return {
    generatedAt: PURCHASE_FUNNEL.generatedAt,
    window,
    rows: WEB_TO_MINI_VIAS.map((via) => (via === 'button' ? { via, clicked: 40 * scale, opened: 20 * scale, ordered: 5 * scale } : { via, clicked: 0, opened: 0, ordered: 0 })),
  };
};

test.describe('Admin — Theo dõi 72h sau launch', () => {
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
    api.get('/admin/analytics/web-to-mini', ({ call }) => webToMini(call.query.get('window') as WebToMiniFunnelDTO['window']));
  });

  test('mở tab: phễu, chống gian lận, đơn thứ hai; đổi cửa sổ sang 7 ngày thì hiện cảnh báo đỏ', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/admin?tab=launchWatch');

    await expect(page.getByRole('heading', { name: 'Phễu Đổi rác' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('group', { name: 'Quà 0đ gắn đơn' })).toContainText('Chỉ đếm đơn tạo từ');
    await expect(page.getByRole('heading', { name: /Khách đặt đơn thứ 2 trong 14 ngày/ })).toBeVisible();
    const giftAlerts = page.locator('[role="alert"]').filter({ hasText: 'quà 0đ' });
    await expect(giftAlerts).toHaveCount(0);

    const webhookAlerts = page.getByRole('region', { name: 'Cảnh báo webhook' });
    await expect(webhookAlerts).toContainText('Webhook Pancake đang bị từ chối');
    await expect(webhookAlerts).toContainText('52 lần trong 1 giờ qua (24 giờ: 600)');
    await expect(webhookAlerts).not.toContainText('Gomdon');

    const purchase = page.getByRole('region', { name: 'Phễu mua', exact: true });
    await expect(purchase.getByRole('row', { name: /Xem trang sản phẩm/ })).toContainText('9');
    await expect(purchase).toContainText('Tổng số phiên: 20 (web 12 · Mini App 8)');

    const buttonRow = page.getByRole('row', { name: /Nút "Mở trong Zalo"/ });
    await expect(buttonRow.getByRole('cell')).toHaveText(['40', '20', '50%', '5', '25%']);

    await page.getByRole('button', { name: '7 ngày' }).click();
    await expect(giftAlerts).toContainText('1 đơn mang hơn 1 quà 0đ');
    await expect(purchase).toContainText('Tổng số phiên: 200 (web 120 · Mini App 80)');
    await expect(buttonRow.getByRole('cell').first()).toHaveText('400');
  });

  test('375px: không tràn ngang cả trang; bảng phễu cuộn trong khung riêng', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/admin?tab=launchWatch');
    await expect(page.getByRole('heading', { name: 'Phễu Đổi rác' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('row', { name: /Nút "Mở trong Zalo"/ })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: process.env.W180_SHOT ?? 'test-results/launch-watch-375.png', fullPage: true });
  });
});
