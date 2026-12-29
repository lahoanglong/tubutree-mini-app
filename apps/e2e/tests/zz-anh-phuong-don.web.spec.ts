// Tạm trên nhánh chore, không gộp: chụp ô địa chỉ và thẻ đơn trên web, cùng kịch bản cho mã trước và mã sau.
import { expect, test } from './support/mock-api';
import { seedSession } from './support/a11y-buyer';
import { mockWebAddressBook, webSignIn } from './support/touch-p4-web-mocks';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, tourUser } from './support/tour-world';
import { mockDon } from './support/zz-don-mau';

for (const size of [{ width: 360, height: 780 }, { width: 1280, height: 900 }]) {
  test.describe(`${size.width}`, () => {
    test.beforeEach(({ page }) => page.setViewportSize(size));

    for (const [name, path] of [['ca-nhan', '/tai-khoan'], ['don-hang', '/tai-khoan/don-hang']] as const) {
      test(name, async ({ page, api }) => {
        await seedSession(page);
        mockTourWorld(api, tourUser('CUSTOMER'));
        api.get('/auth/me', { ...tourUser('CUSTOMER'), ownsBrand: false });
        SETUPS['/profile']?.(api);
        mockDon(api);
        await page.goto(path);
        await expect(page.locator('main').first()).toBeVisible({ timeout: 60_000 });
        if (name === 'don-hang' || size.width >= 768) await expect(page.getByTestId('order-card').first()).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(1500);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `../anh/web-${name}-${size.width}.png`, fullPage: true });
      });
    }

    test('dia-chi', async ({ page, api }) => {
      await webSignIn(page, api);
      mockWebAddressBook(api);
      await page.goto('/tai-khoan/dia-chi');
      await page.getByRole('button', { name: 'Sửa' }).first().click();
      await expect(page.getByRole('heading', { name: 'Sửa địa chỉ' })).toBeVisible({ timeout: 30_000 });
      await page.getByLabel('Tỉnh/Thành phố').click();
      await page.getByRole('dialog', { name: 'Tỉnh/Thành phố' }).getByRole('option', { name: 'Thành phố Hồ Chí Minh' }).click();
      await page.waitForTimeout(600);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.getByRole('button', { name: /^Lưu/ }).first().hover();
      await page.screenshot({ path: `../anh/web-dia-chi-${size.width}.png` });
    });
  });
}
