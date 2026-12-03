import { test, expect } from './support/mock-api';
import { mockWorld, openState } from './support/checkout-states';
import { ORDER_CODE_COD } from './support/checkout-mocks';
import { SCENARIOS, type Scenario } from './support/w112-1212-states';

/**
 * W112: bảo vệ luồng mua mùa 12.12 trên web /thanh-toan (khách đã đăng nhập, COD): mã TUBU1212 và XANH1212 (kể cả chạm trần), freeship và phí giao.
 * Toàn bộ lời gọi /api/** của trình duyệt đi qua mock (support/mock-api.ts); spec kiểm thêm rằng không có request nào tới máy chủ ngoài localhost.
 * Khách vãng lai: xem web-guest-checkout.web.spec.ts (cùng gate).
 */
const money = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

test.describe('Web 12.12: thanh toán đăng nhập, COD', () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'Khổ 375 do spec tự đặt, một project là đủ');
  });

  for (const sc of SCENARIOS) {
    test(`${sc.state.name}: tổng ${money(sc.total)}, phí giao ${sc.shippingFee === 0 ? 'miễn phí' : money(sc.shippingFee)}, đặt COD thành công`, async ({ page, api }) => {
      const external: string[] = [];
      page.on('request', (r) => {
        const u = new URL(r.url());
        if (!['localhost', '127.0.0.1'].includes(u.hostname) && !['data:', 'blob:'].includes(u.protocol)) external.push(r.url());
      });

      await mockWorld(api, page, 'web', sc.state, Promise.resolve());
      await openState(page, 'web', 375);
      const place = page.getByRole('button', { name: new RegExp(`Đặt hàng · ${money(sc.total).replace(/\./g, '\\.')}`) }).last();
      await expect(place).toBeEnabled({ timeout: 15_000 });

      await expectSummary(page, sc);

      const placed = api.waitForCall('POST', '/checkout/place-order');
      await place.click();
      const call = await placed;
      expect(call.body).toMatchObject({ paymentMethod: 'COD', addressId: 'addr-default-1' });
      expect(api.callsTo('POST', '/checkout/place-order')).toHaveLength(1);
      await expect(page.getByTestId('order-success-mobile').getByText(ORDER_CODE_COD)).toBeVisible({ timeout: 15_000 });
      expect(external, 'không gọi dịch vụ ngoài').toEqual([]);
    });
  }
});

async function expectSummary(page: import('@playwright/test').Page, sc: Scenario): Promise<void> {
  const body = page.locator('main');
  // Tổng cộng (số của máy chủ) hiện đúng.
  await expect(body).toContainText(money(sc.total));
  if (sc.coupon) await expect(body).toContainText(sc.coupon);
  if (sc.discount > 0) await expect(body).toContainText(money(sc.discount));
  if (sc.shippingFee === 0) await expect(body).toContainText(/Miễn phí/i);
  else await expect(body).toContainText(money(sc.shippingFee));
}
