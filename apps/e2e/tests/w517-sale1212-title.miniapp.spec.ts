import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { test, expect, publicConfig } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';

/**
 * W517: khối 12.12 ở Trang chủ Mini App giữ tới 05/02/2027 (khoá `campaign.sale1212_home_ends_at`): tiêu đề đổi theo mốc hết 12/12 giờ VN,
 * thẻ mã chỉ ghi phần tự sinh (mức giảm, đơn tối thiểu, hạn), không có tên. Giả đồng hồ trình duyệt hai mốc. Có W517_SHOTS_DIR thì chụp 375px.
 */
const ENDS = '2027-02-05T16:59:59.000Z';
const COUPON = { code: 'TUBU1212', type: 'AMOUNT', value: 50_000, maxDiscount: null, minOrder: 499_000, endAt: ENDS };

for (const [name, now, title] of [
  ['truoc-12-12', '2026-12-12T16:00:00.000Z', '12.12 Siêu ưu đãi'],
  ['sau-12-12', '2026-12-13T02:00:00.000Z', 'Ưu đãi 12.12 kéo dài đến hết ngày 05/02'],
] as const) {
  test(`Mini 375px ${name}: tiêu đề "${title}", thẻ mã tự ghi hạn 05/02, không có tên`, async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name !== 'Zalo Mini App', 'chỉ Mini App');
    await page.clock.setFixedTime(now);
    await page.setViewportSize({ width: 375, height: 812 });
    mockDiscovery(api, { returning: true });
    api.get('/config/public', publicConfig({ sale1212Enabled: true } as never));
    api.get('/campaigns/sale-1212', { enabled: true, endsAt: ENDS, coupon: COUPON });
    await page.goto('/');
    const block = page.getByTestId('sale1212');
    await expect(block).toBeVisible({ timeout: 20_000 });
    await expect(block.getByRole('heading', { level: 2 })).toHaveText(title);
    await expect(page.getByTestId('sale1212-coupon')).toContainText('TUBU1212');
    await expect(page.getByTestId('sale1212-coupon')).toContainText('Cho đơn từ 499.000đ');
    await expect(page.getByTestId('sale1212-coupon')).toContainText('05/02/2027');
    await expect(page.getByTestId('sale1212-coupon')).not.toContainText('Mừng 12.12');
    const dir = process.env.W517_SHOTS_DIR;
    if (dir) {
      mkdirSync(dir, { recursive: true });
      await block.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(dir, `mini-375-${name}.png`) });
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(overflow, 'không tràn ngang').toBe(false);
  });
}
