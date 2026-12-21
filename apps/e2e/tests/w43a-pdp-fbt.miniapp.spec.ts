import type { Page } from '@playwright/test';
import type { ProductCard } from '../../miniapp/src/services/shop-api';
import { test, expect, reply, type MockApi } from './support/mock-api';
import { mockPilotProduct, PILOT_PRODUCT, PILOT_SLUG } from './support/pilot-mocks';
import { THUMB } from './support/buy-flow-mocks';

/**
 * W43A, Mini App: hàng "Mua kèm" ở trang chi tiết. API mock toàn bộ. Món đang xem 65.000đ (phân loại `var-1`), "Khách thường mua cùng" trả 5 món:
 * ba món đầu vào hàng (Bơ 50.000đ giảm còn 40.000đ, Dâu 30.000đ, Mận 35.000đ), mỗi ô một nút "+" thêm đúng một đơn vị. Không đặt đơn thật.
 */
const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 375, height: 812 },
  { width: 393, height: 852 },
] as const;

const card = (n: number, name: string, basePrice: number, salePrice: number | null = null): ProductCard => ({
  id: `prod-b${n}`,
  slug: `mon-b${n}`,
  brand: 'Tubu',
  name,
  thumbnail: THUMB,
  basePrice,
  salePrice,
  isFeatured: false,
  inStock: true,
  repVariationId: `var-b${n}`,
});
const TOGETHER = [card(1, 'Bơ sáp', 50_000, 40_000), card(2, 'Dâu tây', 30_000), card(3, 'Mận hậu', 35_000), card(4, 'Ổi lê', 25_000), card(5, 'Xoài cát', 45_000)];
const EMPTY_CART = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 200_000, itemCount: 0 };

const fbt = (page: Page) => page.getByTestId('fbt');
const tiles = (page: Page) => page.getByTestId('fbt-row');
const addButtons = (page: Page) => page.getByTestId('fbt-add');
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

function mockPdp(api: MockApi, opts: { stock?: number } = {}): void {
  mockPilotProduct(api);
  api.get('/products/:slug', { ...PILOT_PRODUCT, variations: [{ ...PILOT_PRODUCT.variations[0]!, stock: opts.stock ?? 50 }] });
  api.get('/products/:slug/bought-together', TOGETHER);
  api.get('/cart', EMPTY_CART);
  api.post('/cart/items/batch', { ...EMPTY_CART, itemCount: 1 });
}

async function openPdp(page: Page): Promise<void> {
  await page.goto(`/product/${PILOT_SLUG}`);
  await expect(fbt(page)).toBeVisible({ timeout: 20_000 });
  await expect(tiles(page).first()).toBeVisible();
}

for (const vp of VIEWPORTS) {
  test.describe(`Mini App ${vp.width}px: Mua kèm`, () => {
    test.use({ viewport: vp });

    test('một hàng 3 ô món bổ trợ, mỗi ô một nút "+"; không ô tick, không nút thêm cả bộ; không có dải mua kèm thứ hai; không tràn ngang', async ({ page, api }) => {
      mockPdp(api);
      await openPdp(page);

      await expect(page.getByRole('heading', { level: 2, name: 'Mua kèm tiết kiệm' })).toBeVisible();
      await expect(tiles(page)).toHaveCount(3);
      await expect(tiles(page).nth(0)).toHaveAttribute('data-variation-id', 'var-b1');
      await expect(tiles(page).nth(0)).toContainText('Bơ sáp');
      await expect(tiles(page).nth(1)).toContainText('Dâu tây');
      await expect(tiles(page).nth(2)).toContainText('Mận hậu');
      await expect(addButtons(page)).toHaveCount(3);
      await expect(fbt(page).getByRole('checkbox')).toHaveCount(0);
      await expect(page.getByTestId('fbt-select-all')).toHaveCount(0);

      const ys = await Promise.all([0, 1, 2].map(async (i) => (await tiles(page).nth(i).boundingBox())!.y));
      expect(Math.max(...ys) - Math.min(...ys), 'ba ô cùng một hàng').toBeLessThanOrEqual(1);
      await addButtons(page).first().scrollIntoViewIfNeeded();
      const b = (await addButtons(page).first().boundingBox())!;
      expect(b.width, 'nút "+" nhìn 32').toBeGreaterThanOrEqual(32);
      expect(b.height).toBeGreaterThanOrEqual(32);

      const box = (await fbt(page).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
      const title = (await page.getByRole('heading', { level: 1 }).first().boundingBox())!;
      expect(box.y, 'khối nằm dưới thông tin chính').toBeGreaterThan(title.y);

      // Một khối mua kèm duy nhất: khi hàng "Mua kèm" là nguồn thì không có dải "Khách thường mua cùng" lặp ý bên dưới.
      await expect(page.getByRole('region', { name: 'Khách thường mua cùng' })).toHaveCount(0);
      await expect(page.locator('[data-pdp-block="addons"]')).toHaveCount(1);
      expect(await noHorizontalScroll(page)).toBe(true);
    });
  });
}

test.describe('Mini App 375px: Mua kèm, thao tác', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('bấm "+" của một ô: đúng một lệnh POST /cart/items/batch với một dòng (1 đơn vị), báo đã thêm, ô thành ✓ và khoá, ở lại trang', async ({ page, api }) => {
    mockPdp(api);
    await openPdp(page);

    await addButtons(page).nth(1).click();
    await expect(page.getByText('Đã thêm vào giỏ').first()).toBeVisible();
    const calls = api.callsTo('POST', '/cart/items/batch');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ items: [{ variationId: 'var-b2', quantity: 1 }], addSource: 'ctv_sheet' });
    expect(api.callsTo('POST', '/cart/items')).toHaveLength(0);
    await expect(addButtons(page).nth(1)).toHaveAttribute('aria-disabled', 'true');
    await expect(addButtons(page).nth(1)).toHaveAttribute('data-added', 'true');
    await expect(addButtons(page).nth(0)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(tiles(page)).toHaveCount(3);
    await expect(page).toHaveURL(new RegExp(`/product/${PILOT_SLUG}$`));
  });

  test('thêm lần lượt hai ô: hai lệnh riêng, mỗi lệnh một món', async ({ page, api }) => {
    mockPdp(api);
    await openPdp(page);

    await addButtons(page).nth(0).click();
    await expect(addButtons(page).nth(0)).toHaveAttribute('data-added', 'true');
    await addButtons(page).nth(2).click();
    await expect(addButtons(page).nth(2)).toHaveAttribute('data-added', 'true');
    const calls = api.callsTo('POST', '/cart/items/batch');
    expect(calls.map((c) => (c.body as { items: unknown[] }).items)).toEqual([
      [{ variationId: 'var-b1', quantity: 1 }],
      [{ variationId: 'var-b3', quantity: 1 }],
    ]);
  });

  test('bị từ chối (món hết hàng): đọc lời của máy chủ, không báo đã thêm, ô vẫn bấm lại được', async ({ page, api }) => {
    mockPdp(api);
    api.post('/cart/items/batch', reply(400, { code: 'CART_BATCH_REJECTED', message: 'Sản phẩm Dâu tây đã hết hàng.' }));
    await openPdp(page);

    await addButtons(page).nth(1).click();
    await expect(page.getByText('Sản phẩm Dâu tây đã hết hàng.').first()).toBeVisible();
    await expect(page.getByText('Đã thêm vào giỏ')).toHaveCount(0);
    await expect(addButtons(page).nth(1)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(addButtons(page).nth(1)).not.toHaveAttribute('data-added', 'true');
  });

  test('món đang xem hết hàng: không có khối, dải "Khách thường mua cùng" giữ đủ món', async ({ page, api }) => {
    mockPdp(api, { stock: 0 });
    await page.goto(`/product/${PILOT_SLUG}`);
    const rail = page.getByRole('region', { name: 'Khách thường mua cùng' });
    await expect(rail).toBeAttached({ timeout: 20_000 });
    await expect(rail).toContainText('Bơ sáp');
    await expect(fbt(page)).toHaveCount(0);
  });
});
