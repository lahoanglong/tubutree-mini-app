import type { Page } from '@playwright/test';
import { expect, reply, test, type MockApi } from './support/mock-api';
import { assertProductOnCi, firstProduct, type PdpProduct } from './support/pdp-product';
import { refetchStale } from './support/refetch-stale';

/**
 * W43A, web khách: hàng "Mua kèm" ở trang chi tiết, ở 375×812 (project "Web Customer Mobile") và 1440×900 (project "Web Customer").
 * Phần server của Next gọi API thật nên spec lấy một sản phẩm có sẵn trong DB e2e; "Khách thường mua cùng" lấy từ mock sau khi ép trình duyệt hỏi lại
 * (`refetchStale`): trả 5 món, ba món đầu vào hàng (Bơ 50.000đ giảm còn 40.000đ, Dâu 30.000đ, Mận 35.000đ), mỗi ô một nút "+" thêm đúng một đơn vị.
 * Không đặt đơn thật. Host phải là localhost (baseURL).
 */
const SIZES = [
  { width: 375, height: 812, project: 'Web Customer Mobile' },
  { width: 1440, height: 900, project: 'Web Customer' },
] as const;

const USER = {
  id: 'u-w43a', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
  pointsBalance: 60, pointsConvertedBalance: 0, walletBalance: 0,
};
const card = (n: number, name: string, basePrice: number, salePrice: number | null = null) => ({
  id: `prod-b${n}`, slug: `mon-b${n}`, brand: 'Tubu', name, thumbnail: null, basePrice, salePrice, isFeatured: false, inStock: true, repVariationId: `var-b${n}`,
});
const TOGETHER = [card(1, 'Bơ sáp', 50_000, 40_000), card(2, 'Dâu tây', 30_000), card(3, 'Mận hậu', 35_000), card(4, 'Ổi lê', 25_000), card(5, 'Xoài cát', 45_000)];
const EMPTY_CART = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 350_000, itemCount: 0 };

const fbt = (page: Page) => page.getByTestId('fbt');
const tiles = (page: Page) => page.getByTestId('fbt-row');
const addButtons = (page: Page) => page.getByTestId('fbt-add');
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

function mockPdp(api: MockApi, p: PdpProduct, opts: { guest?: boolean; together?: unknown[] } = {}): void {
  if (!opts.guest) {
    api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: USER }));
    api.get('/me/notifications/unread-count', { count: 0 });
  }
  api.get('/flash-sales/active', []);
  api.get('/config/public', { freeshipThreshold: 350_000, subscribeDiscountPct: 0.12 });
  api.get(`/products/${p.slug}`, { variations: p.variations.map((v) => ({ ...v, stock: 50 })) });
  api.get(`/products/${p.slug}/related`, []);
  api.get(`/products/${p.slug}/bought-together`, opts.together ?? TOGETHER);
  api.get(`/products/${p.slug}/bundles`, { combos: [], addons: [] });
  api.get('/products/for-you', []);
  api.get('/products', { data: [], meta: { page: 1, limit: 12, total: 0 } });
  api.get(`/products/${p.slug}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [] });
  api.get('/me/wishlist/ids', []);
  api.get(`/products/${p.slug}/reviews/can-review`, { canReview: false });
  api.get('/affiliate/me', { isAffiliate: false });
  api.get('/cart', EMPTY_CART);
  api.post('/cart/items/batch', { ...EMPTY_CART, itemCount: 1 });
}

async function openPdp(page: Page, api: MockApi, p: PdpProduct, authed = true): Promise<void> {
  if (authed) {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: spec vẫn chạy, chỉ không có phiên khôi phục
      }
    });
  }
  await page.goto(`/san-pham/${p.slug}`);
  await refetchStale(page, api, 'GET', `/products/${p.slug}/bought-together`);
  await expect(fbt(page)).toBeVisible({ timeout: 20_000 });
  await expect(tiles(page).first()).toBeVisible();
  await expect(tiles(page).first()).toContainText('Bơ sáp');
}

async function product(request: Parameters<typeof firstProduct>[0]): Promise<PdpProduct | null> {
  const p = await firstProduct(request);
  assertProductOnCi(p, 'sản phẩm nào');
  test.skip(!p, 'DB e2e chưa có sản phẩm nào');
  return p;
}

for (const size of SIZES) {
  test.describe(`Web khách ${size.width}×${size.height}: Mua kèm`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test.beforeEach(async ({}, testInfo) => {
      test.skip(testInfo.project.name !== size.project, `Khổ ${size.width}px kiểm ở project ${size.project}`);
    });

    test('một hàng 3 ô món bổ trợ, mỗi ô một nút "+"; không ô tick, không nút thêm cả bộ; không có dải mua kèm thứ hai; không tràn ngang', async ({ page, api, request }) => {
      const p = (await product(request))!;
      mockPdp(api, p);
      await openPdp(page, api, p);

      await expect(page.getByRole('heading', { level: 2, name: 'Mua kèm tiết kiệm' })).toBeVisible();
      await expect(tiles(page)).toHaveCount(3);
      await expect(tiles(page).nth(0)).toContainText('Bơ sáp');
      await expect(tiles(page).nth(0)).toContainText('40.000đ');
      await expect(tiles(page).nth(0)).toContainText('50.000đ');
      await expect(tiles(page).nth(1)).toContainText('Dâu tây');
      await expect(tiles(page).nth(2)).toContainText('Mận hậu');
      await expect(addButtons(page)).toHaveCount(3);
      await expect(fbt(page).getByRole('checkbox')).toHaveCount(0);
      await expect(page.getByTestId('fbt-select-all')).toHaveCount(0);

      // Ba ô cùng một hàng: cùng toạ độ y.
      const ys = await Promise.all([0, 1, 2].map(async (i) => (await tiles(page).nth(i).boundingBox())!.y));
      expect(Math.max(...ys) - Math.min(...ys), 'ba ô cùng một hàng').toBeLessThanOrEqual(1);
      await addButtons(page).first().scrollIntoViewIfNeeded();
      const b = (await addButtons(page).first().boundingBox())!;
      expect(b.width, 'nút "+" nhìn 32').toBeGreaterThanOrEqual(32);
      expect(b.height).toBeGreaterThanOrEqual(32);

      // Một khối mua kèm duy nhất: đã có hàng "Mua kèm" thì không còn dải "Khách thường mua cùng" riêng.
      await expect(page.getByRole('region', { name: 'Khách thường mua cùng' })).toHaveCount(0);
      await expect(page.locator('[data-pdp-block="addons"]')).toHaveCount(1);

      const box = (await fbt(page).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      expect(await noHorizontalScroll(page)).toBe(true);
    });

    test('bấm "+" của một ô: đúng một lệnh POST /cart/items/batch với đúng một dòng (1 đơn vị), ô thành ✓ và khoá, các ô khác còn bấm được, ở lại trang', async ({ page, api, request }) => {
      const p = (await product(request))!;
      mockPdp(api, p);
      await openPdp(page, api, p);

      await addButtons(page).nth(1).click();
      await expect(page.getByTestId('fbt-status')).toHaveText('Đã thêm vào giỏ');
      const calls = api.callsTo('POST', '/cart/items/batch');
      expect(calls).toHaveLength(1);
      expect(calls[0]!.body).toEqual({ items: [{ variationId: 'var-b2', quantity: 1 }], addSource: 'ctv_sheet' });
      expect(api.callsTo('POST', '/cart/items')).toHaveLength(0);
      await expect(addButtons(page).nth(1)).toHaveAttribute('aria-disabled', 'true');
      await expect(addButtons(page).nth(1)).toHaveAttribute('data-added', 'true');
      await expect(addButtons(page).nth(0)).not.toHaveAttribute('aria-disabled', 'true');
      await expect(tiles(page)).toHaveCount(3);
      await expect(page).toHaveURL(new RegExp(`/san-pham/${p.slug}`));
    });

    test('máy chủ từ chối (món hết hàng): đọc lời của máy chủ, không báo đã thêm, ô không thành ✓', async ({ page, api, request }) => {
      const p = (await product(request))!;
      mockPdp(api, p);
      api.post('/cart/items/batch', reply(400, { code: 'CART_BATCH_REJECTED', message: 'Sản phẩm Bơ sáp đã hết hàng.' }));
      await openPdp(page, api, p);

      await addButtons(page).first().click();
      await expect(page.getByTestId('fbt-status')).toHaveText('Sản phẩm Bơ sáp đã hết hàng.');
      await expect(page.getByText('Đã thêm vào giỏ')).toHaveCount(0);
      await expect(addButtons(page).first()).not.toHaveAttribute('aria-disabled', 'true');
      await expect(addButtons(page).first()).not.toHaveAttribute('data-added', 'true');
    });

    test('khách chưa đăng nhập bấm "+": sang đăng nhập kèm đường quay lại trang này, chưa ghi gì vào giỏ', async ({ page, api, request }) => {
      const p = (await product(request))!;
      mockPdp(api, p, { guest: true });
      api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
      await openPdp(page, api, p, false);

      await addButtons(page).first().click();
      await expect(page).toHaveURL(/\/dang-nhap\?returnTo=/);
      expect(decodeURIComponent(page.url())).toContain(`/san-pham/${p.slug}`);
      expect(api.callsTo('POST', '/cart/items/batch')).toHaveLength(0);
    });

    test('không còn món bổ trợ: khối ẩn hẳn, dải bên dưới ẩn theo (dưới sàn), không để khung trống', async ({ page, api, request }) => {
      const p = (await product(request))!;
      mockPdp(api, p, { together: [] });
      await page.goto(`/san-pham/${p.slug}`);
      await refetchStale(page, api, 'GET', `/products/${p.slug}/bought-together`);
      await expect(fbt(page)).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Mua kèm tiết kiệm' })).toHaveCount(0);
      expect(await noHorizontalScroll(page)).toBe(true);
    });
  });
}
