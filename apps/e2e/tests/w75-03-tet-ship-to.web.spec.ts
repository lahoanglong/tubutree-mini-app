import type { Page, TestInfo } from '@playwright/test';
import { test, expect, publicConfig, type MockApi } from './support/mock-api';
import { HOME_PUBLIC, mockMergedHome } from './support/home-merged';
import { mockSeasonHome } from './support/christmas-home';
import { CHECKOUT_ADDRESS } from './support/checkout-mocks';
import { onlyLineQuantity } from './support/guest-lines';
import { footerCart } from './support/cart-footer-mocks';
import { smallestTap, smallestTextPx, w7503Shot } from './support/readable-sizes';

/**
 * Web, tubu-w75-03, cùng luồng với w75-03-tet-ship-to.miniapp.spec.ts (trình duyệt mock toàn bộ API; khổ 360px ở project điện thoại, 1280px ở project máy tính):
 * - Tết Xanh ở Trang chủ: cây mai + hàng đếm ngày, đèn lồng chỉ ở khổ điện thoại; rung → "Mở lì xì" gọi điểm danh một lần; chữ ≥12px, nút ≥44px.
 * - Dòng "Giao tới …" ở giỏ: khách đăng nhập lấy địa chỉ mặc định (chạm mở Sổ địa chỉ); khách chưa đăng nhập lấy phường, tỉnh từ báo giá giỏ
 *   (`shipTo`, chạm mở Thanh toán để đổi địa chỉ), thiết bị chưa có địa chỉ thì mời chọn địa chỉ.
 * Có W75_03_SHOTS_DIR thì chụp ảnh.
 */
const TET_NOW = new Date('2026-11-30T22:00:00+07:00');
const USER = {
  id: 'u-w7503', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
  pointsBalance: 60, pointsConvertedBalance: 0, walletBalance: 0,
};

/** 360px ở project điện thoại, 1280px ở project máy tính (không chạy trùng). */
function widthFor(testInfo: TestInfo): number {
  return testInfo.project.name.includes('Mobile') ? 360 : 1280;
}

async function signedIn(page: Page, api: MockApi): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('tubu_web_session', '1');
    } catch {
      // không có localStorage: spec chạy tiếp, chỉ không có phiên khôi phục
    }
  });
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: USER }));
  api.get('/me', () => USER);
  api.get('/me/notifications/unread-count', { count: 0 });
  api.get('/me/subscriptions', []);
  api.get('/me/wishlist/ids', []);
  api.get('/me/coupons', []);
}

test('Trang chủ Tết Xanh: cây mai, đếm ngày; rung → mở lì xì một lần; chữ ≥12px, nút ≥44px', async ({ page, api }, testInfo) => {
  const width = widthFor(testInfo);
  await page.clock.setFixedTime(TET_NOW);
  await page.setViewportSize({ width, height: width < 768 ? 780 : 900 });
  await signedIn(page, api);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 350000, itemCount: 0 });
  mockMergedHome(api);
  const tet = mockSeasonHome(api, 'tet');
  // Trang chủ web lấy cấu hình công khai từ request gộp `/home` (lib/home-feed.ts).
  api.get('/home', { ...HOME_PUBLIC, publicConfig: { ...HOME_PUBLIC.publicConfig, seasonalTheme: 'tet' } });
  await page.goto('/');

  const hero = page.getByTestId('tet-hero');
  await expect(hero).toBeVisible({ timeout: 15_000 });
  // Phiên khôi phục xong mới bấm: đăng nhập về giữa lúc cây đang rung thì cây về đầu (như thẻ Noel). Chỉ khách đã đăng nhập mới hỏi điểm danh.
  await expect.poll(() => api.callsTo('GET', '/me/daily-check-in').length, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId('christmas-hero')).toHaveCount(0);
  const garland = page.getByTestId('tet-garland');
  if (width < 768) await expect(garland).toBeVisible();
  else await expect(garland).toBeHidden();
  const row = page.getByTestId('tet-season-row');
  await expect(row).toContainText('Còn 67 ngày đến Tết');
  await expect(row).toHaveAttribute('href', '/bo-qua-tang');

  expect(await smallestTextPx(hero)).toBeGreaterThanOrEqual(12);
  const [tap, name] = await smallestTap(hero);
  expect(tap, `nút nhỏ nhất "${name}"`).toBeGreaterThanOrEqual(44);
  await hero.scrollIntoViewIfNeeded();
  await w7503Shot(page, `tet-web-${width}-1-start`);

  const cta = page.getByTestId('tet-cta');
  await expect(cta).toHaveText('Rung mai hái lộc');
  await cta.click();
  await expect(cta).toHaveText('Mở lì xì');
  await w7503Shot(page, `tet-web-${width}-2-shaken`);
  await cta.click();
  await expect(hero).toContainText('Đã hái lộc hôm nay', { timeout: 10_000 });
  expect(tet.posts()).toBe(1);
  await w7503Shot(page, `tet-web-${width}-3-opened`);
});

const shipTo = (page: Page) => page.getByTestId('cart-ship-to');

async function expectRowSized(page: Page, width: number): Promise<void> {
  const box = (await shipTo(page).boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(await smallestTextPx(shipTo(page))).toBeGreaterThanOrEqual(12);
}

test.describe('Giỏ web: dòng "Giao tới …"', () => {
  test('khách đăng nhập: địa chỉ mặc định, chạm mở Sổ địa chỉ', async ({ page, api }, testInfo) => {
    const width = widthFor(testInfo);
    await signedIn(page, api);
    api.get('/config/public', { ...publicConfig(), freeshipThreshold: 200_000 });
    const cart = footerCart({ lines: 2, reached: false });
    api.get('/cart', { ...cart, items: cart.items.map((l) => ({ ...l, weight: 600 })) });
    api.get('/flash-sales/active', []);
    api.get('/me/addresses', [{ ...CHECKOUT_ADDRESS, id: 'addr-other', ward: 'Phường Hải Châu', province: 'Thành phố Đà Nẵng', isDefault: false }, CHECKOUT_ADDRESS]);
    api.allowUnmocked('POST /coupons/preview', 'GET /coupons/available');
    await page.setViewportSize({ width, height: width < 768 ? 780 : 900 });
    await page.goto('/gio-hang');

    await expect(shipTo(page)).toHaveAttribute('data-state', 'known', { timeout: 30_000 });
    await expect(shipTo(page)).toHaveText(/^Giao tới Phường Sài Gòn, TP\. Hồ Chí Minh/);
    await expect(shipTo(page)).toHaveAttribute('href', '/tai-khoan/dia-chi');
    await expectRowSized(page, width);
    await w7503Shot(page, `ship-to-web-${width}-signed-in`);
  });

  const PRODUCT = {
    id: 'prod-w7503',
    slug: 'nuoc-rua-chen-w7503',
    name: 'Nước Rửa Chén Sinh Học Tubu 500ml',
    brand: 'Tubu',
    thumbnail: null,
    images: [],
    description: 'Nước rửa chén sinh học.',
    variations: [{ id: 'var-w7503', name: 'Hương Chanh Gừng', retailPrice: 65000, salePrice: null, stock: 50, attributes: {} }],
  };

  async function guestCart(page: Page, api: MockApi, shipToArea: { ward: string; province: string } | null): Promise<void> {
    api.get('/config/public', { ...publicConfig(), freeshipThreshold: 199000, webGuestCartEnabled: true, webGuestCheckoutEnabled: true });
    api.get('/flash-sales/active', []);
    api.get('/flash-sales/upcoming', []);
    api.get(`/products/${PRODUCT.slug}`, PRODUCT);
    api.post('/checkout/guest/quote', ({ call }) => {
      const q = onlyLineQuantity(call.body, PRODUCT.variations[0]!.id);
      const subtotal = 65000 * q;
      return { flashNotice: false, blockedPaymentMethods: {}, codMax: 500000, subtotal, discount: 0, comboDiscount: 0, shippingFee: shipToArea ? 19000 : null, total: shipToArea ? subtotal + 19000 : null, items: [], shipTo: shipToArea };
    });
    api.allowUnmocked('GET /affiliate/me', 'POST /affiliate/touch', 'GET /me/wishlist/ids', 'GET /products', 'POST /coupons/preview', 'GET /coupons/available');
    const line = { variationId: PRODUCT.variations[0]!.id, slug: PRODUCT.slug, quantity: 1, addedAt: 1 };
    await page.addInitScript(
      ([k, value]) => {
        try {
          if (!localStorage.getItem(k!)) localStorage.setItem(k!, value!);
        } catch {
          // không có localStorage: giỏ trống
        }
      },
      ['tubu.guestCart.v1', JSON.stringify([line])],
    );
    // Giỏ khách ghi món luôn đặt kèm cookie này (lib/guest-cart/store.ts); thiếu nó middleware phục vụ bản dựng sẵn giỏ trống.
    await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);
  }

  test('khách chưa đăng nhập, thiết bị đã có địa chỉ: phường, tỉnh từ báo giá; chạm mở Thanh toán', async ({ page, api }, testInfo) => {
    const width = widthFor(testInfo);
    await guestCart(page, api, { ward: 'Phường Bến Thành', province: 'TP. Hồ Chí Minh' });
    await page.setViewportSize({ width, height: width < 768 ? 780 : 900 });
    await page.goto('/gio-hang');

    await expect(shipTo(page)).toHaveAttribute('data-state', 'known', { timeout: 30_000 });
    await expect(shipTo(page)).toHaveText(/^Giao tới Phường Bến Thành, TP\. Hồ Chí Minh/);
    await expect(shipTo(page)).toHaveAttribute('href', '/thanh-toan');
    await expectRowSized(page, width);
    await w7503Shot(page, `ship-to-web-${width}-guest-known`);
  });

  test('khách chưa đăng nhập, thiết bị chưa có địa chỉ: mời chọn địa chỉ', async ({ page, api }, testInfo) => {
    const width = widthFor(testInfo);
    await guestCart(page, api, null);
    await page.setViewportSize({ width, height: width < 768 ? 780 : 900 });
    await page.goto('/gio-hang');

    await expect(shipTo(page)).toHaveAttribute('data-state', 'pick', { timeout: 30_000 });
    await expect(shipTo(page)).toHaveText('Chọn địa chỉ giao hàng');
    await expectRowSized(page, width);
    await w7503Shot(page, `ship-to-web-${width}-guest-pick`);
  });
});
