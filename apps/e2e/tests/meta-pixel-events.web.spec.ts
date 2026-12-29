import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect, publicConfig, type MockApi } from './support/mock-api';
import { serverGuestCheckoutReady, setServerGuestCheckout } from './support/guest-checkout-flag';
import { onlyLineQuantity } from './support/guest-lines';
import { assertProductOnCi, singleVariationProduct } from './support/pdp-product';
import { asRealBrowser } from './support/real-browser';

/**
 * R69: Meta Pixel gửi đúng ViewContent (trang sản phẩm), AddToCart (Thêm vào giỏ), InitiateCheckout (vào thanh toán, đủ báo giá), Purchase (đặt xong).
 * fbevents.js được giả: mọi lệnh `fbq('track', …)` đi vào một hàm của spec (exposeFunction) nên còn nguyên cả khi trang đổi sang /don. Không gọi facebook.com thật.
 * Phần server của Next gọi API thật (sản phẩm một phân loại trong DB e2e); mọi lời gọi từ trình duyệt đi qua mock.
 */
const PIXEL_ID = '1689967375869335';
const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
const GUEST_CART_KEY = 'tubu.guestCart.v1';
const PROVINCE = { code: '84_VN79', name: 'TP. Hồ Chí Minh' };
const WARD = { code: '84_VN7901', name: 'Phường Bến Thành' };
const CODE = 'TUBU2026111800042';

const FAKE_FBEVENTS = `
  (function () {
    var f = window.fbq;
    f.callMethod = function () {
      var a = Array.prototype.slice.call(arguments);
      if (a[0] === 'track' && window.__tubuPixelSink) window.__tubuPixelSink(JSON.stringify(a));
    };
    (f.queue || []).forEach(function (q) { f.callMethod.apply(f, Array.prototype.slice.call(q)); });
    f.queue = [];
  })();
`;

interface Detail {
  slug: string;
  name: string;
  thumbnail: string | null;
  variations: { id: string; sku: string; name: string; retailPrice: number; salePrice: number | null; stock: number }[];
}

interface TrackCall {
  name: string;
  params: { content_type?: string; content_ids?: string[]; contents?: { id: string; quantity: number; item_price: number }[]; num_items?: number; value?: number; currency?: string };
}

async function inStockProduct(request: APIRequestContext): Promise<Detail | null> {
  const p = await singleVariationProduct(request);
  assertProductOnCi(p, 'sản phẩm một phân loại');
  if (!p || (p.variations[0]?.stock ?? 0) <= 0) return null;
  const r = await request.get(`${API_ORIGIN}/api/products/${encodeURIComponent(p.slug)}`).catch(() => null);
  const d = r?.ok() ? ((await r.json()) as Detail) : null;
  return d?.variations[0]?.sku ? d : null;
}

const unitOf = (d: Detail) => d.variations[0]!.salePrice ?? d.variations[0]!.retailPrice;
const visible = (page: Page, testId: string) => page.locator(`[data-testid="${testId}"]:visible`).first();

/** Giả fbevents.js và gom mọi `fbq('track', …)` của trang vào mảng trả về. */
async function capturePixel(page: Page): Promise<TrackCall[]> {
  const calls: TrackCall[] = [];
  await page.exposeFunction('__tubuPixelSink', (json: string) => {
    const [, name, params] = JSON.parse(json) as [string, string, TrackCall['params']];
    calls.push({ name, params });
  });
  await page.route(/connect\.facebook\.net\/.*fbevents\.js/, (route) => route.fulfill({ contentType: 'application/javascript', body: FAKE_FBEVENTS }));
  await page.route(/www\.facebook\.com\/tr/, (route) => route.fulfill({ status: 204, body: '' }));
  return calls;
}

function quoteFor(d: Detail, quantity: number) {
  const v = d.variations[0]!;
  const subtotal = unitOf(d) * quantity;
  const shippingFee = subtotal >= 199000 ? 0 : 19000;
  return {
    flashNotice: false,
    blockedPaymentMethods: {},
    codMax: 500000,
    subtotal,
    discount: 0,
    comboDiscount: 0,
    shippingFee,
    total: subtotal + shippingFee,
    items: [{ id: v.id, variationId: v.id, productName: d.name, variationName: v.name, slug: d.slug, thumbnail: d.thumbnail, unitPrice: unitOf(d), quantity, total: subtotal }],
  };
}

function mockShop(api: MockApi, d: Detail, pixelId: string): void {
  api.get('/config/public', { ...publicConfig(), metaPixelId: pixelId, freeshipThreshold: 199000, webGuestCartEnabled: true, webGuestCheckoutEnabled: true, loginZaloFirst: true });
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.get(`/products/${d.slug}`, d);
  api.get(`/products/${d.slug}/related`, []);
  api.get(`/products/${d.slug}/bought-together`, []);
  api.get('/products/for-you', []);
  api.get(`/products/${d.slug}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [] });
  api.get('/geo/provinces', [PROVINCE]);
  api.get('/geo/communes', [WARD]);
  api.allowUnmocked('GET /affiliate/me', 'GET /products/:slug/reviews/can-review', 'POST /coupons/preview', 'GET /coupons/available', 'POST /affiliate/touch', 'GET /me/wishlist/ids', 'GET /products', 'POST /events', 'GET /cart', 'GET /me/coupons', 'GET /search/suggest', 'GET /products/best-sellers', 'GET /checkout/guest/orders/:code');
}

function mockGuestOrders(api: MockApi, d: Detail): void {
  api.post('/checkout/guest/quote', ({ call }) => quoteFor(d, onlyLineQuantity(call.body, d.variations[0]!.id)));
  api.post('/checkout/guest/orders', ({ call }) => {
    const body = call.body as { paymentMethod: 'COD' | 'BANK_TRANSFER' };
    return { code: CODE, status: 'CONFIRMED', paymentMethod: body.paymentMethod, total: quoteFor(d, onlyLineQuantity(body, d.variations[0]!.id)).total, codes: [CODE], keyAccepted: true };
  });
}

async function seedGuestCart(page: Page, d: Detail, quantity: number): Promise<void> {
  const line = { variationId: d.variations[0]!.id, slug: d.slug, quantity, addedAt: 1 };
  await page.addInitScript(([k, value]) => localStorage.setItem(k!, value!), [GUEST_CART_KEY, JSON.stringify([line])]);
  await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);
}

/** Tên sự kiện mua hàng; PageView (R57, đã có spec riêng) không tính. */
const names = (calls: TrackCall[]) => calls.map((c) => c.name).filter((n) => n !== 'PageView');

test.describe('Meta Pixel: ViewContent / AddToCart / InitiateCheckout / Purchase (R69)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'Web Admin', 'Chỉ khách');
    await asRealBrowser(page);
    await page.setViewportSize(testInfo.project.name === 'Web Customer Mobile' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  });
  test.afterEach(async ({ request }) => {
    await setServerGuestCheckout(request, false);
  });

  test('trang sản phẩm: ViewContent một lần (SKU, giá), bấm Thêm vào giỏ → AddToCart, chưa có Purchase', async ({ page, api, request }) => {
    const d = await inStockProduct(request);
    test.skip(!d, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
    mockShop(api, d!, PIXEL_ID);
    const calls = await capturePixel(page);
    const sku = d!.variations[0]!.sku;

    await page.goto(`/san-pham/${d!.slug}`);
    await expect.poll(() => names(calls)).toContain('ViewContent');
    const view = calls.find((c) => c.name === 'ViewContent')!;
    expect(view.params).toMatchObject({ content_type: 'product', content_ids: [sku], currency: 'VND' });
    expect(view.params.value).toBe(unitOf(d!));
    expect(names(calls)).toEqual(['ViewContent']);

    const add = visible(page, 'pdp-add-to-cart');
    await expect(add).toBeEnabled({ timeout: 30_000 });
    await add.click();
    await expect.poll(() => names(calls)).toContain('AddToCart');
    const added = calls.find((c) => c.name === 'AddToCart')!;
    expect(added.params).toMatchObject({ content_type: 'product', content_ids: [sku], num_items: 1, currency: 'VND', value: unitOf(d!) });
    expect(added.params.contents).toEqual([{ id: sku, quantity: 1, item_price: unitOf(d!) }]);
    expect(names(calls).filter((n) => n === 'AddToCart')).toHaveLength(1);
    expect(names(calls)).not.toContain('Purchase');
    expect(JSON.stringify(calls)).not.toMatch(/phone|email|address|@/i);
  });

  test('thanh toán khách vãng lai: InitiateCheckout một lần khi có báo giá (tổng thật), Purchase một lần sau khi đặt xong', async ({ page, api, request }, testInfo) => {
    const d = await inStockProduct(request);
    test.skip(!d, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
    test.skip(!(await serverGuestCheckoutReady(testInfo.config.workers)), 'cần DB tạm của web-gate.sh (cờ đặt hàng không đăng nhập ở máy chủ)');
    mockShop(api, d!, PIXEL_ID);
    mockGuestOrders(api, d!);
    const calls = await capturePixel(page);
    await seedGuestCart(page, d!, 1);
    const total = quoteFor(d!, 1).total;

    await page.goto('/thanh-toan');
    const form = page.getByTestId('guest-checkout');
    await expect(form).toBeVisible({ timeout: 15_000 });
    await form.getByLabel('Họ tên người nhận').fill('Nguyễn Văn An');
    await form.getByLabel('Số điện thoại', { exact: true }).fill('0912345678');
    await form.getByLabel('Tỉnh/Thành phố').click();
    await page.getByRole('option', { name: PROVINCE.name }).click();
    await page.getByRole('option', { name: WARD.name }).click();
    await expect(form.getByLabel('Phường/Xã')).toContainText(WARD.name);
    await form.getByLabel('Số nhà, tên đường').fill('12 Lê Lợi');

    await expect.poll(() => names(calls)).toContain('InitiateCheckout');
    const init = calls.find((c) => c.name === 'InitiateCheckout')!;
    // Giỏ khách chưa đăng nhập chỉ có số lượng (không SKU): content_ids rỗng là hành vi hiện tại, ghi ở r69-done.md.
    expect(init.params).toMatchObject({ content_type: 'product', num_items: 1, currency: 'VND', value: total });
    expect(names(calls)).not.toContain('Purchase');

    const place = visible(page, 'guest-place-order');
    await expect(place).toBeEnabled({ timeout: 15_000 });
    await setServerGuestCheckout(request, true);
    await place.click();
    await page.waitForURL(new RegExp(`/don/${CODE}`), { timeout: 20_000 });
    await expect.poll(() => names(calls)).toContain('Purchase');
    const bought = calls.find((c) => c.name === 'Purchase')!;
    expect(bought.params).toMatchObject({ content_type: 'product', num_items: 1, currency: 'VND', value: total });
    expect(names(calls).filter((n) => n === 'InitiateCheckout')).toHaveLength(1);
    expect(names(calls).filter((n) => n === 'Purchase')).toHaveLength(1);
    expect(JSON.stringify(calls)).not.toMatch(/phone|email|address|Nguyễn|Lê Lợi|0912345678|@/i);
  });

  test('ID để trống: không sự kiện nào đi ra dù khách xem và thêm giỏ', async ({ page, api, request }) => {
    const d = await inStockProduct(request);
    test.skip(!d, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
    mockShop(api, d!, '');
    const calls = await capturePixel(page);
    const facebook: string[] = [];
    page.on('request', (r) => {
      if (/facebook\.(com|net)\//.test(r.url())) facebook.push(r.url());
    });
    await page.goto(`/san-pham/${d!.slug}`);
    const add = visible(page, 'pdp-add-to-cart');
    await expect(add).toBeEnabled({ timeout: 30_000 });
    await add.click();
    await page.waitForTimeout(1000);
    expect(calls).toEqual([]);
    expect(facebook).toEqual([]);
  });
});
