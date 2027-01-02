import type { Page, TestInfo } from '@playwright/test';
import { expect, makeUser, publicConfig, test, type MockApi } from './support/mock-api';
import { STATES, mockWorld } from './support/checkout-states';
import { asRealBrowser } from './support/real-browser';

/**
 * Người được cấp quyền đặt thử khi khoá tạm ngưng bật: thấy dải "Chế độ thử" và đặt được ở /thanh-toan; khách thường ở cùng màn
 * không có nút đặt. Ảnh 360 và 1280 đính vào kết quả lượt chạy. Mọi lời gọi API là mock.
 */
const WIDTHS = [360, 1280] as const;
const NOTICE = 'Chế độ thử: khách chưa đặt được';

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'tự đặt khổ, chỉ chạy một lần');
});

async function shoot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await testInfo.attach(name, { body: await page.screenshot({ type: 'jpeg', quality: 75, fullPage: true }), contentType: 'image/jpeg' });
}

function routes(canTestOrder: boolean) {
  return (api: MockApi) => {
    api.get('/config/public', publicConfig({ orderingPaused: true }));
    if (canTestOrder) {
      const user = makeUser({ id: 'user-checkout', fullName: 'Nguyễn Văn A', pointsBalance: 50, pointsConvertedBalance: 50, canTestOrder: true });
      api.post('/auth/refresh', { accessToken: 'e2e-token', refreshToken: 'e2e-refresh', user });
    }
  };
}

for (const width of WIDTHS) {
  test.describe(`Đặt thử ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await asRealBrowser(page);
      await page.setViewportSize({ width, height: width >= 1000 ? 800 : 740 });
    });

    test('người được cấp: thấy dải Chế độ thử, đặt COD được', async ({ page, api }, testInfo) => {
      const state = { ...STATES.find((s) => s.key === 'normal')!, routes: routes(true) };
      await mockWorld(api, page, 'web', state, Promise.resolve());
      await page.goto('/thanh-toan');
      const order = page.getByRole('button', { name: /Đặt hàng/ }).last();
      await expect(order).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(NOTICE).first()).toBeVisible();
      await shoot(page, testInfo, `thu-${width}-truoc-khi-dat`);
      await expect(order).toBeEnabled();
      await order.click();
      await expect.poll(() => api.callsTo('POST', '/checkout/place-order').length, { timeout: 15_000 }).toBe(1);
      await page.waitForTimeout(1_200);
      await shoot(page, testInfo, `thu-${width}-sau-khi-dat`);
    });

    test('khách thường cùng màn: không có nút đặt hàng', async ({ page, api }, testInfo) => {
      const state = { ...STATES.find((s) => s.key === 'normal')!, ready: async () => undefined, routes: routes(false) };
      await mockWorld(api, page, 'web', state, Promise.resolve());
      await page.goto('/thanh-toan');
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2_000);
      await expect(page.getByRole('button', { name: /Đặt hàng/ })).toHaveCount(0);
      await expect(page.getByText(NOTICE)).toHaveCount(0);
      await shoot(page, testInfo, `khach-thuong-${width}`);
    });
  });
}
