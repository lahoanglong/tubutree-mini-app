import { expect, test } from './support/mock-api';
import { observeCls } from './support/cls-observer';
import { mockAccountScreen, mockWheel, placeOrder, releaseAndCheck } from './support/wheel-entry-steps';

/** Lối vào vòng quay trên web (cờ event_wheel.entry_enabled) ở 360, 375 và 1280px: một dòng cuối màn, về muộn không đẩy gì (CLS ≤ 0,02), API lỗi thì ẩn. */
test.describe('Web: lối vào vòng quay', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'Khổ do spec tự đặt, một project là đủ');
    await observeCls(page);
    await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
  });

  const rowOf = (page: import('@playwright/test').Page) => page.locator('a[href^="/quay-qua?src="]').filter({ visible: true });

  for (const width of [360, 375, 1280]) {
    const size = { width, height: width === 1280 ? 800 : 760 };

    test(`Tài khoản ${width}px: sự kiện mở`, async ({ page, api }) => {
      await page.setViewportSize(size);
      mockAccountScreen(api);
      const held = mockWheel(api, 'open');
      await page.goto('/tai-khoan');
      await expect(page.getByText('Nguyễn Văn An').filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
      await releaseAndCheck(page, held, rowOf(page), /Vòng quay quà tặng/, `web-tai-khoan-${width}`, width === 1280 ? 'end' : 'end-footer');
      await expect(rowOf(page)).toHaveAttribute('href', '/quay-qua?src=tai-khoan');
    });

    test(`Đặt hàng thành công ${width}px: sự kiện đóng, còn quà`, async ({ page, api }) => {
      await page.setViewportSize(size);
      const held = await placeOrder(page, api, 'web', 'gift');
      await releaseAndCheck(page, held, rowOf(page), /Quà của tôi.*1 quà còn hạn/, `web-dat-hang-xong-${width}`, 'end-footer');
      await expect(rowOf(page)).toHaveAttribute('href', '/quay-qua?src=dat-hang-xong');
    });
  }

  // Màn cao: chân trang dễ lọt vào màn đầu, dòng vẫn phải hiện mà khách không cần cuộn.
  for (const size of [{ width: 375, height: 932 }, { width: 1440, height: 1200 }]) {
    test(`Màn cao ${size.width}×${size.height}, vừa mở: dòng hiện ở cả hai màn, không đẩy gì`, async ({ page, api }) => {
      await page.setViewportSize(size);
      const held = await placeOrder(page, api, 'web', 'gift');
      await releaseAndCheck(page, held, rowOf(page), /Quà của tôi/, `web-dat-hang-xong-${size.width}-cao`, 'top');
      mockAccountScreen(api);
      const again = mockWheel(api, 'open');
      await page.goto('/tai-khoan');
      await expect(page.getByText('Nguyễn Văn An').filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
      await releaseAndCheck(page, again, rowOf(page), /Vòng quay quà tặng/, `web-tai-khoan-${size.width}-cao`, 'top');
    });
  }

  for (const kind of ['error', 'none'] as const) {
    test(`${kind === 'error' ? 'API lỗi' : 'Không sự kiện, không quà'}: không có dòng, không khung trống`, async ({ page, api }) => {
      await page.setViewportSize({ width: 375, height: 760 });
      mockAccountScreen(api);
      const held = mockWheel(api, kind);
      await page.goto('/tai-khoan');
      await expect(page.getByText('Nguyễn Văn An').filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
      await releaseAndCheck(page, held, rowOf(page), null, `web-tai-khoan-375-${kind}`, 'top');
    });
  }
});
