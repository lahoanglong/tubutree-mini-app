import { expect, test } from './support/mock-api';
import { observeCls } from './support/cls-observer';
import { mockAccountScreen, mockWheel, placeOrder, releaseAndCheck } from './support/wheel-entry-steps';

/**
 * Lối vào vòng quay trên Mini App (cờ event_wheel.entry_enabled) ở 360 và 375px: một dòng cuối màn, về muộn không đẩy gì (CLS ≤ 0,02), API lỗi thì ẩn.
 * WebKit không có PerformanceObserver 'layout-shift' nên ép Chromium như profile-cls.
 */
test.use({ browserName: 'chromium' });

test.describe('Mini App: lối vào vòng quay', () => {
  test.beforeEach(async ({ page }) => observeCls(page));

  const rowOf = (page: import('@playwright/test').Page) => page.getByRole('button', { name: /^(Vòng quay quà tặng|Quà của tôi)/ });

  for (const width of [360, 375]) {
    test(`Cá nhân ${width}px: sự kiện mở, chạm mở trang quay kèm nguồn`, async ({ page, api }) => {
      await page.setViewportSize({ width, height: 760 });
      mockAccountScreen(api);
      const held = mockWheel(api, 'open');
      await page.goto('/profile');
      await expect(page.getByText('Nguyễn Văn An').first()).toBeVisible({ timeout: 20_000 });
      await releaseAndCheck(page, held, rowOf(page), /Vòng quay quà tặng/, `mini-ca-nhan-${width}`);
      await rowOf(page).click();
      await expect(page).toHaveURL(/\/quay-qua\?src=tai-khoan/);
    });

    test(`Đặt hàng thành công ${width}px: sự kiện đóng, còn quà`, async ({ page, api }) => {
      await page.setViewportSize({ width, height: 760 });
      const held = await placeOrder(page, api, 'miniapp', 'gift');
      await releaseAndCheck(page, held, rowOf(page), /Quà của tôi.*1 quà còn hạn/, `mini-dat-hang-xong-${width}`);
    });
  }

  for (const kind of ['error', 'none'] as const) {
    test(`${kind === 'error' ? 'API lỗi' : 'Không sự kiện, không quà'}: không có dòng, không khung trống`, async ({ page, api }) => {
      await page.setViewportSize({ width: 375, height: 760 });
      mockAccountScreen(api);
      const held = mockWheel(api, kind);
      await page.goto('/profile');
      await expect(page.getByText('Nguyễn Văn An').first()).toBeVisible({ timeout: 20_000 });
      await releaseAndCheck(page, held, rowOf(page), null, `mini-ca-nhan-375-${kind}`);
    });
  }
});
