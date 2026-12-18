import { expect, type Page } from '@playwright/test';
import { test, mockSession, type MockApi } from './support/mock-api';
import { contrastIssues } from './support/axe';
import { blockedControls, scrollToEnd } from './support/deadtap';
import { blockedInDialog } from './support/deadtap-dialog';
import { footerCart } from './support/cart-footer-mocks';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';

/**
 * tubu-w69-01: bản Mini App của deadtap-sweep.web.spec.ts. navigation-deadtap.miniapp.spec.ts quét trang đóng ở 360/375px; ở đây quét thêm khổ 320px
 * (máy nhỏ nhất còn dùng) kèm tương phản chữ (axe `color-contrast`), và BÊN TRONG sheet đang mở (Bộ lọc của Danh mục, Chọn mã giảm giá của Giỏ) ở
 * 320/375px: không nút nào trong sheet bị thanh đáy, nút lùi hay lớp phủ che. API mock toàn bộ (bộ tham quan W182).
 */
const SCREENS = ['/', '/browse', '/product/:slug', '/cart', '/offers', '/game', '/profile'] as const;

function entryOf(tour: string) {
  const entry = tourEntries().find((e) => e.key === tour);
  if (!entry) throw new Error(`route-map thiếu ${tour}`);
  return entry;
}

async function prepare(page: Page, api: MockApi, tours: readonly string[]) {
  const user = tourUser('CUSTOMER');
  mockSession(api, user);
  mockTourWorld(api, user);
  for (const t of tours) entryOf(t).setup?.(api);
  api.allowUnmocked('GET /auth/me', 'GET /home', 'GET /home/me');
  await page.emulateMedia({ reducedMotion: 'reduce' });
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => {});
  await page.waitForTimeout(600);
}

const scrollPage = (page: Page, top: number) =>
  page.evaluate((y) => {
    const pages = document.querySelectorAll<HTMLElement>('.zaui-page');
    (pages[pages.length - 1] ?? document.scrollingElement)?.scrollTo(0, y);
  }, top);

test.describe('Mini App: quét chạm không ăn và tương phản, 320px', () => {
  test.use({ viewport: { width: 320, height: 640 } });

  for (const tour of SCREENS) {
    test(`${tour}: không điều khiển nào bị lớp cố định che, chữ đủ tương phản`, async ({ page, api }) => {
      await prepare(page, api, [tour]);
      await page.goto(entryOf(tour).miniapp);
      await expect(page.locator('.zaui-page').last()).toBeVisible({ timeout: 15_000 });
      await settle(page);
      expect.soft(await blockedControls(page, 'top'), 'ở đầu trang').toEqual([]);
      await scrollPage(page, 420);
      await page.waitForTimeout(350);
      expect.soft(await blockedControls(page, 'overlay'), 'sau khi cuộn 420px: các lớp cố định/dính che nhau').toEqual([]);
      if (await scrollToEnd(page)) expect.soft(await blockedControls(page, 'bottom'), 'cuộn hết trang: lớp phía dưới che điều khiển cuối trang').toEqual([]);
      await scrollPage(page, 0);
      await page.waitForTimeout(200);
      expect.soft(await contrastIssues(page), 'chữ thiếu tương phản').toEqual([]);
    });
  }
});

for (const width of [320, 375] as const) {
  test.describe(`Mini App: trong sheet đang mở, ${width}px`, () => {
    test.use({ viewport: { width, height: 640 } });

    test('sheet Bộ lọc của Danh mục: mọi nút trong sheet chạm được, chữ đủ tương phản', async ({ page, api }) => {
      await prepare(page, api, ['/browse']);
      await page.goto('/browse?all=1');
      const filter = page.getByRole('button', { name: 'Lọc', exact: true });
      await expect(filter).toBeVisible({ timeout: 15_000 });
      await settle(page);
      await filter.click();
      await expect(page.getByRole('heading', { name: 'Bộ lọc', level: 2 })).toBeVisible({ timeout: 10_000 });
      await page.waitForTimeout(600);
      expect.soft(await blockedInDialog(page), 'nút trong sheet bị che').toEqual([]);
      await page.evaluate(() => {
        const sheet = document.querySelector<HTMLElement>('.zaui-sheet-content');
        if (!sheet) return;
        for (const box of [sheet, ...Array.from(sheet.querySelectorAll<HTMLElement>('*'))]) if (box.scrollHeight > box.clientHeight + 4) box.scrollTo(0, box.scrollHeight);
      });
      await page.waitForTimeout(300);
      expect.soft(await blockedInDialog(page), 'cuối sheet: nút bị che').toEqual([]);
      expect.soft(await contrastIssues(page, '.zaui-sheet-content'), 'chữ trong sheet thiếu tương phản').toEqual([]);
    });

    test('sheet Chọn mã giảm giá của Giỏ: mọi nút trong sheet chạm được, chữ đủ tương phản', async ({ page, api }) => {
      await prepare(page, api, ['/cart']);
      // Giỏ đã có mã thì chạm hàng mã mở sheet; chưa có mã mà ví có mã dùng được thì chạm hàng là áp luôn mã tốt nhất.
      api.get('/cart', footerCart({ lines: 2, reached: false, coupon: { code: 'DACO', discount: 5_000 } }));
      await page.goto('/cart');
      const row = page.getByTestId('coupon-row');
      await expect(row).toBeVisible({ timeout: 15_000 });
      await settle(page);
      await row.click();
      await expect(page.getByRole('dialog').getByRole('heading', { name: 'Chọn mã giảm giá' })).toBeVisible({ timeout: 15_000 });
      await page.waitForTimeout(600);
      expect.soft(await blockedInDialog(page), 'nút trong sheet bị che').toEqual([]);
      expect.soft(await contrastIssues(page, '[role="dialog"]'), 'chữ trong sheet thiếu tương phản').toEqual([]);
    });
  });
}
