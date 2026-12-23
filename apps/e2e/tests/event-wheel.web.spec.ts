import { test, expect } from './support/mock-api';
import { runAxeRules } from './support/axe';
import { mockBuyer, seedSession } from './support/a11y-buyer';
import { mockWorld } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';
import { CHECKOUT_QUOTE } from './support/checkout-mocks';
import { footerCart } from './support/cart-footer-mocks';
import { EVENT_GIFT, mixedShipments, mockEventGift, mockWheel, wheelState } from './support/event-wheel-mocks';
import { placeWithShortCodes } from './support/pre-submit';

/** Vòng quay quà trên web: trang quay, dòng quà 0đ ở giỏ và thanh toán. API mock toàn bộ. */
const WEB_PROJECTS = new Set(['Web Customer', 'Web Customer Mobile']);

test.describe('Vòng quay quà (web)', () => {
  test.beforeEach(async ({ page, api }, testInfo) => {
    test.skip(!WEB_PROJECTS.has(testInfo.project.name), 'Chỉ hai project web khách');
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    api.allowUnmocked();
  });

  test('/quay-qua: quay một lượt, hiện kết quả, không tràn ngang, tương phản đạt', async ({ page, api }) => {
    await seedSession(page);
    mockBuyer(api);
    mockWheel(api);
    await page.goto('/quay-qua');
    await expect(page.getByText('Vòng quay Giáng Sinh 2026')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Mở & Follow' }).first()).toBeVisible();
    await expect(page.getByText('Còn 7 ngày để nhận')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.waitForTimeout(600);
    expect(await runAxeRules(page, ['color-contrast'])).toEqual([]);

    // Ô vòng quay: tên đầy đủ làm aria-label, nhãn ngắn hiện trên ô.
    await expect(page.locator('[data-testid=wheel] [role=img]')).toHaveCount(4);
    await expect(page.locator('[data-testid=wheel] [role=img][aria-label="50 Điểm Xanh"]')).toHaveCount(1);
    await page.getByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' }).click();
    const dialog = page.getByRole('dialog', { name: '50 Điểm Xanh' });
    await expect(dialog).toContainText('Điểm Xanh đã cộng vào tài khoản của bạn.', { timeout: 15_000 });
    await expect(dialog.getByRole('button', { name: /^Quay tiếp/ })).toBeVisible();
  });

  test('/quay-qua khi vòng quay đã đóng, khách còn quà: hiện Túi quà, bấm nhận thì mở giỏ', async ({ page, api }, testInfo) => {
    await seedSession(page);
    mockBuyer(api);
    api.get('/event-wheel/active', { slug: null });
    api.get('/event-wheel/gifts', { gifts: wheelState(0, 0).me.gifts });
    api.post('/event-wheel/gifts/c1/cart', { ok: true });
    await page.goto('/quay-qua');
    await expect(page.getByRole('heading', { name: 'Túi quà của tôi' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Vòng quay đã đóng.')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    expect(await runAxeRules(page, ['color-contrast'])).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath('tui-qua-375.png') });
    const taken = api.waitForCall('POST', '/event-wheel/gifts/c1/cart');
    await page.getByRole('button', { name: 'Nhận quà ngay' }).click();
    expect((await taken).body).toMatchObject({ on: true });
    await expect(page).toHaveURL(/\/gio-hang$/);
  });

  for (const width of [360, 375]) {
    test(`/quay-qua khách chưa đăng nhập ở ${width}px: thấy vòng quay, giải và lời mời đăng nhập, không tràn ngang`, async ({ page, api }, testInfo) => {
      await page.setViewportSize({ width, height: 800 });
      mockWheel(api);
      api.get('/event-wheel/events/christmas-2026', { ...wheelState(0, 0), me: null });
      await page.goto('/quay-qua?src=zalo&utm_source=zalo&utm_medium=oa');
      await expect(page.getByText('Vòng quay Giáng Sinh 2026')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(/Đăng nhập để nhận (\d+ )?lượt quay miễn phí/)).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Giải thưởng' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath(`quay-qua-khach-${width}.png`), fullPage: true });
    });
  }

  test('giỏ: dòng quà 0đ, câu mua thêm để miễn phí giao, gợi ý, nút bỏ quà', async ({ page, api }) => {
    await seedSession(page);
    mockBuyer(api);
    const cart = footerCart({ lines: 1, reached: false, unit: 50_000 });
    api.get('/cart', { ...cart, items: cart.items.map((l) => ({ ...l, weight: 600 })) });
    api.get('/flash-sales/active', []);
    mockEventGift(api);
    api.post('/event-wheel/gifts/c1/cart', { ok: true });
    await page.goto('/gio-hang');
    const card = page.getByRole('region', { name: 'Quà tặng sự kiện' }).filter({ visible: true });
    await expect(card).toContainText('Quà tặng sự kiện · 0đ · số lượng 1', { timeout: 30_000 });
    await expect(card.getByRole('status')).toContainText(/Mua thêm .+ để được miễn phí giao/);
    await expect(card.getByText('Món gợi ý')).toBeVisible();
    const removed = api.waitForCall('POST', '/event-wheel/gifts/c1/cart');
    await card.getByRole('button', { name: 'Bỏ quà' }).click();
    expect((await removed).body).toEqual({ on: false });
  });

  test('thanh toán: có dòng quà, không nút bỏ quà, đặt đơn gửi eventGiftClaimId', async ({ page, api }) => {
    await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve());
    mockEventGift(api);
    api.post('/checkout/quote', { ...CHECKOUT_QUOTE, eventGift: EVENT_GIFT });
    placeWithShortCodes(api);
    await page.goto('/thanh-toan');
    const card = page.getByRole('region', { name: 'Quà tặng sự kiện' }).filter({ visible: true });
    await expect(card).toContainText('Ly tre Pineboo', { timeout: 30_000 });
    await expect(card.getByRole('button')).toHaveCount(0);
    const place = page.getByRole('button', { name: /Đặt hàng · / }).filter({ visible: true });
    await expect(place).toBeEnabled({ timeout: 20_000 });
    const placed = api.waitForCall('POST', '/checkout/place-order');
    await place.click();
    expect((await placed).body).toMatchObject({ eventGiftClaimId: 'c1' });
  });

  test('thanh toán giỏ lẫn hàng đối tác: câu phí giao tính theo kiện Tubu, không theo cả giỏ', async ({ page, api }) => {
    await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve());
    mockEventGift(api);
    api.post('/checkout/quote', { ...CHECKOUT_QUOTE, subtotal: 250_000, shipments: mixedShipments(), eventGift: EVENT_GIFT });
    await page.goto('/thanh-toan');
    const line = page.getByRole('region', { name: 'Quà tặng sự kiện' }).filter({ visible: true }).getByRole('status');
    await expect(line).toContainText(/Mua thêm 49\.000.* để được miễn phí giao/, { timeout: 30_000 });
    await expect(line).not.toContainText('Đơn đã được miễn phí giao');
  });

  test('thanh toán kiện Tubu đã 0đ phí giao dù dưới mức của sự kiện: không mời mua thêm', async ({ page, api }) => {
    await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve());
    mockEventGift(api);
    api.post('/checkout/quote', { ...CHECKOUT_QUOTE, subtotal: 250_000, shipments: mixedShipments().map((s) => ({ ...s, shippingFee: 0 })), eventGift: EVENT_GIFT });
    await page.goto('/thanh-toan');
    const line = page.getByRole('region', { name: 'Quà tặng sự kiện' }).filter({ visible: true }).getByRole('status');
    await expect(line).toHaveText('Đơn đã được miễn phí giao', { timeout: 30_000 });
  });
});
