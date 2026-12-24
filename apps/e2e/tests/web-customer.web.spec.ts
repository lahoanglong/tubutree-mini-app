import { expect, test, type Page } from '@playwright/test';
import { PRODUCT_NOT_FOUND } from '../../../packages/app-core/src/client-copy';

/**
 * Smoke web khách (Next, public). Server Next gọi API từ phía server nên không mock được: chạy với API thật
 * và dữ liệu DB tuỳ môi trường (CI rỗng) → chỉ kiểm cấu trúc/sức khoẻ, không đếm hay so tên sản phẩm.
 * Host phải là localhost (baseURL): middleware coi nhãn đầu của Host là subdomain gian hàng, 127.0.0.1 sẽ sai.
 */

function watchHealth(page: Page) {
  const pageErrors: string[] = [];
  const serverErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 500 && new URL(r.url()).origin === new URL(page.url() || r.url()).origin) {
      serverErrors.push(`${r.status()} ${r.url()}`);
    }
  });
  return { pageErrors, serverErrors };
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

async function expectHealthyPage(page: Page, path: string) {
  const health = watchHealth(page);
  const res = await page.goto(path);
  expect(res?.status()).toBe(200);
  await expect(page.locator('main')).toHaveCount(1);
  await expect(page.locator('h1')).toHaveCount(1);
  // Điện thoại có chân trang gọn riêng (hotline + chính sách), chân trang đầy đủ chỉ hiện từ md; mỗi khổ đúng một hotline nhìn thấy.
  await expect(page.locator('footer a[href^="tel:"]:visible')).toHaveCount(1);
  if (!isPhone(page)) await expect(page.locator('footer a[href^="mailto:"]:visible')).toHaveCount(1);
  expect(health.pageErrors).toEqual([]);
  expect(health.serverErrors).toEqual([]);
}

test.describe('Web khách (smoke)', () => {
  test('trang chủ: 200, 1 main, 1 h1, footer hỗ trợ, không lỗi', async ({ page }) => {
    await expectHealthyPage(page, '/');
  });

  test('sản phẩm không tồn tại: HTTP 404 thật, noindex, hiện trang not-found', async ({ page }) => {
    const health = watchHealth(page);
    const res = await page.goto('/san-pham/slug-khong-ton-tai-e2e-web');
    // Không được có loading.tsx ở gốc: nó làm Next stream 200 trước khi notFound() chạy.
    expect(res?.status()).toBe(404);
    await expect(page.locator('meta[name="robots"][content="noindex"]')).toHaveCount(1);
    await expect(page.locator('main')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1, name: 'Chi tiết sản phẩm' })).toHaveCount(1);
    await expect(page.getByText(PRODUCT_NOT_FOUND)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Về trang chủ' })).toBeVisible();
    expect(health.pageErrors).toEqual([]);
    expect(health.serverErrors).toEqual([]);
  });

  test('/gio-hang: render được khi chưa đăng nhập', async ({ page }) => {
    await expectHealthyPage(page, '/gio-hang');
  });

  test('/dang-nhap: render được, có đúng 1 main và 1 h1', async ({ page }) => {
    await expectHealthyPage(page, '/dang-nhap');
  });

  test('robots.txt: 200 và trỏ tới sitemap', async ({ request }) => {
    const res = await request.get('/robots.txt');
    expect(res.status()).toBe(200);
    expect(await res.text()).toMatch(/^User-Agent:/im);
    expect(await res.text()).toMatch(/^Sitemap:\s*\S+\/sitemap\.xml/im);
  });

  test('sitemap.xml: 200 và là XML đúng dạng urlset', async ({ request }) => {
    const res = await request.get('/sitemap.xml');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toMatch(/xml/);
    const body = (await res.text()).trim();
    expect(body).toMatch(/^<\?xml[^>]*\?>\s*<urlset[\s>]/);
    expect(body).toMatch(/<\/urlset>$/);
    expect(body).toMatch(/<loc>[^<]+<\/loc>/);
    expect((body.match(/<url>/g) ?? []).length).toBe((body.match(/<\/url>/g) ?? []).length);
  });

  test('ô tìm kiếm: gửi từ khoá điều hướng tới /san-pham?q=... và trang vẫn render', async ({ page }) => {
    const health = watchHealth(page);
    await page.goto('/');
    // Điện thoại như Mini App: ô tìm dạng viên ở trang chủ mở trang danh mục có ô tìm; máy tính dùng ô tìm ở thanh đầu.
    let input = page.locator('#site-search-q');
    if (isPhone(page)) {
      await page.getByRole('link', { name: 'Tìm sản phẩm', exact: true }).click();
      input = page.locator('#browse-q');
    }
    // Gõ ngay, có thể trước lúc hydrate xong: React dùng tiếp ô của HTML máy chủ nên chữ không mất (R-179).
    await input.fill('xanh');
    await input.press('Enter');
    await expect(page).toHaveURL(/\/san-pham\?q=xanh/);
    await expect(page.locator('main')).toHaveCount(1);
    await expect(page.locator('h1')).toHaveCount(1);
    expect(health.pageErrors).toEqual([]);
    expect(health.serverErrors).toEqual([]);
  });

  test('ô tìm kiếm: chạm trước lúc hydrate, gõ sau đó thì chữ vẫn vào ô và Enter vẫn tìm', async ({ page }) => {
    // Ô tìm ở thanh đầu chỉ hiện từ md: project điện thoại chạy ca này ở khổ máy tính bảng.
    if (isPhone(page)) await page.setViewportSize({ width: 820, height: 1180 });
    // Giữ JS lại để cú chạm chắc chắn rơi trước hydrate, rồi thả.
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    await page.route(/\/_next\/static\/chunks\//, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/', { waitUntil: 'commit' });
    const input = page.locator('#site-search-q');
    await input.click();
    const fromServer = await input.elementHandle();
    release();
    await page.waitForSelector('body[data-hydrated="true"]', { state: 'attached' });
    expect(await fromServer!.evaluate((el) => el.isConnected), 'ô của HTML máy chủ vẫn trên trang').toBe(true);
    await page.keyboard.type('xanh');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/san-pham\?q=xanh/);
  });

  test('ô tìm kiếm: mở /san-pham?q=... thì ô có sẵn từ khoá khi JS của trang chưa về', async ({ page }) => {
    if (isPhone(page)) await page.setViewportSize({ width: 820, height: 1180 });
    await page.route(/\/_next\/static\/chunks\//, (route) => route.abort());
    await page.goto('/san-pham?q=xanh', { waitUntil: 'commit' });
    await expect(page.locator('#site-search-q')).toHaveValue('xanh');
    await expect(page.locator('body')).not.toHaveAttribute('data-hydrated', 'true');
  });

  test('tệp shell của layout rớt một lần: trang tự tải lại và chạy được, không trắng', async ({ page }) => {
    test.skip(process.env.E2E_WEB_PROD !== '1', 'tệp shell chỉ có ở bản next build');
    // Tệp có sẵn trong HTML mà rớt thì webpack chỉ báo lỗi khi hết 120 giây chờ: tua đồng hồ của trang qua mốc đó.
    await page.clock.install();
    let requests = 0;
    await page.route(/\/_next\/static\/chunks\/shell-[^/]+\.js/, (route) => (++requests === 1 ? route.abort() : route.continue()));
    let loads = 0;
    page.on('domcontentloaded', () => loads++);
    await page.goto('/', { waitUntil: 'commit' });
    await expect(async () => {
      if (loads < 2) await page.clock.fastForward(121_000);
      expect(loads).toBe(2);
    }).toPass({ timeout: 30_000, intervals: [1_000] });
    await page.waitForSelector('body[data-hydrated="true"]', { state: 'attached' });
    expect(requests).toBeGreaterThan(1);
  });
});
