import { test } from './support/mock-api';
import { chup, MAN, moMan } from './support/anh-tau-u';

for (const m of MAN) {
  test(`ảnh ${m.ten}`, async ({ page, api }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await moMan(page, api, 'miniapp');
    await page.goto(m.miniapp, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    await chup(page, `miniapp-${m.ten}@390`);
    // Mini cuộn trong khung riêng nên ảnh cả trang chỉ là một màn: chụp thêm khổ cao để thấy phần dưới.
    await page.setViewportSize({ width: 390, height: 3200 });
    await chup(page, `miniapp-${m.ten}-cao@390`);
  });
}
