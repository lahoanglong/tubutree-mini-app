import { expect, type Page, type TestInfo } from '@playwright/test';
import { test as mocked } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';
import { footerCart, mockCouponHint } from './support/cart-footer-mocks';

/**
 * Web ở khổ điện thoại 360 / 390 / 430px (khổ Mini App Zalo): không cuộn ngang, thanh đáy 5 tab dính đáy màn và cao đúng 60px (vùng an toàn = 0 trên trình duyệt thử),
 * không che nội dung cuối trang; trang có thanh hành động dính (giỏ) thì thanh 5 tab nhường chỗ và nút chính nằm hết trong màn, không bị thanh nào đè.
 * Chạy ở project "Web Customer" (spec tự đặt khổ màn).
 */
const WIDTHS = [360, 390, 430] as const;
const HEIGHT = 800;
const NAV_H = 60;
/** Trang gốc có thanh đáy 5 tab (route-map: Trang chủ, Danh mục, Ưu đãi). */
const ROOTS = ['/', '/san-pham', '/uu-dai'] as const;

const onlyCustomerProject = (testInfo: TestInfo) =>
  testInfo.skip(testInfo.project.name !== 'Web Customer', 'spec tự đặt khổ màn, chỉ chạy ở project "Web Customer"');

const overflow = (page: Page) =>
  page.evaluate(() => ({
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    body: document.body.scrollWidth - document.body.clientWidth,
  }));

const session = (page: Page) =>
  page.addInitScript(() => {
    try {
      localStorage.setItem('tubu_web_session', '1');
    } catch {
      // không có localStorage: spec vẫn chạy
    }
  });

mocked.describe('thanh đáy 5 tab ở 360–430px', () => {
  for (const width of WIDTHS) {
    for (const route of ROOTS) {
      mocked(`${route} ${width}px: không cuộn ngang, thanh đáy dính đáy màn, chân trang không nằm dưới thanh`, async ({ page, api }, testInfo) => {
        onlyCustomerProject(testInfo);
        await session(page);
        mockDiscovery(api, { returning: true, shipping: true });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: HEIGHT });
        await page.goto(route);
        const nav = page.getByRole('navigation', { name: 'Thanh điều hướng dưới' });
        await expect(nav).toBeVisible({ timeout: 30_000 });
        await page.waitForLoadState('networkidle');
        expect(await overflow(page)).toEqual({ doc: 0, body: 0 });

        const box = (await nav.boundingBox())!;
        expect(Math.round(box.y + box.height)).toBe(HEIGHT);
        expect(Math.round(box.height)).toBe(NAV_H);
        expect(Math.round(box.width)).toBe(width);

        const toBottom = () => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await toBottom();
        // Cụm cuối Trang chủ chỉ dựng khi khách cuộn tới và làm trang dài thêm: phải có nó rồi mới biết đâu là đáy thật.
        if (route === '/') await expect(page.getByTestId('home-more-shelves').getByTestId('home-quiz-card')).toBeVisible({ timeout: 20_000 });
        // Cuộn hết trang: khối đệm nằm trọn trong màn và cao hơn thanh, nên dòng cuối của trang nằm trên mép trên thanh. Kệ trong cụm còn đổi chiều cao
        // khi dữ liệu về, nên mỗi lần đo đều cuộn lại xuống đáy trước, như khách cuộn tiếp.
        await expect(async () => {
          await toBottom();
          const spacer = (await page.getByTestId('bottom-nav-spacer').boundingBox())!;
          expect(spacer.height).toBeGreaterThanOrEqual(NAV_H);
          expect(Math.round(spacer.y + spacer.height)).toBeLessThanOrEqual(HEIGHT);
        }).toPass({ timeout: 10_000 });
        const boxAtBottom = (await nav.boundingBox())!;
        expect(Math.round(boxAtBottom.y + boxAtBottom.height)).toBe(HEIGHT);
        expect(await overflow(page)).toEqual({ doc: 0, body: 0 });
      });
    }
  }
});

const user = {
  id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
  pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0,
};

mocked.describe('giỏ hàng: thanh hành động dính và thanh 5 tab', () => {
  for (const width of WIDTHS) {
    mocked(`/gio-hang ${width}px: thanh 5 tab nhường chỗ, nút chính nằm trong màn và không bị đè`, async ({ page, api }, testInfo) => {
      onlyCustomerProject(testInfo);
      await session(page);
      api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user }));
      api.get('/me', () => user);
      api.get('/me/coupons', []);
      api.get('/me/wishlist/ids', []);
      api.get('/config/public', {
        freeshipThreshold: 200_000,
        support: { hotline: '0984606774', email: 'tubutree@gmail.com' },
        waste: { enabled: true, dropoff: true, mailin: true, pickup: false },
      });
      api.get('/cart', footerCart({}));
      api.get('/flash-sales/active', []);
      api.allowUnmocked('POST /coupons/preview', 'GET /coupons/available');
      mockCouponHint(api, { usable: 2, maxSaving: 43_800 });

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: HEIGHT });
      await page.goto('/gio-hang');
      const bar = page.getByTestId('sticky-bar');
      await expect(bar).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-bottom-nav]')).toBeHidden();
      expect(await overflow(page)).toEqual({ doc: 0, body: 0 });

      const barBox = (await bar.boundingBox())!;
      expect(Math.round(barBox.y + barBox.height)).toBe(HEIGHT);
      // Mọi nút trong thanh nằm trọn trong màn, và phần tử trên cùng tại tâm nút chính là nút đó (không bị thanh nào đè).
      const buttons = bar.getByRole('button');
      const link = bar.getByRole('link');
      const ctas = (await buttons.count()) + (await link.count());
      expect(ctas).toBeGreaterThan(0);
      const covered = await bar.evaluate((el) => {
        const out: string[] = [];
        for (const c of el.querySelectorAll<HTMLElement>('button, a[href]')) {
          const r = c.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (r.left < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight || !top || !c.contains(top)) {
            out.push(`${(c.textContent ?? '').trim().slice(0, 24)} (${Math.round(r.left)}–${Math.round(r.right)} × ${Math.round(r.bottom)})`);
          }
        }
        return out;
      });
      expect(covered, `nút trong thanh dính bị đè hoặc ra ngoài màn ở ${width}px`).toEqual([]);
    });
  }
});
