import { test, expect, type MockApi } from './support/mock-api';

/**
 * Admin `/admin/theo-doi-1212` (W232, chỉ đọc): cờ tắt chỉ có câu hướng dẫn; cờ bật đủ 5 phần.
 * Kiểm ở 375px và 1440px: không tràn ngang. Mock mọi lệnh gọi /api/ nên KHÔNG cần API/DB.
 * Có VISUAL_DIR thì chụp cả trang để PO xem.
 */

const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, amount: 0 }));
hourly[9] = { hour: 9, orders: 3, amount: 600_000 };
hourly[10] = { hour: 10, orders: 5, amount: 1_100_000 };
hourly[11] = { hour: 11, orders: 8, amount: 1_900_000 };

const ON = {
  enabled: true,
  generatedAt: '2026-12-12T04:05:00.000Z',
  hourly,
  hourlyTotal: { orders: 16, amount: 3_600_000 },
  peakHour: 11,
  paymentFailure: {
    lastHour: { attempts: 30, failed: 6, failedPct: 20 },
    today: { attempts: 5, failed: 1, failedPct: 20 },
    minSample: 10,
  },
  topProducts: [
    { name: 'Nước rửa chén sinh học hương sả chanh can 1 lít tiết kiệm', quantity: 40, orders: 25 },
    { name: 'Túi giặt', quantity: 12, orders: 12 },
  ],
  lowStock: {
    threshold: 5,
    count: 12,
    outOfStock: 1,
    items: [{ sku: 'ND-1', productName: 'Nước lau sàn hữu cơ hương oải hương rất dài tên', variationName: 'Can 1L', stock: 0 }],
  },
  clientErrors: { windowMinutes: 5, total: 4, routes: [{ route: '/gio-hang', count: 3 }, { route: '(không rõ đường dẫn)', count: 1 }] },
  serverErrors: { windowMinutes: 5, since: '2026-12-12T02:00:00.000Z', partial: false, total: 2, byStatus: [{ status: 500, count: 2 }], routes: [{ route: 'POST /api/orders', count: 2, statuses: [{ status: 500, count: 2 }] }] },
};

function mockAdmin(api: MockApi, watch: Record<string, unknown>) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/dashboard/campaign-watch', watch);
}

for (const vp of [
  { width: 375, height: 812 },
  { width: 1440, height: 900 },
]) {
  test(`theo-doi-1212 ${vp.width}px: cờ tắt chỉ có câu hướng dẫn, cờ bật đủ 5 phần, không tràn ngang`, async ({ page, api }) => {
    await page.setViewportSize(vp);
    mockAdmin(api, { enabled: false });
    await page.addInitScript(() => {
      window.localStorage.setItem('tubu_web_session', '1');
    });
    await page.goto('/admin/theo-doi-1212');
    await expect(page.getByRole('status')).toContainText('Trang này chưa bật', { timeout: 15_000 });
    const dir = process.env.VISUAL_DIR;
    if (dir) await page.screenshot({ path: `${dir}/theo-doi-1212-off-${vp.width}.png`, fullPage: true });

    mockAdmin(api, ON);
    await page.goto('/admin/theo-doi-1212');
    await expect(page.locator('[data-campaign-watch]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-campaign-watch] section')).toHaveCount(6);
    await expect(page.locator('[data-campaign-watch]')).toContainText('1 giờ qua: 6 lỗi / 30 đơn (20%)');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    if (dir) await page.screenshot({ path: `${dir}/theo-doi-1212-on-${vp.width}.png`, fullPage: true });
  });
}
