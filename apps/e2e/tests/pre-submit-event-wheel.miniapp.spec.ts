import { test, expect, makeUser, mockSession } from './support/mock-api';
import { runAxeRules } from './support/axe';
import { mockWorld } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';
import { CHECKOUT_QUOTE } from './support/checkout-mocks';
import { mockFooterCart } from './support/cart-footer-mocks';
import { EVENT_GIFT, GIFT_OUT_OF_STOCK, mixedShipments, mockEventGift, mockWheel, wheelState } from './support/event-wheel-mocks';
import { miniPath, placeWithShortCodes } from './support/pre-submit';

/** Vòng quay quà trên Mini App ở 375px: trang quay (chunk lười qua route `*`), dòng quà 0đ ở giỏ và thanh toán. Chạy cả Vite dev lẫn bản build `www`. */
test.use({ viewport: { width: 375, height: 812 } });

test.describe('Vòng quay quà (Mini App)', () => {
  test.beforeEach(({ api }) => {
    mockSession(api, makeUser({ id: 'user-event-wheel' }));
    api.allowUnmocked();
  });

  test('/quay-qua: quay một lượt, hiện kết quả, không tràn ngang, tương phản đạt', async ({ page, api }) => {
    mockWheel(api);
    await page.goto(miniPath('/quay-qua'));
    await expect(page.getByText('Vòng quay Giáng Sinh 2026')).toBeVisible({ timeout: 60_000 });
    const tasks = page.getByRole('region', { name: 'Nhiệm vụ', exact: true });
    await expect(tasks.getByRole('button', { name: 'Chép link Pineboo trên Shopee' })).toHaveText('Chép link');
    await expect(tasks).toContainText('Đã làm 0/2');
    // Tên và dòng phụ được xuống dòng (không cắt "…") nhưng một nhiệm vụ không cao quá 88px, như web.
    for (const row of await tasks.getByRole('listitem').all()) expect((await row.boundingBox())!.height).toBeLessThanOrEqual(88);
    await expect(page.getByText('Còn 7 ngày để nhận')).toBeVisible();
    const tiles = page.getByRole('region', { name: 'Giải thưởng' }).getByRole('listitem');
    await expect(tiles).toHaveCount(4);
    await expect(tiles.locator('img, svg')).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.waitForTimeout(600);
    expect(await runAxeRules(page, ['color-contrast'])).toEqual([]);

    await expect(page.locator('[data-testid=wheel] [role=img]')).toHaveCount(4);
    await page.getByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' }).click();
    await expect(page.getByText('Điểm Xanh đã cộng vào tài khoản của bạn.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: /^Quay tiếp/ })).toBeVisible();
  });

  test('/quay-qua khi vòng quay đã đóng, khách còn quà: hiện Túi quà, bấm nhận thì gửi đúng món', async ({ page, api }, testInfo) => {
    api.get('/event-wheel/active', { slug: null });
    api.get('/event-wheel/gifts', { gifts: wheelState(0, 0).me.gifts });
    api.post('/event-wheel/gifts/c1/cart', { ok: true });
    await page.goto(miniPath('/quay-qua'));
    await expect(page.getByRole('heading', { name: 'Túi quà của tôi' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('Vòng quay đã đóng.')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    expect(await runAxeRules(page, ['color-contrast'])).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath('tui-qua-375.png') });
    const taken = api.waitForCall('POST', '/event-wheel/gifts/c1/cart');
    await page.getByRole('button', { name: 'Nhận quà ngay' }).click();
    expect((await taken).body).toMatchObject({ on: true });
  });

  test('giỏ: dòng quà 0đ, câu mua thêm để miễn phí giao, gợi ý, nút bỏ quà', async ({ page, api }) => {
    mockFooterCart(api, { lines: 1, reached: false, unit: 50_000 });
    mockEventGift(api);
    api.post('/event-wheel/gifts/c1/cart', { ok: true });
    await page.goto(miniPath('/cart'));
    const card = page.getByRole('region', { name: 'Quà tặng sự kiện' });
    await expect(card).toContainText('Quà vòng quay', { timeout: 30_000 });
    await expect(card).toContainText('x1');
    await expect(card.getByRole('status')).toContainText(/Mua thêm .+ để được miễn phí giao/);
    await expect(card.getByText('Món gợi ý')).toBeVisible();
    const removed = api.waitForCall('POST', '/event-wheel/gifts/c1/cart');
    await card.getByRole('button', { name: 'Bỏ quà' }).click();
    expect((await removed).body).toEqual({ on: false });
  });

  test('giỏ: quà đã trúng mà kho hết hàng thì nói rõ, không ẩn quà', async ({ page, api }, testInfo) => {
    mockFooterCart(api, { lines: 1, reached: false, unit: 50_000 });
    api.get('/event-wheel/cart-gift', { gift: null, suggestions: [], outOfStock: GIFT_OUT_OF_STOCK });
    await page.goto(miniPath('/cart'));
    const card = page.getByRole('region', { name: 'Quà tặng sự kiện' });
    await expect(card.getByRole('status')).toHaveText(GIFT_OUT_OF_STOCK.line, { timeout: 30_000 });
    await expect(card).toContainText(GIFT_OUT_OF_STOCK.label);
    await card.scrollIntoViewIfNeeded();
    await testInfo.attach('gio-qua-tam-het-mini', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('thanh toán: có dòng quà và nút Bỏ quà, đặt đơn gửi eventGiftClaimId', async ({ page, api }) => {
    await mockWorld(api, page, 'miniapp', FLOW_PLAIN, Promise.resolve());
    mockEventGift(api);
    api.post('/checkout/quote', { ...CHECKOUT_QUOTE, eventGift: EVENT_GIFT });
    placeWithShortCodes(api);
    await page.goto(miniPath('/checkout'));
    const card = page.getByRole('region', { name: 'Quà tặng sự kiện' });
    await expect(card).toContainText('Ly tre Pineboo', { timeout: 30_000 });
    await expect(card.getByRole('button')).toHaveText(['Bỏ quà']);
    const place = page.getByRole('button', { name: /Đặt hàng · / });
    await expect(place).toBeEnabled({ timeout: 20_000 });
    const placed = api.waitForCall('POST', '/checkout/place-order');
    await place.click();
    expect((await placed).body).toMatchObject({ eventGiftClaimId: 'c1' });
  });

  test('thanh toán giỏ lẫn hàng đối tác: câu phí giao tính theo kiện Tubu, không theo cả giỏ', async ({ page, api }) => {
    await mockWorld(api, page, 'miniapp', FLOW_PLAIN, Promise.resolve());
    mockEventGift(api);
    api.post('/checkout/quote', { ...CHECKOUT_QUOTE, subtotal: 250_000, shipments: mixedShipments(), eventGift: EVENT_GIFT });
    await page.goto(miniPath('/checkout'));
    const line = page.getByRole('region', { name: 'Quà tặng sự kiện' }).getByRole('status');
    await expect(line).toContainText(/Mua thêm 49\.000.* để được miễn phí giao/, { timeout: 30_000 });
    await expect(line).not.toContainText('Đơn đã được miễn phí giao');
  });

  test('thanh toán kiện Tubu đã 0đ phí giao dù dưới mức của sự kiện: không mời mua thêm', async ({ page, api }) => {
    await mockWorld(api, page, 'miniapp', FLOW_PLAIN, Promise.resolve());
    mockEventGift(api);
    api.post('/checkout/quote', { ...CHECKOUT_QUOTE, subtotal: 250_000, shipments: mixedShipments().map((s) => ({ ...s, shippingFee: 0 })), eventGift: EVENT_GIFT });
    await page.goto(miniPath('/checkout'));
    const line = page.getByRole('region', { name: 'Quà tặng sự kiện' }).getByRole('status');
    await expect(line).toHaveText('Đơn đã được miễn phí giao', { timeout: 30_000 });
  });
});
