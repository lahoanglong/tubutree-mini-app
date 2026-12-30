import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { seedSession } from './support/a11y-buyer';
import { mockCheckout, mockWebCheckoutExtras } from './support/checkout-mocks';
import { expect, makeUser, mockSession, publicConfig, test, type MockApi } from './support/mock-api';

/** Khách thử lại 30/12: ghi chú giữ khi tải lại, ngày giao ngay khi chọn tỉnh, tin huỷ vào thẳng đơn, ảnh đại diện và Đăng xuất. */

const SHOTS_DIR = process.env.NAM_30_12_SHOTS_DIR;
const PIXEL = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2248%22 height=%2248%22%3E%3C/svg%3E';
const SIZES = [{ width: 390, height: 844 }, { width: 1280, height: 900 }];

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: `${SHOTS_DIR}/${name}-${page.viewportSize()!.width}.png`, fullPage: true });
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function signedIn(page: Page, api: MockApi): Promise<void> {
  mockSession(api, makeUser({ id: 'user-checkout', fullName: 'Nguyễn Văn An' }));
  api.allowUnmocked('GET /:a', 'GET /:a/:b', 'GET /:a/:b/:c', 'POST /events/:a', 'POST /events/:a/:b');
  await seedSession(page);
}

for (const size of SIZES) {
  test(`${size.width}: đã đăng nhập, tải lại Thanh toán hai lần thì ghi chú còn nguyên`, async ({ page, api }) => {
    await signedIn(page, api);
    mockWebCheckoutExtras(api);
    mockCheckout(api);
    await page.setViewportSize(size);
    await page.goto('/thanh-toan');
    const note = page.locator('[data-ds="checkout-note"] textarea');
    const long = 'Gọi trước khi giao, để ở bảo vệ toà B nếu vắng nhà';
    await note.fill(long, { timeout: 60_000 });
    for (let i = 0; i < 2; i++) {
      await page.reload();
      await expect(note).toHaveValue(long, { timeout: 30_000 });
    }
    await note.scrollIntoViewIfNeeded();
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'ghi-chu-sau-tai-lai');
  });

  test(`${size.width}: khách chưa đăng nhập mới chọn tỉnh đã thấy phí giao và ngày giao`, async ({ page, api }) => {
    api.get('/config/public', { ...publicConfig(), webGuestCartEnabled: true, webGuestCheckoutEnabled: true, shippingEta: { minDays: 2, maxDays: 4 } });
    api.get('/flash-sales/active', []);
    api.get('/flash-sales/upcoming', []);
    api.get('/geo/provinces', [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }]);
    api.get('/geo/communes', [{ code: '84_VN79_001', name: 'Bến Nghé' }]);
    api.get('/products/gce-nrc', {
      id: 'p-eta', slug: 'gce-nrc', brand: 'Tubu', name: 'Nước rửa chén bồ hòn', shortDesc: '', description: '', images: [PIXEL], thumbnail: PIXEL,
      basePrice: 89_000, salePrice: null, certifications: [],
      variations: [{ id: 'v-eta', sku: 'GCEETA', name: 'Chai 500ml', attributes: {}, retailPrice: 89_000, salePrice: null, stock: 20 }],
    });
    api.post('/checkout/guest/quote', {
      subtotal: 89_000, discount: 0, comboDiscount: 0, total: null, shippingFee: null, shipTo: null,
      shippingEstimate: 30_000, totalEstimate: 119_000, blockedPaymentMethods: {}, fulfillerKinds: ['TUBU'],
    });
    await page.addInitScript((v) => localStorage.setItem('tubu.guestCart.v1', v), JSON.stringify([{ variationId: 'v-eta', slug: 'gce-nrc', quantity: 1, addedAt: 1 }]));
    await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);
    await page.setViewportSize(size);
    await page.goto('/thanh-toan');
    const root = page.getByTestId('guest-checkout');
    await root.getByLabel('Tỉnh/Thành phố').click({ timeout: 60_000 });
    await page.getByRole('option', { name: 'TP. Hồ Chí Minh' }).click();
    // Bảng Phường/Xã tự mở sau khi chọn tỉnh: chờ thấy rồi mới đóng.
    await expect(page.getByRole('option', { name: 'Bến Nghé' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(root.getByText('Giao dự kiến', { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(root.getByText(/^\d{2}\/\d{2} – \d{2}\/\d{2}$/)).toBeVisible();
    await expect(root.getByLabel('Họ tên người nhận')).toHaveValue('');
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'ngay-giao-khi-chon-tinh');
  });

  test(`${size.width}: chạm tin đơn đã huỷ là vào thẳng đơn`, async ({ page, api }) => {
    await signedIn(page, api);
    api.get('/me/notifications', [
      { id: 'n1', templateCode: 'ORDER_CANCELLED', payload: { body: 'Đơn TUBU3012000001 đã huỷ. Lý do: Đơn thử.', data: { order_code: 'TUBU3012000001' } }, status: 'SENT', sentAt: new Date().toISOString() },
    ]);
    api.post('/me/notifications/:id/read', {});
    await page.setViewportSize(size);
    await page.goto('/tai-khoan/thong-bao');
    const item = page.getByText('Đơn TUBU3012000001 đã huỷ. Lý do: Đơn thử.');
    await expect(item).toBeVisible({ timeout: 60_000 });
    await shot(page, 'tin-huy-danh-sach');
    await item.click();
    await expect(page).toHaveURL(/\/tai-khoan\/don-hang\/TUBU3012000001$/, { timeout: 30_000 });
  });

  test(`${size.width}: bấm ảnh đại diện mở hồ sơ, ở đó có Đăng xuất`, async ({ page, api }) => {
    await signedIn(page, api);
    const me = {
      id: 'user-checkout', fullName: 'Nguyễn Văn An', email: null, avatarUrl: null, dob: null, onboarded: true, segments: [], phone: '0900000001', phoneVerified: true,
      role: 'CUSTOMER', referralCode: 'AN123', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0,
    };
    api.get('/me', me);
    api.get('/auth/me', { ...me, ownsBrand: false });
    api.get('/dealer/me', { status: 'NONE', isDealer: false });
    api.get('/me/loyalty', { tier: { name: 'Hạt Giống' }, pointsBalance: 0, pointsConvertedBalance: 0 });
    api.get('/me/coupons', []);
    api.get('/me/notifications', []);
    api.get('/config/public', publicConfig());
    api.get('/orders', { data: [], meta: { page: 1, limit: 20, total: 0 } });
    await page.setViewportSize(size);
    await page.goto('/tai-khoan');
    const avatar = page.getByRole('main').getByRole('link', { name: 'Sửa hồ sơ' });
    await expect(avatar).toBeVisible({ timeout: 60_000 });
    await shot(page, 'anh-dai-dien');
    await avatar.click();
    await expect(page).toHaveURL(/\/tai-khoan\/ho-so$/, { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Đăng xuất' })).toBeVisible({ timeout: 30_000 });
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'ho-so-dang-xuat');
  });
}
