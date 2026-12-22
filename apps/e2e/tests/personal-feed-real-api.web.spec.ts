import fs from 'fs';
import path from 'path';
import { test, expect, type Page, type Route } from '@playwright/test';
import { PF_EXPECTED_PICKS, PF_NAME, PF_NEVER, PF_SLUG, personalFeedSeeded } from './support/personal-feed-db';

/**
 * Cờ `home.personal_feed_enabled` BẬT, API thật + Postgres tạm (web-gate.sh với E2E_ZONES_ON=1 E2E_PERSONAL_FEED_ON=1, xem support/personal-feed-db.ts).
 * Chuẩn bị bật cờ trên PROD: API lọc khu đóng + hết hàng, khách mới thấy dải Đã xem ngay trên lưới Gợi ý, khách cũ không thấy dải hai lần,
 * Back từ trang sản phẩm không xáo lưới; ở 360px và 1280px, kèm ảnh chụp (PF_SHOT_DIR).
 * Khách cũ: chỉ /auth/refresh (trả token thật của người dùng e2e) và /me/purchased-items (một món đã mua) được giả; mọi lời gọi khác tới API thật.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const TOKEN = process.env.E2E_API_TOKEN ?? '';
const E2E_USER_ID = 'e2e-test-user-00000000';
const SHOTS = process.env.PF_SHOT_DIR ?? path.join(__dirname, '../test-results/personal-feed');
const SIZES = [
  { name: '360', width: 360, height: 780 },
  { name: '1280', width: 1280, height: 900 },
] as const;
const GRID = '[data-testid="home-suggest"] [data-testid="catalog-grid"]';

const VIEWED_HISTORY = JSON.stringify([{ slug: PF_SLUG.viewed, name: PF_NAME.viewed, thumbnail: null, viewedAt: Date.now() - 60_000 }]);

/** Trả lời giả cho web (khác cổng với API, gửi kèm cookie): thiếu CORS hay preflight thì trình duyệt chặn và trang coi như chưa đăng nhập. */
async function fulfillCors(route: Route, json: unknown): Promise<void> {
  const req = route.request().headers();
  const headers: Record<string, string> = req['origin']
    ? {
        'access-control-allow-origin': req['origin'],
        'access-control-allow-credentials': 'true',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-allow-headers': req['access-control-request-headers'] ?? 'authorization,content-type',
        vary: 'Origin',
      }
    : {};
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
  return route.fulfill({ json, headers });
}

const slugOf = (href: string | null) => (href ? decodeURIComponent(href.replace(/^.*\/san-pham\//, '').replace(/[?#].*$/, '')) : '');

async function gridSlugs(page: Page): Promise<string[]> {
  const hrefs = await page.locator(`${GRID} a[href*="/san-pham/"]`).evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  return [...new Set(hrefs.map(slugOf))];
}

/** Món của các kệ phía trên lưới (Bán chạy, Story...): lưới Gợi ý không lặp chúng, nên gợi ý trùng kệ trên được phép vắng khỏi lưới. */
async function slugsAboveGrid(page: Page): Promise<Set<string>> {
  const hrefs = await page
    .locator('a[href*="/san-pham/"]')
    .evaluateAll((as) => {
      // Chỉ kệ đứng TRƯỚC khối Gợi ý: kệ dưới (vd Thực phẩm) không được tính vào phần lưới loại trùng.
      const grid = document.querySelector('[data-testid="home-suggest"]');
      return as
        .filter((a) => !a.closest('[data-testid="home-suggest"]') && !a.closest('#browse-recent'))
        .filter((a) => !grid || (a.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
        .map((a) => a.getAttribute('href'));
    });
  return new Set(hrefs.map(slugOf));
}

async function openSuggest(page: Page): Promise<void> {
  // Khối Gợi ý chỉ dựng khi gần tới khung nhìn (DeferUntilNear): cuộn dần cho tới khi lưới thật hiện.
  for (let i = 0; i < 40 && (await page.locator(GRID).count()) === 0; i++) {
    // Khối Gợi ý chưa dựng thì chỉ có khung giữ chỗ: cuộn từng màn xuống cho tới khi nó dựng.
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="home-suggest"]');
      if (el) el.scrollIntoView({ block: 'center' });
      else window.scrollBy(0, window.innerHeight);
    });
    await page.waitForTimeout(250);
  }
  await expect(page.locator(GRID)).toBeVisible({ timeout: 20_000 });
}

async function shot(page: Page, name: string): Promise<void> {
  fs.mkdirSync(SHOTS, { recursive: true });
  const rail = page.locator('#browse-recent');
  await ((await rail.count()) ? rail.first() : page.locator('[data-testid="home-suggest"]')).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.describe.configure({ mode: 'serial' });
test.describe('Gợi ý theo món vừa xem, cờ BẬT, API thật', () => {
  test.beforeAll(async () => {
    test.skip(process.env.E2E_PERSONAL_FEED_ON !== '1', 'Cần E2E_PERSONAL_FEED_ON=1 (web-gate.sh)');
    expect(await personalFeedSeeded(), 'DB tạm chưa có món e2e-pf-*: web-gate.sh phải gọi seedPersonalFeedOn').toBe(true);
  });

  test('API: cờ bật, cùng danh mục lên đầu, bỏ món đã xem, hết hàng và khu đóng', async ({ request }) => {
    const cfg = await (await request.get(`${API}/config/public`)).json();
    expect(cfg.homePersonalFeedEnabled).toBe(true);
    const res = await request.get(`${API}/products/viewed-picks`, { params: { slugs: PF_SLUG.viewed } });
    expect(res.status(), await res.text()).toBe(200);
    const slugs = ((await res.json()) as { slug: string }[]).map((c) => c.slug);
    expect(slugs).toEqual([...PF_EXPECTED_PICKS]);
    for (const s of PF_NEVER) expect(slugs).not.toContain(s);
    // Trang chi tiết của khu đóng trả 404: gợi ý không được dẫn tới đó.
    expect((await request.get(`${API}/products/${PF_SLUG.flower}`)).status()).toBe(404);
  });

  test('API: slug lạ, trùng, rỗng, khu đóng không làm lỗi', async ({ request }) => {
    const odd = await request.get(`${API}/products/viewed-picks`, { params: { slugs: `khong-co-that,${PF_SLUG.viewed},${PF_SLUG.viewed},,` } });
    expect(odd.status()).toBe(200);
    expect(((await odd.json()) as { slug: string }[]).map((c) => c.slug)).toEqual([...PF_EXPECTED_PICKS]);
    const none = await request.get(`${API}/products/viewed-picks`, { params: { slugs: 'khong-co-that' } });
    expect(none.status()).toBe(200);
    expect(await none.json()).toEqual([]);
    // Món đã xem duy nhất thuộc khu đóng: không gợi ý gì từ nó.
    const closed = await request.get(`${API}/products/viewed-picks`, { params: { slugs: PF_SLUG.flower } });
    expect(closed.status()).toBe(200);
    expect(await closed.json()).toEqual([]);
  });

  for (const size of SIZES) {
    test(`khách mới ${size.name}px: dải Đã xem ngay trên lưới, gợi ý lên đầu, Back không xáo lưới`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.addInitScript((h) => {
        // Chỉ gieo lần mở đầu: sau đó trang sản phẩm tự ghi lịch sử, không được bị ghi đè khi Back.
        if (!sessionStorage.getItem('pf-seeded')) {
          localStorage.setItem('tubu_recently_viewed', h);
          sessionStorage.setItem('pf-seeded', '1');
        }
      }, VIEWED_HISTORY);
      await page.goto('/');
      await openSuggest(page);

      // Dải Đã xem gần đây đứng ngay trên lưới Gợi ý, đúng một lần.
      await expect(page.locator('#browse-recent')).toHaveCount(1);
      await expect(page.locator('section#browse-recent + section[data-testid="home-suggest"]')).toHaveCount(1);
      await expect(page.locator('#browse-recent a[href*="/san-pham/"]').first()).toHaveAttribute('href', new RegExp(`/san-pham/${PF_SLUG.viewed}`));

      const above = await slugsAboveGrid(page);
      const expected = PF_EXPECTED_PICKS.filter((s) => !above.has(s));
      expect(expected.length, 'mọi gợi ý đều bị kệ trên chiếm: dữ liệu gieo sai').toBeGreaterThan(0);
      const before = await gridSlugs(page);
      expect(before.slice(0, expected.length)).toEqual(expected);
      for (const s of PF_NEVER) expect(before).not.toContain(s);
      expect(await noHorizontalScroll(page), 'không cuộn ngang').toBe(true);
      await shot(page, `khach-moi-${size.name}`);

      // Mở một món của lưới rồi Back: lưới giữ thứ tự (chỉ món vừa xem rời lưới sang dải Đã xem, không lặp hai nơi).
      const clicked = expected[0]!;
      await page.locator(`${GRID} a[href*="/san-pham/${clicked}"]`).first().click();
      await page.waitForURL(new RegExp(`/san-pham/${clicked}`));
      await expect(page.locator('h1').first()).toContainText('gợi ý e2e');
      await page.goBack();
      await page.waitForURL((u) => new URL(u).pathname === '/');
      await openSuggest(page);
      await expect(page.locator('#browse-recent a[href*="/san-pham/"]').first()).toHaveAttribute('href', new RegExp(`/san-pham/${clicked}`));
      const after = await gridSlugs(page);
      const kept = before.filter((s) => s !== clicked);
      expect(after).not.toContain(clicked);
      expect(after.slice(0, kept.length - 1)).toEqual(kept.slice(0, kept.length - 1));
      await shot(page, `khach-moi-sau-back-${size.name}`);
    });

    test(`khách cũ ${size.name}px: dải Đã xem chỉ ở khối Mua lại, lưới vẫn có gợi ý lên đầu`, async ({ page }) => {
      test.skip(!TOKEN, 'Cần E2E_API_TOKEN');
      await page.setViewportSize({ width: size.width, height: size.height });
      const user = { id: E2E_USER_ID, fullName: 'Khách E2E', referralCode: 'E2E00001', phone: '0900000000', role: 'CUSTOMER', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0 };
      await page.route(`${API}/auth/refresh`, (r) => fulfillCors(r, { accessToken: TOKEN, user }));
      const bought = {
        variationId: 'e2e-pf-v-second', productId: 'e2e-pf-p-second', slug: PF_SLUG.second, productName: PF_NAME.second, variationName: '', brand: 'Tubu', thumbnail: null,
        price: 35_000, salePrice: null, stock: 20, inStock: true, timesBought: 2, retailOnly: false, lastPurchasedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      };
      await page.route(`${API}/me`, (r) => (['GET', 'OPTIONS'].includes(r.request().method()) ? fulfillCors(r, user) : r.fallback()));
      // Dải "Mua lại món quen" cần ít nhất QUICK_REORDER_MIN (2) món còn bán.
      const bought2 = { ...bought, variationId: 'e2e-pf-v-viewed', productId: 'e2e-pf-p-viewed', slug: PF_SLUG.viewed, productName: PF_NAME.viewed, price: 120_000 };
      const purchased = { items: [bought, bought2], nextCursor: null };
      await page.route(`${API}/me/purchased-items**`, (r) => fulfillCors(r, purchased));
      // Trang chủ web lấy khối cá nhân gộp ở GET /home/me: giữ phản hồi thật của API, chỉ thay danh sách đã mua (khách E2E chưa có đơn trong DB tạm).
      await page.route(`${API}/home/me**`, async (r) => {
        if (r.request().method() === 'OPTIONS') return fulfillCors(r, null);
        const real = (await (await r.fetch()).json()) as Record<string, unknown>;
        return fulfillCors(r, { ...real, purchasedItems: purchased, newCustomerOffer: { isNewCustomer: false, welcomeVoucher: null } });
      });
      await page.addInitScript((h) => {
        localStorage.setItem('tubu_web_session', '1');
        localStorage.setItem('tubu_recently_viewed', h);
      }, VIEWED_HISTORY);
      const calls: string[] = [];
      page.on('response', (res) => {
        if (res.url().includes('/api/')) calls.push(`${res.request().method()} ${res.status()} ${res.url().replace(/^.*\/api/, '')}`);
      });
      page.on('requestfailed', (req) => {
        if (req.url().includes('/api/')) calls.push(`${req.method()} FAILED ${req.failure()?.errorText} ${req.url().replace(/^.*\/api/, '')}`);
      });
      page.on('console', (m) => {
        if (m.type() === 'error') calls.push(`console: ${m.text().slice(0, 200)}`);
      });
      await page.goto('/');
      // Lỗi thì in kèm mọi lời gọi /api và lỗi console: phiên giả qua route dễ hỏng âm thầm (CORS, 401 từ API thật làm web thoát phiên).
      await expect(page.getByTestId('quick-reorder')).toBeVisible({ timeout: 20_000 }).catch((e: Error) => {
        throw new Error(`${e.message}\n--- API ---\n${calls.join('\n')}`);
      });
      await openSuggest(page);

      await expect(page.locator('#browse-recent')).toHaveCount(1);
      await expect(page.locator('section#browse-recent + section[data-testid="home-suggest"]')).toHaveCount(0);
      const above = await slugsAboveGrid(page);
      // Món đã mua đứng ở dải Mua lại nên lưới không lặp lại.
      const boughtSlugs = new Set<string>(purchased.items.map((i) => i.slug));
      const expected = PF_EXPECTED_PICKS.filter((s) => !above.has(s) && !boughtSlugs.has(s));
      const grid = await gridSlugs(page);
      expect(expected.length, 'mọi gợi ý đều bị kệ trên chiếm: dữ liệu gieo sai').toBeGreaterThan(0);
      expect(grid.slice(0, expected.length)).toEqual(expected);
      for (const s of [...PF_NEVER, ...boughtSlugs]) expect(grid).not.toContain(s);
      expect(await noHorizontalScroll(page), 'không cuộn ngang').toBe(true);
      await shot(page, `khach-cu-${size.name}`);
    });
  }
});
