import { expect, test } from './support/mock-api';
import { mockCheckout } from './support/checkout-mocks';
import { measure, probesFor } from './support/ds-parity';

/** Nháp, không gộp: báo giá về chậm 1,5 giây để khung chờ thay dòng tổng tạm đủ lâu cho cú đo của bài test cũ. */
test('tóm tắt thanh toán khi báo giá về chậm', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  mockCheckout(api);
  await page.route('**/checkout/quote', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.fallback();
  });
  const probes = probesFor(['checkout-summary-total-value']);
  await page.goto('/checkout');
  const total = page.locator('[data-ds="checkout-summary-total"]');
  await expect(total.first()).toBeVisible({ timeout: 20_000 });
  await expect(total).toHaveCount(0);
  const cu = await measure(page, probes);
  await expect(page.locator('[data-ds="checkout-summary-total"]:has-text("149.000")').first()).toBeVisible({ timeout: 20_000 });
  const moi = await measure(page, probes);
  console.log(`DO đo kiểu cũ=${JSON.stringify(cu)} chờ số thật=${JSON.stringify(moi).slice(0, 120)}`);
  expect(cu['checkout-summary-total-value']).toBeNull();
  expect(moi['checkout-summary-total-value']).not.toBeNull();
});
