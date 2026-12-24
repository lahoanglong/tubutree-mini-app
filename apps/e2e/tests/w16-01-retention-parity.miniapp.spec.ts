import type { Page } from '@playwright/test';
import { test, expect, publicConfig } from './support/mock-api';
import { mockBuyFlowSession, mockOrdersTab } from './support/buy-flow-mocks';
import { mockCheckout } from './support/checkout-mocks';
import { eventsNamed, flushEvents } from './support/events';
import { expectNoHorizontalOverflow } from './support/game-mini-mocks';

/**
 * tubu-w16-01, Mini App: dòng mời bạn ở màn Đặt hàng thành công (cờ growth.referral_viral_enabled + earnsPoints của /me/green-card) và gợi ý
 * giao định kỳ theo nhịp mua: Mini App không tạo gói mới nên không hỏi gợi ý. API mock toàn bộ.
 */

const CARD = { referralCode: 'LAN2026', album: null, wasteItems: 0, firstOrderReward: { points: 100, minOrderAmount: 199_000 }, earnsPoints: true };
const SUGGESTION = {
  variationId: 'var-giat',
  productName: 'Nước giặt Tubu',
  variationName: 'Can 3,8L',
  slug: 'nuoc-giat',
  thumbnail: null,
  unitPrice: 189_000,
  intervalWeeks: 6,
  lastDeliveredAt: '2026-11-01T00:00:00.000Z',
};

async function placeOrder(page: Page) {
  await page.goto('/checkout');
  const placeBtn = page.getByRole('button', { name: /Đặt hàng · 149\.000đ/ });
  await expect(placeBtn).toBeEnabled({ timeout: 15_000 });
  await placeBtn.click();
  await expect(page.getByRole('heading', { name: 'Cảm ơn bạn đã chọn Tubu' })).toBeVisible({ timeout: 10_000 });
  // Màn thành công nằm ở trang xác nhận đơn vừa chuyển tới: đợi trượt trang xong rồi mới đo.
  await expect.poll(async () => (await page.getByTestId('order-success').boundingBox())?.x).toBe(0);
}

test.describe('w16-01 Mini: lời mời bạn sau khi đặt hàng', () => {
  for (const width of [320, 375]) {
    test(`${width}px: một dòng mời dưới các nút chính, cao >= 44px, không tràn ngang; chạm chia sẻ xong nút hết bận`, async ({ page, api }) => {
      await page.setViewportSize({ width, height: 800 });
      mockCheckout(api);
      api.get('/config/public', publicConfig({ referralViralEnabled: true }));
      api.get('/me/green-card', CARD);
      api.post('/events', { accepted: 1 });
      // Ca này đo dòng mời; tấm tự mở lần đầu có ca riêng bên dưới.
      await page.addInitScript((code) => window.localStorage.setItem('tubu.invite.sheet.v1', code), CARD.referralCode);
      await placeOrder(page);

      const nudge = page.getByTestId('order-invite-nudge');
      await expect(nudge).toBeVisible({ timeout: 10_000 });
      await expect(nudge).toHaveCount(1);
      await expect(nudge).toContainText('Bạn bè mua đơn đầu từ 199k, cả hai nhận +100 Điểm Xanh');
      await expect(nudge).toContainText('Chia sẻ qua Zalo');
      const track = (await page.getByRole('button', { name: 'Theo dõi đơn' }).boundingBox())!;
      const keepShopping = (await page.getByRole('button', { name: 'Tiếp tục mua sắm' }).boundingBox())!;
      const box = (await nudge.boundingBox())!;
      expect(box.y, 'dòng mời nằm dưới nút Theo dõi đơn').toBeGreaterThan(track.y + track.height - 1);
      expect(box.y, 'dòng mời nằm dưới nút Tiếp tục mua sắm').toBeGreaterThan(keepShopping.y + keepShopping.height - 1);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await expectNoHorizontalOverflow(page);

      await nudge.click();
      await flushEvents(page);
      await expect.poll(() => eventsNamed(api, 'green_card_shared').map((e) => e.props), { timeout: 5_000 }).toEqual([{ method: 'share', surface: 'order' }]);
      await expect(nudge).not.toHaveAttribute('aria-busy', 'true', { timeout: 5_000 });
      await expect(page.getByText(/Chưa chia sẻ (qua Zalo được|hay sao chép được)/)).toHaveCount(0);
    });
  }

  test('375px, lần đầu: tấm mời gọn tự mở (Điểm Xanh, lượt quay, luật chống tự mời, MỘT nút), chia sẻ từ tấm ghi surface order_sheet, không tràn ngang', async ({
    page,
    api,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    mockCheckout(api);
    api.get('/config/public', publicConfig({ referralViralEnabled: true }));
    api.get('/me/green-card', { ...CARD, wheelSpins: 2 });
    api.post('/events', { accepted: 1 });
    await placeOrder(page);

    const sheet = page.getByTestId('order-invite-sheet');
    await expect(sheet).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Mời bạn, cả hai cùng có quà')).toBeVisible();
    await expect(sheet).toContainText('Bạn bè mua đơn đầu từ 199k, cả hai nhận +100 Điểm Xanh');
    await expect(sheet).toContainText('Nhận thêm 2 lượt Vòng quay cho mỗi bạn mua');
    await expect(sheet).toContainText('Chỉ tính bạn mới, không tính tự mời');
    const share = page.getByRole('button', { name: 'Chia sẻ qua Zalo', exact: true });
    await expect(share).toHaveCount(1);
    expect((await share.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expectNoHorizontalOverflow(page);

    await share.click();
    await flushEvents(page);
    await expect.poll(() => eventsNamed(api, 'green_card_shared').map((e) => e.props), { timeout: 5_000 }).toEqual([{ method: 'share', surface: 'order_sheet' }]);
  });

  test('cờ tắt: không gọi /me/green-card, không có dòng mời', async ({ page, api }) => {
    mockCheckout(api);
    api.get('/config/public', publicConfig({ referralViralEnabled: false }));
    api.get('/me/green-card', CARD);
    await placeOrder(page);
    await expect(page.getByRole('button', { name: 'Theo dõi đơn' })).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.getByTestId('order-invite-nudge')).toHaveCount(0);
    expect(api.callsTo('GET', '/me/green-card')).toHaveLength(0);
  });
});

test.describe('w16-01 Mini: gợi ý giao định kỳ theo nhịp mua', () => {
  test('khách chưa có gói: không có tab Định kỳ, không hỏi gợi ý đặt định kỳ', async ({ page, api }) => {
    mockBuyFlowSession(api);
    mockOrdersTab(api);
    api.get('/me/subscriptions', []);
    api.get('/me/subscriptions/suggestions', { enabled: true, items: [SUGGESTION] });
    await page.goto('/orders?tab=subscriptions');

    await expect(page.getByRole('tab', { name: 'Tất cả' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
    await expect(page.getByRole('tab', { name: 'Định kỳ' })).toHaveCount(0);
    await expect(page.getByTestId('subscription-suggestion')).toHaveCount(0);
    expect(api.callsTo('GET', '/me/subscriptions/suggestions')).toHaveLength(0);
  });

  test('khách đang có gói: không hỏi gợi ý, không có dòng', async ({ page, api }) => {
    mockBuyFlowSession(api);
    mockOrdersTab(api);
    api.get('/me/subscriptions/suggestions', { enabled: true, items: [SUGGESTION] });
    await page.goto('/orders?tab=subscriptions');
    await expect(page.getByText('Nước Xả Vải Tubu')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('subscription-suggestion')).toHaveCount(0);
    expect(api.callsTo('GET', '/me/subscriptions/suggestions')).toHaveLength(0);
  });
});
