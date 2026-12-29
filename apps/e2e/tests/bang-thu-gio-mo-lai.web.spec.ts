import type { Page } from '@playwright/test';
import { expect, makeUser, mockSession, publicConfig, test, type MockApi } from './support/mock-api';

/**
 * Bảng test website (29/12), dòng 51: hai món trong giỏ khách, đóng trang mở lại rồi đăng nhập, món còn đủ và không nhân đôi. Giỏ khách chỉ lưu
 * phân loại và số lượng (lib/guest-cart/store.ts); tên, giá lấy lại từ GET /products/:slug.
 */

const PRODUCTS = [
  { slug: 'sp-thu-dau-goi', variationId: 'var-thu-dau', name: 'Dầu gội bồ kết Tubu', price: 150000 },
  { slug: 'sp-thu-rua-chen', variationId: 'var-thu-rua', name: 'Nước rửa chén Tubu', price: 100000 },
];
const EMPTY_CART = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 0 };

function mockShop(api: MockApi): void {
  api.get('/config/public', { ...publicConfig(), webGuestCartEnabled: true });
  for (const p of PRODUCTS) {
    api.get(`/products/${p.slug}`, {
      id: p.slug, slug: p.slug, brand: 'Tubu', name: p.name, shortDesc: '', description: '', images: [], thumbnail: null, basePrice: p.price, salePrice: null,
      certifications: [], variations: [{ id: p.variationId, sku: p.variationId, name: '500ml', attributes: {}, retailPrice: p.price, salePrice: null, stock: 20 }],
    });
  }
  api.allowUnmocked('GET /:a', 'GET /:a/:b', 'GET /:a/:b/:c', 'POST /events/:a', 'POST /events/:a/:b', 'POST /coupons/preview');
}

const lines = (page: Page) => page.locator('[data-testid="cart-line"]:visible');

test('bảng thử dòng 51: hai món trong giỏ, đóng trang mở lại còn đủ, đăng nhập xong mỗi món đúng một phần', async ({ page, api }) => {
  mockShop(api);
  const stored = PRODUCTS.map((p, i) => ({ variationId: p.variationId, slug: p.slug, quantity: 1, addedAt: i + 1 }));
  // Cookie đi kèm giỏ khách: thiếu nó middleware phục vụ bản dựng sẵn giỏ trống của /gio-hang.
  await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);
  await page.goto('/gio-hang');
  await page.evaluate((v) => localStorage.setItem('tubu.guestCart.v1', v), JSON.stringify(stored));
  await page.reload();
  await expect(lines(page)).toHaveCount(2, { timeout: 20_000 });

  // Đóng hẳn trang rồi mở trang mới cùng trình duyệt: không còn gì trong bộ nhớ, chỉ còn localStorage và cookie.
  const reopened = await page.context().newPage();
  await reopened.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => api.handle(route),
  );
  await page.close();
  await reopened.goto('/gio-hang');
  await expect(lines(reopened)).toHaveCount(2, { timeout: 20_000 });
  for (const p of PRODUCTS) await expect(lines(reopened).filter({ hasText: p.name })).toHaveCount(1);

  const user = makeUser({ id: 'u-gio-thu' });
  mockSession(api, user);
  // mockSession đăng ký lại /config/public không có cờ giỏ khách: thiếu dòng này đăng nhập xong không gộp giỏ.
  api.get('/config/public', { ...publicConfig(), webGuestCartEnabled: true });
  api.post('/auth/zalo-oauth', { accessToken: 'e2e-token', refreshToken: '', user });
  const inCart = new Map<string, number>();
  const serverCart = () => {
    const items = PRODUCTS.filter((p) => inCart.has(p.variationId)).map((p) => ({
      id: `line-${p.variationId}`, variationId: p.variationId, productName: p.name, variationName: '500ml', slug: p.slug, thumbnail: null,
      unitPrice: p.price, quantity: inCart.get(p.variationId)!, stock: 20, total: p.price * inCart.get(p.variationId)!,
    }));
    const subtotal = items.reduce((s, i) => s + i.total, 0);
    return { ...EMPTY_CART, items, subtotal, itemCount: items.reduce((s, i) => s + i.quantity, 0) };
  };
  api.get('/cart', serverCart);
  api.post('/cart/items', ({ call }) => {
    const body = call.body as { variationId: string; quantity: number };
    inCart.set(body.variationId, (inCart.get(body.variationId) ?? 0) + body.quantity);
    return serverCart();
  });
  await reopened.evaluate(() => {
    localStorage.setItem('tubu_zalo_attempts', JSON.stringify([{ state: 'e2e-state', verifier: 'e2e-verifier', at: Date.now(), to: '/', link: null }]));
  });
  await reopened.goto('/dang-nhap/callback?code=e2e-code&state=e2e-state');
  await reopened.waitForURL('**/gio-hang', { timeout: 20_000 });

  await expect(lines(reopened)).toHaveCount(2, { timeout: 15_000 });
  await reopened.reload();
  await expect(lines(reopened)).toHaveCount(2, { timeout: 15_000 });
  for (const p of PRODUCTS) await expect(lines(reopened).filter({ hasText: p.name }).locator('[aria-live="polite"]')).toHaveText('1');
  expect(api.callsTo('POST', '/cart/items').map((c) => c.body)).toEqual(PRODUCTS.map((p) => ({ variationId: p.variationId, quantity: 1 })));
  expect(await reopened.evaluate(() => localStorage.getItem('tubu.guestCart.v1'))).toBeNull();
  await reopened.close();
});
