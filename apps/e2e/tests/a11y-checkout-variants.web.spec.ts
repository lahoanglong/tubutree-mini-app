import type { APIRequestContext, Page } from '@playwright/test';
import { expect, publicConfig, reply, test, type MockApi } from './support/mock-api';
import { STATES, mockWorld, type CheckoutState } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';
import { bankQrFor } from './support/bank-fixture';
import { captureVietQrImage, SHORT_BANK } from './support/pre-submit';
import { assertProductOnCi, singleVariationProduct } from './support/pdp-product';
import { findingsAt } from './support/a11y-probe';

/**
 * R69: soát a11y + tràn ngang /thanh-toan ở 320, 360 và 1280px cho các biến thể R67 chưa đo: khách vãng lai, giỏ có hoa, chuyển khoản (chọn phương thức và trang QR),
 * mã giảm giá (đang áp và lỗi) và trạng thái lỗi (mất mạng khi đặt, giá đổi). Mỗi ca đo axe mọi mức, tràn ngang, chữ bị cắt, nút/ô không tên, vùng chạm ≥ 44px (chỉ 320/360).
 * Mọi lời gọi API là mock; "giỏ có hoa" chỉ mock cấu hình công khai trong trình duyệt, không bật cờ nào ở máy chủ. Đặt R69_SHOTS_DIR2 để chụp ảnh từng ca.
 */
const SHOTS = process.env.R69_SHOTS_DIR2;
const WIDTHS = [320, 360, 1280] as const;
const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
const GUEST_CART_KEY = 'tubu.guestCart.v1';

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'tự đặt khổ, chỉ chạy một lần');
});

const heightOf = (w: number) => (w >= 1000 ? 800 : 740);
const state = (over: Partial<CheckoutState>): CheckoutState => ({ key: 'r69', name: 'r69', ready: () => undefined, ...over });
const stateByKey = (key: string): CheckoutState => STATES.find((s) => s.key === key)!;

async function runState(page: Page, api: MockApi, s: CheckoutState, width: number): Promise<void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  await mockWorld(api, page, 'web', s, gate);
  await page.setViewportSize({ width, height: heightOf(width) });
  await page.goto('/thanh-toan');
  await s.ready(page, 'web');
  await s.act?.(page, 'web', { release });
  release();
}

const measure = (page: Page, name: string, width: number) => findingsAt(page, name, { shotDir: SHOTS, tapTargets: width < 1000 });

const TUBU = { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' };
const FLOWER_SF = { kind: 'MERCHANT', storefrontId: 'sf-flower', name: 'La Vie Est Belle' };
const flowerLine = { id: 'flower', variationId: 'var-flower', productName: 'Bó hồng đỏ', variationName: 'Loại thường', slug: 'lveb-bo-hong-do', thumbnail: null, unitPrice: 300000, quantity: 1, stock: 20, weight: 300, total: 300000, flowerLine: true, fulfiller: FLOWER_SF };
const tubuLine = { id: 'tubu', variationId: 'var-tubu', productName: 'Nước rửa chén Tubu', variationName: 'Loại thường', slug: 'nuoc-rua-chen-tubu', thumbnail: null, unitPrice: 65000, quantity: 1, stock: 20, weight: 300, total: 65000, fulfiller: TUBU };
const shipment = (key: string, fulfiller: object, ln: { id: string; total: number }, fee: number) => ({ key, fulfiller, itemIds: [ln.id], subtotal: ln.total, discount: 0, shippingFee: fee, total: ln.total + fee });

const FLOWER_STATE = state({
  key: 'flower-cart',
  world: (w) => {
    const items = [tubuLine, flowerLine];
    const shipments = [shipment('TUBU', TUBU, tubuLine, 19000), shipment('MERCHANT:sf-flower', FLOWER_SF, flowerLine, 30000)];
    w.cart = { items, couponCode: null, subtotal: 365000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 2 } as never;
    w.quote = {
      subtotal: 365000, discount: 0, comboDiscount: 0, pointsUsed: 0, pointsDiscount: 0, pointsMax: 0, shippingFee: 49000, total: 414000, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0, shipments,
      blockedPaymentMethods: { BANK_TRANSFER: 'Đơn gồm hàng do nhiều nơi giao nên chỉ thanh toán được khi nhận hàng (COD) hoặc bằng Ví Tubu.' },
    } as never;
  },
  routes: (api) => api.get('/config/public', publicConfig({ zoneCutoff: '21:00', flowerZoneEnabled: true, zoneCards: [{ key: 'food', slug: 'cho-deli' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' } })),
});

const COUPON_STATE = state({
  key: 'coupon-applied',
  world: (w) => {
    w.cart.couponCode = 'GIAM50K';
    w.cart.discount = 50000;
    w.quote = { ...w.quote, discount: 50000, total: w.quote.subtotal - 50000 + w.quote.shippingFee };
  },
});

for (const width of WIDTHS) {
  test.describe(`/thanh-toan ${width}px`, () => {
    test(`cơ bản (đối chứng)`, async ({ page, api }) => {
      await runState(page, api, stateByKey('normal'), width);
      expect(await measure(page, `tt-${width}-co-ban`, width)).toEqual([]);
    });

    test(`giỏ có hoa`, async ({ page, api }) => {
      await runState(page, api, FLOWER_STATE, width);
      await expect(page.getByLabel('Tên người nhận hoa').locator('visible=true').first()).toBeVisible({ timeout: 20_000 });
      expect(await measure(page, `tt-${width}-gio-co-hoa`, width)).toEqual([]);
    });

    test(`mã giảm giá đang áp`, async ({ page, api }) => {
      await runState(page, api, COUPON_STATE, width);
      expect(await measure(page, `tt-${width}-ma-dang-ap`, width)).toEqual([]);
    });

    test(`mã giảm giá lỗi`, async ({ page, api }) => {
      await runState(page, api, stateByKey('coupon-error'), width);
      expect(await measure(page, `tt-${width}-ma-loi`, width)).toEqual([]);
    });

    test(`chuyển khoản: chọn phương thức`, async ({ page, api }) => {
      await runState(page, api, stateByKey('bank-transfer'), width);
      expect(await measure(page, `tt-${width}-chuyen-khoan-chon`, width)).toEqual([]);
    });

    test(`chuyển khoản: trang QR`, async ({ page, api }) => {
      await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve());
      api.get('/payments/bank-qr/:code', ({ params }) => bankQrFor(params.code!, 149_000, {}));
      await captureVietQrImage(page);
      await page.setViewportSize({ width, height: heightOf(width) });
      await page.goto(`/thanh-toan/chuyen-khoan/${SHORT_BANK}`);
      await expect(page.locator('img[alt="VietQR"]')).toBeVisible({ timeout: 20_000 });
      expect(await measure(page, `tt-${width}-chuyen-khoan-qr`, width)).toEqual([]);
    });

    test(`lỗi: mất mạng khi đặt`, async ({ page, api }) => {
      await runState(page, api, stateByKey('offline'), width);
      expect(await measure(page, `tt-${width}-loi-mat-mang`, width)).toEqual([]);
    });

    test(`lỗi: giá đổi`, async ({ page, api }) => {
      await runState(page, api, stateByKey('price-changed'), width);
      expect(await measure(page, `tt-${width}-loi-gia-doi`, width)).toEqual([]);
    });

    test(`lỗi: báo giá không tải được`, async ({ page, api }) => {
      await runState(page, api, state({ key: 'quote-500', routes: (a) => a.post('/checkout/quote', reply(500, { statusCode: 500, message: 'lỗi giả lập' })) }), width);
      await page.waitForTimeout(800);
      expect(await measure(page, `tt-${width}-loi-bao-gia`, width)).toEqual([]);
    });

    test(`khách vãng lai`, async ({ page, api, request }) => {
      const d = await guestProduct(request);
      test.skip(!d, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
      mockGuest(api, d!);
      await page.addInitScript(([k, v]) => localStorage.setItem(k!, v!), [GUEST_CART_KEY, JSON.stringify([{ variationId: d!.variations[0]!.id, slug: d!.slug, quantity: 1, addedAt: 1 }])]);
      await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);
      await page.setViewportSize({ width, height: heightOf(width) });
      await page.goto('/thanh-toan');
      await expect(page.getByTestId('guest-checkout')).toBeVisible({ timeout: 20_000 });
      // Báo giá về thì thanh Đặt hàng cao thêm một dòng, ResizeObserver mới nới phần chừa đáy trang: đo giữa hai việc đó thì dòng đồng ý chưa cuộn lên hết được.
      // Bài này đo trang đã yên; khách đang ở sát đáy đúng lúc phí về vẫn phải cuộn thêm một chút.
      const bar = page.getByTestId('sticky-bar');
      await expect(bar).toContainText('Gồm phí giao');
      await expect
        .poll(() => bar.evaluate((el) => Math.ceil(el.getBoundingClientRect().height) - parseFloat(getComputedStyle(document.body).paddingBottom)), { message: 'đáy trang chừa đúng bằng chiều cao thanh Đặt hàng' })
        .toBe(0);
      expect(await measure(page, `tt-${width}-khach-vang-lai`, width)).toEqual([]);
    });
  });
}

interface GuestDetail {
  slug: string;
  name: string;
  thumbnail: string | null;
  variations: { id: string; name: string; retailPrice: number; salePrice: number | null; stock: number }[];
}

async function guestProduct(request: APIRequestContext): Promise<GuestDetail | null> {
  const p = await singleVariationProduct(request);
  assertProductOnCi(p, 'sản phẩm một phân loại');
  if (!p || (p.variations[0]?.stock ?? 0) <= 0) return null;
  const r = await request.get(`${API_ORIGIN}/api/products/${encodeURIComponent(p.slug)}`).catch(() => null);
  return r?.ok() ? ((await r.json()) as GuestDetail) : null;
}

function mockGuest(api: MockApi, d: GuestDetail): void {
  const v = d.variations[0]!;
  const unit = v.salePrice ?? v.retailPrice;
  api.get('/config/public', { ...publicConfig(), freeshipThreshold: 199000, webGuestCartEnabled: true, webGuestCheckoutEnabled: true, loginZaloFirst: true });
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.get(`/products/${d.slug}`, d);
  api.get(`/products/${d.slug}/related`, []);
  api.get(`/products/${d.slug}/bought-together`, []);
  api.get('/geo/provinces', [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }]);
  api.get('/geo/communes', [{ code: '84_VN7901', name: 'Phường Bến Thành' }]);
  api.post('/checkout/guest/quote', {
    flashNotice: false, blockedPaymentMethods: {}, codMax: 500000, subtotal: unit, discount: 0, comboDiscount: 0, shippingFee: 19000, total: unit + 19000,
    items: [{ id: v.id, variationId: v.id, productName: d.name, variationName: v.name, slug: d.slug, thumbnail: d.thumbnail, unitPrice: unit, quantity: 1, total: unit }],
  });
  api.allowUnmocked('GET /affiliate/me', 'POST /coupons/preview', 'GET /coupons/available', 'POST /affiliate/touch', 'GET /me/wishlist/ids', 'GET /products', 'POST /events', 'GET /cart', 'GET /me/coupons', 'GET /search/suggest', 'GET /products/best-sellers', 'GET /products/for-you', 'GET /products/:slug');
}
