import { mkdirSync } from 'node:fs';
import { test, expect, makeUser, mockSession, publicConfig } from './support/mock-api';
import { mockFooterCart } from './support/cart-footer-mocks';

/** Nút "Gửi giỏ này" ở giỏ Mini App, 360 px. Ngoài Zalo không mở được bảng chia sẻ nên ca này đi nhánh chép link. */
const CODE = 'GKW7M2QXRD';
const SHOTS_DIR = process.env.CART_SHARE_SHOTS_DIR;

test.use({ viewport: { width: 360, height: 740 } });

test('gửi link web của giỏ; nút không đè tiêu đề và vùng viên thuốc Zalo; cờ tắt thì không có nút', async ({ page, api }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (t: string) => ((window as unknown as { __copied: string }).__copied = t, Promise.resolve()) },
    });
  });
  mockSession(api, makeUser({ id: 'user-cart-share', fullName: 'Khách Giỏ' }));
  const cart = mockFooterCart(api, { lines: 2 });
  api.get('/config/public', publicConfig({ cartShareEnabled: true }));
  api.post('/cart-shares', { code: CODE, expiresAt: new Date().toISOString() });

  await page.goto('/cart');
  const button = page.getByRole('button', { name: 'Gửi giỏ này' });
  await expect(button).toBeVisible({ timeout: 15_000 });
  const box = (await button.boundingBox())!;
  const title = (await page.getByRole('heading', { level: 1, name: 'Giỏ hàng' }).boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x + box.width, 'chừa 96px cho viên thuốc Zalo').toBeLessThanOrEqual(360 - 96);
  expect(box.x).toBeGreaterThanOrEqual(title.x + title.width);
  expect(title.height, 'tiêu đề một dòng').toBeLessThan(40);
  if (SHOTS_DIR) {
    mkdirSync(SHOTS_DIR, { recursive: true });
    await page.screenshot({ path: `${SHOTS_DIR}/mini-360-gio-hang.png` });
  }

  await button.click();
  await expect(page.getByText('Đã chép link. Bạn dán vào Zalo nhé.')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __copied: string }).__copied)).toBe(`https://tubutree.com/gio/${CODE}`);
  expect(api.callsTo('POST', '/cart-shares')[0]!.body).toEqual({ items: cart.items.map((l) => ({ variationId: l.variationId, quantity: l.quantity })) });

  api.get('/config/public', publicConfig());
  await page.reload();
  await expect(page.getByTestId('sticky-bar')).toBeVisible({ timeout: 15_000 });
  await expect(button).toHaveCount(0);
});
