import type { Page } from '@playwright/test';
import { join } from 'path';
import { test, expect, type MockApi } from './support/mock-api';
import { mockPilotProduct, PILOT_PRODUCT } from './support/pilot-mocks';

/**
 * Trang sản phẩm Mini App 375px, khu Thực phẩm và Hoa: "TP.HCM" chỉ nói một lần, ở khối lịch giao; ô "Khung giao" chỉ nói giờ. API mock toàn bộ.
 * Có VISUAL_DIR thì chụp ảnh để so trước/sau.
 */
const VP = { width: 375, height: 812 } as const;
const EMPTY_CART = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 200_000, itemCount: 0 };
const variation = (sku: string, name: string) => ({ id: `var-${sku}`, sku, name, attributes: {}, retailPrice: 90_000, salePrice: null, stock: 8 });
const ZONES = {
  food: {
    product: { ...PILOT_PRODUCT, slug: 'ca-chua-bi', brand: 'Chodeli', name: 'Cà chua bi Đà Lạt', variations: [variation('CDL-cm1', 'Hộp 500 g')], fulfiller: { kind: 'TUBU' } },
    config: { foodZone: { partner: 'CHODELI', badge: 'Chợ Deli' } },
    cell: 'Nay đặt trước 21:00, mai giao',
  },
  flower: {
    product: { ...PILOT_PRODUCT, slug: 'lveb-bo-hong-pastel', brand: 'La Vie Est Belle', name: 'Bó hồng pastel', variations: [variation('LVEB-1', 'Size M')], fulfiller: { kind: 'MERCHANT', storefrontId: 'sf-hoa', name: 'La Vie Est Belle' } },
    config: { flowerZoneEnabled: true },
    cell: 'Hoả tốc từ 2 giờ, 08:00–20:00',
  },
} as const;

function mockZonePdp(api: MockApi, zone: keyof typeof ZONES): void {
  mockPilotProduct(api);
  api.get('/products/:slug', ZONES[zone].product);
  api.get('/cart', EMPTY_CART);
  api.get('/config/public', { freeshipThreshold: 200_000, returnWindowDays: 7, zoneCutoff: '21:00', ...ZONES[zone].config });
  api.get('/products/:slug/reviews/can-review', { canReview: false, reason: 'NOT_PURCHASED', rewardAvailable: false, purchaseCount: 0, reviewableOrders: [], myReviews: [] });
}

async function shot(page: Page, name: string): Promise<void> {
  if (!process.env.VISUAL_DIR) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(process.env.VISUAL_DIR, `${name}.png`) });
}

test.describe('Mini App 375px: trang sản phẩm khu chỉ nói "TP.HCM" một lần', () => {
  test.use({ viewport: VP });

  for (const zone of ['food', 'flower'] as const) {
    test(`${zone}: lịch giao nói "Chỉ giao TP.HCM", ô Khung giao chỉ nói giờ`, async ({ page, api }) => {
      mockZonePdp(api, zone);
      await page.goto(`/product/${ZONES[zone].product.slug}`);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
      const cell = page.locator('[data-testid="pdp-spec-delivery"]');
      await cell.scrollIntoViewIfNeeded();
      await page.locator('[data-testid="zone-delivery-notes"]').scrollIntoViewIfNeeded({ timeout: 3_000 }).catch(() => {});
      await shot(page, `mini-${zone}-375`);

      await expect(page.locator('[data-testid="zone-delivery-notes"]')).toContainText('Chỉ giao TP.HCM');
      await expect(cell).toContainText(ZONES[zone].cell);
      await expect(cell).not.toContainText('TP.HCM');
      expect(((await page.locator('body').innerText()).match(/TP\.HCM/g) ?? []).length).toBe(1);
    });
  }
});
