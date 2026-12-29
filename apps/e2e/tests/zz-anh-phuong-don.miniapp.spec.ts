// Tạm trên nhánh chore, không gộp: chụp ô địa chỉ và thẻ đơn trên Mini App, cùng kịch bản cho mã trước và mã sau.
import { expect, test } from './support/mock-api';
import { mockBuyFlowSession } from './support/buy-flow-mocks';
import { mockAddressBook } from './support/touch-p4-mocks';
import { mockDon } from './support/zz-don-mau';

test.use({ viewport: { width: 360, height: 780 } });

test('don-hang', async ({ page, api }) => {
  mockBuyFlowSession(api);
  api.get('/me/subscriptions', []);
  api.get('/me/addresses', []);
  api.allowUnmocked('GET /coupons/available', 'GET /me/vouchers');
  mockDon(api);
  await page.goto('/orders');
  await expect(page.getByTestId('order-card')).toHaveCount(3, { timeout: 30_000 });
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '../anh/mini-don-hang-360.png' });
});

test('dia-chi', async ({ page, api }) => {
  mockAddressBook(api);
  await page.goto('/addresses');
  await expect(page.getByText('Mặc định', { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Sửa' }).first().click();
  await page.getByRole('button', { name: /^Tỉnh\/Thành phố:/ }).click();
  await page.getByRole('listbox', { name: 'Tỉnh/Thành phố' }).getByRole('option', { name: /Hồ Chí Minh/ }).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await page.waitForTimeout(600);
  await page.screenshot({ path: '../anh/mini-dia-chi-360.png' });
});
