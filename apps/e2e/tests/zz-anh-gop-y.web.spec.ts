import { mkdirSync } from 'fs';
import type { Page } from '@playwright/test';
import { expect, makeUser, mockSession, publicConfig, reply, test, type MockApi } from './support/mock-api';

/** Nhánh nháp chỉ để chụp trước/sau, không gộp. Dữ liệu giả. */
const nhan = process.env.ANH_NHAN ?? 'sau';
const sau = nhan === 'sau';
const dir = `anh-gop-y/${nhan}`;
const CODE = 'TUBU2026122900077';
const KEY = 'R'.repeat(43);

async function chup(page: Page, ten: string, full = true) {
  mkdirSync(dir, { recursive: true });
  await page.addStyleTag({ content: 'nextjs-portal{display:none}' });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${dir}/${ten}.jpg`, type: 'jpeg', quality: 75, scale: 'css', fullPage: full, animations: 'disabled' });
  const tran = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(tran, `${ten} tràn ngang`).toBeLessThanOrEqual(0);
}

const PRODUCT = {
  id: 'p-1', slug: 'dau-goi-bo-ket', brand: 'Tubu', name: 'Dầu gội bồ kết', shortDesc: '', description: '', images: [], thumbnail: null,
  basePrice: 150_000, salePrice: null, certifications: [],
  variations: [{ id: 'v-1', sku: 'V1', name: 'Chai 500ml', attributes: {}, retailPrice: 150_000, salePrice: null, stock: 20 }],
};

function khach(api: MockApi) {
  api.get('/config/public', { ...publicConfig(), freeshipThreshold: 199000, webGuestCartEnabled: true, webGuestCheckoutEnabled: true });
  api.post('/auth/refresh', reply(401, { statusCode: 401, message: 'Unauthorized' }));
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.get(`/products/${PRODUCT.slug}`, PRODUCT);
  api.allowUnmocked('GET /products', 'GET /products/:slug/related', 'GET /products/for-you', 'GET /products/best-sellers', 'GET /affiliate/me', 'POST /affiliate/touch');
}

async function gio(page: Page, api: MockApi, blocked: object) {
  khach(api);
  api.post('/checkout/guest/quote', { subtotal: 600_000, discount: 0, comboDiscount: 0, shippingFee: null, total: null, shipTo: null, codMax: 500_000, ...blocked });
  await page.addInitScript(() => localStorage.setItem('tubu.guestCart.v1', JSON.stringify([{ variationId: 'v-1', slug: 'dau-goi-bo-ket', quantity: 4, addedAt: 1 }])));
  await page.goto('/gio-hang');
  await expect(page.getByTestId('guest-cart')).toContainText('600.000', { timeout: 90_000 });
  if (sau) await expect(page.getByTestId('cart-payment-notice')).toBeVisible();
}

function taiKhoan(api: MockApi, phone: string | null) {
  const user = makeUser({ id: 'u1', fullName: 'Khách thử', phone: phone as string });
  mockSession(api, user);
  api.get('/auth/me', () => ({ ...user, ownsBrand: false }));
  api.get('/dealer/me', { status: 'NONE', isDealer: false });
  api.allowUnmocked('GET /me/addresses', 'GET /chat/summary', 'GET /me/wishlist/ids', 'GET /flash-sales/active', 'GET /affiliate/me', 'GET /brand/owner/me', 'POST /me/notifications/read-all');
}

const DON = {
  code: CODE, status: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'UNPAID', createdAt: '2026-12-29T03:00:00.000Z', deliveredAt: null,
  statusTimes: { CONFIRMED: '2026-12-29T03:20:00.000Z' }, subtotal: 300_000, discount: 0, shippingFee: 0, total: 300_000,
  items: [{ productName: PRODUCT.name, variationName: 'Chai 500ml', quantity: 2, unitPrice: 150_000, total: 300_000, isGift: false }],
  phoneMasked: '091****678', area: { ward: 'Phường Bến Thành', province: 'TP. Hồ Chí Minh' }, siblings: [], expiresAt: null,
};

const ADMIN = {
  accessToken: 'a', refreshToken: 'r',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const DON_ADMIN = {
  id: 'o1', code: CODE, status: 'CANCELLED', type: 'RETAIL', paymentMethod: 'COD', paymentStatus: 'UNPAID', subtotal: 300_000, discount: 0, shippingFee: 0, total: 300_000,
  createdAt: '2026-12-29T03:00:00.000Z', user: { id: 'g1', phone: null, fullName: null }, guestPhone: '0977000111', guestSource: 'guest', items: [],
};
const TIN = (over: object) => ({
  id: 'r1', eventType: 'order.created', recipientRole: 'buyer', status: 'RESULT_SENT', reason: null, phone: '097****111', createdAt: '2026-12-29T03:00:00.000Z',
  at: '2026-12-29T03:02:00.000Z', fallbackChannel: null, fallbackAt: null, ...over,
});

for (const width of [390, 1280]) {
  test.describe(`${width}`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 } });

    test('đơn khách', async ({ page, api }) => {
      khach(api);
      let huy = false;
      api.get('/checkout/guest/orders/:code', () => (huy ? { ...DON, status: 'CANCELLED' } : { ...DON, cancellable: true }));
      api.post('/checkout/guest/cancel', ({ call }) => {
        if ((call.body as { phone: string }).phone !== '0912345678') return reply(404, { statusCode: 404, message: 'Not Found' });
        huy = true;
        return { ...DON, status: 'CANCELLED' };
      });
      await page.goto(`/don/${CODE}#k=${KEY}`);
      await expect(page.locator('#guest-order-status')).toBeVisible({ timeout: 90_000 });
      await chup(page, `don-khach@${width}`);
      if (!sau) return;
      const nut = page.getByTestId('guest-cancel');
      expect((await nut.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await nut.click();
      await chup(page, `huy-don-hop@${width}`, false);
      await page.getByTestId('guest-cancel-phone').fill('0912345679');
      await page.getByText('Đặt nhầm sản phẩm hoặc số lượng').click();
      await page.getByTestId('guest-cancel-submit').click();
      await expect(page.getByRole('alertdialog').getByRole('alert')).toContainText('Không tìm thấy đơn khớp');
      await chup(page, `huy-don-sai-so@${width}`, false);
      await page.getByTestId('guest-cancel-phone').fill('0912345678');
      await page.getByTestId('guest-cancel-submit').click();
      await expect(page.getByTestId('guest-cancel-done')).toBeFocused();
      await chup(page, `huy-don-xong@${width}`);
    });

    test('giỏ khách, còn chuyển khoản', async ({ page, api }) => {
      await gio(page, api, { blockedPaymentMethods: { COD: 'Đơn trên 500.000đ khi chưa đăng nhập cần chuyển khoản trước. Bạn chọn Chuyển khoản nhé.' } });
      await chup(page, `gio-khach-chuyen-khoan@${width}`);
    });

    test('giỏ khách, phải đăng nhập', async ({ page, api }) => {
      await gio(page, api, { loginRequired: true, blockedPaymentMethods: { COD: 'Đơn trên 500.000đ cần đăng nhập Zalo để trả tiền khi nhận hàng.' } });
      await chup(page, `gio-khach-dang-nhap@${width}`);
    });

    test('lưu số điện thoại', async ({ page, api }) => {
      await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
      taiKhoan(api, null);
      const cau = sau
        ? 'Số này đang gắn với tài khoản khác hoặc cần Tubu Tree xác nhận, nên bạn chưa tự lưu được. Nếu là số của bạn, bạn đăng nhập tài khoản đang dùng số đó hoặc nhắn Zalo Tubu Tree nhé.'
        : 'Số điện thoại này đã liên kết với một tài khoản khác. Bạn đăng nhập đúng tài khoản đó hoặc dùng số điện thoại nhận hàng khác nhé.';
      api.patch('/me/contact-phone', reply(409, { statusCode: 409, message: cau }));
      await page.goto('/tai-khoan/ho-so');
      await page.getByLabel('Số điện thoại liên hệ').fill('0912345678', { timeout: 90_000 });
      await page.getByRole('button', { name: 'Lưu số điện thoại' }).click();
      await expect(page.getByText(cau)).toBeVisible();
      await chup(page, `luu-so@${width}`, false);
    });

    test('thông báo', async ({ page, api }) => {
      await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
      taiKhoan(api, '0901234567');
      const sentAt = '2026-12-29T03:00:00.000Z';
      const data = { order_code: CODE };
      api.get('/me/notifications', [
        { id: 'n1', templateCode: 'ORDER_CANCELLED', payload: { body: `Đơn ${CODE} đã huỷ.${sau ? ' Lý do: Đặt nhầm sản phẩm hoặc số lượng.' : ''}`, data }, status: 'SENT', sentAt },
        ...(sau
          ? [{ id: 'n2', templateCode: 'OPS_ORDER_CANCELLED_BY_CUSTOMER', payload: { body: `🚫 Khách huỷ đơn ${CODE}: 300.000đ, trả khi nhận hàng, chưa thu tiền. Lý do: Đặt nhầm sản phẩm hoặc số lượng. Nếu đang soạn hàng thì dừng lại. Vào trang quản trị → Đơn hàng để xem.`, data }, status: 'SENT', sentAt }]
          : []),
      ]);
      api.get('/me/notifications/unread-count', { count: 1 });
      await page.goto('/tai-khoan/thong-bao');
      await expect(page.getByText('đã huỷ.').locator('visible=true').first()).toBeVisible({ timeout: 90_000 });
      await chup(page, `thong-bao@${width}`, false);
    });

    test('admin tin Zalo', async ({ page, api }) => {
      await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
      api.post('/auth/refresh', ADMIN);
      api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
      api.get('/admin/config', []);
      api.get('/admin/orders/status-counts', { all: 1, byStatus: { CANCELLED: 1 } });
      api.get('/admin/orders', { data: [DON_ADMIN], meta: { page: 1, limit: 20, total: 1 } });
      api.get('/admin/orders/:id/zalo-messages', {
        orderCode: CODE,
        messages: [
          TIN({}),
          TIN({ id: 'r2', eventType: 'order.cancelled', status: 'RESULT_SKIPPED', reason: 'not_friend', fallbackChannel: 'IN_APP_ONLY', fallbackAt: '2026-12-29T04:06:00.000Z', at: '2026-12-29T04:05:00.000Z' }),
        ],
      });
      api.allowUnmocked('GET /admin/orders/:id', 'GET /admin/orders/:id/referral', 'GET /admin/orders/:id/status-history', 'GET /admin/staff', 'GET /admin/ops/health', 'GET /admin/ops/inbox');
      await page.goto('/admin?tab=orders');
      if (width < 768) await page.getByRole('button', { name: new RegExp(CODE) }).click({ timeout: 90_000 });
      else await page.getByRole('row', { name: new RegExp(CODE) }).getByRole('button', { name: 'Xem & Sửa' }).click({ timeout: 90_000 });
      const lichSu = page.getByRole('button', { name: 'Lịch sử trạng thái' });
      await expect(lichSu).toBeVisible({ timeout: 20_000 });
      if (sau) {
        await page.getByRole('button', { name: 'Tin Zalo gửi khách' }).click();
        await expect(page.getByText('Đã tới Zalo')).toBeVisible();
        await page.getByText('chỉ báo trong app').scrollIntoViewIfNeeded();
      } else await lichSu.scrollIntoViewIfNeeded();
      await chup(page, `admin-tin-zalo@${width}`, false);
    });
  });
}
