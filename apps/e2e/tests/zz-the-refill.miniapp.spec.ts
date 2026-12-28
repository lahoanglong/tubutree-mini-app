import { expect, publicConfig, test } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';
import { mockPilotCart } from './support/pilot-mocks';

/** Nhánh nháp: đo và chụp hàng gọn (cờ catalog.refill_variant_ui_enabled bật), không gộp vào chuyến nào. */
const side = (slug: string, name: string, price: number) => ({ productId: `p-${slug}`, slug, name, thumbnail: null, price, compareAt: null, sizeLabel: '5L', inStock: true });
const pair = (a: string, b: string) => ({ bottle: side(`chai-${a}`, a, 60_000), refill: { ...side(`goi-${a}`, b, 450_000), variationId: `v-${a.length}`, tubu: true }, savingPct: 25 });

test('cờ bật: thẻ rộng bằng hàng, không nền thừa', async ({ page, api }) => {
  mockDiscovery(api);
  mockPilotCart(api);
  api.get('/config/public', { ...publicConfig({ freeshipThreshold: 199_000 }), refillFirstEnabled: true, refillVariantUiEnabled: true });
  api.get('/catalog/refill-pairs/landing', { enabled: true, pairs: [pair('Nước rửa chén Fuwa3e 500ml', 'Refill Nước rửa chén Fuwa3e 5L'), pair('Nước giặt Fuwa3e 1L', 'Refill Nước giặt Fuwa3e 5L')] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/refill-deals');
  const row = page.getByTestId('refill-landing-row').first();
  await expect(row.getByTestId('pdp-refill-line')).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: 'anh-refill/mini-co-bat-390.png' });
  expect((await row.locator('.tubu-refill-offer-card').boundingBox())!.width).toBeCloseTo((await row.boundingBox())!.width, 0);
  expect(await row.locator('.tubu-refill-offer').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
});
