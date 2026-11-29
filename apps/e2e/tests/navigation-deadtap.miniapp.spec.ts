import { expect, type Page } from '@playwright/test';
import { test, mockSession, type MockApi } from './support/mock-api';
import { blockedControls, scrollToEnd } from './support/deadtap';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';

/**
 * tubu-w63-01, bản Mini App của `navigation-deadtap.web.spec.ts`: hợp đồng điều hướng 2 lớp và quét "chạm không ăn" ở 360px và 375px.
 * Vùng cuộn của Mini App là `.zaui-page` (không phải cửa sổ); lịch sử do react-router giữ, vị trí mục nằm ở `history.state.idx`.
 */
const WIDTHS = [360, 375] as const;

const SCREENS: { tour: string; root: boolean; discovery?: boolean }[] = [
  { tour: '/', root: true },
  { tour: '/browse', root: true },
  { tour: '/product/:slug', root: false },
  { tour: '/cart', root: false },
  { tour: '/points/scan', root: true },
  { tour: '/offers', root: true },
  { tour: '/game', root: false, discovery: true },
  { tour: '/recycle', root: false, discovery: true },
  { tour: '/feed', root: false, discovery: true },
  { tour: '/profile', root: true },
];

const NAV = 'Điều hướng chính';

function entryOf(tour: string) {
  const entry = tourEntries().find((e) => e.key === tour);
  if (!entry) throw new Error(`route-map thiếu ${tour}`);
  return entry;
}

async function prepare(page: Page, api: MockApi, tours: string[]) {
  const user = tourUser('CUSTOMER');
  mockSession(api, user);
  mockTourWorld(api, user);
  for (const t of tours) entryOf(t).setup?.(api);
  api.allowUnmocked('GET /auth/me', 'GET /home', 'GET /home/me');
  await page.emulateMedia({ reducedMotion: 'reduce' });
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(600);
}

/** Đường dẫn trong ứng dụng: bỏ tiền tố `/zapps/<id>` nếu bản chạy có. */
const appPath = (page: Page) => new URL(page.url()).pathname.replace(/^\/zapps\/[^/]+/, '') || '/';
const historyIdx = (page: Page) => page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx ?? 0);
const scrollPage = (page: Page, top: number) =>
  page.evaluate((y) => {
    const pages = document.querySelectorAll<HTMLElement>('.zaui-page');
    (pages[pages.length - 1] ?? document.scrollingElement)?.scrollTo(0, y);
  }, top);

for (const width of WIDTHS) {
  test.describe(`Mini App: điều hướng 2 lớp và chạm không ăn, ${width}px`, () => {
    test.use({ viewport: { width, height: 760 } });

    test('lớp 1: đổi 3 tab gốc không thêm mục lịch sử; chạm lại tab đang mở không điều hướng', async ({ page, api }) => {
      await prepare(page, api, ['/', '/browse', '/offers', '/profile']);
      await page.goto('/');
      const nav = page.getByRole('navigation', { name: NAV });
      await expect(nav).toBeVisible({ timeout: 15_000 });
      await settle(page);
      const length = await page.evaluate(() => window.history.length);
      const idx = await historyIdx(page);

      for (const [label, path] of [['Danh mục', '/browse'], ['Ưu đãi', '/offers'], ['Cá nhân', '/profile']] as const) {
        await nav.getByRole('button', { name: new RegExp(`^${label}`) }).click();
        await expect.poll(() => appPath(page), { message: `chạm tab ${label}` }).toBe(path);
        expect(await page.evaluate(() => window.history.length), `đổi sang ${label} không thêm mục lịch sử`).toBe(length);
        expect(await historyIdx(page)).toBe(idx);
      }
      await nav.getByRole('button', { name: /^Cá nhân/ }).click();
      await page.waitForTimeout(200);
      expect(appPath(page)).toBe('/profile');
      expect(await historyIdx(page)).toBe(idx);
    });

    for (const screen of SCREENS) {
      test(`quét ${screen.tour}: không điều khiển nào bị lớp cố định che`, async ({ page, api }) => {
        const entry = entryOf(screen.tour);
        await prepare(page, api, [screen.tour]);
        await page.goto(entry.miniapp);
        await expect(page.locator('main').first()).toBeVisible({ timeout: 15_000 });
        await settle(page);

        expect.soft(await blockedControls(page, 'top'), 'ở đầu trang').toEqual([]);
        await scrollPage(page, 420);
        await page.waitForTimeout(350);
        expect.soft(await blockedControls(page, 'overlay'), 'sau khi cuộn 420px: các lớp cố định/dính che nhau').toEqual([]);
        if (await scrollToEnd(page)) expect.soft(await blockedControls(page, 'bottom'), 'cuộn hết trang: lớp phía dưới che điều khiển cuối trang').toEqual([]);
        await scrollPage(page, 0);
        await page.waitForTimeout(200);

        const back = page.getByRole('button', { name: 'Quay lại' });
        if (screen.root) {
          await expect(back).toHaveCount(0);
          await expect(page.getByRole('navigation', { name: NAV })).toBeVisible();
          return;
        }
        if (screen.discovery) {
          // Trang khám phá có thanh đáy, mở thẳng (độ sâu 0): không có nút lùi nổi trùng việc, lối thoát là thanh đáy và một chạm là rời trang.
          await expect(back).toHaveCount(0);
          const nav = page.getByRole('navigation', { name: NAV });
          await expect(nav).toBeVisible();
          await nav.getByRole('button', { name: /^Trang chủ/ }).click();
          await expect.poll(() => appPath(page), { message: 'một chạm vào tab gốc rời trang khám phá' }).toBe('/');
          return;
        }
        // Trang con mở thẳng (link Zalo, mã QR): một chạm vào "Quay lại" là rời trang, vẫn ở trong ứng dụng.
        await expect(back).toBeVisible();
        await back.click({ trial: true });
        await back.click();
        await expect.poll(() => appPath(page), { message: 'một chạm rời trang con' }).not.toBe(entry.miniapp);
      });
    }
  });
}
