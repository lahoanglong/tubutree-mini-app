import type { APIRequestContext, Page } from '@playwright/test';
import type { OrderDTO } from '@tubutree/shared-types';
import { captureVietQrImage, expectQrImage, mockBankQr, SHORT_BANK, SHORT_COD, vnd } from './support/pre-submit';
import { CHECKOUT_ADDRESS, CHECKOUT_QUOTE, placedOrderFor } from './support/checkout-mocks';
import { mockWorld } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';
import { serverGuestCheckoutReady, setServerGuestCheckout } from './support/guest-checkout-flag';
import { expect, publicConfig, reply, test, type MockApi } from './support/mock-api';
import { mockOrderZalo, ORDER_ZALO_RECIPIENT_STATUS } from './support/order-zalo-mocks';
import { assertProductOnCi, singleVariationProduct } from './support/pdp-product';

/**
 * Các dòng 4, 8, 11, 49, 50 trong bảng thử tay (đặt đơn). Mọi lời gọi /api/** từ trình duyệt đi qua mock: không đơn thật, không chuyển tiền.
 * Ca dòng 4 còn đọc một sản phẩm và bật cờ đặt hàng không đăng nhập ở API của DB tạm, vì trang sản phẩm và `/don` dựng ở máy chủ.
 */
const NOTE = 'Đơn thử, không giao';

test.beforeEach(async ({ page }, testInfo) => {
  await page.setViewportSize(testInfo.project.name === 'Web Customer Mobile' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
});

const placeButton = (page: Page) => page.getByRole('button', { name: /^(Đặt hàng|Thử lại) · / }).filter({ visible: true });
const noteBox = (page: Page) => page.getByRole('textbox', { name: /Lời nhắn cho Tubu/ });

/** Kho đơn giả: một Idempotency-Key một đơn (như máy chủ), danh sách lọc theo đúng `status`/`group` trang gửi lên. */
function mockOrderStore(api: MockApi) {
  const byKey = new Map<string, OrderDTO>();
  const all = () => [...byKey.values()];
  const save = (key: string, body: Record<string, unknown>): OrderDTO => {
    const found = byKey.get(key);
    if (found) return found;
    const bank = body.paymentMethod === 'BANK_TRANSFER';
    const code = bank ? SHORT_BANK : SHORT_COD;
    const order: OrderDTO = {
      ...placedOrderFor(body),
      id: `id-${code}-${byKey.size}`,
      code,
      ...(bank ? { paymentDeadline: '2099-01-01T03:00:00.000Z', canCancel: true } : {}),
    };
    byKey.set(key, order);
    return order;
  };
  api.get('/orders', ({ call }) => {
    const status = call.query.get('status');
    const group = call.query.get('group');
    const data = all().filter((o) => {
      if (status) return o.status === status;
      if (group === 'processing') return o.status === 'CONFIRMED' || o.status === 'PACKED';
      if (group === 'closed') return o.status === 'CANCELLED' || o.status === 'RETURNED';
      return true;
    });
    return { data, meta: { page: 1, limit: 20, total: data.length } };
  });
  api.get('/orders/:code', ({ params }) => all().find((o) => o.code === params.code) ?? reply(404, { statusCode: 404, message: 'Không tìm thấy đơn hàng.' }));
  api.get('/orders/me/returns', []);
  return { save, all };
}

test('bảng thử dòng 8, 50: đặt COD kèm ghi chú và đồng ý Zalo, bấm Đặt hàng hai lần chỉ ra một đơn, đơn nằm ở Đang xử lý', async ({ page, api }) => {
  await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve());
  mockOrderZalo(api, true, ORDER_ZALO_RECIPIENT_STATUS);
  const store = mockOrderStore(api);
  // Giữ phản hồi tới sau cú bấm thứ hai: trả ngay thì màn đặt xong thay nút trước khi cú bấm đó tới.
  let release!: () => void;
  const answered = new Promise<void>((resolve) => (release = resolve));
  api.post('/checkout/place-order', async ({ call }) => {
    await answered;
    return store.save(call.headers['idempotency-key']!, call.body as Record<string, unknown>);
  });
  const sent: unknown[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/checkout/place-order')) sent.push(r.postDataJSON());
  });

  await page.goto('/thanh-toan');
  await expect(placeButton(page)).toBeEnabled({ timeout: 20_000 });
  await expect(page.getByRole('radio', { name: /Thanh toán khi nhận hàng/ })).toBeChecked();
  await noteBox(page).fill(NOTE);
  const zalo = page.getByRole('checkbox', { name: /Nhận hành trình đơn hàng qua Zalo/ });
  await expect(zalo).not.toBeChecked();
  await page.locator('label').filter({ has: zalo }).click();
  await expect(zalo).toBeChecked();

  await placeButton(page).dblclick();
  await expect(page.locator('button[aria-busy="true"]').filter({ visible: true })).toHaveText('Đang đặt hàng…');
  release();

  await expect(page.getByText('Cảm ơn bạn đã chọn Tubu').filter({ visible: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(SHORT_COD).filter({ visible: true }).first()).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ addressId: CHECKOUT_ADDRESS.id, paymentMethod: 'COD', note: NOTE, orderZaloConsent: true });

  const listed = api.waitForCall('GET', '/orders');
  await page.goto('/tai-khoan/don-hang?tab=processing');
  expect((await listed).query.get('group')).toBe('processing');
  await expect(page.getByRole('tab', { name: /Đang xử lý/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('order-card')).toHaveCount(1);
  await expect(page.getByRole('link', { name: `Đơn ${SHORT_COD}` })).toBeVisible();
});

test('bảng thử dòng 49: rớt mạng khi đặt thì báo rõ, có mạng lại bấm lần nữa gửi cùng khoá và Đơn của tôi không quá một đơn', async ({ page, api }) => {
  await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve());
  const store = mockOrderStore(api);
  api.post('/checkout/place-order', ({ call }) => store.save(call.headers['idempotency-key']!, call.body as Record<string, unknown>));
  let offline = true;
  const dropped: { key: string; body: Record<string, unknown> }[] = [];
  await page.route('**/api/checkout/place-order', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST' || !offline) return route.fallback();
    const attempt = { key: request.headers()['idempotency-key']!, body: request.postDataJSON() as Record<string, unknown> };
    dropped.push(attempt);
    // Trường hợp xấu nhất của rớt mạng: máy chủ đã ghi đơn rồi mới mất đường về. Gửi lại mà đổi khoá là thành đơn thứ hai.
    store.save(attempt.key, attempt.body);
    return route.abort('internetdisconnected');
  });

  await page.goto('/thanh-toan');
  await expect(placeButton(page)).toBeEnabled({ timeout: 20_000 });
  await noteBox(page).fill(NOTE);
  await placeButton(page).click();

  const alert = page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({ visible: true });
  await expect(alert).toContainText('Mất kết nối. Kiểm tra mạng rồi thử lại nhé.');
  await expect(alert).toContainText('Đơn có thể đã được ghi nhận');
  await expect(placeButton(page)).toHaveText(/^Thử lại · /);
  expect(dropped).toHaveLength(1);
  expect(dropped[0]!.key).toBeTruthy();

  offline = false;
  await placeButton(page).click();
  await expect(page.getByText('Cảm ơn bạn đã chọn Tubu').filter({ visible: true })).toBeVisible({ timeout: 15_000 });

  const resent = api.callsTo('POST', '/checkout/place-order');
  expect(resent).toHaveLength(1);
  expect(resent[0]!.headers['idempotency-key']).toBe(dropped[0]!.key);
  expect(resent[0]!.body).toEqual(dropped[0]!.body);
  expect(store.all()).toHaveLength(1);

  await page.goto('/tai-khoan/don-hang');
  await expect(page.getByRole('link', { name: `Đơn ${SHORT_COD}` })).toBeVisible();
  await expect(page.getByTestId('order-card')).toHaveCount(1);
});

test('bảng thử dòng 11: đặt chuyển khoản, rời trang, mở lại từ Chờ thanh toán và Thanh toán ngay thấy QR đúng số tiền, nội dung là mã đơn', async ({ page, api }, testInfo) => {
  await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve());
  const store = mockOrderStore(api);
  api.post('/checkout/place-order', ({ call }) => store.save(call.headers['idempotency-key']!, call.body as Record<string, unknown>));
  mockBankQr(api, CHECKOUT_QUOTE.total);
  await captureVietQrImage(page);

  await page.goto('/thanh-toan');
  await expect(placeButton(page)).toBeEnabled({ timeout: 20_000 });
  await page.getByLabel('Chuyển khoản ngân hàng').check();
  await placeButton(page).click();
  await expect(page).toHaveURL(new RegExp(`/thanh-toan/chuyen-khoan/${SHORT_BANK}$`), { timeout: 15_000 });
  expect(api.callsTo('POST', '/checkout/place-order')[0]!.body).toMatchObject({ paymentMethod: 'BANK_TRANSFER' });

  const listed = api.waitForCall('GET', '/orders');
  await page.goto('/tai-khoan/don-hang?tab=pending_payment');
  expect((await listed).query.get('status')).toBe('PENDING_PAYMENT');
  await expect(page.getByTestId('order-card')).toHaveCount(1);
  await page.getByRole('link', { name: `Đơn ${SHORT_BANK}` }).click();
  await expect(page).toHaveURL(new RegExp(`/tai-khoan/don-hang/${SHORT_BANK}$`), { timeout: 15_000 });
  await page.getByTestId('order-action-bar').getByRole('button', { name: 'Thanh toán ngay' }).click();
  // Điện thoại sang trang QR riêng; từ md khung QR nằm ngay trong chi tiết đơn và nút chỉ cuộn tới đó.
  if (testInfo.project.name === 'Web Customer Mobile') {
    await expect(page).toHaveURL(new RegExp(`/thanh-toan/chuyen-khoan/${SHORT_BANK}$`), { timeout: 15_000 });
  }

  const card = page.locator('[data-bank-card]').filter({ visible: true });
  await expect(card.getByText(vnd(CHECKOUT_QUOTE.total)).filter({ visible: true })).toBeVisible({ timeout: 15_000 });
  await expect(card.getByTestId('memo-note')).toContainText(`Giữ nguyên nội dung ${SHORT_BANK}`);
  const qr = card.locator('img[alt="VietQR"]');
  await expect(qr).toBeVisible();
  expectQrImage(await qr.getAttribute('src'), SHORT_BANK, CHECKOUT_QUOTE.total);
  expect(store.all()).toHaveLength(1);
});

test.describe('bảng thử dòng 4 (khách chưa đăng nhập)', () => {
  const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
  const PROVINCE = { code: '84_VN79', name: 'TP. Hồ Chí Minh' };
  const WARD = { code: '84_VN7901', name: 'Phường Bến Thành' };
  const CODE = 'TUBU2026122900004';
  const SHIPPING = 19_000;

  interface Detail {
    slug: string;
    name: string;
    thumbnail: string | null;
    variations: { id: string; name: string; retailPrice: number; salePrice: number | null; stock: number }[];
  }

  async function inStockProduct(request: APIRequestContext): Promise<Detail | null> {
    const p = await singleVariationProduct(request, 50, 1);
    assertProductOnCi(p, 'sản phẩm một phân loại còn hàng');
    if (!p) return null;
    const r = await request.get(`${API_ORIGIN}/api/products/${encodeURIComponent(p.slug)}`).catch(() => null);
    return r?.ok() ? ((await r.json()) as Detail) : null;
  }

  function mockGuestShop(api: MockApi, d: Detail) {
    const v = d.variations[0]!;
    const unit = v.salePrice ?? v.retailPrice;
    const quote = {
      flashNotice: false,
      blockedPaymentMethods: {},
      codMax: unit + SHIPPING,
      subtotal: unit,
      discount: 0,
      comboDiscount: 0,
      shippingFee: SHIPPING,
      total: unit + SHIPPING,
      items: [{ id: v.id, variationId: v.id, productName: d.name, variationName: v.name, slug: d.slug, thumbnail: d.thumbnail, unitPrice: unit, quantity: 1, total: unit }],
    };
    api.get('/config/public', {
      ...publicConfig(),
      freeshipThreshold: unit + 1_000_000,
      webGuestCartEnabled: true,
      webGuestCheckoutEnabled: true,
      loginZaloFirst: true,
    });
    api.get('/flash-sales/active', []);
    api.get('/flash-sales/upcoming', []);
    api.get(`/products/${d.slug}`, d);
    api.get(`/products/${d.slug}/related`, []);
    api.get(`/products/${d.slug}/bought-together`, []);
    api.get('/products/for-you', []);
    api.get(`/products/${d.slug}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [] });
    api.get('/geo/provinces', [PROVINCE]);
    api.get('/geo/communes', [WARD]);
    api.allowUnmocked('GET /affiliate/me', 'GET /products/:slug/reviews/can-review', 'POST /coupons/preview', 'GET /coupons/available', 'POST /affiliate/touch', 'GET /me/wishlist/ids', 'GET /products', 'GET /dang-nhap', 'GET /flash-sales/me/allowance', 'POST /events');
    api.post('/checkout/guest/quote', quote);
    api.post('/checkout/guest/orders', { code: CODE, status: 'CONFIRMED', paymentMethod: 'COD', total: quote.total, codes: [CODE], keyAccepted: true });
    api.get('/checkout/guest/orders/:code', {
      code: CODE,
      status: 'CONFIRMED',
      paymentMethod: 'COD',
      paymentStatus: 'UNPAID',
      createdAt: new Date().toISOString(),
      deliveredAt: null,
      statusTimes: {},
      subtotal: quote.subtotal,
      discount: 0,
      shippingFee: SHIPPING,
      total: quote.total,
      items: [{ productName: d.name, variationName: v.name, quantity: 1, unitPrice: unit, total: unit, isGift: false }],
      phoneMasked: '091****678',
      area: { ward: WARD.name, province: PROVINCE.name },
      siblings: [],
      expiresAt: null,
    });
    return { variationId: v.id, total: quote.total };
  }

  test.afterEach(async ({ request }) => {
    await setServerGuestCheckout(request, false);
  });

  test('bảng thử dòng 4: thêm món từ trang sản phẩm, qua giỏ sang thanh toán, đặt COD không cần đăng nhập và có mã đơn', async ({ page, api, request }, testInfo) => {
    test.setTimeout(90_000);
    const d = await inStockProduct(request);
    test.skip(!d, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
    test.skip(!(await serverGuestCheckoutReady(testInfo.config.workers)), 'trang /don đọc cờ ở máy chủ: cần DB tạm của web-gate.sh (hoặc job CI) và một worker');
    const shop = mockGuestShop(api, d!);

    await page.goto(`/san-pham/${d!.slug}`);
    const add = page.locator('[data-testid="pdp-add-to-cart"]:visible').first();
    await expect(add).toBeEnabled({ timeout: 30_000 });
    await add.click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('tubu.guestCart.v1'))).toContain(shop.variationId);

    await page.goto('/gio-hang');
    await expect(page.locator('[data-testid="cart-line"]:visible')).toHaveAttribute('data-state', 'ok', { timeout: 20_000 });
    await page.locator('[data-testid="guest-cart-login"]:visible').click();
    await page.waitForURL('**/thanh-toan', { timeout: 20_000 });

    const form = page.getByTestId('guest-checkout');
    await expect(form).toBeVisible({ timeout: 15_000 });
    await form.getByLabel('Họ tên người nhận').fill('Nguyễn Văn An');
    await form.getByLabel('Số điện thoại', { exact: true }).fill('0912345678');
    await form.getByLabel('Tỉnh/Thành phố').click();
    await page.getByRole('option', { name: PROVINCE.name }).click();
    await page.getByRole('option', { name: WARD.name }).click();
    await form.getByLabel('Số nhà, tên đường').fill('12 Lê Lợi');
    await form.getByLabel('Ghi chú cho đơn (không bắt buộc)').fill(NOTE);
    const place = page.locator('[data-testid="guest-place-order"]:visible');
    await expect(place).toHaveText(`Đặt hàng · ${vnd(shop.total)}`, { timeout: 20_000 });
    await expect(place).toBeEnabled();
    await setServerGuestCheckout(request, true);
    await place.click();

    await page.waitForURL(new RegExp(`/don/${CODE}#k=[A-Za-z0-9_-]{43}$`), { timeout: 20_000 });
    await expect(page.getByText(CODE, { exact: true }).filter({ visible: true }).first()).toBeVisible({ timeout: 15_000 });
    const placed = api.callsTo('POST', '/checkout/guest/orders');
    expect(placed).toHaveLength(1);
    expect(placed[0]!.body).toMatchObject({
      lines: [{ variationId: shop.variationId, quantity: 1 }],
      address: { recipient: 'Nguyễn Văn An', phone: '0912345678', provinceCode: PROVINCE.code, wardCode: WARD.code, street: '12 Lê Lợi' },
      paymentMethod: 'COD',
      note: NOTE,
      expectedTotal: shop.total,
    });
    expect(placed[0]!.headers.authorization).toBeUndefined();
  });
});
