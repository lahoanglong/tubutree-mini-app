import type { Page, TestInfo } from '@playwright/test';
import { test, expect, makeOrder, reply, type MockApi } from './support/mock-api';
import { CHECKOUT_QUOTE, mockCheckout, ORDER_CODE_COD } from './support/checkout-mocks';

/**
 * Mini App: mọi đơn có tiền là COD xác nhận trong Checkout SDK của Zalo (SDK giả ở support/zalo-sdk-fake.ts).
 * Máy chủ tạo đơn PENDING_PAYMENT, màn /zalo-payment/:code xin phiên ký, mở SDK rồi hỏi máy chủ kết quả.
 */

const SESSION = {
  amount: 149000,
  desc: 'Đơn TUBU-COD-12345',
  item: [{ id: 'var-1', name: 'Nước Rửa Chén', quantity: 2, amount: 149000 }],
  extradata: '{"orderCode":"TUBU-COD-12345"}',
  method: '{"id":"COD","isCustom":false}',
  mac: 'mac-ky-boi-may-chu-0f3a',
};

const WAITING_ORDER = makeOrder({ code: ORDER_CODE_COD, status: 'PENDING_PAYMENT', paymentMethod: 'COD', paymentStatus: 'UNPAID' });
const PLACE = /Đặt hàng · 149\.000đ/;
const CONFIRM = 'Xác nhận đặt hàng';

function mockZalo(api: MockApi): void {
  mockCheckout(api);
  api.post('/payments/zalo-checkout/session', SESSION);
  api.get('/orders/:code', WAITING_ORDER);
}

async function placeFromCheckout(page: Page): Promise<void> {
  await page.goto('/checkout');
  const place = page.getByRole('button', { name: PLACE });
  await expect(place).toBeEnabled({ timeout: 15_000 });
  await place.click();
}

const fake = (page: Page) => page.evaluate(() => window.__zaloFake);
const phase = (page: Page, name: string) => page.getByTestId(`zalo-pay-${name}`);

test.describe('Mini App: xác nhận đơn COD bằng Checkout SDK của Zalo', () => {
  test.beforeEach(({ api }) => mockZalo(api));

  test('Đặt hàng rồi xác nhận trong Zalo: gửi COD, createOrder nhận nguyên tham số máy chủ ký, hiện đặt hàng thành công', async ({ page, api }) => {
    const placed = api.waitForCall('POST', '/checkout/place-order');
    await placeFromCheckout(page);
    expect((await placed).body).toMatchObject({ paymentMethod: 'COD' });

    await expect(page).toHaveURL(new RegExp(`/zalo-payment/${ORDER_CODE_COD}`));
    await expect(page.getByText('Cảm ơn bạn đã chọn Tubu')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(ORDER_CODE_COD)).toBeVisible();

    const state = await fake(page);
    expect(state.created).toEqual([SESSION]);
    expect(state.checked).toEqual([{ data: { orderId: 'zalo-order-1' } }]);
    expect(api.callsTo('POST', '/payments/zalo-checkout/session')[0]!.body).toEqual({ orderCode: ORDER_CODE_COD });
    expect(api.callsTo('POST', '/payments/zalo-checkout/bind')[0]!.body).toEqual({ orderCode: ORDER_CODE_COD, gatewayOrderId: 'zalo-order-1' });
    expect(api.callsTo('POST', '/payments/zalo-checkout/sync')[0]!.body).toEqual({ orderCode: ORDER_CODE_COD, gatewayOrderId: 'zalo-order-1' });
    expect(api.callsTo('POST', '/checkout/place-order')).toHaveLength(1);
  });

  test('Zalo còn đang ghi nhận: hiện chờ, bấm Kiểm tra lại thì thành công, không mở SDK lần hai', async ({ page, api }) => {
    let settled = false;
    api.post('/payments/zalo-checkout/sync', () => ({ status: settled ? 'CONFIRMED' : 'PENDING' }));
    await placeFromCheckout(page);
    await expect(phase(page, 'pending')).toBeVisible({ timeout: 20_000 });

    settled = true;
    await page.getByRole('button', { name: 'Kiểm tra lại' }).click();
    await expect(page.getByText('Cảm ơn bạn đã chọn Tubu')).toBeVisible({ timeout: 10_000 });
    expect((await fake(page)).created).toHaveLength(1);
    expect(api.callsTo('POST', '/payments/zalo-checkout/session')).toHaveLength(1);
  });

  test('Zalo báo chưa ghi nhận được: nói rõ đơn vẫn giữ, xác nhận lại thì thành công', async ({ page, api }) => {
    let ok = false;
    api.post('/payments/zalo-checkout/sync', () => (ok ? { status: 'CONFIRMED' } : { status: 'FAILED', message: 'Giao dịch chưa thành công.' }));
    await placeFromCheckout(page);
    await expect(phase(page, 'failed')).toContainText('Đơn vẫn được giữ', { timeout: 15_000 });
    await expect(page.getByTestId('zalo-pay-message')).toHaveText('Giao dịch chưa thành công.');

    ok = true;
    await page.getByRole('button', { name: CONFIRM }).click();
    await expect(page.getByText('Cảm ơn bạn đã chọn Tubu')).toBeVisible({ timeout: 10_000 });
    expect((await fake(page)).created).toHaveLength(2);
    expect(api.callsTo('POST', '/checkout/place-order')).toHaveLength(1);
  });

  test('Khách thoát Zalo khi chưa xác nhận: đơn giữ lại, mở lại từ chi tiết đơn rồi xác nhận', async ({ page, api }) => {
    let ok = false;
    api.post('/payments/zalo-checkout/sync', () => ({ status: ok ? 'CONFIRMED' : 'PENDING' }));
    await page.addInitScript(() => {
      window.__zaloFake.resultCode = -2;
    });
    await placeFromCheckout(page);
    await expect(phase(page, 'exited')).toContainText('Bạn chưa xác nhận đơn', { timeout: 20_000 });

    await page.getByRole('button', { name: 'Xem đơn hàng' }).click();
    await expect(page).toHaveURL(new RegExp(`/order/${ORDER_CODE_COD}`));
    ok = true;
    await page.evaluate(() => {
      window.__zaloFake.resultCode = 1;
    });
    await page.getByRole('button', { name: CONFIRM }).click();
    await expect(phase(page, 'done')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Xem đơn hàng' })).toBeVisible();
    expect((await fake(page)).created).toHaveLength(2);
  });

  test('SDK không bao giờ trả lời: hết 60 giây thì báo lỗi và cho mở lại, không xoay mãi', async ({ page, api }) => {
    await page.clock.install();
    await page.addInitScript(() => {
      window.__zaloFake.create = 'hang';
    });
    await placeFromCheckout(page);
    await expect(phase(page, 'opening')).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => (await fake(page)).created.length).toBe(1);

    // Đồng hồ nhảy 60 giây làm hàng đợi sự kiện đo tới hạn gửi.
    api.post('/events', { accepted: 1 });
    await page.clock.fastForward(61_000);
    await expect(phase(page, 'error')).toContainText('Zalo chưa mở được màn xác nhận, bạn thử lại nhé.');
    await expect(phase(page, 'opening')).toHaveCount(0);
    await expect(page.getByRole('button', { name: CONFIRM })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Xem đơn hàng' })).toBeEnabled();
    expect(api.callsTo('POST', '/payments/zalo-checkout/sync')).toHaveLength(0);
  });

  test('Máy chủ chưa mở Checkout SDK: báo chưa đặt được, khoá nút đặt, không gửi đơn', async ({ page, api }) => {
    api.get('/payments/zalo-checkout/config', { enabled: false });
    await page.goto('/checkout');
    await expect(page.getByText('Chưa đặt hàng được trong Mini App, bạn thử lại sau nhé')).toBeVisible({ timeout: 15_000 });
    const place = page.getByRole('button', { name: PLACE });
    await expect(place).toBeDisabled();
    await place.click({ force: true });
    await page.waitForTimeout(500);
    expect(api.callsTo('POST', '/checkout/place-order')).toHaveLength(0);
  });

  test('Đơn 0đ: thành công ngay, không mở SDK, không xin phiên ký', async ({ page, api }) => {
    api.post('/checkout/quote', { ...CHECKOUT_QUOTE, pointsDiscount: 149000, shippingFee: 0, total: 0 });
    api.post('/checkout/place-order', makeOrder({ code: ORDER_CODE_COD, status: 'CONFIRMED', total: 0, paymentMethod: 'COD', fulfiller: 'TUBU' }));
    await page.goto('/checkout');
    await page.getByRole('button', { name: /Đặt hàng · 0đ/ }).click({ timeout: 15_000 });
    await expect(page.getByText('Cảm ơn bạn đã chọn Tubu')).toBeVisible({ timeout: 10_000 });
    await expect(page).not.toHaveURL(/zalo-payment/);
    expect((await fake(page)).created).toHaveLength(0);
    expect(api.callsTo('POST', '/payments/zalo-checkout/session')).toHaveLength(0);
  });
});

/** Màn kết quả ở 375px: không tràn ngang, mọi nút bấm được cao và rộng từ 44px; chụp lại để xem mắt. */
async function auditScreen(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name}: tràn ngang`).toBeLessThanOrEqual(375);
  const targets = await page.locator('button:visible, [role="button"]:visible, a[href]:visible').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { label: el.getAttribute('aria-label') || el.textContent?.trim() || el.tagName, width: r.width, height: r.height, left: r.left, right: r.right };
    }),
  );
  expect(targets.length, `${name}: phải có đường đi tiếp`).toBeGreaterThan(0);
  expect(
    targets.filter((t) => t.width < 43.5 || t.height < 43.5 || t.left < 0 || t.right > 375.5),
    `${name}: vùng chạm dưới 44px hoặc lọt ra ngoài màn`,
  ).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath(`zalo-cod-375-${name}.png`) });
}

const SCREENS: Array<{ name: string; sync?: object; resultCode?: number; sessionDown?: boolean; screen: string }> = [
  { name: 'done', sync: { status: 'CONFIRMED' }, screen: 'done' },
  { name: 'pending', sync: { status: 'PENDING' }, screen: 'pending' },
  { name: 'failed', sync: { status: 'FAILED', message: 'Giao dịch chưa thành công, bạn xác nhận lại giúp Tubu nhé.' }, screen: 'failed' },
  { name: 'exited', sync: { status: 'PENDING' }, resultCode: -2, screen: 'exited' },
  { name: 'error', sessionDown: true, screen: 'error' },
];

test.describe('Mini App 375px: các màn kết quả xác nhận đơn', () => {
  test.use({ viewport: { width: 375, height: 667 } });
  test.beforeEach(({ api }) => mockZalo(api));

  for (const s of SCREENS) {
    test(`Màn ${s.name}: không tràn ngang, nút từ 44px`, async ({ page, api }, testInfo) => {
      if (s.sync) api.post('/payments/zalo-checkout/sync', s.sync);
      if (s.sessionDown) api.post('/payments/zalo-checkout/session', reply(400, { statusCode: 400, message: 'Chưa mở được phiên xác nhận, bạn thử lại nhé.' }));
      if (s.resultCode !== undefined) {
        await page.addInitScript((code) => {
          window.__zaloFake.resultCode = code;
        }, s.resultCode);
      }
      await page.goto(`/zalo-payment/${ORDER_CODE_COD}`);
      await expect(phase(page, s.screen)).toBeVisible({ timeout: 20_000 });
      await auditScreen(page, testInfo, s.name);
    });
  }

  test('Màn đặt hàng thành công sau xác nhận: không tràn ngang, nút từ 44px', async ({ page }, testInfo) => {
    await placeFromCheckout(page);
    await expect(page.getByText('Cảm ơn bạn đã chọn Tubu')).toBeVisible({ timeout: 15_000 });
    // Màn thành công nằm ở trang xác nhận đơn vừa chuyển tới: đợi trượt trang xong rồi mới đo.
    await expect.poll(async () => (await page.getByTestId('order-success').boundingBox())?.x).toBe(0);
    await auditScreen(page, testInfo, 'success');
  });
});
