import type { BrowserContext, Page } from '@playwright/test';
import { E2E_TOKENS, expect, makeUser, test, type MockApi } from './support/mock-api';
import { baMon, moCuaHang, PHI_GIAO, type CuaHang, type Mon } from './support/cua-hang-gia';

/**
 * iPhone: khách chọn một món ở giỏ, đăng nhập Zalo, Zalo trả khách về ở một tab MỚI. Trang Zalo giả bằng page.route. Đơn chỉ được có món đã chọn, kể cả khi
 * gộp giỏ lâu hơn 8 giây hoặc khách mở lại tab cũ lúc tab mới còn đang gộp.
 */
const RETURN_TO = '/thanh-toan?can-dang-nhap=1';
const PICK_LOST = 'Món bạn chọn không còn trong giỏ';
const placeButton = (page: Page) => page.getByRole('button', { name: /^Đặt hàng/ }).locator('visible=true').first();

/** Giỏ khách có hai món, chỉ chọn `chon`, rồi bấm Đăng nhập với Zalo. Trả về địa chỉ trang nhận mã mà Zalo sẽ mở. */
async function chonRoiSangZalo(page: Page, api: MockApi, bo: Mon, chon: Mon): Promise<{ shop: CuaHang; back: string }> {
  const shop = await moCuaHang(page, api, [bo, chon], [bo, chon], false);
  api.post('/auth/zalo-oauth', { ...E2E_TOKENS, user: makeUser({ id: 'u-zalo-tab-moi' }) });
  let back = '';
  await page.route('https://oauth.zaloapp.com/**', async (route) => {
    const u = new URL(route.request().url());
    const cb = new URL(u.searchParams.get('redirect_uri')!);
    cb.searchParams.set('code', 'zalo-code-ok');
    cb.searchParams.set('state', u.searchParams.get('state')!);
    back = cb.toString();
    await route.fulfill({ contentType: 'text/html', body: '<h1>Zalo</h1>' });
  });

  await page.goto('/gio-hang');
  await expect(page.locator('[data-testid="cart-line"]:visible')).toHaveCount(2, { timeout: 20_000 });
  const box = page.getByRole('checkbox', { name: `Chọn ${bo.name} để thanh toán` });
  await expect(box).toBeChecked({ timeout: 20_000 });
  await box.uncheck();
  await page.getByTestId('guest-cart-login').locator('visible=true').first().click();
  await page.waitForURL('**/thanh-toan', { timeout: 20_000 });
  await page.goto(`/dang-nhap?returnTo=${encodeURIComponent(RETURN_TO)}`);
  await page.getByRole('button', { name: 'Đăng nhập với Zalo' }).click();
  await expect(page.getByRole('heading', { name: 'Zalo' })).toBeVisible();
  return { shop, back };
}

/** Tab mới dùng chung localStorage và API giả với tab cũ. `giu`: giữ lệnh thêm món này vào giỏ tài khoản tới khi gọi `tha`. */
async function moTabMoi(context: BrowserContext, api: MockApi, giu?: Mon): Promise<{ tab: Page; dangGiu: () => boolean; tha: () => void }> {
  const tab = await context.newPage();
  let held = false;
  let tha: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (tha = resolve));
  await tab.route((url) => !['localhost', '127.0.0.1'].includes(url.hostname), (route) => route.abort('blockedbyclient'));
  await tab.route((url) => url.pathname.startsWith('/api/'), (route) => api.handle(route));
  if (giu) {
    await tab.route('**/api/cart/items', async (route) => {
      const request = route.request();
      if (request.method() === 'POST' && (request.postDataJSON() as { variationId?: string }).variationId === giu.variationId) {
        held = true;
        await gate;
      }
      await route.fallback();
    });
  }
  return { tab, dangGiu: () => held, tha };
}

async function datVaKiem(page: Page, shop: CuaHang, chon: Mon): Promise<void> {
  await expect(placeButton(page)).toHaveText(/^Đặt hàng · [\d.]+đ$/, { timeout: 20_000 });
  await expect(placeButton(page)).toBeEnabled({ timeout: 20_000 });
  await placeButton(page).click();
  await expect.poll(shop.don, { timeout: 20_000 }).not.toBeNull();
  const tong = chon.price + PHI_GIAO;
  expect(shop.don()).toEqual({ mon: [chon.name], tong, tongKhachThay: tong });
}

test.describe('Giỏ khách, đăng nhập Zalo mở tab mới', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'đường này chỉ có trên điện thoại');
  });

  test('chọn một món: tab mới chỉ tính món đó', async ({ page, api, context, request }) => {
    const m = await baMon(request);
    test.skip(!m, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
    const { mua, cu } = m!;
    const { shop, back } = await chonRoiSangZalo(page, api, mua, cu);
    const { tab } = await moTabMoi(context, api);
    await tab.goto(back);
    await tab.waitForURL('**/thanh-toan?*', { timeout: 20_000 });
    await datVaKiem(tab, shop, cu);
  });

  test('gộp giỏ lâu hơn 8 giây: không tính món đã bỏ chọn; gộp xong thì tính đúng món đã chọn', async ({ page, api, context, request }) => {
    const m = await baMon(request);
    test.skip(!m, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
    const { mua, cu } = m!;
    const { shop, back } = await chonRoiSangZalo(page, api, mua, cu);
    const { tab, dangGiu, tha } = await moTabMoi(context, api, cu);
    await tab.goto(back);
    await expect.poll(dangGiu, { timeout: 15_000 }).toBe(true);
    await tab.waitForURL('**/thanh-toan?*', { timeout: 20_000 });
    await expect(tab.getByText(PICK_LOST)).toBeVisible({ timeout: 15_000 });
    expect(api.callsTo('POST', '/checkout/quote'), 'chưa biết món thì không báo giá').toHaveLength(0);
    tha();
    await datVaKiem(tab, shop, cu);
  });

  test('mở lại tab cũ lúc tab mới đang gộp giỏ: tab cũ chờ rồi chỉ tính món đã chọn', async ({ page, api, context, request }) => {
    const m = await baMon(request);
    test.skip(!m, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
    const { mua, cu } = m!;
    const { shop, back } = await chonRoiSangZalo(page, api, mua, cu);
    const { tab, dangGiu, tha } = await moTabMoi(context, api, cu);
    await tab.goto(back);
    await expect.poll(dangGiu, { timeout: 15_000 }).toBe(true);
    await page.goto(`/dang-nhap?returnTo=${encodeURIComponent(RETURN_TO)}`);
    await expect.poll(() => api.callsTo('POST', '/auth/refresh').length, { timeout: 15_000 }).toBeGreaterThan(0);
    // Đủ lâu để tab cũ nhận phiên và tải mã chuyển lựa chọn: nó phải còn đứng chờ, không sang thanh toán khi tab mới chưa gộp xong.
    await page.waitForTimeout(2_000);
    expect(new URL(page.url()).pathname, 'tab cũ chờ tab mới gộp xong').toBe('/dang-nhap');
    tha();
    await page.waitForURL('**/thanh-toan?*', { timeout: 20_000 });
    await datVaKiem(page, shop, cu);
  });
});
