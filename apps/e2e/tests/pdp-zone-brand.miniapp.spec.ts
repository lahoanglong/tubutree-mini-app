import { join } from 'path';
import { test, expect, type MockApi } from './support/mock-api';
import { mockPilotProduct, PILOT_PRODUCT } from './support/pilot-mocks';

/**
 * Mini App 375px: bấm tên thương hiệu ở trang món khu Thực phẩm và khu Hoa phải tới gian hàng khu có món, không tới danh sách chung (danh sách
 * chung ẩn hàng hai khu nên ra 0 món). Khu tắt thì tên chỉ là chữ. API mock toàn bộ; có VISUAL_DIR thì chụp ảnh.
 */
const EMPTY_CART = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 200_000, itemCount: 0 };
const BASE_CONFIG = { freeshipThreshold: 200_000, returnWindowDays: 7, zoneCutoff: '21:00' };
const ZONES_ON = { ...BASE_CONFIG, foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCards: [{ key: 'food', slug: 'cho-deli' }], flowerZoneEnabled: true };
const variations = (sku: string) => [{ id: `var-${sku}`, sku, name: 'Mặc định', attributes: {}, retailPrice: 90_000, salePrice: null, stock: 8 }];
const merchant = (name: string) => ({ kind: 'MERCHANT', storefrontId: 'sf-khu', name });

const FOOD = { ...PILOT_PRODUCT, slug: 'cdl-tom-su', brand: 'Chợ Deli', name: 'Tôm sú', variations: variations('CDL-TOM'), fulfiller: merchant('Chợ Deli') };
const FLOWER = { ...PILOT_PRODUCT, slug: 'lveb-bo-hong', brand: 'La Vie Est Belle', name: 'Bó hồng pastel', variations: variations('LVEB-1'), fulfiller: merchant('La Vie Est Belle') };
const SELF_LISTED = { ...FOOD, slug: 'rau-muong-a1b2', brand: 'Vườn Nhà', name: 'Rau muống', variations: variations('MCH-1'), subscribeProgram: 'food' };
const TUBU = { ...PILOT_PRODUCT, slug: 'nuoc-giat', brand: 'Tubu Tree', name: 'Nước giặt', variations: variations('NG-1'), fulfiller: { kind: 'TUBU' } };

const ZONE_ITEM = { id: 'z1', slug: 'mon-trong-khu', brand: 'Khu', name: 'Món có trong khu', thumbnail: null, basePrice: 50_000, salePrice: null, isFeatured: false, inStock: true };

function mockPdp(api: MockApi, product: { slug: string }, config: Record<string, unknown>): void {
  mockPilotProduct(api);
  api.get('/products/:slug', product);
  api.get('/products', { data: [ZONE_ITEM], meta: { page: 1, limit: 20, total: 1 } });
  api.get('/cart', EMPTY_CART);
  api.get('/config/public', config);
  api.get('/products/:slug/reviews/can-review', { canReview: false, reason: 'NOT_PURCHASED', rewardAvailable: false, purchaseCount: 0, reviewableOrders: [], myReviews: [] });
  api.get('/storefront/public/:slug', {
    id: 'sf-khu', slug: product.slug === FLOWER.slug ? 'la-vie-est-belle' : 'cho-deli', type: 'MERCHANT', isPartner: true, title: 'Gian hàng khu', headerNote: null,
    ownerTier: null, avatarUrl: null, coverUrl: null, theme: 'default', referralCode: null,
    collections: [{ id: 'c1', title: 'Đang bán', kind: 'NORMAL', layout: 'GRID', comboDiscountPct: null, items: [{ product: ZONE_ITEM }] }],
  });
}

test.describe('Mini App 375px: tên thương hiệu ở trang món hai khu', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  for (const [label, product, path] of [
    ['món Chợ Deli', FOOD, '/s/cho-deli'],
    ['món đối tác tự đăng', SELF_LISTED, '/s/cho-deli'],
    ['hoa', FLOWER, '/s/la-vie-est-belle'],
  ] as const) {
    test(`${label}: bấm tên mở gian hàng khu, có món`, async ({ page, api }) => {
      mockPdp(api, product, ZONES_ON);
      await page.goto(`/product/${product.slug}`);
      await page.getByRole('button', { name: `Xem sản phẩm thương hiệu ${product.brand}` }).click({ timeout: 20_000 });
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByText(ZONE_ITEM.name).first()).toBeVisible();
      if (process.env.VISUAL_DIR) await page.screenshot({ path: join(process.env.VISUAL_DIR, `dich-${product.slug}-375.png`) });
    });
  }

  test('hàng Tubu: vẫn mở danh mục lọc theo nhãn', async ({ page, api }) => {
    mockPdp(api, TUBU, ZONES_ON);
    await page.goto(`/product/${TUBU.slug}`);
    await page.getByRole('button', { name: 'Xem sản phẩm thương hiệu Tubu Tree' }).click({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/browse\?brand=Tubu%20Tree$/);
  });

  for (const product of [FOOD, FLOWER]) {
    test(`khu tắt, ${product.brand}: tên là chữ, bấm vào không rời trang`, async ({ page, api }) => {
      mockPdp(api, product, BASE_CONFIG);
      await page.goto(`/product/${product.slug}`);
      const name = page.getByTestId('pdp-brand-name');
      await expect(name).toHaveText(product.brand, { timeout: 20_000 });
      await name.click();
      await expect(page).toHaveURL(new RegExp(`/product/${product.slug}$`));
      await expect(page.getByRole('button', { name: `Xem sản phẩm thương hiệu ${product.brand}` })).toHaveCount(0);
      if (process.env.VISUAL_DIR) await page.screenshot({ path: join(process.env.VISUAL_DIR, `khu-tat-${product.slug}-375.png`) });
    });
  }
});
