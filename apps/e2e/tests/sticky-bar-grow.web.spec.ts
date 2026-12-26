import type { APIRequestContext, Page } from '@playwright/test';
import { expect, publicConfig, test, type MockApi } from './support/mock-api';
import { assertProductOnCi, singleVariationProduct } from './support/pdp-product';

/**
 * Thanh dính đáy cao thêm lúc khách đang ở sát đáy trang (phí giao vừa về, hiện dòng báo): dòng cuối không được nằm dưới thanh, dù chỉ một khung hình,
 * và không được hở thêm khoảng trắng. Thanh toán khách vãng lai đi đúng luồng thật; giỏ và trang món dùng chung thanh đó nên chèn một dòng vào thanh.
 * Chạy ở Chromium và WebKit: Safari không tự neo cuộn như Chrome.
 */
const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
const GUEST_CART_KEY = 'tubu.guestCart.v1';
const EXTRA = 29;

interface Detail {
  slug: string;
  name: string;
  thumbnail: string | null;
  variations: { id: string; name: string; retailPrice: number; salePrice: number | null; stock: number }[];
}

async function product(request: APIRequestContext): Promise<Detail | null> {
  const p = await singleVariationProduct(request);
  const r = p && (p.variations[0]?.stock ?? 0) > 0 ? await request.get(`${API_ORIGIN}/api/products/${encodeURIComponent(p.slug)}`) : null;
  const usable = r?.ok() ? p : null;
  assertProductOnCi(usable, 'sản phẩm một phân loại còn hàng');
  return usable && r ? ((await r.json()) as Detail) : null;
}

/** `quoteGate`: báo giá chỉ về khi lời hứa này xong. */
async function mockGuest(page: Page, api: MockApi, d: Detail, quoteGate: Promise<void> = Promise.resolve(), comboDiscount = 0): Promise<void> {
  const v = d.variations[0]!;
  const unit = v.salePrice ?? v.retailPrice;
  api.get('/config/public', { ...publicConfig(), freeshipThreshold: 199_000, webGuestCartEnabled: true, webGuestCheckoutEnabled: true, loginZaloFirst: true });
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.get(`/products/${d.slug}`, d);
  api.get(`/products/${d.slug}/related`, []);
  api.get(`/products/${d.slug}/bought-together`, []);
  api.get(`/products/${d.slug}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [] });
  api.get('/products', { data: [], meta: { page: 1, limit: 12, total: 0 } });
  api.get('/products/for-you', []);
  api.get('/geo/provinces', [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }]);
  api.get('/geo/communes', [{ code: '84_VN7901', name: 'Phường Bến Thành' }]);
  api.post('/checkout/guest/quote', async () => {
    await quoteGate;
    return {
      flashNotice: false, blockedPaymentMethods: {}, codMax: 500_000, subtotal: unit, discount: 0, comboDiscount, shippingFee: 19_000, total: unit + 19_000 - comboDiscount,
      items: [{ id: v.id, variationId: v.id, productName: d.name, variationName: v.name, slug: d.slug, thumbnail: d.thumbnail, unitPrice: unit, quantity: 1, total: unit }],
    };
  });
  api.allowUnmocked('GET /affiliate/me', 'POST /coupons/preview', 'GET /coupons/available', 'POST /affiliate/touch', 'GET /me/wishlist/ids', 'POST /events', 'GET /cart', 'GET /me/coupons', 'GET /search/suggest', 'GET /products/best-sellers', 'GET /products/:slug/reviews/can-review', 'GET /checkout/shipping-estimate', 'GET /img', 'POST /csp-report');
  await page.addInitScript(([k, value]) => localStorage.setItem(k!, value!), [GUEST_CART_KEY, JSON.stringify([{ variationId: v.id, slug: d.slug, quantity: 1, addedAt: 1 }])]);
  await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);
}

const bar = (page: Page) => page.getByTestId('sticky-bar');

interface Frame {
  bar: number;
  gap: number;
}

/**
 * Cuộn tới đáy rồi ghi, ở MỖI khung hình, khoảng từ đáy nội dung tới mép trên của thanh: âm là chữ bị thanh che, dương là khoảng trắng thừa.
 * Đọc trong một ResizeObserver mới tạo ở mỗi khung hình: nó luôn báo một lần, sau observer của thanh (tạo trước) và ngay trước khi vẽ, nên đọc đúng thứ khách thấy.
 * Đừng đọc ở setTimeout hay MessageChannel: chúng có thể chạy giữa lúc React đổi thanh và lần vẽ kế, khi trang chưa kịp cuộn bù và khách cũng chưa thấy gì.
 */
async function watchBottom(page: Page): Promise<void> {
  await page.evaluate(() => {
    const doc = document.documentElement;
    const el = document.querySelector<HTMLElement>('[data-testid="sticky-bar"]')!;
    doc.scrollTop = doc.scrollHeight;
    const seen: Frame[] = [];
    (window as unknown as { __seen: Frame[] }).__seen = seen;
    const onFrame = () => {
      const beforePaint = new ResizeObserver(() => {
        beforePaint.disconnect();
        const box = el.getBoundingClientRect();
        const contentBottom = doc.scrollHeight - parseFloat(getComputedStyle(document.body).paddingBottom) - doc.scrollTop;
        seen.push({ bar: Math.round(box.height), gap: Math.round(box.top - contentBottom) });
        requestAnimationFrame(onFrame);
      });
      beforePaint.observe(el);
    };
    requestAnimationFrame(onFrame);
  });
  await page.waitForTimeout(200);
  await expect.poll(async () => (await framesSeen(page)).length, { message: 'có khung hình trước khi thanh cao thêm' }).toBeGreaterThan(2);
}

const framesSeen = (page: Page) => page.evaluate(() => (window as unknown as { __seen: Frame[] }).__seen);

async function expectBottomKept(page: Page): Promise<void> {
  await page.waitForTimeout(300);
  // Máy chậm chỉ vẽ vài khung hình trong 300 ms: chờ đủ khung hình có thanh mới, không tính theo đồng hồ.
  await expect
    .poll(async () => (await framesSeen(page)).filter((s, _, all) => s.bar > all[0]!.bar + 10).length, { message: 'có khung hình sau khi thanh cao thêm' })
    .toBeGreaterThan(5);
  const seen = await framesSeen(page);
  expect(seen.length).toBeGreaterThan(5);
  expect(seen.at(-1)!.bar, 'thanh có cao thêm').toBeGreaterThan(seen[0]!.bar + 10);
  const off = [...new Set(seen.filter((s) => Math.abs(s.gap) > 1).map((s) => `thanh ${s.bar}px, lệch ${s.gap}px`))];
  expect(off, 'khung hình nào đáy nội dung cũng nằm sát mép trên của thanh').toEqual([]);
}

test.describe('Thanh dính đáy cao thêm lúc khách ở sát đáy', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
  });

  for (const combo of [0, 5_000]) test(`thanh toán khách vãng lai: phí giao về${combo ? ' kèm dòng giảm combo' : ''}, dòng đồng ý vẫn thấy đủ`, async ({ page, api, request }) => {
    const d = await product(request);
    test.skip(!d, 'API e2e chưa có sản phẩm một phân loại còn hàng');
    let release: () => void = () => undefined;
    await mockGuest(page, api, d!, new Promise<void>((r) => (release = r)), combo);
    await page.goto('/thanh-toan');
    await expect(page.getByTestId('guest-checkout')).toBeVisible({ timeout: 20_000 });
    await expect(bar(page)).toBeVisible();
    await page.waitForTimeout(800);
    await expect(bar(page)).not.toContainText('Gồm phí giao');
    await watchBottom(page);
    release();
    await expect(bar(page)).toContainText('Gồm phí giao');
    if (combo) await expect(page.getByTestId('guest-checkout')).toContainText('combo');
    await expectBottomKept(page);
    const consent = (await page.locator('[data-testid="order-consent"]:visible').boundingBox())!;
    const top = (await bar(page).boundingBox())!.y;
    expect(consent.y + consent.height, 'dòng đồng ý nằm trên thanh Đặt hàng').toBeLessThanOrEqual(top + 0.5);
  });

  for (const screen of ['giỏ hàng', 'trang món'] as const) {
    test(`${screen}: thanh thêm một dòng, nội dung cuối vẫn nằm sát trên thanh`, async ({ page, api, request }) => {
      const d = await product(request);
      test.skip(!d, 'API e2e chưa có sản phẩm một phân loại còn hàng');
      await mockGuest(page, api, d!);
      await page.goto(screen === 'giỏ hàng' ? '/gio-hang' : `/san-pham/${d!.slug}`);
      await expect(bar(page)).toBeVisible({ timeout: 20_000 });
      await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
      await page.waitForTimeout(800);
      await watchBottom(page);
      await bar(page).evaluate((el, h) => {
        const line = document.createElement('div');
        line.style.height = `${h}px`;
        el.prepend(line);
      }, EXTRA);
      await expectBottomKept(page);
    });
  }
});
