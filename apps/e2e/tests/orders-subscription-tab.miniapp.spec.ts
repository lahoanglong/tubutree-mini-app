import { test, expect } from './support/mock-api';
import { mockBuyFlowSession, mockOrdersTab } from './support/buy-flow-mocks';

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
});
