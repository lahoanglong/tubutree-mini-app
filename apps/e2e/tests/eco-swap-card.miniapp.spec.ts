import type { Page } from '@playwright/test';
import { test, expect, type MockApi } from './support/mock-api';
import { mockPilotProduct, PILOT_PRODUCT, PILOT_SLUG } from './support/pilot-mocks';

/**
 * Thẻ "Đổi xanh" (EcoSwapCard) ở trang sản phẩm Mini App, 320px và 375px, API mock toàn bộ.
 * API tính sẵn thẻ (`ProductDetail.ecoSwap`, chỉ gửi khi cờ `catalog.pdp_eco_swap_enabled` bật); Mini chỉ chọn dòng của phân loại rồi vẽ: thẻ nằm
 * ngay sau Điểm nổi bật, ghi lượng nhựa + số chai, mốc so sánh, nguồn bằng chữ (webview Zalo chặn link ngoài), tối đa hai thành phần; dòng Giảm nhựa
 * rời Điểm nổi bật để một con số không hiện hai lần; không tràn ngang. API không gửi `ecoSwap` thì không có thẻ và dòng Giảm nhựa ở lại Điểm nổi
 * bật. ECO_SHOTS=<thư mục> thì chụp ảnh.
 */
const SHOTS = process.env.ECO_SHOTS;
/** Bản build bỏ data-testid tĩnh: thẻ nhận bằng khối trang. */
const CARD = '[data-pdp-block="eco-swap"]';
const SRC = 'https://www.pannature.org/bao-cao-refill';
const FACTS = [
  { kind: 'REFILL_PACK', variationId: null, valueGrams: null, baselineText: null, label: null, co2Grams: null, sourceUrl: SRC },
  { kind: 'PLASTIC_AVOIDED', variationId: null, valueGrams: 1180, baselineText: 'so với 20 chai 500ml cùng loại', label: null, co2Grams: null, sourceUrl: SRC },
];
const INGREDIENTS = [
  { name: 'Chiết xuất bồ hòn', benefit: 'Tạo bọt mịn' },
  { name: 'Glycerin thực vật', benefit: 'Giữ ẩm cho da tay' },
  { name: 'Nước' },
];

/** Đúng dạng `GET /products/:slug` trả khi cờ bật (spec API `eco-swap-detail.spec.ts` khoá dạng này). */
const ECO_SWAP = {
  '': {
    label: 'Đổi xanh',
    saved: 'Bớt ~1,2 kg nhựa mỗi món',
    bottles: 'Thay ~20 chai 500ml',
    baseline: 'So với 20 chai 500ml cùng loại',
    lead: 'So với 20 chai 500ml cùng loại · Ước tính',
    sourceUrl: SRC,
    sourceHost: 'pannature.org',
    sourceLabel: 'Nguồn: pannature.org',
    ingredientsLabel: 'Thành phần chính +1',
    ingredients: [
      { name: 'Glycerin thực vật', note: 'Giữ ẩm cho da tay' },
      { name: 'Chiết xuất bồ hòn', note: 'Tạo bọt mịn' },
    ],
    moreIngredients: 1,
    lines: [
      { text: 'So với 20 chai 500ml cùng loại · Ước tính · Nguồn: pannature.org', muted: true },
      { text: 'Thành phần chính +1', muted: true },
      { name: 'Glycerin thực vật', text: ' · Giữ ẩm cho da tay' },
      { name: 'Chiết xuất bồ hòn', text: ' · Tạo bọt mịn' },
    ],
  },
};

function mockPdp(api: MockApi, swapOn: boolean): void {
  mockPilotProduct(api);
  // Như API: có ecoSwap thì ecoFacts không còn sự thật Giảm nhựa (spec API `eco-swap-detail.spec.ts`).
  const ecoFacts = swapOn ? FACTS.filter((f) => f.kind !== 'PLASTIC_AVOIDED') : FACTS;
  api.get('/products/:slug', { ...PILOT_PRODUCT, shortDesc: 'Sạch dầu mỡ, dịu tay', ecoFacts, ingredients: INGREDIENTS, ...(swapOn ? { ecoSwap: ECO_SWAP } : {}) });
  api.get('/config/public', { freeshipThreshold: 200_000, returnWindowDays: 7, subscribeDiscountPct: 0.12 });
  api.allowUnmocked('POST /events', 'GET /products/:slug/compare', 'GET /products/:slug/bundles', 'GET /me/purchased-items');
}

async function openPdp(page: Page): Promise<void> {
  await page.goto(`/product/${PILOT_SLUG}`);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
}

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const vp of [
  { width: 320, height: 700 },
  { width: 375, height: 812 },
]) {
  test.describe(`Thẻ Đổi xanh Mini ${vp.width}px`, () => {
    test.use({ viewport: vp });

    test('API gửi ecoSwap: thẻ ngay sau Điểm nổi bật, số chai, nguồn bằng chữ, hai thành phần, không lặp dòng Giảm nhựa, không tràn', async ({ page, api }) => {
      mockPdp(api, true);
      await openPdp(page);
      const card = page.locator(CARD);
      await card.scrollIntoViewIfNeeded();
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute('aria-label', 'Đổi xanh');
      await expect(card).toContainText('Bớt ~1,2 kg nhựa mỗi món');
      await expect(card).toContainText('Thay ~20 chai 500ml');
      await expect(card).toContainText('So với 20 chai 500ml cùng loại');
      await expect(card.getByText('Nguồn: pannature.org')).toBeVisible();
      await expect(card.locator('a, button')).toHaveCount(0);
      // Dòng thành phần: đoạn chữ có tên in đậm (thẻ không dùng ul/li để gói Mini nhỏ).
      await expect(card.locator('p > strong')).toHaveCount(2);
      await expect(card).not.toContainText('Nước');

      const order = await page.evaluate(() => {
        const hl = document.querySelector('[data-testid="pdp-highlights"]');
        const sw = document.querySelector('[data-pdp-block="eco-swap"]');
        return hl && sw ? hl.compareDocumentPosition(sw) & Node.DOCUMENT_POSITION_FOLLOWING : -1;
      });
      expect(order, 'thẻ đứng sau Điểm nổi bật').toBeGreaterThan(0);
      const hlEco = page.locator('[data-testid="pdp-highlights"] li[data-kind="eco"]');
      await expect(hlEco.filter({ hasText: 'nhựa' }), 'lượng nhựa không hiện hai lần').toHaveCount(0);

      expect(await noHorizontalScroll(page)).toBe(true);
      if (SHOTS) {
        await card.screenshot({ path: `${SHOTS}/mini-${vp.width}-eco-swap-card.png` });
        await page.screenshot({ path: `${SHOTS}/mini-${vp.width}-eco-swap-pdp.png` });
      }
    });

    test('API không gửi ecoSwap (cờ tắt): không có thẻ, dòng Giảm nhựa ở lại Điểm nổi bật', async ({ page, api }) => {
      mockPdp(api, false);
      await openPdp(page);
      await expect(page.getByTestId('pdp-highlights')).toBeVisible();
      await expect(page.locator(CARD)).toHaveCount(0);
      await expect(page.locator('[data-testid="pdp-highlights"] li[data-kind="eco"]').filter({ hasText: 'nhựa' })).toHaveCount(1);
    });
  });
}
