import { expect, test } from './support/mock-api';
import { mockDonDai } from './support/don-dai';
import { MA_DAI, tranKhung } from './support/du-lieu-dai';

/** Cổng tràn khung của Mini App, cùng dữ liệu với chu-dai-khong-tran.web.spec.ts: 320px là máy nhỏ nhất của Zalo. */
for (const width of [390, 320]) {
  test(`chi tiết đơn ở ${width}px: mã dài không đẩy số tiền ra khỏi khung`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 844 });
    const code = await mockDonDai(api, page, 'miniapp');
    await page.goto(`/order/${code}`);
    await expect(page.getByText(MA_DAI).locator('visible=true').first()).toBeVisible({ timeout: 20_000 });
    expect(await tranKhung(page)).toEqual([]);
  });
}
