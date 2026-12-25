import { test, expect } from '@playwright/test';
import { observeCls, readClsTotal } from './support/cls-observer';

/**
 * Trang danh mục `/danh-muc/<slug>` trên API và DB tạm thật của web-gate.sh: 301 từ địa chỉ cũ, slug lạ 404, bộ lọc và nút Quay lại.
 * Danh mục lấy từ prisma/seed.ts.
 */
const CATEGORY = { id: 'cat-skincare', slug: 'my-pham-thien-nhien', name: 'Mỹ phẩm thiên nhiên' };
const PATH = `/danh-muc/${CATEGORY.slug}`;

test('địa chỉ cũ chỉ có category: 301 một chặng, giữ utm, ref, src; kèm bộ lọc thì ở lại và noindex', async ({ request, baseURL }) => {
  const old = await request.get(`${baseURL}/san-pham?category=${CATEGORY.id}&utm_source=zalo&utm_campaign=tet&ref=AN1&src=qr`, { maxRedirects: 0 });
  expect(old.status()).toBe(301);
  const target = new URL(old.headers()['location']!, baseURL);
  expect(target.pathname).toBe(PATH);
  expect(Object.fromEntries(target.searchParams)).toEqual({ utm_source: 'zalo', utm_campaign: 'tet', ref: 'AN1', src: 'qr' });
  expect((await request.get(target.href, { maxRedirects: 0 })).status()).toBe(200);

  const filtered = await request.get(`${baseURL}/san-pham?category=${CATEGORY.id}&sort=newest`, { maxRedirects: 0 });
  expect(filtered.status()).toBe(200);
  expect(await filtered.text()).toMatch(/<meta name="robots" content="noindex, follow"/);
});

test('HTML máy chủ có tiêu đề, canonical và món hàng; slug lạ trả 404 thật', async ({ request, baseURL }) => {
  const res = await request.get(`${baseURL}${PATH}`);
  expect(res.status()).toBe(200);
  const html = await res.text();
  expect(html).toContain(`<title>${CATEGORY.name}`);
  expect(/<link rel="canonical" href="([^"]+)"/.exec(html)?.[1]).toMatch(new RegExp(`${PATH}$`));
  expect(html).toMatch(/href="\/san-pham\/[a-z0-9-]+"/);
  expect(html).not.toMatch(/href="\/san-pham\?category=[^"&]+"/);

  for (const slug of ['khong-co-danh-muc-e2e', 'co.dau.cham', 'a'.repeat(200)]) {
    expect((await request.get(`${baseURL}/danh-muc/${slug}`, { maxRedirects: 0 })).status(), slug).toBe(404);
  }
});

test('bộ lọc đổi địa chỉ tại chỗ, gỡ ra về địa chỉ sạch; Quay lại rời trang chứ không tua từng bộ lọc', async ({ page }) => {
  await page.goto('/gioi-thieu');
  await page.goto(`${PATH}?ref=AN1`);
  await expect(page.getByRole('heading', { level: 1, name: CATEGORY.name })).toBeAttached();
  const sort = page.getByRole('group', { name: 'Sắp xếp' });
  await sort.getByRole('button', { name: 'Mới', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/san-pham\\?category=${CATEGORY.id}&sort=newest&ref=AN1$`));
  await expect(sort.getByRole('button', { name: 'Mới', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await sort.getByRole('button', { name: 'Phổ biến', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${PATH}\\?ref=AN1$`));
  await page.goBack();
  await expect(page).toHaveURL(/\/gioi-thieu$/);
});

test('đang lọc, mở một món rồi Quay lại: về đúng danh mục với bộ lọc cũ; tải lại vẫn giữ', async ({ page }) => {
  await page.goto(PATH);
  const newest = page.getByRole('group', { name: 'Sắp xếp' }).getByRole('button', { name: 'Mới', exact: true });
  await newest.click();
  const filtered = new RegExp(`/san-pham\\?category=${CATEGORY.id}&sort=newest$`);
  await expect(page).toHaveURL(filtered);
  const firstProduct = page.locator('main a[href^="/san-pham/"]').first();
  await firstProduct.click();
  await expect(page).toHaveURL(/\/san-pham\/[^/?]+/);
  await page.goBack();
  await expect(page).toHaveURL(filtered);
  await expect(newest).toHaveAttribute('aria-pressed', 'true');
  await expect(firstProduct).toBeVisible();
  await page.reload();
  await expect(newest).toHaveAttribute('aria-pressed', 'true');
});

test('khối giới thiệu có trong HTML máy chủ và nằm dưới lưới món ở mọi khổ: đủ chữ, không tràn ngang, không bị thanh dưới che, không gây nhảy', async ({ page, request, baseURL }, info) => {
  const html = await (await request.get(`${baseURL}${PATH}`)).text();
  expect(html.match(/data-testid="category-about"/g)).toHaveLength(1);
  expect(html).toContain(`Chọn đồ trong nhóm ${CATEGORY.name}`);

  await observeCls(page);
  for (const width of info.project.name === 'Web Customer Mobile' ? [360, 375] : [1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(PATH);
    const about = page.getByTestId('category-about');
    await expect(about, `${width}px`).toBeVisible();

    const list = (await page.locator('section[aria-labelledby="danh-sach-san-pham"]').boundingBox())!;
    expect((await about.boundingBox())!.y, `${width}px: khối phải dưới lưới món`).toBeGreaterThanOrEqual(list.y + list.height - 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}px: tràn ngang`).toBe(0);

    // Cuộn hết trang rồi mới đo CLS: dịch chuyển của khối dưới màn đầu chỉ được tính khi nó vào khung nhìn.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    // Không chờ 'networkidle': beacon số liệu gửi lúc rời trang trước không bao giờ được Playwright tính là xong ở lần mở thứ hai.
    await page.waitForTimeout(1500);
    if (width < 768) {
      // Thanh cố định là <nav> bên trong; khung [data-bottom-nav] nằm trong luồng nên đo nó thì không bao giờ thấy che.
      const bar = page.locator('[data-bottom-nav] > nav');
      await expect(bar).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const aboutBox = (await about.boundingBox())!;
      expect(aboutBox.y + aboutBox.height, `${width}px: cuộn hết trang mà khối còn bị thanh dưới che`).toBeLessThanOrEqual((await bar.boundingBox())!.y);
    }
    const { cls, sources } = await readClsTotal(page);
    expect(cls, `${width}px: ${sources.join('\n')}`).toBeLessThan(0.05);

    // Đo bằng tên nhóm dài nhất: SectionHeader mặc định giữ một dòng và cắt "…".
    const clipped = await about.getByRole('heading', { level: 2 }).first().evaluate((el) => {
      el.textContent = 'Chọn đồ trong nhóm Nông sản & Thực phẩm';
      return el.scrollWidth > el.clientWidth;
    });
    expect(clipped, `${width}px: tiêu đề bị cắt`).toBe(false);
  }
});
