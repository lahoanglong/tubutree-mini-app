import { test, expect, reply } from './support/mock-api';
import { mockBuyFlowSession, mockOrdersTab } from './support/buy-flow-mocks';
import { mockCheckout } from './support/checkout-mocks';
import { mockDiscovery } from './support/discovery-mocks';

/** Mini App không tạo gói định kỳ mới: tab Định kỳ ở Đơn hàng chỉ còn cho khách đã có gói. API mock toàn bộ. */
test.describe('Mini App: tab Định kỳ theo gói của khách', () => {
  test('khách có gói: tab Định kỳ mở thẳng bằng /orders?tab=subscriptions và hiện gói', async ({ page, api }) => {
    mockBuyFlowSession(api);
    mockOrdersTab(api);
    await page.goto('/orders?tab=subscriptions');

    const tabs = page.getByRole('tablist');
    await expect(tabs.getByRole('tab', { name: 'Định kỳ' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
    await expect(page.getByText('Nước Xả Vải Tubu')).toBeVisible();
  });

  test('khách chưa có gói: không có tab Định kỳ, ?tab=subscriptions mở tab Tất cả', async ({ page, api }) => {
    mockBuyFlowSession(api);
    mockOrdersTab(api);
    api.get('/me/subscriptions', []);
    await page.goto('/orders?tab=subscriptions');

    const tabs = page.getByRole('tablist');
    await expect(tabs.getByRole('tab', { name: 'Tất cả' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
    await expect(tabs.getByRole('tab', { name: 'Định kỳ' })).toHaveCount(0);
  });

  test('khách chưa đăng nhập mở link cũ /subscriptions: về Trang chủ, không trắng trang', async ({ page, api }) => {
    mockDiscovery(api);
    for (const path of ['/auth/guest', '/auth/zalo-mini-app', '/auth/refresh']) api.post(path, () => reply(401, { statusCode: 401, message: 'Unauthorized' }));
    api.get('/me', () => reply(401, { statusCode: 401, message: 'Unauthorized' }));
    await page.goto('/subscriptions');
    await expect(page.getByTestId('shortcut-grid')).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/:\d+\/$/);
  });
});

test.describe('Mini App 375px: không màn mua hàng nào mời đặt định kỳ', () => {
  const INVITE = /định kỳ|xoay vòng/i;
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 375, height: 812 }));

  test('Trang chủ và hộp "Thêm lối tắt"', async ({ page, api }) => {
    mockDiscovery(api);
    await page.goto('/');
    const grid = page.getByTestId('shortcut-grid');
    await expect(grid.locator('[data-pillar="rewards"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(INVITE)).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('trang-chu-375.png') });
    await grid.getByRole('button', { name: 'Thêm lối tắt', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Thêm lối tắt' });
    await expect(dialog.getByRole('button', { name: /Mã giảm giá/ })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(INVITE)).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('trang-chu-them-375.png'), animations: 'disabled' });
  });

  test('Giỏ hàng và màn Đặt hàng thành công, kể cả khi máy chủ có gợi ý giao định kỳ', async ({ page, api }) => {
    mockCheckout(api);
    api.get('/me/subscriptions/suggestions', {
      enabled: true,
      items: [{ variationId: 'var-giat', productName: 'Nước giặt Tubu', variationName: null, slug: 'nuoc-giat', thumbnail: null, unitPrice: 189_000, intervalWeeks: 6, lastDeliveredAt: '2026-11-01T00:00:00.000Z' }],
    });
    await page.goto('/cart');
    await expect(page.getByRole('button', { name: /^Thanh toán/ })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(INVITE)).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('gio-hang-375.png') });

    await page.goto('/checkout');
    const placeBtn = page.getByRole('button', { name: /Đặt hàng · 149\.000đ/ });
    await expect(placeBtn).toBeEnabled({ timeout: 15_000 });
    await placeBtn.click();
    await expect(page.getByRole('heading', { name: 'Cảm ơn bạn đã chọn Tubu' })).toBeVisible({ timeout: 10_000 });
    await expect.poll(async () => (await page.getByTestId('order-success').boundingBox())?.x).toBe(0);
    await expect(page.getByText(INVITE)).toHaveCount(0);
    expect(api.callsTo('GET', '/me/subscriptions/suggestions')).toHaveLength(0);
    await page.screenshot({ path: test.info().outputPath('dat-xong-375.png') });
  });
});
