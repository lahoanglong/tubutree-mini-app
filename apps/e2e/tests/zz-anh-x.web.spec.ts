// Tạm trên nhánh chore, không gộp: chụp Cá nhân, Đơn hàng và màn khách đại lý trên mã chuyến x.
import { expect, makeOrder, publicConfig, test, type MockApi } from './support/mock-api';
import { seedSession } from './support/a11y-buyer';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, swatch, tourUser } from './support/tour-world';

type Dong = [name: string, variation: string, quantity: number, price: number];

const donMau = (code: string, status: 'SHIPPING' | 'DELIVERED' | 'CONFIRMED', dong: Dong[]) => {
  const items = dong.map(([productName, variationName, quantity, unitPrice], i) => ({
    id: `${code}-${i}`, variationId: `${code}-v${i}`, productName, productSlug: null, variationName, unitPrice, quantity, total: unitPrice * quantity,
    backorderedQty: 0, thumbnail: swatch('Tubu', 120 + i * 40), stock: 10, available: true, currentPrice: unitPrice,
  }));
  const total = items.reduce((s, it) => s + it.total, 0);
  return { ...makeOrder({ code, status }), items, subtotal: total, shippingFee: 0, total } as never;
};

const DON: never[] = [
  donMau('TUBU2026122900011', 'SHIPPING', [
    ['Bọt rửa bình sữa cho bé Pineboo 500ml', '', 2, 148000],
    ['Dầu Xả Thảo Dược VISANTE Chiết Xuất Sâm Dưỡng Tóc Mềm Mượt', 'SUÔN MƯỢT BỒNG BỀNH - 100ml', 1, 189000],
    ['Nước giặt cho bé Pineboo 2,1L', '', 1, 285000],
    ['Khăn tre lau bếp', '', 3, 45000],
  ]),
  donMau('TUBU2026122900012', 'DELIVERED', [
    ['Nước rửa chén bồ hòn', 'Chai 500ml', 1, 89000],
    ['Cà Phê Sữa Dừa Hòa Tan KAFEDUA Le Plateau Thơm Béo 16g x 10 Gói', '', 2, 99000],
  ]),
  donMau('TUBU2026122900013', 'CONFIRMED', [['Xịt tràm cho bé Pineboo 150ml', '', 1, 1185000]]),
];

function theGioi(api: MockApi): void {
  mockTourWorld(api, tourUser('CUSTOMER'));
  api.get('/auth/me', { ...tourUser('CUSTOMER'), ownsBrand: false });
}

for (const size of [{ width: 390, height: 844 }, { width: 1024, height: 800 }, { width: 1280, height: 900 }, { width: 1440, height: 900 }]) {
  test.describe(`${size.width}`, () => {
    test.beforeEach(({ page }) => page.setViewportSize(size));

    for (const [name, path] of [['ca-nhan', '/tai-khoan'], ['don-hang', '/tai-khoan/don-hang']] as const) {
      test(name, async ({ page, api }) => {
        await seedSession(page);
        theGioi(api);
        SETUPS['/profile']?.(api);
        api.get('/orders', { data: DON, meta: { page: 1, limit: 20, total: DON.length } } as never);
        await page.goto(path);
        await expect(page.locator('main').first()).toBeVisible({ timeout: 60_000 });
        if (name === 'don-hang' || size.width >= 768) await expect(page.getByTestId('order-card').first()).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(1500);
        await page.screenshot({ path: `../anh/${name}-${size.width}.png`, fullPage: true });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      });
    }

    test('dai-ly-khach', async ({ page, api }) => {
      theGioi(api);
      api.get('/config/public', publicConfig());
      await page.goto('/dai-ly');
      await expect(page.getByText('ảnh CCCD hai mặt của người đại diện')).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `../anh/dai-ly-khach-${size.width}.png`, fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    });
  });
}
