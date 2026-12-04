import type { Page } from '@playwright/test';
import { test, expect, type MockApi } from './support/mock-api';
import { ORDER_CODE_BANK, ORDER_CODE_COD } from './support/checkout-mocks';
import { NRC, productDetail } from './support/discovery-mocks';
import { World, install, money } from './support/w148-world';

/**
 * W148: luồng mua 12.12 liền mạch trên Mini App (Vite + mock toàn bộ /api, không DB, không dịch vụ ngoài): danh mục → trang sản phẩm → thêm giỏ →
 * giỏ (tăng số lượng, mã XANH1212) → thanh toán (Điểm Xanh, COD hoặc chuyển khoản) → màn thành công → "Đơn của tôi" → đơn giao xong thì "Mua lại" đưa món về giỏ.
 * Máy chủ giả có trạng thái ở `support/w148-world.ts`; spec kiểm màn hiện đúng, gửi đúng và không gọi ra ngoài localhost.
 */
const noExternal = (page: Page): string[] => {
  const external: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && !['data:', 'blob:'].includes(u.protocol)) external.push(r.url());
  });
  return external;
};

/** Từ Trang chủ: tìm sản phẩm, lọc theo danh mục, mở trang sản phẩm, thêm giỏ. */
async function browseAndAdd(page: Page, api: MockApi): Promise<void> {

  // Danh mục: chọn "Tẩy rửa sinh học" → danh sách chỉ còn sản phẩm của danh mục đó.
  await page.goto('/browse');
  const cats = page.getByRole('region', { name: 'Danh mục', exact: true });
  // Máy tải cao: hub dựng bốn phân khúc mặc định trước, danh mục thật hiện khi /categories về (chờ lời gọi rồi mới chờ nút).
  await expect.poll(() => api.callsTo('GET', '/categories').length, { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(cats.getByRole('button', { name: 'Tẩy rửa sinh học' })).toBeVisible({ timeout: 30_000 });
  await cats.getByRole('button', { name: 'Tẩy rửa sinh học' }).click();
  await expect.poll(() => api.callsTo('GET', '/products').some((c) => c.query.get('category') === 'cat-cleaning'), { timeout: 15_000 }).toBe(true);
  await expect(page.getByText(NRC.name).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Nước Rửa Bình Sữa Cho Bé')).toHaveCount(0);

  // Trang sản phẩm → thêm giỏ.
  await page.getByText(NRC.name).first().click();
  await expect(page).toHaveURL(new RegExp(`/product/${NRC.slug}`), { timeout: 10_000 });
  const add = page.getByRole('button', { name: 'Thêm vào giỏ' });
  await expect(add).toBeEnabled({ timeout: 15_000 });
  const posted = api.waitForCall('POST', '/cart/items');
  await add.click();
  expect((await posted).body).toMatchObject({ variationId: `var-${NRC.id}`, quantity: 1 });
}

test.describe('W148 Mini 12.12: luồng mua liền mạch', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
  });

  test('xem món, lọc, thêm giỏ, mã XANH1212, Điểm Xanh, đặt COD, Đơn của tôi, giao xong thì Mua lại', async ({ page, api }) => {
    const external = noExternal(page);
    const w = new World();
    install(api, w);
    await browseAndAdd(page, api);

    // Giỏ: 1 × 120.000đ; tăng lên 3 (360.000đ ≥ 299.000đ) rồi áp mã.
    await page.goto('/cart');
    await expect(page.getByText(NRC.name).first()).toBeVisible({ timeout: 15_000 });
    const patched = api.waitForCall('PATCH', '/cart/items/:id');
    await page.getByRole('button', { name: 'Tăng số lượng' }).first().click();
    await patched;
    const patched2 = api.waitForCall('PATCH', '/cart/items/:id');
    await page.getByRole('button', { name: 'Tăng số lượng' }).first().click();
    await patched2;
    await expect.poll(() => w.lines[0]?.qty).toBe(3);

    // Mã sai bị từ chối bằng câu tiếng Việt; mã đúng giảm 12% = 43.200đ.
    await page.getByText('Chọn mã', { exact: true }).click();
    const box = page.getByPlaceholder(/mã/i).first();
    await box.fill('SAIMA');
    await page.getByRole('button', { name: /^Áp dụng$/ }).first().click();
    await expect(page.getByText(/không tồn tại/i).first()).toBeVisible({ timeout: 10_000 });
    await box.fill('xanh1212');
    const applied = api.waitForCall('POST', '/cart/coupon');
    await page.getByRole('button', { name: /^Áp dụng$/ }).first().click();
    expect((await applied).body).toEqual({ code: 'XANH1212' });
    await expect.poll(() => w.cart().discount).toBe(43_200);

    // Thanh toán: giảm mã, miễn phí giao, dùng Điểm Xanh.
    await page.goto('/checkout');
    const body = page.locator('body');
    await expect(body).toContainText('XANH1212', { timeout: 15_000 });
    await expect(body).toContainText(money(43_200));
    await expect(body).toContainText(/Miễn phí/i);
    const quoteWithPoints = api.waitForCall('POST', '/checkout/quote');
    await page.getByRole('switch', { name: /Điểm Xanh/ }).first().click();
    await quoteWithPoints;
    const place = page.getByRole('button', { name: /Đặt hàng · / }).last();
    await expect(place).toBeEnabled({ timeout: 15_000 });
    await place.click();

    // Màn thành công, rồi "Đơn của tôi".
    await expect(page.getByText(ORDER_CODE_COD).first()).toBeVisible({ timeout: 20_000 });
    expect(w.placedBodies).toHaveLength(1);
    expect(w.placedBodies[0]).toMatchObject({ paymentMethod: 'COD', addressId: 'addr-default-1' });
    expect(api.callsTo('POST', '/checkout/place-order')).toHaveLength(1);
    expect(w.orders[0]).toMatchObject({ code: ORDER_CODE_COD, discount: 43_200, subtotal: 360_000 });

    await page.goto('/orders');
    await expect(page.getByRole('button', { name: `Đơn ${ORDER_CODE_COD}` }).first()).toBeVisible({ timeout: 15_000 });
    // Đơn đang xử lý chưa có "Mua lại".
    await expect(page.getByRole('button', { name: 'Mua lại', exact: true })).toHaveCount(0);

    // Giao xong → "Mua lại": sheet chọn dòng → thêm giỏ → /cart có đủ số lượng cũ.
    w.orders[0] = { ...w.orders[0]!, status: 'DELIVERED', paymentStatus: 'PAID' };
    await page.goto('/orders');
    const card = page.getByTestId('order-card').filter({ has: page.getByRole('button', { name: `Đơn ${ORDER_CODE_COD}` }) });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await card.getByRole('button', { name: 'Mua lại', exact: true }).click();
    const reorder = api.waitForCall('POST', '/orders/:code/repurchase');
    await page.getByRole('button', { name: /Thêm vào giỏ \(\d+\)/ }).click();
    expect((await reorder).body).toMatchObject({ items: [{ orderItemId: 'oi-1', quantity: 3 }] });
    await expect(page).toHaveURL(/\/cart$/, { timeout: 10_000 });
    await expect(page.getByText(NRC.name).first()).toBeVisible({ timeout: 15_000 });
    expect(w.lines[0]?.qty).toBe(3);

    expect(external, 'không gọi dịch vụ ngoài').toEqual([]);
  });

  test('chuyển khoản: đặt BANK_TRANSFER, màn chuyển khoản hiện mã đơn; đơn chờ thanh toán nằm trong Đơn của tôi', async ({ page, api }) => {
    const external = noExternal(page);
    const w = new World();
    install(api, w);
    await browseAndAdd(page, api);
    w.lines[0]!.qty = 3; // 360.000đ: miễn phí giao, không mã.

    await page.goto('/checkout');
    await expect(page.locator('body')).toContainText(money(360_000), { timeout: 15_000 });
    await page.getByRole('radio', { name: /Chuyển khoản/ }).click();
    const place = page.getByRole('button', { name: /Đặt hàng · / }).last();
    await expect(place).toBeEnabled({ timeout: 15_000 });
    await place.click();

    await expect.poll(() => w.placedBodies.length, { timeout: 15_000 }).toBe(1);
    expect(w.placedBodies[0]).toMatchObject({ paymentMethod: 'BANK_TRANSFER', addressId: 'addr-default-1' });
    await expect(page.getByText(ORDER_CODE_BANK).first()).toBeVisible({ timeout: 20_000 });

    await page.goto('/orders');
    await expect(page.getByRole('button', { name: `Đơn ${ORDER_CODE_BANK}` }).first()).toBeVisible({ timeout: 15_000 });
    expect(external, 'không gọi dịch vụ ngoài').toEqual([]);
  });

  test('mã dưới đơn tối thiểu bị từ chối và không đổi tổng; hàng hết không thêm được vào giỏ', async ({ page, api }) => {
    const w = new World();
    install(api, w);
    await browseAndAdd(page, api);
    await page.goto('/cart');
    await expect(page.getByText(NRC.name).first()).toBeVisible({ timeout: 15_000 });
    await page.getByText('Chọn mã', { exact: true }).click();
    await page.getByPlaceholder(/mã/i).first().fill('XANH1212');
    await page.getByRole('button', { name: /^Áp dụng$/ }).first().click();
    await expect(page.getByText(/Đơn tối thiểu/).first()).toBeVisible({ timeout: 10_000 });
    expect(w.cart().discount).toBe(0);
    expect(w.coupon).toBeNull();
    // Hàng hết (KEM): trang sản phẩm không cho thêm giỏ.
    expect(productDetail('kem-chong-nang-rau-ma')?.variations[0]?.stock).toBe(0);
    await page.goto('/product/kem-chong-nang-rau-ma');
    await expect(page.getByRole('button', { name: 'Tăng số lượng' })).toBeDisabled({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Thêm vào giỏ' })).toHaveCount(0);
    expect(api.callsTo('POST', '/cart/items')).toHaveLength(1); // chỉ lần thêm NRC ở bước trước, không có lần thêm hàng hết
  });
});
