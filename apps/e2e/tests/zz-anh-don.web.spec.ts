import { expect, test } from './support/mock-api';
import { seedSession } from './support/a11y-buyer';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, tourUser } from './support/tour-world';

for (const width of [1024, 1280, 1440]) {
  test(`ảnh danh sách đơn ${width}`, async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer');
    await seedSession(page);
    mockTourWorld(api, tourUser('CUSTOMER'));
    api.get('/auth/me', { ...tourUser('CUSTOMER'), ownsBrand: false });
    await page.setViewportSize({ width, height: 900 });
    SETUPS['/profile']?.(api);
    await page.goto('/tai-khoan');
    await expect(page.getByRole('group', { name: 'Lọc đơn hàng theo trạng thái' })).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    await testInfo.attach(`don-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });
}
