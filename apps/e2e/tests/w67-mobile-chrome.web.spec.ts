import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test as base, type Page, type TestInfo } from '@playwright/test';
import { test as mocked, type MockApi } from './support/mock-api';
import { STATES, mockWorld } from './support/checkout-states';
import { footerCart, mockCouponHint } from './support/cart-footer-mocks';

/**
 * tubu-w67-01: phần "chrome" của web ở điện thoại, đo trên trình duyệt thật ở 360 / 375 / 1280px.
 * - Tiêu đề "Cộng đồng Vườn Tubu" nằm MỘT dòng ở 360 và 375px (PageHeader dense), cả khi mở thẳng (không có nút lùi) lẫn khi có nút lùi nổi
 *   (tiêu đề chừa 48px bên trái).
 * - Chân trang gọn của điện thoại: hai hàng liên hệ / lối phụ + ba hàng chính sách, mọi link cao ≥ 44px, không bị thanh đáy che, không cuộn ngang.
 * - Nút lùi nổi dùng token `--z-web-back`: nền thanh 39, nút 41, sheet z-50 (lớp phủ của web) che được cả hai.
 * - Giỏ và thanh toán: số tiền dùng tabular-nums, không cuộn ngang.
 * Ảnh chụp ghi vào W67_EVIDENCE_DIR khi biến này có giá trị (feed.375.png, footer.375.png, cart.375.png, checkout.375.png và bản 360 / 1280).
 * Chạy ở project "Web Customer" (spec tự đặt khổ màn), project "Web Customer Mobile" bỏ qua để khỏi chạy trùng.
 */
const EVIDENCE = process.env.W67_EVIDENCE_DIR ?? '';
const PHONES = [360, 375] as const;
const HEIGHT = 812;
/**
 * Chân trang gọn ở 360–375px: bảy hàng liên kết 44px (liên hệ, lối phụ, năm hàng chính sách 2 cột cho 10 lối Bộ Công Thương) + khối pháp lý.
 * Đo 382px ngày 20/12 khi thêm Giá, Khiếu nại, Điều kiện cung cấp. Trần này chặn việc thêm hàng mới mà không tính lại.
 */
const FOOTER_MAX_HEIGHT = 400;
const metrics: Record<string, unknown> = {};

function onlyDesktopProject(testInfo: TestInfo) {
  testInfo.skip(testInfo.project.name !== 'Web Customer', 'spec tự đặt khổ màn, chỉ chạy ở project "Web Customer"');
}

async function shot(page: Page, name: string, opts: { fullPage?: boolean } = {}) {
  if (!EVIDENCE) return;
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: join(EVIDENCE, name), fullPage: opts.fullPage ?? false });
}

function record(key: string, value: unknown) {
  metrics[key] = value;
  if (!EVIDENCE) return;
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, 'w67-metrics.json'), JSON.stringify(metrics, null, 2));
}

async function overflow(page: Page): Promise<{ doc: number; body: number }> {
  return page.evaluate(() => ({
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    body: document.body.scrollWidth - document.body.clientWidth,
  }));
}

/** Số dòng chữ thật của một phần tử (đếm các `top` khác nhau của hộp chữ, không đếm hộp khối). */
async function textLines(page: Page, selector: string): Promise<number> {
  return page.locator(selector).first().evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top))).size;
  });
}

const FEED_TITLE = 'Cộng đồng Vườn Tubu';
/** Dòng phụ dưới tiêu đề (chỉ khách chưa đăng nhập thấy), cùng chữ với FEED_SUBTITLE ở apps/web/src/app/cong-dong/feed-shell.tsx. */
const FEED_SUBTITLE = 'Hỏi đáp, chia sẻ, cổ vũ nhau 🌿';
const SUBTITLE = '.tubu-ph-title > div';

base.describe('w67: tiêu đề Cộng đồng Vườn Tubu một dòng', () => {
  for (const width of PHONES) {
    base(`khách mở thẳng /cong-dong ở ${width}px: h1 một dòng, không cuộn ngang`, async ({ page }, testInfo) => {
      onlyDesktopProject(testInfo);
      await page.setViewportSize({ width, height: HEIGHT });
      await page.goto('/cong-dong');
      const h1 = page.getByRole('heading', { name: FEED_TITLE, level: 1 });
      await expect(h1).toBeVisible();
      expect(await textLines(page, 'h1'), `h1 ${width}px mở thẳng`).toBe(1);
      await expect(page.locator(SUBTITLE)).toHaveText(FEED_SUBTITLE);
      expect(await textLines(page, SUBTITLE), `dòng phụ ${width}px mở thẳng`).toBe(1);
      expect(await overflow(page)).toEqual({ doc: 0, body: 0 });
      await shot(page, `feed.${width}.png`);
    });

    base(`khách tới /cong-dong từ trang chủ ở ${width}px (có nút lùi nổi, tiêu đề chừa 48px): h1 vẫn một dòng`, async ({ page }, testInfo) => {
      onlyDesktopProject(testInfo);
      await page.setViewportSize({ width, height: HEIGHT });
      await page.goto('/');
      await expect(page.locator('[data-bottom-nav]')).toBeVisible();
      // Router của Next bỏ mất `push` gọi trước khi hydrate xong (đo: 12/12 lượt kẹt, sau hydrate 0/12). Khách không gọi sớm được: `<Link>` lúc đó là link thường.
      await page.waitForSelector('body[data-hydrated="true"]', { state: 'attached' });
      // Thanh đáy không có tab Cộng đồng; điều hướng client thật bằng router của Next (cùng đường với <Link>), để độ sâu lịch sử > 0 và nút lùi nổi hiện.
      await page.evaluate(() => (window as unknown as { next: { router: { push(href: string): void } } }).next.router.push('/cong-dong'));
      await expect(page).toHaveURL(/\/cong-dong$/);
      await expect(page.getByRole('heading', { name: FEED_TITLE, level: 1 })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Quay lại' })).toBeVisible();
      await expect(page.locator('body')).toHaveClass(/with-back-btn/);
      expect(await textLines(page, 'h1'), `h1 ${width}px sau điều hướng`).toBe(1);
      await expect(page.locator(SUBTITLE)).toHaveText(FEED_SUBTITLE);
      expect(await textLines(page, SUBTITLE), `dòng phụ ${width}px sau điều hướng`).toBe(1);
      await shot(page, `feed.${width}.from-home.png`);
    });
  }

  base('máy tính 1280px: h1 một dòng, ảnh chụp', async ({ page }, testInfo) => {
    onlyDesktopProject(testInfo);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/cong-dong');
    await expect(page.getByRole('heading', { name: FEED_TITLE, level: 1 })).toBeVisible();
    expect(await textLines(page, 'h1')).toBe(1);
    await shot(page, 'feed.1280.png');
  });
});

function mockFeedSession(api: MockApi) {
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: { id: 'u1', fullName: 'Lan', role: 'CUSTOMER', onboarded: true, segments: [] } }));
  api.get('/me', () => ({ id: 'u1', fullName: 'Lan', role: 'CUSTOMER', onboarded: true, segments: [] }));
  api.get('/feed/categories', [{ id: 'c1', slug: 'bep', name: 'Nhà bếp', icon: null }]);
  api.get('/flash-sales/active', []);
  api.get('/feed', { posts: [], nextCursor: null });
}

mocked.describe('w67: tiêu đề feed khi đã đăng nhập (thêm nút hành động cạnh tiêu đề)', () => {
  mocked.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: spec vẫn chạy
      }
    });
  });

  for (const width of PHONES) {
    mocked(`${width}px, mở thẳng và khi có nút lùi nổi: h1 một dòng`, async ({ page, api }, testInfo) => {
      onlyDesktopProject(testInfo);
      mockFeedSession(api);
      await page.setViewportSize({ width, height: HEIGHT });
      await page.goto('/cong-dong');
      await expect(page.getByRole('heading', { name: FEED_TITLE, level: 1 })).toBeVisible();
      expect(await textLines(page, 'h1'), `đã đăng nhập, ${width}px, mở thẳng`).toBe(1);
      await shot(page, `feed.${width}.signed-in.png`);

      // Khách tới từ trang khác: nút lùi nổi hiện, tiêu đề chừa 48px bên trái (BackButton gắn with-back-btn, bỏ no-back-btn).
      await page.evaluate(() => {
        document.body.classList.remove('no-back-btn');
        document.body.classList.add('with-back-btn');
      });
      expect(await textLines(page, 'h1'), `đã đăng nhập, ${width}px, có nút lùi`).toBe(1);
      await shot(page, `feed.${width}.signed-in.with-back.png`);
    });
  }
});

base.describe('w67: chân trang gọn ở điện thoại', () => {
  for (const width of PHONES) {
    base(`/doi-rac ${width}px: năm hàng liên kết, mọi link ≥ 44px, không bị thanh đáy che, không cuộn ngang`, async ({ page }, testInfo) => {
      onlyDesktopProject(testInfo);
      await page.setViewportSize({ width, height: HEIGHT });
      await page.goto('/doi-rac');
      const footer = page.locator('footer[data-compact-footer]');
      await expect(footer).toBeVisible();
      await footer.scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));

      const m = await footer.evaluate((el) => {
        const rows = (list: Element | null) => new Set([...(list?.querySelectorAll('a') ?? [])].map((a) => Math.round(a.getBoundingClientRect().top)));
        const contact = el.querySelector('ul[aria-label="Hỗ trợ"]');
        const more = el.querySelector('ul[aria-label="Liên kết khác"]');
        const policy = el.querySelector('nav[aria-label="Chính sách (điện thoại)"]');
        const nav = document.querySelector('[data-bottom-nav]');
        const f = el.getBoundingClientRect();
        return {
          height: Math.round(f.height),
          rows: { contact: rows(contact).size, more: rows(more).size, policy: rows(policy).size },
          links: [...el.querySelectorAll('a')].map((a) => ({ text: (a.textContent ?? '').trim(), h: Math.round(a.getBoundingClientRect().height), w: a.getBoundingClientRect().width })),
          footerBottom: Math.round(f.bottom),
          navTop: nav ? Math.round(nav.getBoundingClientRect().top) : null,
          company: (el.querySelector('[data-testid="footer-company"]')?.textContent ?? '').trim(),
        };
      });
      record(`footer.${width}`, { height: m.height, rows: m.rows, links: m.links.length, footerBottom: m.footerBottom, navTop: m.navTop });

      expect(m.rows).toEqual({ contact: 1, more: 1, policy: 5 });
      expect(m.links.length, 'hotline + email + (tra cứu đơn) + kênh chính thức + Blog + 7 chính sách').toBeGreaterThanOrEqual(11);
      for (const l of m.links) expect(l.h, `link "${l.text}" cao ${l.h}px`).toBeGreaterThanOrEqual(44);
      // Bề ngang không làm tròn: "Blog" + icon rộng ~43,6px làm tròn thành 44 nhưng vẫn là vùng chạm nhỏ (w169-uiux-audit đo số thật).
      for (const l of m.links) expect(l.w, `link "${l.text}" rộng ${l.w}px`).toBeGreaterThanOrEqual(44);
      expect(m.height, `chân trang gọn cao ${m.height}px`).toBeLessThanOrEqual(FOOTER_MAX_HEIGHT);
      if (m.navTop !== null) expect(m.footerBottom, 'chân trang nằm trên thanh đáy').toBeLessThanOrEqual(m.navTop + 1);
      expect(m.company).toMatch(/MST \d{10}/);
      expect(await overflow(page)).toEqual({ doc: 0, body: 0 });

      await footer.screenshot({ path: EVIDENCE ? join(EVIDENCE, `footer.${width}.element.png`) : undefined });
      await shot(page, `footer.${width}.png`);
    });
  }

  base('/doi-rac 1280px: chân trang đầy đủ, chân trang gọn ẩn', async ({ page }, testInfo) => {
    onlyDesktopProject(testInfo);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/doi-rac');
    await expect(page.locator('footer:not([data-compact-footer])')).toBeVisible();
    await expect(page.locator('footer[data-compact-footer]')).toBeHidden();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await shot(page, 'footer.1280.png');
  });
});

base.describe('w67: token z-index của nút lùi nổi', () => {
  base('/gioi-thieu 375px: nền thanh 39, nút 41, sheet z-50 che được cả hai', async ({ page }, testInfo) => {
    onlyDesktopProject(testInfo);
    await page.setViewportSize({ width: 375, height: HEIGHT });
    await page.goto('/gioi-thieu');
    const btn = page.getByRole('button', { name: 'Quay lại' });
    await expect(btn).toBeVisible();
    const z = await page.evaluate(() => {
      const bar = document.querySelector('[data-back-bar]') as HTMLElement;
      const b = document.querySelector('button[aria-label="Quay lại"]') as HTMLElement;
      return {
        token: getComputedStyle(document.documentElement).getPropertyValue('--z-web-back').trim(),
        bar: getComputedStyle(bar).zIndex,
        btn: getComputedStyle(b).zIndex,
      };
    });
    record('zindex', z);
    expect(z).toEqual({ token: '40', bar: '39', btn: '41' });

    // Lớp phủ z-50 như Sheet/hộp thoại của web: điểm giữa nút lùi phải rơi vào lớp phủ, không vào nút.
    const covered = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="Quay lại"]') as HTMLElement;
      const r = b.getBoundingClientRect();
      const overlay = document.createElement('div');
      overlay.className = 'fixed inset-0 z-50 bg-stone-900/40';
      overlay.setAttribute('data-w67-overlay', '');
      document.body.appendChild(overlay);
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const ok = hit === overlay;
      overlay.remove();
      return ok;
    });
    expect(covered, 'sheet z-50 phủ lên nút lùi').toBe(true);
    await shot(page, 'backbar.375.png');
  });
});

const MONEY = /^[−+-]?\s?\d{1,3}(?:[.,]\d{3})*\s?đ$/;

/** Mọi phần tử lá có chữ dạng tiền ("43.800đ") phải dùng chữ số bề rộng cố định: cột tiền không nhảy khi số đổi. */
async function moneyWithoutTabularNums(page: Page): Promise<string[]> {
  return page.evaluate((re) => {
    const money = new RegExp(re);
    const bad: string[] = [];
    for (const el of document.querySelectorAll('body *')) {
      if (el.children.length > 0) continue;
      const text = (el.textContent ?? '').trim();
      if (!money.test(text)) continue;
      const r = (el as HTMLElement).getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (!getComputedStyle(el).fontVariantNumeric.includes('tabular-nums')) bad.push(text);
    }
    return bad;
  }, MONEY.source);
}

const user = {
  id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
  pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0,
};

mocked.describe('w67: giỏ và thanh toán', () => {
  for (const width of [...PHONES, 1280] as const) {
    mocked(`/gio-hang ${width}px: không cuộn ngang, số tiền tabular-nums`, async ({ page, api }, testInfo) => {
      onlyDesktopProject(testInfo);
      await page.addInitScript(() => {
        try {
          localStorage.setItem('tubu_web_session', '1');
        } catch {
          // không có localStorage: spec vẫn chạy
        }
      });
      api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user }));
      api.get('/me', () => user);
      api.get('/me/coupons', []);
      api.get('/me/wishlist/ids', []);
      api.get('/config/public', {
        freeshipThreshold: 200_000,
        support: { hotline: '0984606774', email: 'tubutree@gmail.com' },
        waste: { enabled: true, dropoff: true, mailin: true, pickup: false },
      });
      const cart = footerCart({});
      api.get('/cart', { ...cart, items: cart.items.map((l) => ({ ...l, weight: 600 })) });
      api.get('/flash-sales/active', []);
      api.allowUnmocked('POST /coupons/preview', 'GET /coupons/available');
      mockCouponHint(api, { usable: 2, maxSaving: 43_800 });

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: width === 1280 ? 800 : HEIGHT });
      await page.goto('/gio-hang');
      await expect(page.getByTestId('cart-line').first()).toBeVisible({ timeout: 30_000 });
      expect(await overflow(page)).toEqual({ doc: 0, body: 0 });
      const bad = await moneyWithoutTabularNums(page);
      record(`cart.${width}.moneyWithoutTabularNums`, bad);
      expect(bad, `tiền không dùng tabular-nums ở /gio-hang ${width}px`).toEqual([]);
      await shot(page, `cart.${width}.png`);
    });

    mocked(`/thanh-toan ${width}px: không cuộn ngang, số tiền tabular-nums`, async ({ page, api }, testInfo) => {
      onlyDesktopProject(testInfo);
      const normal = STATES.find((s) => s.key === 'normal')!;
      await mockWorld(api, page, 'web', normal, Promise.resolve());
      await page.setViewportSize({ width, height: width === 1280 ? 800 : HEIGHT });
      await page.goto('/thanh-toan');
      await normal.ready(page, 'web');
      expect(await overflow(page)).toEqual({ doc: 0, body: 0 });
      const bad = await moneyWithoutTabularNums(page);
      record(`checkout.${width}.moneyWithoutTabularNums`, bad);
      expect(bad, `tiền không dùng tabular-nums ở /thanh-toan ${width}px`).toEqual([]);
      await shot(page, `checkout.${width}.png`);
    });
  }
});
