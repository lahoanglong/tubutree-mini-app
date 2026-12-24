import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { serverGuestCheckoutReady, setServerGuestCheckout } from './support/guest-checkout-flag';
import { ZONES_E2E_FLOWER_SKU, zonesGuestOrder, zonesVariationId } from './support/zones-db';

/**
 * Khách chưa đăng nhập đặt một bó hoa trả tiền khi nhận, trên API thật + Postgres tạm (web-gate.sh với E2E_ZONES_ON=1). Chỉ danh mục tỉnh/phường được giả
 * (DB tạm không có dữ liệu địa giới); báo giá, đặt đơn và trang theo dõi đi thẳng tới API.
 */
const FLOWER_SLUG = 'lveb-bo-hong-e2e';
const SHOTS_DIR = process.env.GUEST_FLOWER_SHOTS_DIR;
const PROVINCE = { code: '84_VN79', name: 'TP. Hồ Chí Minh' };
const WARD = { code: '84_VN7901', name: 'Phường Bến Thành' };
const inTwoDays = () => new Date(Date.now() + 7 * 3_600_000 + 2 * 86_400_000).toISOString().slice(0, 10);

test.describe('Đơn hoa không đăng nhập', () => {
  test.afterEach(async ({ request }) => {
    await setServerGuestCheckout(request, false);
  });

  test('giỏ có hoa: thiếu ô hoa thì báo tại ô, điền đủ thì đặt được đơn COD và đơn lưu người nhận, ngày, khung giờ', async ({ page, request }, testInfo) => {
    test.setTimeout(90_000);
    const variationId = process.env.E2E_ZONES_ON === '1' ? await zonesVariationId(ZONES_E2E_FLOWER_SKU) : null;
    test.skip(!variationId, 'Cần E2E_ZONES_ON=1 (web-gate.sh)');
    test.skip(!(await serverGuestCheckoutReady(testInfo.config.workers)), 'cần DB tạm của web-gate.sh và một worker để bật cờ thật');
    const mobile = testInfo.project.name === 'Web Customer Mobile';
    if (mobile) await page.setViewportSize({ width: 375, height: 812 });
    await setServerGuestCheckout(request, true);
    await page.route('**/api/geo/provinces**', (r) => r.fulfill({ json: [PROVINCE] }));
    await page.route('**/api/geo/communes**', (r) => r.fulfill({ json: [WARD] }));
    await page.addInitScript((line) => localStorage.setItem('tubu.guestCart.v1', JSON.stringify([line])), { variationId, slug: FLOWER_SLUG, quantity: 1, addedAt: 1 });
    await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);

    await page.goto('/thanh-toan');
    const form = page.getByTestId('guest-checkout');
    await expect(form).toBeVisible({ timeout: 30_000 });
    const openedAt = Date.now();
    await form.getByLabel('Họ tên người nhận').fill('Nguyễn Văn An');
    await form.getByLabel('Số điện thoại', { exact: true }).fill(mobile ? '0912345671' : '0912345672');
    await form.getByLabel('Tỉnh/Thành phố').click();
    await page.getByRole('option', { name: PROVINCE.name }).click();
    await page.getByRole('option', { name: WARD.name }).click();
    await form.getByLabel('Số nhà, tên đường').fill('12 Lê Lợi');

    const place = page.locator('[data-testid="guest-place-order"]:visible').first();
    await expect(place).toContainText(/\d{3}\.\d{3}đ/, { timeout: 20_000 });
    await expect(place).toBeEnabled();
    await place.click();
    // Tên và SĐT người nhận theo Thông tin nhận hàng nên ô thiếu đầu tiên là ngày giao.
    await expect(form.getByLabel('Tên người nhận hoa')).toHaveValue('Nguyễn Văn An');
    await expect(form.getByLabel('Số điện thoại người nhận')).toHaveValue(mobile ? '0912345671' : '0912345672');
    await expect(form.locator('[data-flower-fields] [role="alert"]')).toHaveCount(2);
    await expect(form.getByLabel('Ngày giao')).toBeFocused();
    expect(new URL(page.url()).pathname).toBe('/thanh-toan');

    const date = inTwoDays();
    await form.getByLabel('Tên người nhận hoa').fill('Lan');
    await form.getByLabel('Số điện thoại người nhận').fill('0987654321');
    await form.getByLabel('Ngày giao').fill(date);
    await form.getByRole('radio', { name: '10:00 – 12:00' }).check();
    await expect(form.locator('[data-flower-fields] [role="alert"]')).toHaveCount(0);
    if (SHOTS_DIR) {
      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${SHOTS_DIR}/guest-flower-${mobile ? 375 : 1280}.png`, fullPage: true, animations: 'disabled' });
    }
    // Máy chủ coi đơn gửi trong 3 giây đầu là máy tự điền (GUEST_MIN_FILL_MS).
    await expect.poll(() => Date.now() - openedAt, { timeout: 5_000 }).toBeGreaterThan(3_500);
    const [res] = await Promise.all([page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/checkout/guest/orders')), place.click()]);
    expect(res.status(), `đặt đơn bị từ chối: ${res.request().postData()}`).toBeLessThan(300);
    await page.waitForURL(/\/don\/[A-Z0-9-]+#k=[A-Za-z0-9_-]{43}$/, { timeout: 30_000 });

    const order = await zonesGuestOrder(new URL(page.url()).pathname.split('/').pop()!);
    expect(order).toMatchObject({ paymentMethod: 'COD', status: 'CONFIRMED', fulfiller: 'MERCHANT' });
    expect(order!.shippingAddress.flower).toMatchObject({ recipient: { name: 'Lan', phone: '0987654321' }, delivery: { date, slot: '10:00-12:00' } });
  });
});
