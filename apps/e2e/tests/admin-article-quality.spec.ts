import { test, expect, type MockApi, type MockContext } from './support/mock-api';

/**
 * Khối chất lượng trong màn soạn Cẩm nang (cờ articles.quality_gate_enabled), API giả hoàn toàn: chạy bằng E2E_SCOPE=web-admin.
 * Có ARTICLE_SHOTS thì chụp ảnh.
 */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const AT = '2026-12-23T01:00:00.000Z';
const ARTICLE = {
  id: 'a1',
  slug: 'don-bep-cuoi-nam',
  title: 'Dọn bếp cuối năm: làm từ đâu trước',
  status: 'DRAFT',
  topicId: 't1',
  publishedAt: null,
  contentUpdatedAt: AT,
  updatedAt: AT,
  coverImage: 'https://tubutree.com/icon.png',
  description: 'Thứ tự dọn bếp gọn trong một buổi.',
  coverAlt: 'Bếp gọn sau khi dọn',
  bodyHtml: '<p>Dọn từ trên xuống dưới.</p>',
  focusKeyword: 'dọn bếp cuối năm',
  faq: [],
  sources: [],
  bylineName: 'Biên tập Tubu Tree',
  expertName: null,
  expertTitle: null,
  reviewedAt: null,
  warnAck: [],
  productIds: ['p1'],
  products: [{ id: 'p1', name: 'Nước lau bếp', slug: 'nuoc-lau-bep', onSale: true }],
};
const STATS = { words: 5, internalLinks: 0, images: 0, sources: 0, similarity: 0.02, similarSlug: 'don-nha-don-tet' };
const SHORT = { code: 'chat-luong:ngan', message: 'Bài mới có 5 chữ, cần ít nhất 600 chữ.' };
const NO_LINK = { code: 'chat-luong:lien-ket', message: 'Bài có 0 liên kết nội bộ, nên có ít nhất 2.' };
const NO_IMAGE = { code: 'chat-luong:anh', message: 'Chưa có ảnh trong thân bài.' };

function mockEditor(api: MockApi, enabled: boolean) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/articles', [ARTICLE]);
  api.get('/admin/articles/a1', ARTICLE);
  api.get('/admin/article-topics', [{ id: 't1', slug: 'nha-sach', name: 'Nhà sạch', intro: '', position: 0, active: true, articleCount: 1 }]);
  api.get('/admin/articles/quality-gate', { enabled });
  api.post('/admin/articles/quality-check', ({ call }: MockContext) =>
    (call.body as { bodyHtml: string }).bodyHtml.includes('bản đủ dài')
      ? { block: [], warn: [NO_LINK, NO_IMAGE], stats: { ...STATS, words: 640 } }
      : { block: [SHORT], warn: [NO_LINK, NO_IMAGE], stats: STATS },
  );
  api.patch('/admin/articles/a1', ARTICLE);
  api.post('/admin/articles/a1/publish', { ...ARTICLE, status: 'PUBLISHED', publishedAt: AT });
}

async function openEditor(page: import('@playwright/test').Page) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/cam-nang');
  await page.locator('li', { hasText: ARTICLE.title }).getByRole('button', { name: 'Sửa' }).click({ timeout: 15_000 });
  await expect(page.getByLabel('Nội dung (HTML)')).toBeVisible();
}

test('cờ bật, 375px: mục chặn khoá Đăng, sửa đủ rồi tích từng cảnh báo thì đăng được và gửi mã xác nhận', async ({ page, api }) => {
  mockEditor(api, true);
  await openEditor(page);
  const panel = page.getByTestId('article-quality');
  const publish = page.getByRole('button', { name: 'Đăng', exact: true });
  await expect(panel).toContainText(SHORT.message);
  await expect(publish).toBeDisabled();
  if (process.env.ARTICLE_SHOTS) await panel.screenshot({ path: `${process.env.ARTICLE_SHOTS}/chat-luong-chan-375.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await page.getByLabel('Nội dung (HTML)').fill('<p>Đây là bản đủ dài.</p>');
  await expect(panel).toContainText('640 chữ');
  await expect(panel).not.toContainText(SHORT.message);
  await expect(publish).toBeDisabled();
  for (const w of [NO_LINK, NO_IMAGE]) {
    const row = panel.locator('label', { hasText: w.message });
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await row.click();
  }
  if (process.env.ARTICLE_SHOTS) await panel.screenshot({ path: `${process.env.ARTICLE_SHOTS}/chat-luong-xac-nhan-375.png` });
  await expect(publish).toBeEnabled();
  await publish.click();
  const call = await api.waitForCall('POST', '/admin/articles/a1/publish');
  expect((call.body as { warnAck: string[] }).warnAck).toEqual([NO_LINK.code, NO_IMAGE.code]);
});

test('cờ tắt: không có khối chất lượng, không gọi kiểm, đăng như cũ', async ({ page, api }) => {
  mockEditor(api, false);
  await openEditor(page);
  const publish = page.getByRole('button', { name: 'Đăng', exact: true });
  await expect(publish).toBeEnabled();
  await page.waitForTimeout(1_200);
  await expect(page.getByTestId('article-quality')).toHaveCount(0);
  expect(api.callsTo('POST', '/admin/articles/quality-check')).toHaveLength(0);
  await publish.click();
  const call = await api.waitForCall('POST', '/admin/articles/a1/publish');
  expect((call.body as { warnAck: string[] }).warnAck).toEqual([]);
});
