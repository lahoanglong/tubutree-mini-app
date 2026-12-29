import type { Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { test, expect, publicConfig, type MockApi } from './support/mock-api';
import { asRealBrowser } from './support/real-browser';

/**
 * Nhắc khách chưa đăng nhập về giỏ còn bỏ dở ở Trang chủ web (cờ `web.guest_cart_reminder_enabled`): dòng nhắc thế chỗ hàng 64px của Quà khách mới.
 * Giỏ nằm trong localStorage; mọi lời gọi từ trình duyệt đi qua mock. Có REMINDER_SHOTS_DIR thì chụp ảnh 320/375/768/1280.
 */

const SHOTS_DIR = process.env.REMINDER_SHOTS_DIR;
const HOUR = 3_600_000;
const WEEK = 7 * 24 * HOUR;
/** Tiền tố slug của món trong giỏ: Trang chủ không có món nào khác mang nó, nên đếm được đúng lời gọi do dòng nhắc sinh ra. */
const SLUG = 'gcr-';

const product = (id: string, price: number, stock = 20) => ({
  id: `p-${id}`, slug: `${SLUG}${id}`, brand: 'Tubu', name: `Món nhắc giỏ ${id}`, shortDesc: '', description: '', images: [], thumbnail: null,
  basePrice: price, salePrice: null, certifications: [],
  variations: [{ id: `v-${id}`, sku: `GCR${id}`, name: 'Mặc định', attributes: {}, retailPrice: price, salePrice: null, stock }],
});
type Product = ReturnType<typeof product> & { fulfilment?: 'MERCHANT' };

function setup(api: MockApi, products: Product[], flagOn = true): void {
  api.get('/config/public', {
    ...publicConfig(),
    freeshipThreshold: 199000,
    webGuestCartEnabled: true,
    webGuestCheckoutEnabled: true,
    ...(flagOn ? { guestCartReminderEnabled: true } : {}),
  });
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  for (const p of products) api.get(`/products/${p.slug}`, p);
  api.post('/checkout/guest/quote', ({ call }) => {
    const { lines } = call.body as { lines: { variationId: string; quantity: number }[] };
    const subtotal = lines.reduce((s, l) => s + products.find((p) => p.variations[0]!.id === l.variationId)!.variations[0]!.retailPrice * l.quantity, 0);
    return { subtotal, comboDiscount: 0, shippingFee: null, total: null, shipTo: null };
  });
}

/** Giỏ có sẵn trước khi trang mở; `ago` là tuổi của món (ms). */
async function seedCart(page: Page, items: { id: string; ago: number }[]): Promise<void> {
  const value = JSON.stringify(items.map(({ id, ago }) => ({ variationId: `v-${id}`, slug: `${SLUG}${id}`, quantity: 1, addedAt: Date.now() - ago })));
  await page.addInitScript((v) => {
    try {
      localStorage.setItem('tubu.guestCart.v1', v);
    } catch {
      // không có localStorage: giỏ trống
    }
  }, value);
}

const row = (page: Page) => page.getByTestId('guest-cart-reminder');
const gift = (page: Page) => page.getByRole('region', { name: 'Quà khách mới' });
/** Lời gọi mà chỉ dòng nhắc giỏ gây ra ở Trang chủ. */
const cartCalls = (api: MockApi) => api.calls.filter((c) => c.path.includes('/checkout/guest/quote') || c.path.includes(`/products/${SLUG}`)).map((c) => `${c.method} ${c.path}`);
const reminderEvents = (api: MockApi) =>
  api.callsTo('POST', '/events/web').flatMap((c) =>
    (c.body as { events: { eventName: string; props: { action?: string } }[] }).events.filter((e) => e.eventName === 'guest_cart_reminder').map((e) => e.props),
  );

/** Trang đã chạy JS, cấu hình đã về và quá nhịp chờ báo giá (600 ms): dòng nhắc nếu có thì đã phải hiện. */
async function settledWithoutReminder(page: Page, api: MockApi): Promise<void> {
  await expect(gift(page)).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => api.callsTo('GET', '/config/public').length, { timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1_500);
  await expect(row(page)).toHaveCount(0);
}

test.describe('Nhắc giỏ khách quay lại ở Trang chủ', () => {
  test.beforeEach(async ({ page }) => asRealBrowser(page));

  for (const c of [
    { name: 'giỏ trống', cart: [], flagOn: true },
    { name: 'giỏ mới thêm 5 phút', cart: [{ id: 'a', ago: 5 * 60_000 }], flagOn: true },
    { name: 'cờ tắt, giỏ cũ', cart: [{ id: 'a', ago: 2 * HOUR }], flagOn: false },
  ]) {
    test(`${c.name}: không nhắc, không gọi API nào của giỏ`, async ({ page, api }) => {
      setup(api, [product('a', 100_000)], c.flagOn);
      if (c.cart.length > 0) await seedCart(page, c.cart);
      await page.goto('/');
      await settledWithoutReminder(page, api);
      expect(cartCalls(api)).toEqual([]);
      expect(reminderEvents(api)).toEqual([]);
    });
  }

  test('giỏ cũ: tối đa 3 ảnh, tổng tiền, số còn thiếu; bấm thì tới giỏ; ghi sự kiện hiện và bấm', async ({ page, api }) => {
    setup(api, [product('a', 100_000), product('b', 20_000), product('c', 15_000), product('d', 10_000)]);
    await seedCart(page, ['a', 'b', 'c', 'd'].map((id) => ({ id, ago: 2 * HOUR })));
    await page.goto('/');
    await expect(row(page)).toBeVisible({ timeout: 20_000 });
    await expect(row(page)).toContainText('Giỏ: 145.000đ');
    await expect(row(page)).toContainText('Thêm 54.000đ là miễn phí giao');
    await expect(page.getByTestId('guest-cart-reminder-thumb')).toHaveCount(3);
    await expect.poll(() => reminderEvents(api), { timeout: 15_000 }).toEqual([{ action: 'shown' }]);
    await row(page).getByRole('link').click();
    await page.waitForURL('**/gio-hang');
    await expect(page.getByTestId('cart-line')).toHaveCount(4, { timeout: 15_000 });
    await expect.poll(() => reminderEvents(api), { timeout: 15_000 }).toEqual([{ action: 'shown' }, { action: 'open' }]);
  });

  test('món hết hàng: chỉ tính món còn mua được; hết sạch thì không nhắc', async ({ page, api }) => {
    const items = [product('a', 100_000), product('b', 50_000, 0)];
    setup(api, items);
    await seedCart(page, [{ id: 'a', ago: 2 * HOUR }, { id: 'b', ago: 2 * HOUR }]);
    await page.goto('/');
    await expect(row(page)).toContainText('Giỏ: 100.000đ', { timeout: 20_000 });
    await expect(page.getByTestId('guest-cart-reminder-thumb')).toHaveCount(1);
    api.get(`/products/${SLUG}a`, product('a', 100_000, 0));
    await page.goto('/');
    await settledWithoutReminder(page, api);
  });

  test('giá đã đổi giữa hai lần mở: hiện giá mới', async ({ page, api }) => {
    setup(api, [product('a', 100_000)]);
    await seedCart(page, [{ id: 'a', ago: 2 * HOUR }]);
    await page.goto('/');
    await expect(row(page)).toContainText('Giỏ: 100.000đ', { timeout: 20_000 });
    setup(api, [product('a', 250_000)]);
    await page.goto('/');
    await expect(row(page)).toContainText('Giỏ: 250.000đ', { timeout: 20_000 });
    await expect(row(page)).toContainText('Đã được miễn phí giao hàng');
  });

  test('bấm ẩn: Quà khách mới trở lại, mở lại trang không nhắc và không gọi API; quá 7 ngày thì nhắc lại', async ({ page, api }) => {
    setup(api, [product('a', 100_000)]);
    await seedCart(page, [{ id: 'a', ago: 2 * HOUR }]);
    await page.goto('/');
    await row(page).getByRole('button', { name: 'Ẩn nhắc giỏ hàng trong 7 ngày' }).click({ timeout: 20_000 });
    await expect(row(page)).toHaveCount(0);
    await expect(gift(page)).toBeVisible();
    const until = await page.evaluate(() => Number(localStorage.getItem('tubu.guestCartReminder.v1')));
    expect(Math.abs(until - Date.now() - WEEK)).toBeLessThan(60_000);
    await expect.poll(() => reminderEvents(api).map((p) => p.action), { timeout: 15_000 }).toContain('dismiss');

    const before = cartCalls(api).length;
    await page.goto('/');
    await settledWithoutReminder(page, api);
    expect(cartCalls(api)).toHaveLength(before);

    await page.evaluate(() => localStorage.setItem('tubu.guestCartReminder.v1', String(Date.now() - 1)));
    await page.goto('/');
    await expect(row(page)).toBeVisible({ timeout: 20_000 });
  });
});

/** Chữ của dòng nhắc đang bị cắt "…" hoặc tràn khỏi hàng. */
const clippedTexts = (page: Page) =>
  row(page).evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>('div')].filter((d) => d.textContent && (d.scrollWidth > d.clientWidth + 1 || d.scrollHeight > d.clientHeight + 1)).map((d) => d.textContent),
  );

const SIZES = [
  { width: 360, height: 640 },
  { width: 320, height: 640 },
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
];

test.describe('Dòng nhắc giỏ không xê dịch bố cục', () => {
  test('thanh đáy 320px: HTML mới tới hai mục đầu thì chúng đã đứng đúng chỗ', async ({ page, api }, info) => {
    test.skip(info.project.name !== 'Web Customer', 'tự đặt khổ, chỉ chạy ở một project');
    await page.setViewportSize({ width: 320, height: 640 });
    setup(api, [], false);
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Thanh điều hướng dưới' });
    await expect(nav).toBeVisible({ timeout: 20_000 });
    const firstTwo = () => nav.locator(':scope > a').evaluateAll((els) => els.slice(0, 2).map((e) => [e.getBoundingClientRect().x, e.getBoundingClientRect().width]));
    const full = await firstTwo();
    await nav.evaluate((el) => [...el.children].slice(2).forEach((c) => c.remove()));
    expect(await firstTwo()).toEqual(full);
  });

  for (const size of SIZES) {
    test(`CLS cờ tắt và cờ bật, ${size.width}px`, async ({ page, api }, info) => {
      test.skip(info.project.name !== 'Web Customer', 'tự đặt khổ từng ca, chỉ chạy ở một project');
      await page.setViewportSize(size);
      await seedCart(page, [{ id: 'a', ago: 2 * HOUR }, { id: 'b', ago: 2 * HOUR }, { id: 'c', ago: 2 * HOUR }]);
      await page.addInitScript(() => {
        type Rect = { x: number; y: number; width: number; height: number };
        type Shift = { hadRecentInput: boolean; value: number; startTime: number; sources: { node: Node | null; previousRect: Rect; currentRect: Rect }[] };
        // Chrome vẽ cả khi HTML mới tới một phần, mục tới sau đẩy mục đã vẽ: ngẫu nhiên theo mạng, cờ không đổi được vì dòng nhắc do JS vẽ sau đó.
        // Chỉ đếm từ khi HTML đã đọc xong và vẽ hai khung; ca dưới kiểm dòng nhắc hiện sau mốc này.
        const w = window as unknown as { __entries: { at: number; value: number; lines: string[] }[]; __parsedAt?: number; __rowAt?: number };
        w.__entries = [];
        document.addEventListener('DOMContentLoaded', () => requestAnimationFrame(() => requestAnimationFrame(() => (w.__parsedAt = performance.now()))));
        new MutationObserver((_, self) => {
          if (!document.querySelector('[data-testid="guest-cart-reminder"]')) return;
          w.__rowAt = performance.now();
          self.disconnect();
        }).observe(document, { childList: true, subtree: true });
        const rect = (r: Rect) => `${r.x},${r.y} ${r.width}x${r.height}`;
        const name = (n: Node | null) => {
          const el = n instanceof Element ? n : n?.parentElement;
          return el ? `${el.tagName}[${el.closest('[data-home-block]')?.getAttribute('data-home-block') ?? el.getAttribute('class') ?? ''}] "${el.textContent?.slice(0, 40)}"` : '?';
        };
        new PerformanceObserver((list) => {
          for (const e of list.getEntries() as unknown as Shift[]) {
            if (e.hadRecentInput) continue;
            w.__entries.push({
              at: e.startTime,
              value: e.value,
              lines: e.sources.map((s) => `${Math.round(e.startTime)}ms ${e.value.toFixed(4)} ${name(s.node)}: ${rect(s.previousRect)} -> ${rect(s.currentRect)}`),
            });
          }
        }).observe({ type: 'layout-shift', buffered: true });
      });
      const items = [product('a', 100_000), product('b', 20_000), product('c', 15_000)];
      const measure = async (flagOn: boolean) => {
        setup(api, items, flagOn);
        await page.goto('/');
        if (flagOn) await expect(row(page)).toBeVisible({ timeout: 20_000 });
        else await settledWithoutReminder(page, api);
        await page.waitForTimeout(1_000);
        const strip = page.locator('[data-home-block="welcome"]');
        const box = (await strip.boundingBox())!;
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        const seen = await page.evaluate(() => {
          const w = window as unknown as { __entries: { at: number; value: number; lines: string[] }[]; __parsedAt?: number; __rowAt?: number };
          const from = w.__parsedAt!;
          const counted = w.__entries.filter((e) => e.at >= from);
          return { parsedAt: from, rowAt: w.__rowAt, cls: counted.reduce((s, e) => s + e.value, 0), shifts: `HTML xong ${Math.round(from)}ms\n${w.__entries.flatMap((e) => e.lines).join('\n')}` };
        });
        if (flagOn) expect(seen.rowAt).toBeGreaterThan(seen.parsedAt);
        return { cls: seen.cls, height: box.height, overflow, shifts: seen.shifts };
      };
      const off = await measure(false);
      const on = await measure(true);
      console.log(`CLS ${size.width}px: cờ tắt ${off.cls.toFixed(4)} (dải ${off.height}px), cờ bật ${on.cls.toFixed(4)} (dải ${on.height}px)`);
      if (SHOTS_DIR) {
        mkdirSync(SHOTS_DIR, { recursive: true });
        await page.screenshot({ path: `${SHOTS_DIR}/nhac-gio-${size.width}.png` });
      }
      expect(on.height).toBe(off.height);
      expect(on.cls, `xê dịch cờ tắt:\n${off.shifts}\nxê dịch cờ bật:\n${on.shifts}`).toBeLessThanOrEqual(off.cls + 0.001);
      expect(on.overflow).toBeLessThanOrEqual(0);
      // Chữ không bị cắt và nút đủ 44px ở mọi khổ.
      expect(await clippedTexts(page)).toEqual([]);
      const hide = (await row(page).getByRole('button').boundingBox())!;
      expect(Math.min(hide.width, hide.height)).toBeGreaterThanOrEqual(44);

      // Câu dài nhất: giỏ lẫn hàng gian hàng, tổng tiền bảy chữ số, còn thiếu sáu chữ số.
      setup(api, [{ ...product('a', 1_250_000), fulfilment: 'MERCHANT' }, product('b', 20_000), product('c', 15_000)]);
      await page.goto('/');
      await expect(row(page)).toContainText('Thêm 164.000đ hàng Tubu là miễn phí giao', { timeout: 20_000 });
      if (SHOTS_DIR) await page.screenshot({ path: `${SHOTS_DIR}/nhac-gio-gian-hang-${size.width}.png` });
      expect(await clippedTexts(page)).toEqual([]);
    });
  }
});
