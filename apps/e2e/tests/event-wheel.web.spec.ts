import { test, expect } from './support/mock-api';
import { runAxeRules } from './support/axe';
import { mockBuyer, seedSession } from './support/a11y-buyer';
import { mockWorld } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';
import { CHECKOUT_QUOTE } from './support/checkout-mocks';
import { footerCart } from './support/cart-footer-mocks';
import { EVENT_GIFT, GIFT_OUT_OF_STOCK, mixedShipments, mockEventGift, mockWheel, wheelState } from './support/event-wheel-mocks';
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

  test('/quay-qua: quay một lượt, hiện kết quả, không tràn ngang, tương phản đạt', async ({ page, api }, testInfo) => {
    await seedSession(page);
    mockBuyer(api);
    mockWheel(api);
    await page.goto('/quay-qua');
    await expect(page.getByText('Vòng quay Giáng Sinh 2026')).toBeVisible({ timeout: 60_000 });
    const follow = page.getByRole('button', { name: 'Theo dõi Pineboo trên Shopee' });
    await expect(follow).toBeVisible();
    // Máy hẹp: tên và dòng phụ được xuống dòng (không cắt "…") nhưng một nhiệm vụ không cao quá 88px, các dòng cùng một cột.
    await page.setViewportSize({ width: 360, height: 800 });
    const rows = await Promise.all((await page.getByRole('region', { name: 'Nhiệm vụ' }).getByRole('listitem').all()).map((li) => li.boundingBox()));
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) {
      expect(r!.height).toBeLessThanOrEqual(88);
      expect(r!.x).toBe(rows[0]!.x);
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByText('Còn 7 ngày để nhận')).toBeVisible();
    // Nhiệm vụ nằm ngay dưới vòng, trước túi quà.
    const topOf = async (text: string) => (await page.getByText(text).first().boundingBox())!.y;
    expect((await follow.boundingBox())!.y).toBeLessThan(await topOf('Túi quà của tôi'));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.waitForTimeout(600);
    expect(await runAxeRules(page, ['color-contrast'])).toEqual([]);
    await testInfo.attach('quay-qua-con-luot-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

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

  test('khách chưa đăng nhập ở 375x812: nút Đăng nhập thấy ngay không cần cuộn; chạm chữ QUAY sang đăng nhập, giữ nơi quay lại', async ({ page, api }, testInfo) => {
    mockWheel(api);
    api.get('/event-wheel/events/christmas-2026', { ...wheelState(0, 0), me: null });
    await page.goto('/quay-qua');
    const login = page.getByRole('main').getByRole('link', { name: 'Đăng nhập', exact: true });
    await expect(login).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(600);
    await testInfo.attach('quay-qua-khach-375x812', { body: await page.screenshot(), contentType: 'image/png' });
    // Trọn nút nằm trong màn đầu và không bị thanh đáy hay bong bóng nào che.
    const seen = await login.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = (y: number) => el.contains(document.elementFromPoint(r.left + r.width / 2, y));
      return { scrolled: window.scrollY, inside: r.top >= 0 && r.bottom <= window.innerHeight, top: hit(r.top + 4), bottom: hit(r.bottom - 4) };
    });
    expect(seen).toEqual({ scrolled: 0, inside: true, top: true, bottom: true });
    expect(await runAxeRules(page, ['color-contrast'])).toEqual([]);
    await page.getByRole('button', { name: 'Chạm vòng để quay' }).click();
    await expect(page).toHaveURL(/\/dang-nhap\?returnTo=%2Fquay-qua$/);
  });

  test('chạm chữ QUAY lúc máy chủ chậm: đổi trạng thái trong 100 ms, quá 8 giây báo chậm, Thử lại ra kết quả với cùng khoá', async ({ page, api }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await seedSession(page);
    mockBuyer(api);
    mockWheel(api);
    const keys: unknown[] = [];
    const won = { result: { id: 's1', prizeId: 'p0', label: '50 Điểm Xanh', type: 'POINTS', line: 'Điểm Xanh đã cộng vào tài khoản của bạn.' }, state: wheelState(2, 1) };
    api.post('/event-wheel/events/christmas-2026/spin', async ({ call }: { call: { body: unknown } }) => {
      keys.push((call.body as { key: string }).key);
      if (keys.length === 1) await new Promise((r) => setTimeout(r, 12_000));
      return won;
    });
    await page.goto('/quay-qua');
    const wheel = page.getByRole('button', { name: 'Chạm vòng để quay' });
    await expect(wheel).toBeVisible({ timeout: 60_000 });
    const ms = await wheel.evaluate(async (el) => {
      const from = performance.now();
      (el as HTMLButtonElement).click();
      while (!document.body.innerText.includes('Đang quay…') && performance.now() - from < 2000) await new Promise((r) => requestAnimationFrame(r));
      return performance.now() - from;
    });
    expect(ms).toBeLessThan(100);
    const angle = () => page.getByTestId('wheel').evaluate((el) => (el as HTMLElement).style.transform);
    const before = await angle();
    await page.waitForTimeout(300);
    expect(await angle()).not.toBe(before);
    await testInfo.attach('quay-qua-dang-quay-375', { body: await page.screenshot(), contentType: 'image/png' });
    const slow = page.getByRole('main').getByRole('alert');
    await expect(slow).toContainText('lượt này không bị trừ hai lần', { timeout: 10_000 });
    await testInfo.attach('quay-qua-mang-cham-375', { body: await page.screenshot(), contentType: 'image/png' });
    await slow.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('dialog', { name: '50 Điểm Xanh' })).toBeVisible({ timeout: 15_000 });
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  test('tài khoản Email: có nút Đăng nhập bằng Zalo ngay dưới vòng', async ({ page, api }, testInfo) => {
    await seedSession(page);
    mockBuyer(api);
    mockWheel(api);
    const s = wheelState(0, 0);
    api.post('/event-wheel/events/christmas-2026/enter', { ...s, me: { ...s.me, gifts: [], groups: [], needsZalo: true } });
    await page.goto('/quay-qua');
    await expect(page.getByRole('button', { name: 'Đăng nhập bằng Zalo' })).toBeEnabled({ timeout: 60_000 });
    await testInfo.attach('quay-qua-email-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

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
    await expect(card).toContainText('Quà vòng quay', { timeout: 30_000 });
    await expect(card.getByRole('status')).toContainText(/Mua thêm .+ để được miễn phí giao/);
    await expect(card.getByText('Món gợi ý')).toBeVisible();
    const removed = api.waitForCall('POST', '/event-wheel/gifts/c1/cart');
    await card.getByRole('button', { name: 'Bỏ quà' }).click();
    expect((await removed).body).toEqual({ on: false });
  });

  test('giỏ: quà đã trúng mà kho hết hàng thì nói rõ, không ẩn quà', async ({ page, api }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await seedSession(page);
    mockBuyer(api);
    api.get('/cart', footerCart({ lines: 1, reached: false, unit: 50_000 }));
    api.get('/flash-sales/active', []);
    api.get('/event-wheel/cart-gift', { gift: null, suggestions: [], outOfStock: GIFT_OUT_OF_STOCK });
    await page.goto('/gio-hang');
    const card = page.getByRole('region', { name: 'Quà tặng sự kiện' }).filter({ visible: true });
    await expect(card.getByRole('status')).toHaveText(GIFT_OUT_OF_STOCK.line, { timeout: 30_000 });
    await expect(card).toContainText(GIFT_OUT_OF_STOCK.label);
    await card.scrollIntoViewIfNeeded();
    await testInfo.attach('gio-qua-tam-het-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('thanh toán: có dòng quà và nút Bỏ quà, đặt đơn gửi eventGiftClaimId', async ({ page, api }) => {
    await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve());
    mockEventGift(api);
    api.post('/checkout/quote', { ...CHECKOUT_QUOTE, eventGift: EVENT_GIFT });
    placeWithShortCodes(api);
    await page.goto('/thanh-toan');
    const card = page.getByRole('region', { name: 'Quà tặng sự kiện' }).filter({ visible: true });
    await expect(card).toContainText('Ly tre Pineboo', { timeout: 30_000 });
    await expect(card.getByRole('button')).toHaveText(['Bỏ quà']);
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
