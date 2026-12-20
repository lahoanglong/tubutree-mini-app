import type { Page } from '@playwright/test';
import { test, expect, type MockApi } from './support/mock-api';
import { assertSeededOnCi } from './support/a11y-db';
import { restoreEcoSwapPdp, seedEcoSwapPdp, type EcoSwapPdp } from './support/eco-swap-db';

/**
 * Thẻ "Đổi xanh" (EcoSwapCard) trên web ở 375×812 và 1280×800, trang chi tiết dựng từ dữ liệu THẬT của API (phần server của Next): DB tạm bật cờ
 * `catalog.pdp_eco_swap_enabled` + `eco.product_badges_enabled` và gieo một sự thật Giảm nhựa đã duyệt cho một món (support/eco-swap-db.ts), rồi trả lại.
 * Thẻ ngay sau Điểm nổi bật, lượng nhựa + số chai, mốc so sánh, nguồn là link mở tab mới, tối đa hai thành phần, lượng nhựa không hiện hai lần, không
 * tràn ngang. Tệp chỉ thuộc project "Web Customer Eco Swap DB" (playwright.config.ts). ECO_SHOTS=<thư mục> thì chụp ảnh.
 */
const SHOTS = process.env.ECO_SHOTS;
let seed: EcoSwapPdp | null = null;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }, testInfo) => {
  test.setTimeout(480_000);
  if (testInfo.project.name !== 'Web Customer Eco Swap DB') return;
  seed = await seedEcoSwapPdp(request);
  assertSeededOnCi(seed !== null);
  if (!seed) return;
  // Web giữ /products/:slug và /config/public tới 300 giây (revalidate), API giữ cờ thêm 60 giây: hỏi chính trang tới khi HTML có thẻ.
  const deadline = Date.now() + 420_000;
  let last = 'chưa hỏi lần nào';
  while (Date.now() < deadline) {
    try {
      const res = await request.get(`/san-pham/${seed.slug}`);
      if ((await res.text()).includes('data-pdp-block="eco-swap"')) return;
      last = `HTTP ${res.status()}, HTML chưa có thẻ Đổi xanh`;
    } catch (err) {
      last = `lỗi gọi trang: ${String(err)}`;
    }
    await new Promise((r) => setTimeout(r, 5_000));
  }
  throw new Error(`HTML của /san-pham/${seed.slug} không có thẻ Đổi xanh sau 420 giây (lần cuối: ${last})`);
});

test.afterAll(async () => {
  if (seed) await restoreEcoSwapPdp(seed);
});

async function open(page: Page, api: MockApi, vp: { width: number; height: number }) {
  const s = seed!;
  api.get('/flash-sales/active', []);
  api.get('/me/wishlist/ids', []);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 350000, itemCount: 0 });
  const p = `/products/${s.slug}`;
  api.allowUnmocked(
    'GET /config/public',
    `GET ${p}`,
    `GET ${p}/related`,
    `GET ${p}/bought-together`,
    `GET ${p}/bundles`,
    `GET ${p}/reviews`,
    `GET ${p}/stock`,
    `GET ${p}/compare`,
    'GET /products',
    'GET /products/for-you',
    'GET /me/coupons',
    'POST /events',
  );
  await page.setViewportSize(vp);
  await page.goto(`/san-pham/${s.slug}`);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
}

for (const vp of [
  { name: 'web375', width: 375, height: 812 },
  { name: 'web1280', width: 1280, height: 800 },
]) {
  test(`Đổi xanh ${vp.name}: thẻ sau Điểm nổi bật, số chai, nguồn là link, hai thành phần, không lặp lượng nhựa, không tràn`, async ({ page, api }) => {
    test.skip(!seed, 'DB e2e không phải DB tạm hoặc chưa có sản phẩm còn hàng để gieo');
    await open(page, api, vp);
    const card = page.locator('[data-pdp-block="eco-swap"]');
    await card.scrollIntoViewIfNeeded();
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('aria-label', 'Đổi xanh');
    await expect(card).toContainText('Bớt ~1,2 kg nhựa mỗi món');
    await expect(card).toContainText('Thay ~20 chai 500ml');
    await expect(card).toContainText('So với 20 chai 500ml cùng loại');
    const src = card.getByRole('link', { name: /pannature\.org/ });
    await expect(src).toHaveAttribute('target', '_blank');
    await expect(src).toHaveAttribute('rel', /noopener/);
    // Dòng thành phần: đoạn chữ có tên in đậm (cùng nút với thẻ Mini, không ul/li).
    await expect(card.locator('p > strong')).toHaveCount(2);
    await expect(card).not.toContainText('Nước');

    const order = await page.evaluate(() => {
      const hl = document.querySelector('[data-testid="pdp-highlights"]');
      const sw = document.querySelector('[data-pdp-block="eco-swap"]');
      return hl && sw ? hl.compareDocumentPosition(sw) & Node.DOCUMENT_POSITION_FOLLOWING : -1;
    });
    expect(order, 'thẻ đứng sau Điểm nổi bật').toBeGreaterThan(0);
    await expect(page.locator('[data-testid="pdp-highlights"] li[data-kind="eco"]').filter({ hasText: 'nhựa' }), 'lượng nhựa không hiện hai lần').toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    if (SHOTS) {
      await card.screenshot({ path: `${SHOTS}/${vp.name}-eco-swap-card.png` });
      await page.screenshot({ path: `${SHOTS}/${vp.name}-eco-swap-pdp.png` });
    }
  });
}
