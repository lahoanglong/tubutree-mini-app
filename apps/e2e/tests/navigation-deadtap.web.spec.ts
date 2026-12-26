import { expect, type Page } from '@playwright/test';
import { test, type MockApi } from './support/mock-api';
import { assertSeededOnCi } from './support/a11y-db';
import { blockedControls, scrollToEnd } from './support/deadtap';
import { solidPng } from './support/noise-png';
import { seedTourPublicData } from './support/tour-db';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';

/**
 * tubu-w63-01: hợp đồng điều hướng 2 lớp và quét "chạm không ăn" trên web khổ điện thoại 360px và 375px.
 * - Lớp 1 (5 tab gốc của thanh đáy): đổi tab không thêm mục lịch sử, Back không dội qua lại giữa các tab; chạm lại tab đang mở thì cuộn về đầu.
 * - Lớp 2 (trang con): mỗi trang con có nút "Quay lại" chạm được, một chạm là rời trang về trang cha/Trang chủ; đổi tab trong trang không thêm mục
 *   lịch sử; vòng A → B → A không làm nút lùi dội qua lại.
 * - Quét (`support/deadtap.ts`, `elementFromPoint` tại tâm từng nút/link/ô nhập đang thấy): ở đầu trang không lớp cố định/dính phía trên nào che
 *   điều khiển; sau khi cuộn, các lớp cố định/dính (thanh đáy, nút lùi, thanh dính của trang) không che nhau; cuộn hết trang, không lớp phía dưới
 *   nào che điều khiển cuối trang.
 * Dữ liệu là bộ tham quan của W182 (khách đã đăng nhập, giỏ có hàng); mọi lệnh gọi API ở trình duyệt đều giả.
 */
const WIDTHS = [360, 375] as const;

/** Mười màn chính của khách: khoá là route Mini App trong route-map (bộ tham quan), `root` là tab gốc của thanh đáy. */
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

const IMAGE_PNG = solidPng(150, 60, [47, 107, 79]);
const isServedImage = (url: URL) => url.pathname === '/api/img' || url.pathname.startsWith('/api/public-image/');
const NAV = 'Thanh điều hướng dưới';

function entryOf(tour: string) {
  const entry = tourEntries().find((e) => e.key === tour);
  if (!entry) throw new Error(`route-map thiếu ${tour}`);
  return entry;
}

async function prepare(page: Page, api: MockApi, tours: string[]) {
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

const pathOf = (page: Page) => new URL(page.url()).pathname;
const historyLength = (page: Page) => page.evaluate(() => window.history.length);
const depthOf = (page: Page) => page.evaluate(() => (window.history.state as { tubuDepth?: number } | null)?.tubuDepth ?? 0);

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

for (const width of WIDTHS) {
  test.describe(`điều hướng 2 lớp và chạm không ăn, web ${width}px`, () => {
    test.use({ viewport: { width, height: 760 }, hasTouch: true, isMobile: true });
    test.beforeEach(({}, testInfo) => {
      test.skip(testInfo.project.name !== 'Web Customer Mobile', 'tự đặt khổ từng ca, chỉ chạy ở một project');
    });

    test('lớp 1: đổi 3 tab gốc không thêm mục lịch sử, Back không dội giữa các tab', async ({ page, api }) => {
      await prepare(page, api, ['/', '/browse', '/offers', '/profile', '/cart']);
      // Mục đứng trước dãy tab trong lịch sử: Back sau khi đổi tab phải về đúng đây, không về một tab đã bấm.
      await page.goto(entryOf('/cart').web);
      await settle(page);
      await page.goto('/');
      const nav = page.getByRole('navigation', { name: NAV });
      await expect(nav).toBeVisible({ timeout: 15_000 });
      await settle(page);
      const before = await historyLength(page);

      const visited = ['/'];
      for (const [label, path] of [['Danh mục', '/san-pham'], ['Ưu đãi', '/uu-dai'], ['Cá nhân', '/tai-khoan']] as const) {
        await nav.getByRole('link', { name: new RegExp(`^${label}`) }).click();
        await expect.poll(() => pathOf(page), { message: `chạm tab ${label}` }).toBe(path);
        visited.push(path);
        expect(await historyLength(page), `đổi sang ${label} không thêm mục lịch sử`).toBe(before);
      }

      await page.goBack();
      await expect.poll(() => pathOf(page), { message: 'Back rời hẳn dãy tab' }).toBe(entryOf('/cart').web);
      expect(visited).not.toContain(pathOf(page));
    });

    test('lớp 1: chạm lại tab đang mở thì cuộn về đầu trang, không điều hướng', async ({ page, api }) => {
      await prepare(page, api, ['/browse']);
      await page.goto('/san-pham?all=1');
      const nav = page.getByRole('navigation', { name: NAV });
      await expect(nav).toBeVisible({ timeout: 15_000 });
      await settle(page);
      await page.evaluate(() => window.scrollTo(0, 600));
      const scrolled = await page.evaluate(() => window.scrollY);
      test.skip(scrolled < 100, 'trang không đủ dài để cuộn');
      const before = await historyLength(page);
      await nav.getByRole('link', { name: /^Danh mục/ }).click();
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      expect(await historyLength(page)).toBe(before);
      expect(page.url()).toContain('/san-pham?all=1');
    });

    test('lớp 1: vào trang khám phá từ Trang chủ rồi chạm "Trang chủ": lùi thật, không để lại hai mục Trang chủ', async ({ page, api }) => {
      await prepare(page, api, ['/', '/game']);
      await page.goto('/');
      const nav = page.getByRole('navigation', { name: NAV });
      await expect(nav).toBeVisible({ timeout: 15_000 });
      await settle(page);
      const garden = page.locator('main a[href="/vuon-xanh"]').first();
      test.skip((await garden.count()) === 0, 'Trang chủ của bộ dữ liệu này không có link Vườn Xanh');
      await garden.click();
      await expect.poll(() => pathOf(page)).toBe('/vuon-xanh');
      await settle(page);
      await page.getByRole('navigation', { name: NAV }).getByRole('link', { name: /^Trang chủ/ }).click();
      await expect.poll(() => pathOf(page)).toBe('/');
      // Lùi thật về mục Trang chủ ban đầu (độ sâu 0): nút Back kế tiếp rời site chứ không hiện lại Trang chủ lần nữa.
      expect(await page.evaluate(() => (window.history.state as { tubuDepth?: number } | null)?.tubuDepth ?? 0)).toBe(0);
    });

    test('lớp 1: link trong trang giữa hai tab gốc, đích nằm ngay trước: lùi thật (Ưu đãi → Mua xoay vòng → Ưu đãi không thành ba mục)', async ({ page, api }) => {
      await prepare(page, api, ['/offers', '/browse']);
      await page.goto(entryOf('/offers').web);
      await expect(page.getByTestId('ecosystem-nav-pills')).toBeVisible({ timeout: 15_000 });
      await settle(page);
      const before = await historyLength(page);

      // Link mang query là một trạng thái cụ thể của tab (không phải "về tab đó"): đi như thường, đẩy một mục.
      await page.getByTestId('ecosystem-nav-pills').locator('a[href="/san-pham?filter=subscription"]').click();
      await expect.poll(() => new URL(page.url()).search).toBe('?filter=subscription');
      expect(pathOf(page)).toBe('/san-pham');
      expect(await historyLength(page)).toBe(before + 1);
      expect(await depthOf(page)).toBe(1);
      await settle(page);

      await page.getByTestId('subscription-browse-banner').getByRole('link', { name: 'Về Ưu đãi' }).click();
      await expect.poll(() => pathOf(page), { message: 'về lại Ưu đãi' }).toBe('/uu-dai');
      expect(await historyLength(page), 'lùi về mục Ưu đãi có sẵn, không đẩy bản sao').toBe(before + 1);
      expect(await depthOf(page), 'Ưu đãi lại là mục đầu: Back kế tiếp rời site').toBe(0);
      // Mục Mua xoay vòng vẫn nằm phía trước (Forward), chứng tỏ đây là lùi chứ không phải thay mục.
      await page.goForward();
      await expect.poll(() => new URL(page.url()).search).toBe('?filter=subscription');
    });

    for (const screen of SCREENS) {
      test(`quét ${screen.tour}: không điều khiển nào bị lớp cố định che`, async ({ page, api }) => {
        const entry = entryOf(screen.tour);
        await prepare(page, api, [screen.tour]);
        await page.goto(entry.web);
        await expect(page.locator('main').first()).toBeVisible({ timeout: 15_000 });
        await settle(page);

        expect.soft(await blockedControls(page, 'top'), 'ở đầu trang').toEqual([]);

        await page.evaluate(() => window.scrollTo(0, 420));
        await page.waitForTimeout(350);
        expect.soft(await blockedControls(page, 'overlay'), 'sau khi cuộn 420px: các lớp cố định/dính che nhau').toEqual([]);

        if (await scrollToEnd(page)) expect.soft(await blockedControls(page, 'bottom'), 'cuộn hết trang: lớp phía dưới che điều khiển cuối trang').toEqual([]);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(200);

        const back = page.getByRole('button', { name: 'Quay lại' });
        if (screen.root) {
          // Tab gốc: lối thoát là thanh đáy, không có nút tròn nổi đè lên đầu trang.
          await expect(back).toHaveCount(0);
          await expect(page.getByRole('navigation', { name: NAV })).toBeVisible();
          return;
        }
        if (screen.discovery) {
          // Trang khám phá có thanh đáy, mở thẳng (độ sâu 0): không có nút lùi nổi trùng việc, lối thoát là thanh đáy và một chạm là rời trang.
          await expect(back).toHaveCount(0);
          const nav = page.getByRole('navigation', { name: NAV });
          await expect(nav).toBeVisible();
          await nav.getByRole('link', { name: /^Trang chủ/ }).click();
          await expect.poll(() => pathOf(page), { message: 'một chạm vào tab gốc rời trang khám phá' }).toBe('/');
          return;
        }
        // Trang con mở thẳng (link chia sẻ): một chạm vào "Quay lại" là rời trang, vẫn ở trong site.
        await expect(back.first()).toBeVisible();
        await back.first().click({ trial: true });
        await back.first().click();
        await expect.poll(() => pathOf(page), { message: 'một chạm rời trang con' }).not.toBe(entry.web);
        expect(page.url()).toMatch(/^http:\/\/localhost:\d+\//);
      });
    }

    // Danh mục và Cộng đồng lọc bằng chip (không phải hàng tab): bộ lọc của hai màn đó ghi URL qua `use-browse-state` / `router.replace`, có spec đơn vị riêng.
    for (const tour of ['/offers', '/game'] as const) {
      test(`${tour}: đổi tab trong trang không thêm mục lịch sử`, async ({ page, api }) => {
        const entry = entryOf(tour);
        await prepare(page, api, [tour]);
        await page.goto(entry.web);
        await expect(page.locator('main').first()).toBeVisible({ timeout: 15_000 });
        await settle(page);
        const path = pathOf(page);
        const before = await historyLength(page);
        const tabs = page.locator('main [role="tab"]:visible');
        const count = Math.min(await tabs.count(), 5);
        expect(count, 'màn này phải có hàng tab').toBeGreaterThan(0);
        let checked = 0;
        for (let i = 0; i < count; i += 1) {
          await tabs.nth(i).click();
          await page.waitForTimeout(250);
          if (pathOf(page) !== path) break;
          expect(await historyLength(page), `chạm tab thứ ${i + 1}`).toBe(before);
          checked += 1;
        }
        expect(checked, 'ít nhất một tab đổi nội dung tại chỗ đã được kiểm').toBeGreaterThan(0);
      });
    }

    test('lớp 2: vòng trang sản phẩm → Giỏ → trang sản phẩm: "Quay lại" về trang cha, không dội về Giỏ', async ({ page, api }) => {
      const pdp = entryOf('/product/:slug').web;
      const cart = entryOf('/cart').web;
      await prepare(page, api, ['/product/:slug', '/cart']);
      await page.goto(pdp);
      await expect(page.locator('main').first()).toBeVisible({ timeout: 15_000 });
      await settle(page);
      // Hai lượt chuyển trang mềm bằng chính link đang thấy trên màn (như khách chạm biểu tượng giỏ rồi chạm lại món trong giỏ).
      const soft = (href: string) =>
        page.evaluate((to) => {
          const link = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).find((l) => l.pathname === to && l.offsetParent !== null);
          if (link) link.click();
          return !!link;
        }, href);
      test.skip(!(await soft(cart)), 'trang sản phẩm của bộ dữ liệu này không có link Giỏ đang thấy');
      await expect.poll(() => pathOf(page)).toBe(cart);
      await settle(page);
      test.skip(!(await soft(pdp)), 'Giỏ của bộ dữ liệu này không có link về trang sản phẩm');
      await expect.poll(() => pathOf(page)).toBe(pdp);
      await settle(page);

      await page.getByRole('button', { name: 'Quay lại' }).first().click();
      await expect.poll(() => pathOf(page), { message: 'thoát vòng về trang cha' }).toBe('/san-pham');
    });
  });
}

test.describe('điều hướng web từ md, 1280px', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer', 'tự đặt khổ, chỉ chạy ở một project');
  });

  test('link giữa hai tab gốc đi như mọi site (không lùi thay): Back của trình duyệt qua từng trang', async ({ page, api }) => {
    await prepare(page, api, ['/offers', '/browse']);
    await page.goto(entryOf('/offers').web);
    await expect(page.getByTestId('ecosystem-nav-pills')).toBeVisible({ timeout: 15_000 });
    await settle(page);
    const before = await historyLength(page);
    await page.getByTestId('ecosystem-nav-pills').locator('a[href="/san-pham?filter=subscription"]').click();
    await expect.poll(() => new URL(page.url()).search).toBe('?filter=subscription');
    await settle(page);
    await page.getByTestId('subscription-browse-banner').getByRole('link', { name: 'Về Ưu đãi' }).click();
    await expect.poll(() => pathOf(page)).toBe('/uu-dai');
    expect(await historyLength(page), 'từ md link đẩy mục mới').toBe(before + 2);
    expect(await depthOf(page)).toBe(2);
  });
});
