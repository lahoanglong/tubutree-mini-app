import { test, expect, publicConfig } from './support/mock-api';
import { mockBuyer, seedSession } from './support/a11y-buyer';
import { mockWorld, openState } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';
import { placedOrderFor } from './support/checkout-mocks';
import { mockWheel, wheelState } from './support/event-wheel-mocks';

const DIR = process.env.ANH_DIR ?? 'anh';
const WIDTHS = [390, 1440] as const;

test.beforeEach(async ({ page, api }, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'Khổ do spec tự đặt');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  api.allowUnmocked();
});

for (const width of WIDTHS) {
  test(`vòng quay đã điểm danh ${width}`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 900 });
    await seedSession(page);
    mockBuyer(api);
    mockWheel(api);
    const state = wheelState(0, 1);
    const checkin = { code: 'DAILY_CHECKIN', title: 'Điểm danh mỗi ngày', url: null, sub: '+1 lượt', kind: 'done', label: 'Đã nhận', waitMs: null };
    api.post('/event-wheel/events/christmas-2026/enter', {
      ...state,
      event: { ...state.event, endsAt: '2027-03-01T00:00:00Z' },
      me: { ...state.me, groups: [{ title: 'Nhiệm vụ', collapsed: false, items: [checkin] }] },
    });
    await page.goto('/quay-qua');
    await expect(page.getByText('Bạn đã làm hết nhiệm vụ.')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: /Điểm danh/ })).toHaveCount(0);
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${DIR}/vong-quay-${width}.png`, fullPage: true });
  });

  test(`đặt xong đơn chỉ có quà ${width}`, async ({ page, api }) => {
    await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve());
    api.get('/config/public', publicConfig({ shippingEta: { minDays: 1, maxDays: 3 } } as never));
    api.post('/events', { accepted: 1 });
    api.post('/checkout/place-order', ({ call }) => {
      const order = placedOrderFor((call.body ?? {}) as Record<string, unknown>);
      return {
        ...order,
        items: order.items.map((it) => ({ ...it, productName: 'Quà tặng sự kiện: Ly tre', unitPrice: 0, total: 0, isGift: true })),
      };
    });
    await openState(page, 'web', width === 390 ? 375 : 1280);
    await page.setViewportSize({ width, height: 900 });
    const place = page.getByRole('button', { name: /Đặt hàng · / }).last();
    await expect(place).toBeEnabled({ timeout: 30_000 });
    await place.click();
    await expect(page.getByRole('heading', { name: 'Cảm ơn bạn đã chọn Tubu' })).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(2500);
    await expect(page.getByRole('button', { name: /Đặt định kỳ/ })).toHaveCount(0);
    await page.screenshot({ path: `${DIR}/dat-xong-chi-co-qua-${width}.png`, fullPage: true });
  });
}
