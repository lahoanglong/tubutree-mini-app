import type { Page } from '@playwright/test';
import { test, expect } from './support/mock-api';
import { mockWorld, openState } from './support/checkout-states';
import { ORDER_CODE_COD } from './support/checkout-mocks';
import { SCENARIOS, type Scenario } from './support/w112-1212-states';

/**
 * W112: bảo vệ luồng mua mùa 12.12 trên Mini App /checkout (COD): mã TUBU1212 và XANH1212 (kể cả chạm trần), freeship và phí giao. Cùng kịch bản và số
 * liệu với web (w112-1212.web.spec.ts, support/w112-1212-states.ts). Toàn bộ API được mock, không cần API/DB; spec kiểm thêm không có request nào ra ngoài localhost.
 */
const money = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

test.describe('Mini App 12.12: thanh toán COD', () => {
  for (const sc of SCENARIOS) {
    test(`${sc.state.name}: tổng ${money(sc.total)}, phí giao ${sc.shippingFee === 0 ? 'miễn phí' : money(sc.shippingFee)}, đặt COD thành công`, async ({ page, api }) => {
      const external: string[] = [];
      page.on('request', (r) => {
        const u = new URL(r.url());
        if (!['localhost', '127.0.0.1'].includes(u.hostname) && !['data:', 'blob:'].includes(u.protocol)) external.push(r.url());
      });

      await mockWorld(api, page, 'miniapp', sc.state, Promise.resolve());
      await openState(page, 'miniapp', 375);
      const place = page.getByRole('button', { name: new RegExp(`Đặt hàng · ${money(sc.total).replace(/\./g, '\\.')}`) });
      await expect(place).toBeEnabled({ timeout: 15_000 });

      await expectSummary(page, sc);

      const placed = api.waitForCall('POST', '/checkout/place-order');
      await place.click();
      const call = await placed;
      expect(call.body).toMatchObject({ paymentMethod: 'COD', addressId: 'addr-default-1' });
      expect(api.callsTo('POST', '/checkout/place-order')).toHaveLength(1);
      await expect(page.getByText(ORDER_CODE_COD)).toBeVisible({ timeout: 15_000 });
      expect(external, 'không gọi dịch vụ ngoài').toEqual([]);
    });
  }
});

async function expectSummary(page: Page, sc: Scenario): Promise<void> {
  const body = page.locator('body');
  await expect(body).toContainText(money(sc.total));
  if (sc.coupon) await expect(body).toContainText(sc.coupon);
  if (sc.discount > 0) await expect(body).toContainText(money(sc.discount));
  if (sc.shippingFee === 0) await expect(body).toContainText(/Miễn phí/i);
  else await expect(body).toContainText(money(sc.shippingFee));
}
