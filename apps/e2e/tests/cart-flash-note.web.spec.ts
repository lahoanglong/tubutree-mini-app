import type { Locator, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { expect, publicConfig, test, type MockApi } from './support/mock-api';

/**
 * Giỏ web 375px, món giá Giờ vàng tối đa 2 mỗi khách: bấm + lên 3 thì cả dòng về giá thường. Dòng phải nói lý do ngay trong vùng role=status có sẵn, nút +
 * không dịch khỏi ngón tay, và giảm về 2 thì câu biến mất. Khách chưa đăng nhập tính trên máy; khách đã đăng nhập lấy câu của máy chủ.
 * Có CART_FLASH_SHOTS_DIR thì chụp ảnh trước và sau.
 */
const SHOTS_DIR = process.env.CART_FLASH_SHOTS_DIR;
const NAME = 'Sữa hạt gạo lứt nảy mầm lon 400g';
const FLASH_END = () => new Date(Date.now() + 6 * 24 * 3_600_000).toISOString();

const line = (page: Page) => page.getByTestId('cart-line').filter({ hasText: NAME });
const plus = (row: Locator) => row.getByRole('button', { name: `Tăng số lượng ${NAME}` });
const minus = (row: Locator) => row.getByRole('button', { name: `Giảm số lượng ${NAME}` });
const top = async (l: Locator) => Math.round((await l.boundingBox())!.y);
/** Vùng báo trống chiếm bao nhiêu px ở 360px: chiều cao dòng trừ chiều cao khi gỡ hẳn vùng đó khỏi bố cục. */
async function emptyNoteHeight(page: Page, row: Locator): Promise<number> {
  await page.setViewportSize({ width: 360, height: 800 });
  const px = await row.evaluate((el) => {
    const note = el.querySelector<HTMLElement>('[data-testid="cart-flash-note"]')!;
    const withNote = el.getBoundingClientRect().height;
    note.style.display = 'none';
    const without = el.getBoundingClientRect().height;
    note.style.display = '';
    return withNote - without;
  });
  await page.setViewportSize({ width: 375, height: 812 });
  return px;
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png` });
}

/** Giỏ khách hai món: món Giờ vàng tối đa 2 mỗi khách (đang để 2) và một món thường đứng sau. */
async function guestCartWithFlash(page: Page, api: MockApi): Promise<void> {
  const product = (slug: string, id: string, name: string, price: number) => ({
    id: `p-${id}`, slug, brand: 'Tubu', name, shortDesc: null, description: '', images: [], thumbnail: null, basePrice: price, salePrice: null, certifications: [],
    variations: [{ id, sku: id, name: 'Lon 400g', retailPrice: price, salePrice: null, stock: 50 }],
  });
  api.get('/config/public', { ...publicConfig(), freeshipThreshold: 500_000, webGuestCartEnabled: true });
  api.get('/flash-sales/active', [
    { itemId: 'f1', variationId: 'v-flash', productSlug: 'sua-hat', productName: NAME, flashPrice: 284_000, retailPrice: 335_000, salePrice: null, soldCount: 0, quota: 20, perUserLimit: 2, endAt: FLASH_END() },
  ]);
  api.get('/products/sua-hat', product('sua-hat', 'v-flash', NAME, 335_000));
  api.get('/products/mon-sau', product('mon-sau', 'v-next', 'Món đứng sau', 65_000));
  api.allowUnmocked('GET /products', 'GET /products/:slug/bought-together', 'GET /flash-sales/upcoming', 'POST /checkout/shipping-estimate', 'POST /affiliate/touch');
  await page.addInitScript(() => {
    localStorage.setItem(
      'tubu.guestCart.v1',
      JSON.stringify([
        { variationId: 'v-flash', slug: 'sua-hat', quantity: 2, addedAt: 1 },
        { variationId: 'v-next', slug: 'mon-sau', quantity: 1, addedAt: 2 },
      ]),
    );
  });
}

test.describe('Giỏ web: dòng Giờ vàng vượt suất nói lý do', () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 375, height: 812 });
  });

  test('khách chưa đăng nhập: câu hiện khi lên 3, nút + đứng yên, về 2 thì hết câu và nhãn trở lại', async ({ page, api }) => {
    await guestCartWithFlash(page, api);
    await page.goto('/gio-hang');
    const row = line(page);
    const note = row.getByRole('status');
    await expect(row.getByText('Giờ vàng', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(note).toHaveText('');
    expect(await emptyNoteHeight(page, row), 'vùng báo trống không chiếm chỗ').toBe(0);
    const plusBefore = await top(plus(row));
    const nextBefore = await top(page.getByTestId('cart-line').nth(1));
    await shoot(page, 'khach-2');

    await plus(row).click();
    await expect(note).toHaveText('Giờ vàng tối đa 2 sản phẩm mỗi khách. Mua 3 thì cả dòng tính giá thường.');
    await expect(row.getByText('335.000đ').first()).toBeVisible();
    const moved = Math.abs((await top(plus(row))) - plusBefore);
    const pushed = (await top(page.getByTestId('cart-line').nth(1))) - nextBefore;
    await shoot(page, 'khach-3');
    expect(moved, 'nút + không dịch').toBeLessThanOrEqual(1);
    expect(pushed, `món sau bị đẩy ${pushed}px`).toBeLessThanOrEqual(40);

    await minus(row).click();
    await expect(note).toHaveText('');
    await expect(row.getByText('Giờ vàng', { exact: true })).toBeVisible();
    expect(await top(plus(row))).toBe(plusBefore);
  });

  // Khách vừa bấm "Đặt lại đơn này": dòng ghi thêm giá lần trước khi giá hôm nay khác. Qua lại giữa trong suất và quá suất làm câu đó hiện ra hoặc mất đi.
  for (const width of [360, 390]) {
    for (const { paid, shownAt } of [{ paid: 284_000, shownAt: 3 }, { paid: 335_000, shownAt: 2 }]) {
      test(`đặt lại đơn cũ, ${width}px, lần trước ${paid}: câu giá lần trước hiện ở số lượng ${shownAt} mà nút + và − đứng yên`, async ({ page, api }) => {
        await page.setViewportSize({ width, height: 800 });
        await guestCartWithFlash(page, api);
        await page.addInitScript((price) => {
          sessionStorage.setItem('tubu.guestCart.reorderNote', JSON.stringify({ skipped: [], paid: { 'v-flash': price }, at: Date.now() }));
        }, paid);
        await page.goto('/gio-hang');
        const row = line(page);
        const note = row.getByRole('status');
        const priceNote = row.getByTestId('guest-reorder-price');
        const buttons = async () => ({ plus: await top(plus(row)), minus: await top(minus(row)) });
        await expect(row.getByText('Giờ vàng', { exact: true })).toBeVisible({ timeout: 30_000 });
        await expect(priceNote).toHaveCount(shownAt === 2 ? 1 : 0);
        const before = await buttons();

        await plus(row).click();
        await expect(note).toContainText('Mua 3 thì cả dòng tính giá thường.');
        await expect(priceNote).toHaveCount(shownAt === 3 ? 1 : 0);
        await shoot(page, `dat-lai-${width}-${paid}`);
        expect(await buttons(), 'hai nút không dịch khi lên 3').toEqual(before);

        await minus(row).click();
        await expect(note).toHaveText('');
        await expect(priceNote).toHaveCount(shownAt === 2 ? 1 : 0);
        expect(await buttons(), 'hai nút không dịch khi về 2').toEqual(before);
      });
    }
  }

  test('khách đã đăng nhập: câu của máy chủ hiện trong vùng báo có sẵn, về 2 thì hết', async ({ page, api }) => {
    const user = { id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0 };
    const notice = 'Giá Giờ vàng chỉ áp dụng tối đa 2 sản phẩm cho bạn. Giảm số lượng còn 2 để được giá Giờ vàng, hoặc mua 3 sản phẩm với giá thường.';
    const flashEndAt = FLASH_END();
    const cart = (quantity: number) => {
      const deal = quantity <= 2;
      const unitPrice = deal ? 284_000 : 335_000;
      const item = {
        id: 'c1', variationId: 'v-flash', slug: 'sua-hat', productName: NAME, variationName: 'Lon 400g', thumbnail: null, unitPrice, listUnitPrice: 335_000,
        quantity, stock: 50, weight: 600, total: unitPrice * quantity, isFlash: deal, flashEndAt: deal ? flashEndAt : null, flashLimitNotice: deal ? null : notice,
      };
      return { items: [item], couponCode: null, subtotal: item.total, discount: 0, freeship: true, freeshipThreshold: 500_000, itemCount: quantity };
    };
    await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
    api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user }));
    api.get('/me', () => user);
    api.get('/me/coupons', []);
    api.get('/me/wishlist/ids', []);
    api.get('/config/public', { ...publicConfig(), freeshipThreshold: 500_000 });
    api.get('/flash-sales/active', []);
    api.get('/cart', () => cart(2));
    api.patch('/cart/items/:id', ({ call }) => cart((call.body as { quantity: number }).quantity));
    api.allowUnmocked('GET /checkout/shipping-estimate', 'GET /me/addresses', 'POST /coupons/preview', 'GET /coupons/available', 'GET /products/:slug/bought-together', 'GET /products');

    await page.goto('/gio-hang');
    const row = line(page);
    const note = row.getByRole('status');
    await expect(row.getByTestId('cart-flash-badge')).toBeVisible({ timeout: 30_000 });
    await expect(note).toHaveText('');
    expect(await emptyNoteHeight(page, row), 'vùng báo trống không chiếm chỗ').toBe(0);
    const plusBefore = await top(plus(row));
    await shoot(page, 'tai-khoan-2');

    await plus(row).click();
    await expect(note).toHaveText(notice);
    const moved = (await top(plus(row))) - plusBefore;
    await shoot(page, 'tai-khoan-3');
    expect(Math.abs(moved), `nút + dịch ${moved}px`).toBeLessThanOrEqual(1);

    await minus(row).click();
    await expect(note).toHaveText('');
    await expect(row.getByTestId('cart-flash-badge')).toBeVisible();
    expect(await top(plus(row))).toBe(plusBefore);
  });
});
