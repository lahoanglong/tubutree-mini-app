import { test, expect, type MockApi } from './support/mock-api';
import { mockWorld, openState } from './support/checkout-states';
import { FLOW_FLASH_ENDED } from './support/checkout-price-lines-state';
import { audit375 } from './support/audit-375';
import { probeTapTargets } from './support/touch-probe';
import { runAxe, contrastIssues } from './support/axe';

/**
 * W297: soát 375px + truy cập các màn mới của #8/#9 chạy được bằng API giả: trang admin Theo dõi 12.12 (W232) và hộp PRICE_CHANGED của web thanh toán (W273).
 * Mỗi màn: không tràn ngang, không chữ bị cắt âm thầm, vùng chạm ≥ 44px, không luật axe nghiêm trọng, đủ tương phản. Có W297_SHOTS thì chụp ảnh.
 */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, amount: 0 }));
hourly[9] = { hour: 9, orders: 3, amount: 600_000 };
hourly[11] = { hour: 11, orders: 8, amount: 1_900_000 };
const WATCH = {
  enabled: true,
  generatedAt: '2026-12-12T04:05:00.000Z',
  hourly,
  hourlyTotal: { orders: 11, amount: 2_500_000 },
  peakHour: 11,
  paymentFailure: { lastHour: { attempts: 30, failed: 6, failedPct: 20 }, today: { attempts: 5, failed: 1, failedPct: 20 }, minSample: 10 },
  topProducts: [
    { name: 'Nước rửa chén sinh học hương sả chanh can 1 lít tiết kiệm', quantity: 40, orders: 25 },
    { name: 'Túi giặt', quantity: 12, orders: 12 },
  ],
  lowStock: { threshold: 5, count: 12, outOfStock: 1, items: [{ sku: 'ND-1', productName: 'Nước lau sàn hữu cơ hương oải hương rất dài tên', variationName: 'Can 1L', stock: 0 }] },
  clientErrors: { windowMinutes: 5, total: 4, routes: [{ route: '/gio-hang', count: 3 }, { route: '(không rõ đường dẫn)', count: 1 }] },
  serverErrors: { windowMinutes: 5, since: '2026-12-12T02:00:00.000Z', partial: false, total: 2, byStatus: [{ status: 500, count: 2 }], routes: [{ route: 'POST /api/orders', count: 2, statuses: [{ status: 500, count: 2 }] }] },
};

function mockAdmin(api: MockApi) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/dashboard/campaign-watch', WATCH);
}

async function report(page: import('@playwright/test').Page, name: string, tapScope?: string) {
  const a = await audit375(page);
  const taps = await probeTapTargets(page, tapScope ? { scope: tapScope } : {});
  const axe = (await runAxe(page)).filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} ${v.nodes[0]?.target.join(' ')}`);
  const contrast = await contrastIssues(page, tapScope ?? 'body');
  const dir = process.env.W297_SHOTS;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
  return { overflowX: a.overflowX, offscreen: a.offscreen, clippedText: a.clippedText, tinyText: a.tinyText, taps, axe, contrast };
}
const CLEAN = { overflowX: false, offscreen: [], clippedText: [], tinyText: [], taps: [], axe: [], contrast: [] };

test('admin Theo dõi 12.12 ở 375px: bố cục, vùng chạm, truy cập, tương phản', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  mockAdmin(api);
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/theo-doi-1212');
  await expect(page.locator('[data-campaign-watch]')).toBeVisible({ timeout: 15_000 });
  expect(await report(page, 'theo-doi-1212-375', '[data-campaign-watch]')).toEqual(CLEAN);
});

test('web thanh toán hộp PRICE_CHANGED ở 375px: bố cục, vùng chạm, truy cập, tương phản', async ({ page, api }) => {
  await mockWorld(api, page, 'web', FLOW_FLASH_ENDED, Promise.resolve());
  await openState(page, 'web', 375);
  const place = page.getByRole('button', { name: /Đặt hàng · / }).last();
  await expect(place).toBeEnabled({ timeout: 15_000 });
  await place.click();
  await expect(page.getByTestId('checkout-price-changes')).toBeVisible({ timeout: 15_000 });
  expect(await report(page, 'price-changed-375', '[data-testid="checkout-price-changes"]')).toEqual(CLEAN);
});
