import type { Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';
import { baMon, moCuaHang, PHI_GIAO, PHUONG, TINH, type CuaHang, type Mon } from './support/cua-hang-gia';
import { money } from './support/w148-world';

/**
 * Cổng mua hàng: đi trọn đường từ trang sản phẩm hay giỏ tới lúc đơn được gửi, bằng thao tác thật trên trang. Ma trận: chưa đăng nhập / đã đăng nhập ×
 * 390px (project Mobile) / 1280px × giỏ có sẵn món khác / giỏ hai gian hàng. Luật chung: đơn chỉ gồm đúng món khách chọn, tổng khách thấy bằng tổng của
 * đúng các món đó, món không mua vẫn nằm trong giỏ, và đơn tách kiện được báo trước khi đặt.
 */
const mobile = () => test.info().project.name === 'Web Customer Mobile';
const placeButton = (page: Page) => page.getByRole('button', { name: /^Đặt hàng/ }).locator('visible=true').first();

async function start(page: Page, api: MockApi, mon: Mon[], coSan: Mon[], dangNhap: boolean): Promise<CuaHang> {
  await page.setViewportSize(mobile() ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  return moCuaHang(page, api, mon, coSan, dangNhap);
}

/** Khách chưa đăng nhập điền biểu mẫu; khách đã đăng nhập dùng địa chỉ mặc định. Xong là nút Đặt hàng bấm được. */
async function fillAddress(page: Page, dangNhap: boolean): Promise<void> {
  if (!dangNhap) {
    const form = page.getByTestId('guest-checkout');
    await form.getByLabel('Họ tên người nhận').fill('Khách Thử');
    await form.getByLabel('Số điện thoại', { exact: true }).fill('0900000002');
    await form.getByLabel('Tỉnh/Thành phố').click();
    await page.getByRole('option', { name: TINH.name }).click();
    await page.getByRole('option', { name: PHUONG.name }).click();
    await form.getByLabel('Số nhà, tên đường').fill('12 Lê Lợi');
  }
  // Nút bấm được trước khi báo giá về, lúc đó nhãn chưa có tổng: chờ đủ số khách sẽ thấy rồi mới đặt.
  await expect(placeButton(page)).toHaveText(/^Đặt hàng · [\d.]+đ$/, { timeout: 20_000 });
  await expect(placeButton(page)).toBeEnabled({ timeout: 20_000 });
}

async function place(page: Page, shop: CuaHang) {
  await placeButton(page).click();
  await expect.poll(shop.don, { timeout: 20_000 }).not.toBeNull();
  return shop.don()!;
}

const totalOf = (mon: Mon[], parcels: number) => mon.reduce((s, m) => s + m.price, 0) + parcels * PHI_GIAO;

for (const dangNhap of [false, true]) {
  test.describe(dangNhap ? 'Đường mua hàng, đã đăng nhập' : 'Đường mua hàng, chưa đăng nhập', () => {
    test('giỏ có sẵn món khác, bấm Mua ngay: đơn chỉ có món vừa bấm, món cũ còn trong giỏ', async ({ page, api, request }) => {
      const m = await baMon(request);
      test.skip(!m, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
      const { mua, cu } = m!;
      const shop = await start(page, api, [mua, cu], [cu], dangNhap);
      await page.goto(`/san-pham/${mua.slug}`);
      if (dangNhap) await expect.poll(() => api.callsTo('GET', '/cart').length, { timeout: 30_000 }).toBeGreaterThan(0);
      const buy = page.getByTestId(mobile() ? 'buy-now' : 'pdp-buy-now');
      await expect(buy).toBeEnabled({ timeout: 30_000 });
      await buy.click();
      await page.waitForURL('**/thanh-toan', { timeout: 20_000 });
      await fillAddress(page, dangNhap);
      const seen = await placeButton(page).textContent();
      const don = await place(page, shop);
      expect(don.tongKhachThay, 'tổng khách thấy bằng tổng máy chủ tính cho đúng các dòng đã gửi').toBe(don.tong);
      expect(seen, 'số trên nút là số của đơn đã gửi').toContain(money(don.tong));
      expect(don.mon).toEqual([mua.name]);
      expect(don.tong).toBe(totalOf([mua], 1));
      await expect.poll(shop.gio).toEqual([cu.name]);
    });

    test('bỏ chọn một món ở giỏ: chỉ món còn chọn đi thanh toán', async ({ page, api, request }) => {
      const m = await baMon(request);
      test.skip(!m, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
      const { mua, cu } = m!;
      const shop = await start(page, api, [mua, cu], [mua, cu], dangNhap);
      await page.goto('/gio-hang');
      await expect(page.locator('[data-testid="cart-line"]:visible')).toHaveCount(2, { timeout: 20_000 });
      const box = page.getByRole('checkbox', { name: `Chọn ${cu.name} để thanh toán` });
      await expect(box).toBeChecked({ timeout: 20_000 });
      await box.uncheck();
      await (dangNhap ? page.getByRole('link', { name: /^Thanh toán \(1\)/ }) : page.getByTestId('guest-cart-login')).locator('visible=true').first().click();
      await page.waitForURL('**/thanh-toan', { timeout: 20_000 });
      await fillAddress(page, dangNhap);
      const don = await place(page, shop);
      expect(don).toEqual({ mon: [mua.name], tong: totalOf([mua], 1), tongKhachThay: totalOf([mua], 1) });
      await expect.poll(shop.gio).toEqual([cu.name]);
    });

    test('giỏ hai gian hàng: báo tách đơn trước khi đặt, thấy đủ món của cả hai, đơn đủ món', async ({ page, api, request }) => {
      const m = await baMon(request);
      test.skip(!m, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
      const { cu, choDeli } = m!;
      const shop = await start(page, api, [cu, choDeli], [cu, choDeli], dangNhap);
      await page.goto('/thanh-toan');
      await fillAddress(page, dangNhap);
      await expect(page.getByText('2 kiện giao riêng').locator('visible=true').first()).toBeVisible({ timeout: 5_000 });
      for (const it of [cu, choDeli]) await expect(page.getByText(it.name).locator('visible=true').first(), it.name).toBeVisible({ timeout: 5_000 });
      const don = await place(page, shop);
      expect(don).toEqual({ mon: [cu.name, choDeli.name], tong: totalOf([cu, choDeli], 2), tongKhachThay: totalOf([cu, choDeli], 2) });
      await expect.poll(shop.gio).toEqual([]);
    });
  });
}

test.describe('Đường mua hàng, chưa đăng nhập: món không mua', () => {
  test('bỏ chọn hết rồi bấm "Giao tới": không mở thanh toán cả giỏ, mời về giỏ chọn món', async ({ page, api, request }) => {
    const m = await baMon(request);
    test.skip(!m, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
    const { mua, cu } = m!;
    await start(page, api, [mua, cu], [mua, cu], false);
    await page.goto('/gio-hang');
    await expect(page.locator('[data-testid="cart-line"]:visible')).toHaveCount(2, { timeout: 20_000 });
    await page.getByRole('checkbox', { name: 'Chọn tất cả sản phẩm' }).uncheck();
    await page.locator('a[data-testid="cart-ship-to"]:visible').click();
    await page.waitForURL('**/thanh-toan', { timeout: 20_000 });
    await expect(page.getByText('Chọn ít nhất một sản phẩm để thanh toán.').locator('visible=true').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('guest-checkout')).toHaveCount(0);
  });

  test('thanh toán cả giỏ có món hết hàng: đơn chỉ có món còn hàng, món hết hàng còn trong giỏ', async ({ page, api, request }) => {
    const m = await baMon(request);
    test.skip(!m, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
    const { mua, cu } = m!;
    const detail = cu.detail as { variations: { stock: number }[] };
    const hetHang: Mon = { ...cu, detail: { ...detail, variations: detail.variations.map((v) => ({ ...v, stock: 0 })) } };
    const shop = await start(page, api, [mua, hetHang], [mua, hetHang], false);
    await page.goto('/thanh-toan');
    await expect(page.getByText('1 sản phẩm đã hết hàng, được giữ lại trong giỏ.').locator('visible=true').first()).toBeVisible({ timeout: 20_000 });
    await fillAddress(page, false);
    const don = await place(page, shop);
    expect(don).toEqual({ mon: [mua.name], tong: totalOf([mua], 1), tongKhachThay: totalOf([mua], 1) });
    await expect.poll(shop.gio).toEqual([hetHang.name]);
  });
});
