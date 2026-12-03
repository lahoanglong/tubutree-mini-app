import type { Page } from '@playwright/test';
import { test, expect } from './support/mock-api';
import { ORDER_CODE_COD, mockWebCheckoutExtras } from './support/checkout-mocks';
import { NRC } from './support/discovery-mocks';
import { World, install, money } from './support/w148-world';

/**
 * W148: nửa sau của luồng mua 12.12 trên web 375px (đã đăng nhập, mock toàn bộ /api của trình duyệt, không dịch vụ ngoài): giỏ có mã XANH1212 → /thanh-toan
 * (giảm mã, miễn phí giao) → đặt COD → màn thành công → "Đơn của tôi" → đơn giao xong thì "Mua lại" đưa món về giỏ.
 * Phần xem món/lọc/thêm giỏ của web là trang dựng ở máy chủ (đọc API thật), nên chỉ kiểm được khi có dữ liệu seed; bản Mini (`w148-buy-journey.miniapp.spec.ts`)
 * phủ đoạn đó bằng mock. Chạy: apps/e2e/scripts/web-gate.sh tests/w148-buy-journey.web.spec.ts --project="Web Customer Mobile" --workers=1
 */
test.describe('W148 Web 12.12: giỏ → thanh toán → Đơn của tôi → Mua lại', () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'Khổ 375 do spec tự đặt, một project là đủ');
  });

  test('giỏ có mã, đặt COD, Đơn của tôi, giao xong thì Mua lại', async ({ page, api }) => {
    const external: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['localhost', '127.0.0.1'].includes(u.hostname) && !['data:', 'blob:'].includes(u.protocol)) external.push(r.url());
    });
    const w = new World();
    w.lines.push({ id: `cart-${NRC.id}`, variationId: `var-${NRC.id}`, slug: NRC.slug, name: NRC.name, unit: NRC.salePrice ?? NRC.basePrice, qty: 3 });
    w.coupon = 'XANH1212';
    install(api, w);
    await mockWebCheckoutExtras(api);
    api.get('/me', { id: 'user-4b', fullName: 'Nguyễn Văn A', email: null, avatarUrl: null, dob: null, onboarded: true, segments: [], walletBalance: 350_000 });
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: trang vẫn mở, chỉ không khôi phục phiên
      }
    });
    await page.setViewportSize({ width: 375, height: 812 });

    // Giỏ: 3 × 120.000đ = 360.000đ, mã XANH1212 giảm 43.200đ.
    await page.goto('/gio-hang');
    await expect(page.locator('main')).toContainText(NRC.name, { timeout: 20_000 });
    await expect(page.locator('main')).toContainText('XANH1212');
    await expect(page.locator('main')).toContainText(money(43_200));

    // Thanh toán.
    await page.goto('/thanh-toan');
    const body = page.locator('main');
    await expect(body).toContainText('XANH1212', { timeout: 20_000 });
    await expect(body).toContainText(money(43_200));
    await expect(body).toContainText(/Miễn phí/i);
    const place = page.getByRole('button', { name: /Đặt hàng · / }).last();
    await expect(place).toBeEnabled({ timeout: 20_000 });
    const placed = api.waitForCall('POST', '/checkout/place-order');
    await place.click();
    expect((await placed).body).toMatchObject({ paymentMethod: 'COD', addressId: 'addr-default-1' });
    expect(api.callsTo('POST', '/checkout/place-order')).toHaveLength(1);
    await expect(page.getByTestId('order-success-mobile').getByText(ORDER_CODE_COD)).toBeVisible({ timeout: 20_000 });
    expect(w.orders[0]).toMatchObject({ code: ORDER_CODE_COD, discount: 43_200, subtotal: 360_000 });

    // Đơn của tôi: đơn đang xử lý chưa có "Mua lại"; giao xong thì có.
    await page.goto('/tai-khoan/don-hang');
    await expect(page.locator('main')).toContainText(ORDER_CODE_COD, { timeout: 20_000 });
    await expect(page.getByRole('button', { name: /Mua lại/ })).toHaveCount(0);
    w.orders[0] = { ...w.orders[0]!, status: 'DELIVERED', paymentStatus: 'PAID' };
    await page.goto('/tai-khoan/don-hang');
    await expect(page.locator('main')).toContainText(ORDER_CODE_COD, { timeout: 20_000 });
    await reorderFromList(page);
    const reorder = api.waitForCall('POST', '/orders/:code/repurchase');
    await page.getByRole('button', { name: /Thêm vào giỏ \(\d+\)/ }).click();
    expect((await reorder).body).toMatchObject({ items: [{ orderItemId: 'oi-1', quantity: 3 }] });
    await expect(page).toHaveURL(/\/gio-hang/, { timeout: 15_000 });
    expect(w.lines[0]?.qty).toBe(3);
    expect(external, 'không gọi dịch vụ ngoài').toEqual([]);
  });
});

async function reorderFromList(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Mua lại/ }).first().click();
}
