import { test, expect, type MockApi } from './support/mock-api';

/**
 * Tab Lãi lỗ của `/admin/su-kien-quay-qua`, mở bằng link cũ `/admin/hieu-qua-khuyen-mai` (chỉ đọc): bốn số chính, chi phí, khách quay, theo ngày, cả shop; nhập biên lãi thì hiện lãi/lỗ.
 * Kiểm ở 375px và 1440px: không tràn ngang. Mock mọi lệnh gọi /api/ nên KHÔNG cần API/DB. Có VISUAL_DIR thì chụp cả trang.
 */

const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

const shop = (orders: number, revenue: number, over: number, rate: number) => ({
  orders,
  revenue,
  ordersOver: over,
  overRatePct: rate,
  discounts: { coupon: 1_250_000, combo: 300_000, tier: 0, points: 90_000 },
  freeship: 2_394_000,
  freeshipOrders: 126,
});

const DATA = (profit: number | null) => ({
  generatedAt: '2026-12-24T03:05:00.000Z',
  events: [{ id: 'evnoel000001', title: 'Vòng quay Giáng Sinh 2026', startsAt: '2026-12-21T17:00:00.000Z', endsAt: '2026-12-27T17:00:00.000Z', isActive: true }],
  window: { from: '2026-12-21T17:00:00.000Z', to: '2026-12-24T03:05:00.000Z', prevFrom: '2026-12-19T06:55:00.000Z', prevTo: '2026-12-21T17:00:00.000Z', days: 3 },
  assumptions: { shipFeeVnd: 19_000, vndPerPoint: 1, shopFreeThresholdVnd: 299_000, marginPct: profit === null ? null : 30 },
  wheel: {
    eventId: 'evnoel000001',
    title: 'Vòng quay Giáng Sinh 2026',
    freeshipThresholdVnd: 199_000,
    players: 1_240,
    buyers: 310,
    buyersOver: 186,
    overRatePct: 60,
    overRatePrevPct: 35.5,
    orders: 352,
    ordersOver: 201,
    giftOrders: 140,
    giftOrdersOver: 97,
    revenue: 96_500_000,
    revenuePrev: 41_000_000,
    baselineGrowth: 1.18,
    incrementalRevenue: 48_120_000,
    reliable: true,
    cost: { gifts: 8_400_000, giftCount: 140, vouchers: 2_150_000, voucherOrders: 86, points: 1_350_000, freeship: 3_610_000, freeshipOrders: 190, total: 15_510_000 },
    revenuePerCost: 3.1,
    profit,
    perDay: [
      { dayKey: '2026-12-22', revenue: 28_000_000, cost: 4_900_000 },
      { dayKey: '2026-12-23', revenue: 41_500_000, cost: 6_610_000 },
      { dayKey: '2026-12-24', revenue: 27_000_000, cost: 4_000_000 },
    ],
  },
  shop: { thresholdVnd: 199_000, current: shop(820, 182_000_000, 410, 50), previous: shop(640, 131_000_000, 256, 40) },
});

function mockAdmin(api: MockApi, profit: number | null) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/analytics/promo-roi', DATA(profit));
  api.get('/admin/event-wheel/events', DATA(null).events);
  api.get('/admin/event-wheel/events/evnoel000001/stats', { spins: 3_100, players: 1_300, gifts: { REDEEMED: 140 }, giftOrders: 140, giftOrdersOverThreshold: 97, attachRate: 0.69, bySource: [] });
  api.get('/admin/event-wheel/events/evnoel000001/campaign', { rates: [], missions: [], ratesByTier: false, stats: { daily: [{ day: '2026-12-24', spins: 900 }] } });
}

for (const vp of [
  { width: 375, height: 812 },
  { width: 1440, height: 900 },
]) {
  test(`hieu-qua-khuyen-mai ${vp.width}px: đủ khối, nhập biên lãi ra lãi/lỗ, không tràn ngang`, async ({ page, api }) => {
    await page.setViewportSize(vp);
    mockAdmin(api, null);
    await page.addInitScript(() => {
      window.localStorage.setItem('tubu_web_session', '1');
    });
    await page.goto('/admin/hieu-qua-khuyen-mai');
    await expect(page.getByRole('tab', { name: 'Lãi lỗ' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
    await expect(page).toHaveURL(/\/admin\/su-kien-quay-qua\?tab=lai-lo&su-kien=evnoel000001$/);
    await expect(page.locator('main')).toContainText('+48.120.000đ', { timeout: 15_000 });
    // Chi phí, khách quay, theo ngày, cả shop, lượt quay.
    await expect(page.locator('main section')).toHaveCount(5);
    await expect(page.locator('main')).toContainText('Nhập biên lãi để xem lãi/lỗ');
    const dir = process.env.VISUAL_DIR;
    if (dir) await page.screenshot({ path: `${dir}/hieu-qua-khuyen-mai-${vp.width}.png`, fullPage: true });

    mockAdmin(api, -1_074_000);
    await page.getByLabel('Biên lãi %').fill('30');
    await expect(page.locator('main')).toContainText('Lãi/lỗ ước tính');
    await expect(page.locator('main')).toContainText('−1.074.000đ');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
