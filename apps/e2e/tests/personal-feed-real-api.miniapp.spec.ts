import fs from 'fs';
import path from 'path';
import { test, expect, type Page } from '@playwright/test';
import { PF_EXPECTED_PICKS, PF_NAME, PF_NEVER, PF_SLUG } from './support/personal-feed-db';

/**
 * Bản Mini App của personal-feed-real-api.web.spec.ts (cờ `home.personal_feed_enabled` BẬT, API thật + DB tạm), để so ảnh 360px với web.
 * Chạy ở lượt riêng của web-env-gate.sh (web-gate.sh với E2E_GATE_SCOPE=all E2E_ZONES_ON=1 E2E_PERSONAL_FEED_ON=1 và CHỈ hai tệp personal-feed-real-api.*:
 * cờ bật + khu Hoa đóng đổi Trang chủ của mọi spec khác, nên không chạy cả bộ với các biến này). Mini gọi API cổng mặc định nên mọi `/api/` được chuyển sang
 * API tạm bằng `route.fetch` (như muaho-zone.miniapp.spec.ts).
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const MINI_ORIGIN = `http://localhost:${process.env.E2E_MINIAPP_PORT ?? '3113'}`;
const SHOTS = process.env.PF_SHOT_DIR ?? path.join(__dirname, '../test-results/personal-feed');
const VIEWED_HISTORY = JSON.stringify([{ slug: PF_SLUG.viewed, name: PF_NAME.viewed, thumbnail: null, viewedAt: Date.now() - 60_000 }]);

async function proxyToTempApi(page: Page) {
  const cors = { 'access-control-allow-origin': MINI_ORIGIN, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS' };
  await page.route(
    (url) => url.pathname.startsWith('/api/') && url.origin !== MINI_ORIGIN,
    async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const u = new URL(req.url());
      const res = await route.fetch({ url: `${API}${u.pathname.slice('/api'.length)}${u.search}` });
      return route.fulfill({ response: res, headers: { ...res.headers(), ...cors } });
    },
  );
}

// Thẻ Mini là nút (ProductTile điều hướng bằng router), không có <a href>: nhận món theo tên. Tên món e2e là duy nhất trong DB tạm.
const SLUG_BY_NAME = new Map(Object.entries(PF_NAME).map(([k, name]) => [name, PF_SLUG[k as keyof typeof PF_SLUG]]));
const gridItems = (page: Page) => page.locator('[data-testid="home-suggest"] li');

/** Slug món e2e trong lưới Gợi ý theo thứ tự ô; ô của món khác ghi '*'. */
async function gridSlugs(page: Page): Promise<string[]> {
  const texts = await gridItems(page).allInnerTexts();
  return texts.map((t) => [...SLUG_BY_NAME].find(([name]) => t.includes(name))?.[1] ?? '*');
}

/** Món e2e đang hiện ở các kệ phía trên lưới (ngoài khối Gợi ý và dải Đã xem). */
async function slugsAboveGrid(page: Page): Promise<Set<string>> {
  const rest = await page.evaluate(() => {
    // Chữ đứng TRƯỚC khối Gợi ý (trừ dải Đã xem): kệ dưới lưới không tính vào phần loại trùng.
    const grid = document.querySelector('[data-testid="home-suggest"]');
    const range = document.createRange();
    range.setStart(document.body, 0);
    if (grid) range.setEndBefore(grid);
    else range.setEndAfter(document.body.lastChild ?? document.body);
    const before = range.cloneContents();
    before.querySelectorAll('#browse-recent').forEach((n) => n.remove());
    return before.textContent ?? '';
  });
  return new Set([...SLUG_BY_NAME].filter(([name]) => rest.includes(name)).map(([, slug]) => slug));
}

async function firstRecentSlug(page: Page): Promise<string | undefined> {
  const t = await page.locator('#browse-recent').innerText();
  return [...SLUG_BY_NAME].map(([name, slug]) => ({ slug, at: t.indexOf(name) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at)[0]?.slug;
}

async function openSuggest(page: Page): Promise<void> {
  // WebKit di động (project Zalo Mini App) không có mouse.wheel; Mini cuộn trong khung trang chứ không phải window, nên kéo chính khối Gợi ý vào màn.
  for (let i = 0; i < 40 && (await gridItems(page).count()) === 0; i++) {
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="home-suggest"]');
      if (el) el.scrollIntoView({ block: 'center' });
      else window.scrollBy(0, window.innerHeight);
    });
    await page.waitForTimeout(250);
  }
  await gridItems(page).first().scrollIntoViewIfNeeded().catch(() => undefined);
  await expect(gridItems(page).first()).toBeVisible({ timeout: 20_000 });
}

test.describe('Mini App: gợi ý theo món vừa xem, cờ BẬT, API thật', () => {
  test.beforeEach(async ({ request }) => {
    test.skip(process.env.E2E_PERSONAL_FEED_ON !== '1' || !process.env.E2E_API_PORT, 'Cần E2E_PERSONAL_FEED_ON=1 (web-gate.sh E2E_GATE_SCOPE=all)');
    const cfg = await (await request.get(`${API}/config/public`)).json();
    expect(cfg.homePersonalFeedEnabled, 'cờ chưa bật trong DB tạm').toBe(true);
  });

  test('khách mới 360px: dải Đã xem ngay trên lưới, gợi ý lên đầu, Back không xáo lưới', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await proxyToTempApi(page);
    await page.addInitScript((h) => {
      if (!sessionStorage.getItem('pf-seeded')) {
        localStorage.setItem('tubu_recently_viewed', h);
        sessionStorage.setItem('pf-seeded', '1');
      }
    }, VIEWED_HISTORY);
    await page.goto('/');
    await openSuggest(page);

    await expect(page.locator('#browse-recent')).toHaveCount(1);
    await expect(page.locator('section#browse-recent + section[data-testid="home-suggest"]')).toHaveCount(1);
    expect(await firstRecentSlug(page)).toBe(PF_SLUG.viewed);
    const above = await slugsAboveGrid(page);
    const expected = PF_EXPECTED_PICKS.filter((s) => !above.has(s));
    expect(expected.length).toBeGreaterThan(0);
    const before = await gridSlugs(page);
    expect(before.slice(0, expected.length)).toEqual(expected);
    for (const s of PF_NEVER) expect(before).not.toContain(s);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.locator('#browse-recent').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, 'mini-khach-moi-360.png') });

    const clicked = expected[0]!;
    const clickedName = [...SLUG_BY_NAME].find(([, s]) => s === clicked)![0];
    await page.locator('[data-testid="home-suggest"]').getByRole('button', { name: clickedName, exact: true }).first().click();
    await page.waitForURL(new RegExp(`/product/${clicked}`));
    // Trang sản phẩm ghi lịch sử khi tải xong; Back sớm hơn thì món chưa vào dải. Trang chủ Mini còn giữ trong cây nên không chờ theo chữ được.
    await expect
      .poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('tubu_recently_viewed') ?? '[]') as { slug: string }[])[0]?.slug), { timeout: 20_000 })
      .toBe(clicked);
    await page.goBack();
    await openSuggest(page);
    await expect.poll(() => firstRecentSlug(page), { timeout: 10_000 }).toBe(clicked);
    const after = await gridSlugs(page);
    const kept = before.filter((s) => s !== clicked);
    expect(after).not.toContain(clicked);
    expect(after.slice(0, kept.length - 1)).toEqual(kept.slice(0, kept.length - 1));
    await page.locator('#browse-recent').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, 'mini-khach-moi-sau-back-360.png') });
  });
});
