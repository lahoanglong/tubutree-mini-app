import { expect, type Page } from '@playwright/test';
import { publicConfig, test, type MockApi } from './support/mock-api';
import { assertSeededOnCi } from './support/a11y-db';
import { contrastIssues } from './support/axe';
import { blockedControls, scrollToEnd } from './support/deadtap';
import { blockedInDialog } from './support/deadtap-dialog';
import { footerCart } from './support/cart-footer-mocks';
import { solidPng } from './support/noise-png';
import { seedTourPublicData } from './support/tour-db';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';

/**
 * tubu-w69-01: quét "chạm không ăn" và tương phản chữ ở những chỗ navigation-deadtap.web.spec.ts (360/375px, trang đóng) chưa với tới:
 * - khổ hẹp nhất 320px và máy tính 1280px (thanh đầu dính thay thanh đáy);
 * - dải mời mở Zalo (Smart Banner) đang hiện ở điện thoại: dải nằm trong luồng, không lớp cố định nào che nút của nó, chữ đủ tương phản;
 * - BÊN TRONG sheet/hộp thoại đang mở (sheet lọc của Danh mục, sheet mã giảm giá của Giỏ): không nút nào bị thanh đáy, nút lùi nổi hay lớp phủ che.
 * Tương phản dùng luật `color-contrast` của axe (WCAG AA 4,5:1 chữ thường, 3:1 chữ lớn). Dữ liệu là bộ tham quan W182, API trình duyệt đều giả.
 */
const SCREENS = ['/', '/browse', '/product/:slug', '/cart', '/offers', '/game', '/profile'] as const;

const IMAGE_PNG = solidPng(150, 60, [47, 107, 79]);
const isServedImage = (url: URL) => url.pathname === '/api/img' || url.pathname.startsWith('/api/public-image/');

function entryOf(tour: string) {
  const entry = tourEntries().find((e) => e.key === tour);
  if (!entry) throw new Error(`route-map thiếu ${tour}`);
  return entry;
}

async function prepare(page: Page, api: MockApi, tours: readonly string[]) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('tubu_web_session', '1');
      localStorage.setItem('tubu_garden_hint_seen', '1');
    } catch {
      // không có localStorage: màn vẫn dựng
    }
  });
  await page.context().addCookies([{ name: 'tubu_web_session', value: '1', domain: 'localhost', path: '/' }]);
  mockTourWorld(api, tourUser('CUSTOMER'));
  for (const t of tours) entryOf(t).setup?.(api);
  api.allowUnmocked('GET /auth/me', 'GET /home', 'GET /home/me', 'GET /waste/requests', 'POST /cart/coupon');
  await page.route(isServedImage, (r) => r.fulfill({ contentType: 'image/png', body: IMAGE_PNG }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => {});
  await page.waitForTimeout(600);
}

async function sweepPage(page: Page) {
  expect.soft(await blockedControls(page, 'top'), 'ở đầu trang').toEqual([]);
  await page.evaluate(() => window.scrollTo(0, 420));
  await page.waitForTimeout(350);
  expect.soft(await blockedControls(page, 'overlay'), 'sau khi cuộn 420px: các lớp cố định/dính che nhau').toEqual([]);
  if (await scrollToEnd(page)) expect.soft(await blockedControls(page, 'bottom'), 'cuộn hết trang: lớp phía dưới che điều khiển cuối trang').toEqual([]);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
}

test.beforeAll(async () => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      assertSeededOnCi(await seedTourPublicData());
      return;
    } catch (e) {
      if (attempt >= 4 || !/40P01|deadlock/i.test(String(e))) throw e;
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
});

for (const vp of [
  { width: 320, height: 640, project: 'Web Customer Mobile', mobile: true },
  { width: 1280, height: 800, project: 'Web Customer', mobile: false },
] as const) {
  test.describe(`quét chạm không ăn và tương phản, web ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, ...(vp.mobile ? { hasTouch: true, isMobile: true } : {}) });
    test.beforeEach(({}, testInfo) => {
      test.skip(testInfo.project.name !== vp.project, 'tự đặt khổ từng ca, chỉ chạy ở một project');
    });

    for (const tour of SCREENS) {
      test(`${tour}: không điều khiển nào bị lớp cố định che, chữ đủ tương phản`, async ({ page, api }) => {
        const entry = entryOf(tour);
        await prepare(page, api, [tour]);
        await page.goto(entry.web);
        await expect(page.locator('main').first()).toBeVisible({ timeout: 15_000 });
        await settle(page);
        await sweepPage(page);
        expect.soft(await contrastIssues(page), 'chữ thiếu tương phản').toEqual([]);
      });
    }
  });
}

test.describe('Smart Banner (dải mời mở Zalo) đang hiện, điện thoại 375px', () => {
  test.use({ viewport: { width: 375, height: 812 } });
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'cần UA điện thoại (Pixel 7), chỉ chạy ở một project');
  });

  // Trang sản phẩm không vẽ dải (`isSmartBarHiddenPath`): quét các màn có dải.
  for (const tour of ['/', '/browse', '/offers'] as const) {
    test(`${tour}: nút của dải và của trang không bị che, chữ của dải đủ tương phản`, async ({ page, api, baseURL }) => {
      const entry = entryOf(tour);
      await prepare(page, api, [tour]);
      api.get('/config/public', { ...publicConfig({ aiAdvisorEnabled: true, freeshipThreshold: 500_000 }), mobileMiniappRedirectEnabled: true, miniappLiveEnabled: true });
      await page.context().addCookies([{ name: 'tubu_mini_auto', value: '1', url: baseURL! }]);
      await page.goto(entry.web);
      const bar = page.getByTestId('miniapp-smartbar');
      await expect(bar).toBeVisible({ timeout: 20_000 });
      await settle(page);
      await sweepPage(page);
      // Dải nằm trong luồng ngay trên nội dung: cuộn về đầu thì cả dải trong khung nhìn và mọi nút của nó chạm được.
      for (const button of await bar.locator('a[href], button').all()) await button.click({ trial: true });
      expect.soft(await contrastIssues(page, '[data-testid="miniapp-smartbar"]'), 'chữ của dải thiếu tương phản').toEqual([]);
    });
  }
});

for (const width of [320, 375] as const) {
  test.describe(`trong sheet đang mở, web ${width}px`, () => {
    test.use({ viewport: { width, height: 640 }, hasTouch: true, isMobile: true });
    test.beforeEach(({}, testInfo) => {
      test.skip(testInfo.project.name !== 'Web Customer Mobile', 'tự đặt khổ từng ca, chỉ chạy ở một project');
    });

    test('sheet Lọc của Danh mục: mọi nút trong sheet chạm được, chữ đủ tương phản', async ({ page, api }) => {
      await prepare(page, api, ['/browse']);
      await page.goto(`${entryOf('/browse').web}?q=tubu`);
      const filter = page.getByRole('button', { name: 'Lọc', exact: true });
      await expect(filter).toBeVisible({ timeout: 15_000 });
      await settle(page);
      await filter.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible({ timeout: 10_000 });
      await page.waitForTimeout(400);
      expect.soft(await blockedInDialog(page), 'nút trong sheet bị che').toEqual([]);
      await dialog.evaluate((el) => {
        for (const box of [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))]) if (box.scrollHeight > box.clientHeight + 4) box.scrollTo(0, box.scrollHeight);
      });
      await page.waitForTimeout(300);
      expect.soft(await blockedInDialog(page), 'cuối sheet: nút bị che').toEqual([]);
      expect.soft(await contrastIssues(page, '[role="dialog"]'), 'chữ trong sheet thiếu tương phản').toEqual([]);
    });

    test('sheet mã giảm giá của Giỏ: mọi nút trong sheet chạm được, chữ đủ tương phản', async ({ page, api }) => {
      await prepare(page, api, ['/cart']);
      // Giỏ đã có mã thì chạm hàng mã mở sheet; chưa có mã mà ví có mã dùng được thì chạm hàng là áp luôn mã tốt nhất.
      api.get('/cart', footerCart({ lines: 2, reached: false, coupon: { code: 'DACO', discount: 5_000 } }));
      await page.goto(entryOf('/cart').web);
      const row = page.locator('[data-testid="coupon-row"]:visible').first();
      await expect(row).toBeVisible({ timeout: 15_000 });
      await settle(page);
      await row.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible({ timeout: 10_000 });
      await page.waitForTimeout(400);
      expect.soft(await blockedInDialog(page), 'nút trong sheet bị che').toEqual([]);
      expect.soft(await contrastIssues(page, '[role="dialog"]'), 'chữ trong sheet thiếu tương phản').toEqual([]);
    });
  });
}
