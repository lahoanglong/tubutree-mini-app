import { expect, publicConfig, reply, test } from './support/mock-api';
import { chup, MAN, moMan } from './support/anh-tau-u';
import { setServerGuestCheckout } from './support/guest-checkout-flag';

for (const width of [390, 1280]) {
  const khung = { width, height: width === 390 ? 844 : 900 };
  for (const m of MAN) {
    test(`ảnh ${m.ten} ${width}`, async ({ page, api }) => {
      await page.setViewportSize(khung);
      await moMan(page, api, 'web');
      await page.goto(m.web, { waitUntil: 'domcontentloaded' });
      await chup(page, `web-${m.ten}@${width}`);
    });
  }
  test(`ảnh tra đơn ${width}`, async ({ page, api, request }) => {
    await setServerGuestCheckout(request, true);
    await page.setViewportSize(khung);
    api.get('/config/public', { ...publicConfig(), webGuestCartEnabled: true, webGuestCheckoutEnabled: true });
    api.post('/auth/refresh', reply(401, { statusCode: 401, message: 'Unauthorized' }));
    api.post('/checkout/guest/lookup', reply(404, { statusCode: 404, message: 'Không tìm thấy đơn.' }));
    await page.goto('/don?ma=TUBU2026112212345');
    await page.getByTestId('guest-lookup-phone').fill('0987654321');
    await page.getByTestId('guest-lookup-submit').click();
    await expect(page.getByTestId('guest-lookup-error')).toBeVisible({ timeout: 15_000 });
    await chup(page, `web-tra-don@${width}`);
  });
}
