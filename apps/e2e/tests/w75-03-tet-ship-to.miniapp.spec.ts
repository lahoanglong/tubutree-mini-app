import type { Page } from '@playwright/test';
import { test, expect, makeUser, mockSession } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';
import { mockSeasonHome } from './support/christmas-home';
import { CHECKOUT_ADDRESS } from './support/checkout-mocks';
import { mockFooterCart } from './support/cart-footer-mocks';
import { smallestTap, smallestTextPx, w7503Shot } from './support/readable-sizes';

/**
 * Zalo Mini App, tubu-w75-03 (API mock toàn bộ, khổ 360px):
 * - Tết Xanh ở Trang chủ: chỉ tải tệp Tết (không tải tệp Noel), cây mai + hàng "Còn N ngày đến Tết" + dây đèn lồng; rung mai → "Mở lì xì" gọi điểm danh
 *   đúng một lần; chữ ≥12px, nút ≥44px; hàng dưới mở Bộ quà tặng.
 * - Dòng "Giao tới …" ở đầu giỏ: phường, tỉnh của địa chỉ mặc định, cao ≥44px, nằm trên dải miễn phí giao, chạm mở Sổ địa chỉ; sổ trống thì mời chọn địa chỉ.
 * Có W75_03_SHOTS_DIR thì chụp ảnh.
 */
const TET_NOW = new Date('2026-11-30T22:00:00+07:00');
const W = 360;

test.describe('Tết Xanh ở Trang chủ (Mini App)', () => {
  test('mùa "tet": cây mai, đếm ngày, đèn lồng; rung → mở lì xì một lần; chữ ≥12px, nút ≥44px; không tải tệp Noel', async ({ page, api }) => {
    await page.clock.setFixedTime(TET_NOW);
    await page.setViewportSize({ width: W, height: 780 });
    mockDiscovery(api, { returning: true });
    const tet = mockSeasonHome(api, 'tet');
    const loaded: string[] = [];
    page.on('request', (r) => {
      const p = new URL(r.url()).pathname;
      if (/christmas|tet-home/.test(p)) loaded.push(p);
    });
    await page.goto('/');

    const hero = page.getByTestId('tet-hero');
    await expect(hero).toBeVisible({ timeout: 15_000 });
    // Phiên khôi phục xong mới bấm: đăng nhập về giữa lúc cây đang rung thì cây về đầu (như thẻ Noel). Chỉ khách đã đăng nhập mới hỏi điểm danh.
    await expect.poll(() => api.callsTo('GET', '/me/daily-check-in').length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.locator('[data-home-block="search"] [data-testid="tet-garland"]')).toBeAttached();
    await expect(page.getByTestId('christmas-hero')).toHaveCount(0);
    const row = page.getByTestId('tet-season-row');
    await expect(row).toHaveAttribute('data-kind', 'countdown');
    await expect(row).toContainText('Còn 68 ngày đến Tết');
    expect(loaded.some((p) => /tet-home/.test(p)), `tệp đã tải: ${loaded.join(', ')}`).toBe(true);
    expect(loaded.filter((p) => /christmas/.test(p))).toEqual([]);

    expect(await smallestTextPx(hero)).toBeGreaterThanOrEqual(12);
    const [tap, name] = await smallestTap(hero);
    expect(tap, `nút nhỏ nhất "${name}"`).toBeGreaterThanOrEqual(44);
    const box = (await hero.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(W);
    await hero.scrollIntoViewIfNeeded();
    await w7503Shot(page, `tet-mini-${W}-1-start`);

    const cta = page.getByTestId('tet-cta');
    await expect(cta).toHaveText('Rung mai hái lộc');
    await cta.click();
    await expect(cta).toHaveText('Mở lì xì');
    await expect(hero).toHaveAttribute('data-phase', 'dropped');
    await w7503Shot(page, `tet-mini-${W}-2-shaken`);
    await cta.click();
    await expect(hero).toContainText('Đã hái lộc hôm nay', { timeout: 10_000 });
    expect(tet.posts()).toBe(1);
    expect(await smallestTextPx(hero)).toBeGreaterThanOrEqual(12);
    await w7503Shot(page, `tet-mini-${W}-3-opened`);

    await row.click();
    await expect(page).toHaveURL(/gift-combos/);
  });
});

const shipTo = (page: Page) => page.getByTestId('cart-ship-to');

test.describe('Giỏ Mini App: dòng "Giao tới …"', () => {
  test.beforeEach(({ api }) => {
    mockSession(api, makeUser({ id: 'user-ship-to', fullName: 'Khách Giao Tới' }));
  });

  test('có địa chỉ mặc định: "Giao tới <phường>, <tỉnh>" trên dải miễn phí giao, cao ≥44px, chữ ≥12px; chạm mở Sổ địa chỉ', async ({ page, api }) => {
    await page.setViewportSize({ width: W, height: 780 });
    mockFooterCart(api, { lines: 3, reached: false });
    api.get('/me/addresses', [
      { ...CHECKOUT_ADDRESS, id: 'addr-other', ward: 'Phường Hải Châu', province: 'Thành phố Đà Nẵng', isDefault: false },
      CHECKOUT_ADDRESS,
    ]);
    await page.goto('/cart');

    const row = shipTo(page);
    await expect(row).toHaveAttribute('data-state', 'known', { timeout: 15_000 });
    await expect(row).toHaveText(/^Giao tới Phường Sài Gòn, TP\. Hồ Chí Minh/);
    await expect(row).toHaveAccessibleName('Giao tới Phường Sài Gòn, TP. Hồ Chí Minh. Đổi địa chỉ giao hàng');
    const box = (await row.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(W);
    expect(await smallestTextPx(row)).toBeGreaterThanOrEqual(12);
    const freeship = (await page.getByTestId('freeship-progress').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(freeship.y + 1);
    await w7503Shot(page, `ship-to-mini-${W}-known`);

    await row.click();
    await expect(page).toHaveURL(/\/addresses/);
  });

  test('sổ địa chỉ trống: "Chọn địa chỉ giao hàng", vẫn một nút 44px', async ({ page, api }) => {
    await page.setViewportSize({ width: W, height: 780 });
    mockFooterCart(api, { lines: 2, reached: true });
    api.get('/me/addresses', []);
    await page.goto('/cart');

    const row = shipTo(page);
    await expect(row).toHaveAttribute('data-state', 'pick', { timeout: 15_000 });
    await expect(row).toHaveText('Chọn địa chỉ giao hàng');
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await w7503Shot(page, `ship-to-mini-${W}-pick`);
  });
});
