import type { Page } from '@playwright/test';
import { test, expect, type MockApi } from './support/mock-api';

/** Soạn bài Cẩm nang: nút chèn, ảnh bìa phải có chữ tả, xem trước bằng khung trang khách. API giả hoàn toàn. Có ARTICLE_SHOTS thì chụp ảnh. */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const AT = '2026-12-23T01:00:00.000Z';
const COVER = 'https://cdn.example.com/bia.png';
const ARTICLE = {
  id: 'a1',
  slug: 'rua-binh-sua',
  title: 'Rửa bình sữa cho bé sạch cặn mà không cần nước quá nóng',
  status: 'DRAFT',
  topicId: 't1',
  scheduledAt: null,
  publishedAt: null,
  contentUpdatedAt: AT,
  updatedAt: AT,
  coverImage: COVER,
  description: 'Cách rửa bình sữa.',
  coverAlt: null,
  bodyHtml: '<p>Rửa bình ngay sau mỗi cữ bú.</p>\n<p>Phơi úp cho khô.</p>',
  focusKeyword: 'rửa bình sữa',
  faq: [{ q: 'Bao lâu rửa một lần?', a: 'Sau mỗi cữ bú.' }],
  sources: [{ label: 'Sổ tay nuôi con', url: 'https://a.example.com/binh-sua' }],
  bylineName: 'Biên tập Tubu Tree',
  expertName: null,
  expertTitle: null,
  reviewedAt: null,
  warnAck: [],
  productIds: ['p1'],
  products: [{ id: 'p1', name: 'Nước rửa bình sữa', slug: 'nuoc-rua-binh-sua', onSale: true }],
};
const CARD = { id: 'p1', slug: 'nuoc-rua-binh-sua', brand: 'Tubu', name: 'Nước rửa bình sữa', thumbnail: null, basePrice: 95_000, salePrice: null, isFeatured: false, inStock: true };
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function openEditor(page: Page, api: MockApi, vp: { width: number; height: number }) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/articles', [ARTICLE]);
  api.get('/admin/articles/a1', ARTICLE);
  api.get('/admin/article-topics', [{ id: 't1', slug: 'me-va-be', name: 'Mẹ và bé', intro: '', coverImage: null, sortOrder: 0, isActive: true, articleCount: 1 }]);
  api.get('/products', { data: [CARD], meta: { page: 1, limit: 1, total: 1 } });
  api.patch('/admin/articles/a1', ARTICLE);
  await page.route(COVER, (r) => r.fulfill({ contentType: 'image/png', body: PIXEL }));
  await page.setViewportSize(vp);
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/cam-nang');
  await page.locator('li', { hasText: ARTICLE.title }).getByRole('button', { name: 'Sửa' }).click({ timeout: 30_000 });
}
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

for (const vp of [
  { width: 1280, height: 900 },
  { width: 375, height: 812 },
]) {
  test(`chèn khối và thẻ sản phẩm, tả ảnh bìa rồi mới đăng được, xem trước đúng khung (${vp.width} px)`, async ({ page, api }) => {
    const shot = async (name: string) => {
      if (process.env.ARTICLE_SHOTS) await page.screenshot({ path: `${process.env.ARTICLE_SHOTS}/${name}-${vp.width}.png`, fullPage: true });
    };
    await openEditor(page, api, vp);

    const publish = page.getByRole('button', { name: 'Đăng', exact: true });
    await expect(publish).toBeDisabled();
    await expect(page.getByTestId('article-why')).toContainText('chữ thay thế ảnh bìa');
    await page.getByLabel('Chữ thay thế ảnh').fill('Bình sữa úp trên giá phơi');
    await expect(publish).toBeEnabled();

    const body = page.getByLabel('Nội dung (HTML)');
    const tools = page.getByRole('group', { name: 'Chèn vào nội dung' });
    if (vp.width === 375) for (const b of await tools.getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await body.focus();
    await body.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(10, 10));
    await tools.getByRole('button', { name: 'Tiêu đề mục' }).click();
    await page.keyboard.type('Rửa thế nào');
    await expect(body).toHaveValue('<p>Rửa bình ngay sau mỗi cữ bú.</p>\n<h2>Rửa thế nào</h2>\n<p>Phơi úp cho khô.</p>');
    await tools.getByRole('button', { name: 'Sản phẩm' }).click();
    await page.getByRole('button', { name: 'Chèn thẻ Nước rửa bình sữa' }).click();
    const withCard = '<p>Rửa bình ngay sau mỗi cữ bú.</p>\n<h2>Rửa thế nào</h2>\n<p>{{product:nuoc-rua-binh-sua}}</p>\n<p>Phơi úp cho khô.</p>';
    await expect(body).toHaveValue(withCard);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(body).not.toHaveValue(/product:/);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(body).toHaveValue(withCard);
    await noOverflow(page);
    await shot('soan');

    await page.getByRole('button', { name: 'Xem trước' }).click();
    const view = page.getByTestId('article-preview');
    await expect(view.getByRole('heading', { level: 1 })).toHaveText(ARTICLE.title);
    await expect(view.getByRole('heading', { level: 2, name: 'Rửa thế nào' })).toBeVisible();
    await expect(view.getByAltText('Bình sữa úp trên giá phơi')).toBeVisible();
    await expect(view.getByText('Nước rửa bình sữa').first()).toBeVisible();
    await expect(view).not.toContainText('{{product:');
    // Trang khách ở 375px: cột chữ 343px (lề 16px mỗi bên). Khung xem trước tràn mép nên phải ra cùng số, trừ thanh cuộn nếu trình duyệt vẽ.
    if (vp.width === 375) expect((await view.getByTestId('article-body').boundingBox())!.width).toBeGreaterThanOrEqual(327);
    await noOverflow(page);
    await shot('xem-truoc');
    await view.getByTestId('article-topic-pill').click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page).toHaveURL(/\/admin\/cam-nang/);
    await page.getByRole('button', { name: 'Sửa HTML' }).click();
    await expect(body).toHaveValue(withCard);

    const saved = api.waitForCall('PATCH', '/admin/articles/a1');
    await page.getByRole('button', { name: 'Lưu nháp' }).click();
    expect((await saved).body).toMatchObject({ coverImage: COVER, coverAlt: 'Bình sữa úp trên giá phơi', bodyHtml: withCard, productIds: ['p1'] });
  });
}

test('tải ảnh bìa: nén còn 1600px rồi mới gửi, link tự điền, ảnh hẹp bị từ chối (375 px)', async ({ page, api }) => {
  test.skip(!process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME, 'Nút tải chỉ có ở bản web dựng kèm NEXT_PUBLIC_CLOUDINARY_*.');
  const uploaded = 'https://res.cloudinary.com/e2e/image/upload/bia.jpg';
  const sizes: number[] = [];
  await page.route('https://api.cloudinary.com/**', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    sizes.push(r.request().postDataBuffer()?.length ?? 0);
    return r.fulfill({ json: { secure_url: uploaded }, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.route(uploaded, (r) => r.fulfill({ contentType: 'image/png', body: PIXEL }));
  await openEditor(page, api, { width: 375, height: 812 });
  const png = async (width: number, height: number) => {
    const url = await page.evaluate(
      ([w, h]) => {
        const c = document.createElement('canvas');
        c.width = w!;
        c.height = h!;
        c.getContext('2d')!.fillRect(0, 0, w! / 2, h!);
        return c.toDataURL('image/png');
      },
      [width, height],
    );
    return { name: 'bia.png', mimeType: 'image/png', buffer: Buffer.from(url.split(',')[1]!, 'base64') };
  };
  const pick = page.locator('input[type="file"]');
  await pick.setInputFiles(await png(600, 400));
  await expect(page.getByText('rộng ít nhất 800px để không bị vỡ')).toBeVisible();
  expect(sizes).toHaveLength(0);
  await pick.setInputFiles(await png(3200, 1800));
  await expect(page.getByLabel('Link ảnh bìa')).toHaveValue(uploaded);
  await expect(page.getByLabel('Chữ thay thế ảnh')).toHaveValue('');
  expect(sizes).toHaveLength(1);
  await noOverflow(page);
  if (process.env.ARTICLE_SHOTS) await page.screenshot({ path: `${process.env.ARTICLE_SHOTS}/tai-anh-375.png`, fullPage: true });
});
