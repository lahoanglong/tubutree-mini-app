import { test, expect } from '@playwright/test';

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
