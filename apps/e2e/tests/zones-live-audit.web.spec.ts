import { test, expect, type Page } from '@playwright/test';
import { BULK_FLOWER_CHIA_BUON, BULK_FLOWER_TOTAL, BULK_FOOD_GUIDES, BULK_FOOD_RAU_CU, BULK_FOOD_THIT_TUOI, BULK_FOOD_TOTAL } from './support/zones-db';

/**
 * Kiểm chứng khu Thực phẩm + Hoa sau khi mở công khai (DB tạm cỡ thật: web-gate.sh với E2E_ZONES_ON=1 E2E_ZONES_BULK=1; thẻ đúng như hàng đã đồng bộ lên PROD).
 * Trang web thật qua trình duyệt: ảnh tải được, lọc danh mục/dịp/giá ra đúng số món, phân trang, không tràn ngang, ô bấm đủ lớn, mọi thẻ dẫn tới trang món.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function total(request: import('@playwright/test').APIRequestContext, qs: string): Promise<number> {
  const res = await request.get(`${API}/products?limit=1&${qs}`);
  expect(res.status(), qs).toBe(200);
  return (await res.json()).meta.total as number;
}

async function stubImages(page: Page) {
  await page.route('https://images.e2e-zones.test/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
}

/** Đợi mọi ảnh trong vùng đã quyết xong (tải được hoặc lỗi) rồi trả ảnh hỏng. Cuộn hết trang để ảnh lazy được tải. */
async function brokenImages(page: Page, scope: string): Promise<string[]> {
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); }
    window.scrollTo(0, 0);
  });
  await expect.poll(() => page.evaluate((sel) => [...document.querySelectorAll<HTMLImageElement>(`${sel} img`)].every((i) => i.complete), scope), { timeout: 15_000 }).toBe(true);
  return page.evaluate((sel) => [...document.querySelectorAll<HTMLImageElement>(`${sel} img`)].filter((i) => i.naturalWidth === 0).map((i) => i.currentSrc || i.src), scope);
}

const noHScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

test('sitemap.xml: số trang món bằng cửa hàng chính cộng hai khu; trang món của khu mở được, canonical đúng, không noindex', async ({ request }) => {
  const [main, food, flower] = await Promise.all(['', 'storefront=cho-deli', 'storefront=la-vie-est-belle'].map((qs) => total(request, qs)));
  expect(food).toBe(BULK_FOOD_TOTAL);
  expect(flower).toBe(BULK_FLOWER_TOTAL);
  const res = await request.get('/sitemap.xml');
  expect(res.status()).toBe(200);
  const slugs = [...(await res.text()).matchAll(/<loc>[^<]*\/san-pham\/([^<?]+)<\/loc>/g)].map((m) => m[1]!);
  expect(new Set(slugs).size).toBe(slugs.length);
  expect(slugs.length).toBe(main! + food! + flower!);
  for (const slug of ['cdl-bulk-others-671', 'lveb-bulk-bo-hoa-575']) {
    expect(slugs).toContain(slug);
    const page = await request.get(`/san-pham/${slug}`);
    expect(page.status(), slug).toBe(200);
    const html = await page.text();
    expect(html).toMatch(new RegExp(`<link rel="canonical" href="[^"]*/san-pham/${slug}"`));
    expect(html).not.toMatch(/<meta name="robots" content="[^"]*noindex/);
  }
});

test.describe('khu Thực phẩm /thuc-pham (cỡ thật)', () => {
  test.beforeEach(async ({ page }) => stubImages(page));

  test('trang 1: 48 thẻ, ảnh tải đủ, không tràn ngang, có phân trang và nhãn Chợ Deli', async ({ page }, info) => {
    const res = await page.goto('/thuc-pham');
    expect(res?.status()).toBe(200);
    const cards = page.locator('[data-zone-market] > li:not([data-zone-insert])');
    await expect(cards).toHaveCount(48);
    expect(await brokenImages(page, '[data-zone-market]')).toEqual([]);
    expect(await noHScroll(page)).toBe(true);
    await expect(page.locator('[data-partner-badge]').first()).toContainText('Chợ Deli');
    await expect(page.locator('[data-zone-pager]')).toContainText(/Trang 1\/\d+/);
    await expect(page.locator('body')).toContainText('TP.HCM');
    await page.screenshot({ path: info.outputPath('thuc-pham-p1.png'), fullPage: false });
  });

  test('phân trang: trang sau có món khác, trang quá số kẹp về trang cuối, ?trang lạ về trang 1', async ({ page }) => {
    await page.goto('/thuc-pham');
    const first = await page.locator('[data-zone-market] a[href^="/san-pham/"]').first().getAttribute('href');
    await page.locator('[data-zone-pager] a[rel=next]').click();
    await expect(page).toHaveURL(/trang=2/);
    expect(await page.locator('[data-zone-market] a[href^="/san-pham/"]').first().getAttribute('href')).not.toBe(first);
    await page.goto('/thuc-pham?trang=9999');
    const m = (await page.locator('[data-zone-pager]').textContent())!.match(/Trang (\d+)\/(\d+)/)!;
    expect(m[1]).toBe(m[2]);
    await page.goto('/thuc-pham?trang=abc');
    await expect(page.locator('[data-zone-pager]')).toContainText(/Trang 1\//);
  });

  test('lọc nhóm con: chip đổi URL, số món khớp số đếm trên chip, ảnh tải, bỏ lọc quay về danh sách đủ', async ({ page }, info) => {
    await page.goto('/thuc-pham');
    const chips = page.locator('[data-testid=food-filters] a');
    expect(await chips.count()).toBeGreaterThanOrEqual(4);
    for (const box of await chips.all()) expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await expect(page.getByRole('link', { name: `Rau củ (${BULK_FOOD_RAU_CU})` })).toBeVisible();
    await page.getByRole('link', { name: /^Rau củ/ }).click();
    await expect(page).toHaveURL(/nhom=rau-cu/);
    const expected = BULK_FOOD_RAU_CU;
    await expect(page.locator('[data-zone-market] > li:not([data-zone-insert])')).toHaveCount(Math.min(48, expected));
    expect(await brokenImages(page, '[data-zone-market]')).toEqual([]);
    await expect(page.locator('[data-testid=food-filters] a[aria-current=true]')).toHaveText(`Rau củ (${BULK_FOOD_RAU_CU})`);
    expect(await page.locator('head meta[name=robots]').getAttribute('content')).toContain('noindex');
    await page.screenshot({ path: info.outputPath('thuc-pham-loc-rau-cu.png') });
    await page.getByRole('link', { name: /^Thịt tươi/ }).click();
    await expect(page).toHaveURL(/nhom=thit-tuoi/);
    await expect(page.locator('[data-zone-market] > li:not([data-zone-insert])')).toHaveCount(BULK_FOOD_THIT_TUOI);
    await page.locator('[data-testid=food-filters]').getByRole('link', { name: 'Tất cả', exact: true }).click();
    await expect(page).toHaveURL(/\/thuc-pham$/);
    await expect(page.locator('[data-zone-market] > li:not([data-zone-insert])')).toHaveCount(48);
  });

  test('JSON-LD trong HTML máy chủ khớp số thẻ; khối Cẩm nang đúng 3 bài đồ ăn, không tràn ngang; trang lọc và trang sau không có cả hai', async ({ page, request }, info) => {
    const html = await (await request.get('/thuc-pham')).text();
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]!));
    const graph = blocks.flatMap((b) => b['@graph'] ?? [b]) as { '@type': string; itemListElement?: { url: string }[] }[];
    expect(graph.filter((n) => n['@type'] === 'CollectionPage')).toHaveLength(1);
    expect(graph.filter((n) => n['@type'] === 'BreadcrumbList')).toHaveLength(1);
    await page.goto('/thuc-pham');
    const cards = await page.locator('[data-zone-market] > li:not([data-zone-insert])').evaluateAll((els) => els.map((li) => li.querySelector('a[href^="/san-pham/"]')!.getAttribute('href')!.split('?')[0]));
    const listed = graph.find((n) => n['@type'] === 'ItemList')!.itemListElement!.map((i) => new URL(i.url).pathname);
    expect(listed).toHaveLength(48);
    expect(listed).toEqual(cards);

    const guides = page.getByTestId('food-guides');
    expect(await guides.locator('li a').evaluateAll((els) => els.map((a) => a.getAttribute('href')))).toEqual(BULK_FOOD_GUIDES.map((s) => `/cam-nang/${s}`));
    await guides.scrollIntoViewIfNeeded();
    expect(await noHScroll(page)).toBe(true);
    await guides.screenshot({ path: info.outputPath('thuc-pham-cam-nang.png') });

    for (const path of ['/thuc-pham?nhom=rau-cu', '/thuc-pham?trang=2']) {
      const other = await (await request.get(path)).text();
      expect(other, path).not.toContain('"CollectionPage"');
      expect(other, path).not.toContain('data-testid="food-guides"');
    }
  });

  test('nhóm lạ trong URL bị bỏ (không lọc, không lỗi)', async ({ page }) => {
    const res = await page.goto('/thuc-pham?nhom=<script>');
    expect(res?.status()).toBe(200);
    await expect(page.locator('[data-zone-market] > li:not([data-zone-insert])')).toHaveCount(48);
  });

  test('mỗi thẻ dẫn tới trang món mở được và có nút mua', async ({ page }) => {
    await page.goto('/thuc-pham');
    const href = await page.locator('[data-zone-market] a[href^="/san-pham/"]').nth(3).getAttribute('href');
    const res = await page.goto(href!);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('button', { name: /giỏ|mua/i }).first()).toBeVisible();
  });
});

test.describe('khu Hoa /hoa-tuoi (cỡ thật)', () => {
  test.beforeEach(async ({ page }) => stubImages(page));

  test('trang 1: 24 thẻ, tổng khớp API, ảnh tải đủ, không tràn ngang, có phân trang', async ({ page, request }, info) => {
    const res = await page.goto('/hoa-tuoi');
    expect(res?.status()).toBe(200);
    const all = await total(request, 'storefront=la-vie-est-belle');
    await expect(page.locator('.fz-grid > li')).toHaveCount(24);
    await expect(page.locator('.fz-top')).toContainText(`${all} thiết kế`);
    expect(await brokenImages(page, '.fz-grid')).toEqual([]);
    expect(await noHScroll(page)).toBe(true);
    await expect(page.locator('[data-zone-pager]')).toContainText(`Trang 1/${Math.ceil(all / 24)}`);
    await page.screenshot({ path: info.outputPath('hoa-tuoi-p1.png') });
  });

  test('phân trang: trang 2 có hoa khác; trang quá số kẹp về cuối', async ({ page }) => {
    await page.goto('/hoa-tuoi');
    const first = await page.locator('.fz-grid a').first().getAttribute('href');
    await page.locator('[data-zone-pager] a[rel=next]').click();
    await expect(page).toHaveURL(/trang=2/);
    expect(await page.locator('.fz-grid a').first().getAttribute('href')).not.toBe(first);
    await page.goto('/hoa-tuoi?trang=9999');
    const m = (await page.locator('[data-zone-pager]').textContent())!.match(/Trang (\d+)\/(\d+)/)!;
    expect(m[1]).toBe(m[2]);
  });

  test('lọc dịp: chọn Sinh nhật / Khai trương / Chia buồn ra món (thẻ bộ sưu tập nguồn), Tết trống có lời rõ', async ({ page, request }) => {
    await page.goto('/hoa-tuoi');
    await page.getByRole('link', { name: 'Chia buồn' }).click();
    await expect(page).toHaveURL(/dip=chia-buon/);
    await expect(page.locator('.fz-grid > li')).toHaveCount(BULK_FLOWER_CHIA_BUON);
    expect(await brokenImages(page, '.fz-grid')).toEqual([]);
    expect(await page.locator('head meta[name=robots]').getAttribute('content')).toContain('noindex');
    const sn = await total(request, 'storefront=la-vie-est-belle&tags=dip-sinh-nhat,bo-hoa,hoa-hong-ecuador,set-hoa-qua');
    expect(sn).toBeGreaterThan(0);
    await page.goto('/hoa-tuoi?dip=sinh-nhat');
    await expect(page.locator('.fz-grid > li')).toHaveCount(Math.min(24, sn));
    await page.goto('/hoa-tuoi?dip=khai-truong');
    await expect(page.locator('.fz-grid > li').first()).toBeVisible();
    await page.goto('/hoa-tuoi?dip=tet');
    await expect(page.locator('.fz-empty')).toContainText('Chưa có mẫu');
    await expect(page.locator('[data-testid=flower-filters]')).toBeVisible();
  });

  test('lọc tầm giá: mọi thẻ trong dải; kết hợp dịp + giá; bỏ lọc', async ({ page }) => {
    await page.goto('/hoa-tuoi?gia=duoi-500k');
    // Giá đang bán đứng đầu ô giá; giá gạch (nếu có) đứng sau.
    const price = (t: string) => Number((t.match(/[\d.]+đ/)?.[0] ?? '').replace(/\D/g, ''));
    const prices = (await page.locator('.fz-grid [data-ds-part="price"]').allTextContents()).map(price);
    expect(prices.length).toBeGreaterThan(0);
    for (const p of prices) expect(p).toBeLessThan(500_000);
    await page.goto('/hoa-tuoi?dip=sinh-nhat&gia=tren-1tr');
    for (const t of await page.locator('.fz-grid [data-ds-part="price"]').allTextContents()) expect(price(t)).toBeGreaterThan(1_000_000);
    await page.getByRole('link', { name: 'Bỏ lọc' }).click();
    await expect(page).toHaveURL(/\/hoa-tuoi$/);
  });

  test('ô lọc và nút phân trang đủ lớn để chạm; thẻ dẫn tới trang món mở được', async ({ page }) => {
    await page.goto('/hoa-tuoi');
    for (const chip of await page.locator('.fz-filter-chip').all()) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    const href = await page.locator('.fz-grid a').nth(2).getAttribute('href');
    expect((await page.goto(href!))?.status()).toBe(200);
  });
});
