import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';
import { assertProductOnCi, multiVariationProduct } from './support/pdp-product';

/**
 * Link phân loại của feed quảng cáo (`/san-pham/<slug>?v=<id>`): Google và Meta so giá trong feed với giá trang đích, nên mở link phải ra đúng phân loại và
 * đúng giá, cả khi phân loại đang Giờ vàng; canonical vẫn là link trang món. Phần server của Next gọi API thật (sản phẩm từ 2 phân loại trong DB e2e), lời gọi
 * từ trình duyệt đi qua mock.
 */
const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
const HOUR = 3_600_000;
const FLASH_PRICE = 1_000;
const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

interface Variation {
  id: string;
  name: string;
  retailPrice: number;
  salePrice: number | null;
  stock: number;
}
interface Priced {
  slug: string;
  variations: Variation[];
}
const priceOf = (v: Variation) => v.salePrice ?? v.retailPrice;

async function pricedProduct(request: APIRequestContext): Promise<Priced | null> {
  const base = await multiVariationProduct(request);
  assertProductOnCi(base, 'sản phẩm từ 2 phân loại');
  if (!base) return null;
  return (await (await request.get(`${API_ORIGIN}/api/products/${encodeURIComponent(base.slug)}`)).json()) as Priced;
}

async function open(page: Page, api: MockApi, p: Priced, query: string, opts: { flashOn?: Variation; soldOut?: Variation } = {}): Promise<void> {
  const { flashOn, soldOut } = opts;
  api.get('/flash-sales/active', () => {
    const now = Date.now();
    return flashOn
      ? [
          {
            itemId: 'fi-1', variationId: flashOn.id, productSlug: p.slug, productName: 'Sản phẩm thử', variationName: flashOn.name, thumbnail: null,
            flashPrice: FLASH_PRICE, retailPrice: flashOn.retailPrice, salePrice: flashOn.salePrice, soldCount: 1, quota: 1000, perUserLimit: 3,
            endAt: new Date(now + 3 * HOUR).toISOString(), serverNow: new Date(now).toISOString(),
          },
        ]
      : [];
  });
  api.get('/config/public', { freeshipThreshold: 350000, subscribeDiscountPct: 0.12 });
  api.get(`/products/${p.slug}`, { variations: p.variations.map((v) => ({ id: v.id, stock: v.id === soldOut?.id ? 0 : 50 })) });
  api.get(`/products/${p.slug}/related`, []);
  api.get(`/products/${p.slug}/bought-together`, []);
  api.get('/products/for-you', []);
  api.get('/products', { data: [], meta: { page: 1, limit: 12, total: 0 } });
  api.get(`/products/${p.slug}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [] });
  const res = await page.goto(`/san-pham/${p.slug}${query}`);
  expect(res!.status()).toBe(200);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/san-pham/${p.slug}$`));
}

const pressedChip = (page: Page) => page.locator('[data-section="pdp-variation-chips"] button[aria-pressed="true"]');

for (const vp of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
  test.describe(`Link phân loại ở trang món, khổ ${vp.width}px`, () => {
    test.use({ viewport: vp });
    let p: Priced;
    test.beforeEach(async ({ request }) => {
      const found = await pricedProduct(request);
      test.skip(!found, 'DB e2e chưa có sản phẩm nào từ 2 phân loại');
      p = found!;
      expect(p.variations.every((v) => v.stock > 0 && priceOf(v) > FLASH_PRICE), 'dữ liệu mẫu: mọi phân loại còn hàng').toBe(true);
    });

    test('mỗi link mở đúng phân loại và đúng giá', async ({ page, api }) => {
      for (const v of p.variations) {
        await open(page, api, p, `?v=${v.id}`);
        await expect(pressedChip(page)).toHaveCount(1);
        await expect(pressedChip(page)).toContainText(v.name);
        await expect(page.getByTestId('pdp-price')).toHaveText(vnd(priceOf(v)));
      }
    });

    test('phân loại đang Giờ vàng: trang hiện giá Giờ vàng; link phân loại khác vẫn giữ phân loại của link', async ({ page, api }) => {
      const [other, target] = [p.variations[0]!, p.variations[p.variations.length - 1]!];
      await open(page, api, p, `?v=${target.id}`, { flashOn: target });
      await expect(pressedChip(page)).toContainText(target.name);
      const flashPrice = page.getByTestId(vp.width >= 1024 ? 'pdp-flash-price-value' : 'flash-price-bar');
      await expect(flashPrice).toBeVisible();
      await expect(flashPrice).toContainText(vnd(FLASH_PRICE));
      await open(page, api, p, `?v=${other.id}`, { flashOn: target });
      await expect(pressedChip(page)).toContainText(other.name);
      await expect(page.getByTestId('pdp-price')).toHaveText(vnd(priceOf(other)));
    });

    test('mã sai hoặc phân loại vừa hết hàng: trang vẫn mở ở phân loại còn hàng, đúng giá của nó', async ({ page, api }) => {
      const target = p.variations[p.variations.length - 1]!;
      const names = p.variations.map((v) => v.name);
      for (const [query, soldOut] of [['?v=khong-co-that', undefined], ['?v=%3Cscript%3E', undefined], [`?v=${target.id}`, target]] as const) {
        await open(page, api, p, query, { soldOut });
        await expect(pressedChip(page)).toHaveCount(1);
        if (soldOut) await expect(pressedChip(page)).not.toContainText(target.name);
        const label = (await pressedChip(page).textContent()) ?? '';
        const shown = p.variations[names.findIndex((n) => label.includes(n))]!;
        await expect(page.getByTestId('pdp-price')).toHaveText(vnd(priceOf(shown)));
      }
    });
  });
}
