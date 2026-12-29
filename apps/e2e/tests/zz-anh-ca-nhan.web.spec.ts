// Tạm trên nhánh chore, không gộp: chụp Cá nhân 1280 sau khi sửa.
import { expect, test } from './support/mock-api';
import { seedSession } from './support/a11y-buyer';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, tourUser } from './support/tour-world';

test('ca nhan 1280', async ({ page, api }) => {
  await seedSession(page);
  mockTourWorld(api, tourUser('CUSTOMER'));
  api.get('/auth/me', { ...tourUser('CUSTOMER'), ownsBrand: false });
  await page.setViewportSize({ width: 1280, height: 900 });
  SETUPS['/profile']?.(api);
  await page.goto('/tai-khoan');
  await expect(page.getByTestId('order-card').first()).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: '../anh/ca-nhan-1280.png', fullPage: true });
});
