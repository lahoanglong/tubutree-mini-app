import { BANK_FIXTURE } from './support/bank-fixture';
import { expect, makeUser, mockSession, test, type MockApi } from './support/mock-api';

/** Bảng test website (29/12), các dòng sau đặt đơn: 12, 14, 16, 19. Mọi lời gọi /api/** đi qua mock. */

const CODE = 'TUBU2026122900012';
const DETAIL_URL = new RegExp(`/tai-khoan/don-hang/${CODE}$`);

const line = (id: string, productName: string, over: Record<string, unknown> = {}) => ({
  id, variationId: `var-${id}`, productName, variationName: '500ml', productSlug: `sp-${id}`, unitPrice: 150000, quantity: 1,
  total: 150000, thumbnail: null, stock: 8, available: true, ...over,
});

const orderOf = (over: Record<string, unknown>): Record<string, unknown> => ({
  id: 'o-thu', code: CODE, status: 'CONFIRMED', subtotal: 300000, discount: 0, shippingFee: 30000, total: 330000,
  paymentMethod: 'COD', paymentStatus: 'UNPAID', createdAt: new Date(Date.now() - 2 * 864e5).toISOString(), pointsEarned: 0, pointsUsed: 0,
  shippingAddress: { recipient: 'Nguyễn Văn An', phone: '0912345678', province: 'Hà Nội', ward: 'Phường Ba Đình', street: '12 Phố Huế' },
  items: [line('dau', 'Dầu gội bồ kết Tubu', { quantity: 2, total: 300000 })],
  ...over,
});

const page1 = (data: unknown[]) => ({ data, meta: { page: 1, limit: 20, total: data.length } });
const EMPTY_CART = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 0 };

function mockBuyer(api: MockApi) {
  mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An' }));
  api.get('/me', { id: 'u1', fullName: 'Nguyễn Văn An', email: null, avatarUrl: null, dob: null, onboarded: true, segments: [], walletBalance: 0 });
  api.get('/me/notifications', []);
  api.get('/me/addresses', []);
  api.get('/me/coupons', []);
  api.get('/cart', EMPTY_CART);
  api.get('/orders/me/returns', []);
  api.get('/orders/me/refunds', []);
  api.allowUnmocked('GET /auth/me', 'GET /waste/me', 'GET /affiliate/me', 'POST /events');
}

test.describe('Bảng thử: việc sau khi đặt đơn', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: trang vẫn mở, chỉ không khôi phục phiên
      }
    });
  });

  test('bảng thử dòng 12: đơn chuyển khoản chờ tiền đổi sang COD sau khi hỏi lại, đơn sang Đang xử lý và hết đòi chuyển khoản', async ({ page, api }) => {
    mockBuyer(api);
    let order = orderOf({
      status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentDeadline: '2099-01-01T03:00:00.000Z', canCancel: true, codSwitchable: true,
    });
    api.get('/orders', ({ call }) => {
      const pending = order.status === 'PENDING_PAYMENT';
      if (call.query.get('status') === 'PENDING_PAYMENT') return page1(pending ? [order] : []);
      if (call.query.get('group') === 'processing') return page1(pending ? [] : [order]);
      return page1([order]);
    });
    api.get(`/orders/${CODE}`, () => order);
    api.get(`/payments/bank-qr/${CODE}`, {
      orderCode: CODE, amount: 330000, paymentStatus: 'UNPAID', paymentDeadline: null, bank: { ...BANK_FIXTURE }, memo: CODE,
      qrString: 'x', qrImageUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==',
    });
    api.post(`/orders/${CODE}/switch-to-cod`, () => {
      order = { ...order, status: 'CONFIRMED', paymentMethod: 'COD', paymentDeadline: null, codSwitchable: false };
      return order;
    });

    await page.goto('/tai-khoan/don-hang?tab=pending_payment');
    await page.getByRole('link', { name: `Đơn ${CODE}` }).click();
    await expect(page).toHaveURL(DETAIL_URL);
    await expect(page.getByRole('button', { name: 'Thanh toán ngay' }).first()).toBeVisible();

    const cta = page.getByRole('button', { name: 'Đổi sang trả tiền khi nhận (COD)' });
    await cta.click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Đổi sang trả tiền khi nhận?');
    await expect(dialog).toContainText('Trả 330.000đ khi nhận hàng.');
    await dialog.getByRole('button', { name: 'Giữ chuyển khoản' }).click();
    await expect(dialog).toHaveCount(0);
    expect(api.callsTo('POST', `/orders/${CODE}/switch-to-cod`)).toHaveLength(0);

    await cta.click();
    const sent = api.waitForCall('POST', `/orders/${CODE}/switch-to-cod`);
    await page.getByRole('alertdialog').getByRole('button', { name: 'Đổi sang COD' }).click();
    expect((await sent).body).toEqual({});

    await expect(page.getByTestId('cod-switch-done')).toHaveText('Đã đổi sang trả tiền khi nhận. Đơn đã được xác nhận.');
    await expect(page.getByTestId('status-hero').getByRole('heading', { level: 2 })).toHaveText('Đã xác nhận');
    await expect(page.getByText('Khi nhận hàng (COD)', { exact: true })).toBeVisible();
    await expect(cta).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Thanh toán ngay' })).toHaveCount(0);
    await expect(page.locator('#order-pay-panel')).toHaveCount(0);

    await page.goto('/tai-khoan/don-hang?tab=processing');
    await expect(page.getByRole('link', { name: `Đơn ${CODE}` })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Thanh toán ngay' })).toHaveCount(0);
  });

  test('bảng thử dòng 14: huỷ đơn COD có mã giảm giá và Điểm Xanh, chọn lý do, báo đã huỷ và đơn nằm ở mục Đã huỷ/hoàn', async ({ page, api }) => {
    mockBuyer(api);
    let order = orderOf({
      discount: 23000, total: 307000, couponCode: 'GIAM20K', couponDiscount: 20000, pointsUsed: 3000, pointsDiscount: 3000, canCancel: true,
    });
    api.get('/orders', ({ call }) => {
      const cancelled = order.status === 'CANCELLED';
      if (call.query.get('group') === 'processing') return page1(cancelled ? [] : [order]);
      if (call.query.get('group') === 'closed') return page1(cancelled ? [order] : []);
      return page1([order]);
    });
    api.get(`/orders/${CODE}`, () => order);
    api.post(`/orders/${CODE}/cancel`, () => {
      order = { ...order, status: 'CANCELLED', canCancel: false };
      return order;
    });

    await page.goto('/tai-khoan/don-hang?tab=processing');
    await page.getByRole('link', { name: `Đơn ${CODE}` }).click();
    await expect(page).toHaveURL(DETAIL_URL);
    await expect(page.getByText('Mã giảm giá (GIAM20K)')).toBeVisible();
    await expect(page.getByText('Điểm Xanh (3.000 điểm)')).toBeVisible();

    await page.getByRole('button', { name: 'Huỷ đơn' }).click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByRole('button', { name: 'Huỷ đơn' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Bạn chọn lý do huỷ giúp Tubu nhé');
    expect(api.callsTo('POST', `/orders/${CODE}/cancel`)).toHaveLength(0);

    await dialog.getByRole('radio', { name: 'Đổi ý, không muốn mua nữa' }).check();
    const sent = api.waitForCall('POST', `/orders/${CODE}/cancel`);
    await dialog.getByRole('button', { name: 'Huỷ đơn' }).click();
    expect((await sent).body).toEqual({ cancelReasonCode: 'CHANGED_MIND' });

    // Câu này không nhắc tới mã giảm giá; việc trả mã và điểm thật nằm ở máy chủ, mock không chứng minh được.
    await expect(page.getByText('Đã huỷ đơn hàng. Hàng, điểm và tiền đã dùng cho đơn này được hoàn lại theo quy định.')).toBeVisible();
    await expect(page.getByTestId('status-hero').getByRole('heading', { level: 2 })).toHaveText('Đã huỷ');
    await expect(page.getByRole('button', { name: 'Huỷ đơn' })).toHaveCount(0);

    await page.goto('/tai-khoan/don-hang?tab=closed');
    const card = page.getByTestId('order-card').filter({ hasText: CODE });
    await expect(card.getByText('Đã huỷ', { exact: true })).toBeVisible();
  });

  test('bảng thử dòng 16: đơn đã huỷ bấm "Mua lại đơn này" thì báo món hết hàng, giỏ có đúng phân loại và số lượng', async ({ page, api }) => {
    mockBuyer(api);
    const order = orderOf({
      status: 'CANCELLED', subtotal: 319000, total: 349000,
      items: [
        line('dau', 'Dầu gội bồ kết Tubu', { quantity: 2, total: 300000 }),
        line('xa', 'Xà phòng Tubu tạm hết', { variationName: '100g', unitPrice: 19000, total: 19000, stock: 0, available: false }),
      ],
    });
    let added = false;
    api.get('/orders', ({ call }) => page1(call.query.get('group') === 'closed' ? [order] : []));
    api.get(`/orders/${CODE}`, order);
    api.get('/cart', () =>
      added
        ? {
            ...EMPTY_CART, subtotal: 300000, itemCount: 1,
            items: [{ id: 'c1', variationId: 'var-dau', productName: 'Dầu gội bồ kết Tubu', variationName: '500ml', slug: 'sp-dau', thumbnail: null, unitPrice: 150000, quantity: 2, stock: 8, total: 300000 }],
          }
        : EMPTY_CART,
    );
    api.post(`/orders/${CODE}/repurchase`, () => {
      added = true;
      return {
        ...EMPTY_CART,
        results: [
          { orderItemId: 'dau', status: 'added', addedQuantity: 2 },
          { orderItemId: 'xa', status: 'skipped', addedQuantity: 0, reason: 'OUT_OF_STOCK' },
        ],
      };
    });

    await page.goto('/tai-khoan/don-hang?tab=closed');
    await page.getByRole('link', { name: `Đơn ${CODE}` }).click();
    await expect(page).toHaveURL(DETAIL_URL);

    const sent = api.waitForCall('POST', `/orders/${CODE}/repurchase`);
    await page.getByRole('button', { name: 'Mua lại đơn này' }).click();
    expect((await sent).body).toEqual({
      items: [{ orderItemId: 'dau', quantity: 2 }, { orderItemId: 'xa', quantity: 1 }],
      addSource: 'repurchase',
    });

    // Còn món không thêm được thì trang ở lại để khách đọc, giỏ mở bằng "Xem giỏ".
    const notice = page.getByRole('status').filter({ hasText: 'Đã thêm 2 món vào giỏ' });
    await expect(notice).toContainText('Chưa thêm đủ: Xà phòng Tubu tạm hết (hết hàng)');
    await notice.getByRole('link', { name: 'Xem giỏ' }).click();
    await expect(page).toHaveURL(/\/gio-hang$/);
    const cartLine = page.getByTestId('cart-line');
    await expect(cartLine).toHaveCount(1);
    await expect(cartLine).toHaveAttribute('data-variation-id', 'var-dau');
    await expect(cartLine.getByText('500ml', { exact: true })).toBeVisible();
    await expect(cartLine.locator('[aria-live="polite"]')).toHaveText('2');
  });

  test('bảng thử dòng 19: đơn đã giao gửi yêu cầu đổi/trả kèm món, lý do, hình và được báo khi nào có phản hồi', async ({ page, api }) => {
    mockBuyer(api);
    const order = orderOf({
      status: 'DELIVERED', deliveredAt: new Date(Date.now() - 864e5).toISOString(),
      items: [
        line('dau', 'Dầu gội bồ kết Tubu'),
        line('rua', 'Nước rửa chén Tubu'),
      ],
    });
    api.get(`/orders/${CODE}`, order);
    api.post(`/orders/${CODE}/return-estimate`, {
      isFull: false, goods: 150000, shipping: 0, refund: 150000, pointsUsedBack: 0, moneyRefundable: true,
    });
    api.post(`/orders/${CODE}/return-request`, {
      id: 'ret-1', orderId: 'o-thu', reason: 'Chai bị nứt khi nhận', reasonCode: 'DAMAGED', status: 'REQUESTED', adminNote: null,
      items: [{ orderItemId: 'dau', quantity: 1, refundAmount: 150000 }], createdAt: new Date().toISOString(),
    });

    await page.goto(`/tai-khoan/don-hang/${CODE}`);
    await page.getByRole('button', { name: 'Thêm thao tác' }).click();
    await page.getByRole('group', { name: 'Thao tác với đơn' }).getByRole('button', { name: 'Yêu cầu đổi/trả' }).click();

    const form = page.locator('form[aria-labelledby="return-form-title"]');
    await form.getByRole('checkbox', { name: /Dầu gội bồ kết Tubu/ }).check();
    await form.getByRole('radio', { name: 'Bể vỡ, móp méo khi vận chuyển' }).check();
    await form.getByLabel('Mô tả thêm').fill('Chai bị nứt khi nhận');
    // Web không tải ảnh lên qua chữ ký: trình duyệt nén thành data URL rồi gửi trong body.
    await form.getByLabel('Chọn ảnh minh chứng').setInputFiles({
      name: 'chai-nut.png',
      mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
    });
    await expect(form.getByAltText('Ảnh minh chứng 1')).toBeVisible();

    const sent = api.waitForCall('POST', `/orders/${CODE}/return-request`);
    await form.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    expect((await sent).body).toEqual({
      reasonCode: 'DAMAGED',
      reason: 'Chai bị nứt khi nhận',
      images: [expect.stringMatching(/^data:image\/jpeg;base64,/)],
      items: [{ orderItemId: 'dau', quantity: 1 }],
      refundMethod: 'WALLET',
    });
    await expect(page.getByText('Đã gửi yêu cầu đổi/trả. Tubu sẽ phản hồi trong 24 giờ.')).toBeVisible();
    await expect(form).toHaveCount(0);
  });
});
