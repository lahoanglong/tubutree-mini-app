import { test, expect, type MockApi } from './support/mock-api';

/**
 * Phiếu soạn bài trong màn Cẩm nang ở 375px, API giả hoàn toàn (không gọi AI): chạy bằng E2E_SCOPE=web-admin.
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
  slug: 'rua-binh-sua',
  title: 'Rửa bình sữa',
  status: 'DRAFT',
  topicId: 't1',
  publishedAt: null,
  contentUpdatedAt: AT,
  updatedAt: AT,
  coverImage: 'https://tubutree.com/icon.png',
  description: 'Cách rửa bình sữa.',
  coverAlt: 'Bình sữa úp trên giá phơi',
  bodyHtml: '',
  focusKeyword: 'rửa bình sữa',
  faq: [],
  sources: [],
  bylineName: 'Biên tập Tubu Tree',
  expertName: null,
  expertTitle: null,
  reviewedAt: null,
  warnAck: [],
  productIds: ['p1'],
  products: [{ id: 'p1', name: 'Nước rửa bình sữa', slug: 'nuoc-rua-binh-sua', onSale: true }],
};
const SOURCES = [
  { label: 'Sổ tay nuôi con', url: 'https://a.example.com/binh-sua' },
  { label: 'WHO', url: 'https://b.example.com/feeding' },
];
const MARKED = 'Nước nóng 70 độ là đủ. [CẦN KIỂM]';

function mockEditor(api: MockApi) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/articles', [ARTICLE]);
  api.get('/admin/articles/a1', ARTICLE);
  api.get('/admin/article-topics', [{ id: 't1', slug: 'me-va-be', name: 'Mẹ và bé', intro: '', coverImage: null, sortOrder: 0, isActive: true, articleCount: 1 }]);
  api.post('/admin/articles/ai-draft', {
    title: 'Rửa bình sữa bao lâu một lần?',
    description: 'Rửa sau mỗi cữ bú.',
    bodyHtml: `<p>Rửa bình ngay sau mỗi cữ bú. ${MARKED}</p>`,
    faq: [],
    sources: SOURCES,
    slug: 'rua-binh-sua-bao-lau-mot-lan',
    claims: { block: [{ field: 'body', sentence: MARKED, reason: 'unverified' }], warn: [] },
    legacyOverlap: [],
  });
}

test('375px: điền phiếu, AI soạn, nguồn vào sẵn ô nguồn, còn [CẦN KIỂM] thì chưa đăng được', async ({ page, api }) => {
  const shot = async (name: string) => {
    if (process.env.ARTICLE_SHOTS) await page.screenshot({ path: `${process.env.ARTICLE_SHOTS}/${name}-375.png`, fullPage: true });
  };
  mockEditor(api);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/cam-nang');
  const row = page.locator('li', { hasText: ARTICLE.title });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await shot('danh-sach');
  await row.getByRole('button', { name: 'Sửa' }).click();

  await page.getByRole('button', { name: 'AI soạn nháp' }).click();
  const form = page.getByTestId('article-brief');
  const run = form.getByRole('button', { name: 'Soạn theo phiếu' });
  await expect(run).toBeDisabled();
  await form.getByLabel('Câu hỏi khách hỏi thật').fill('Bình sữa bao lâu nên rửa một lần?');
  await form.getByRole('button', { name: 'Trả lời nhanh' }).click();
  for (const [i, s] of SOURCES.entries()) {
    await form.getByLabel(`Phiếu: tên nguồn ${i + 1}`).fill(s.label);
    await form.getByLabel(`Phiếu: link nguồn ${i + 1}`).fill(s.url);
  }
  await form.getByLabel('Phiếu: ý chính nguồn 1').fill('Rửa sau mỗi cữ bú.');
  await form.getByLabel('Phiếu: thông tin riêng 1').fill('Nhân viên khuyên phơi úp bình.');
  await expect(run).toBeEnabled();
  expect((await run.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (process.env.ARTICLE_SHOTS) await form.screenshot({ path: `${process.env.ARTICLE_SHOTS}/phieu-375.png` });
  const sent = api.waitForCall('POST', '/admin/articles/ai-draft');
  await run.click();

  const call = await sent;
  expect((call.body as { brief: unknown }).brief).toEqual({
    question: 'Bình sữa bao lâu nên rửa một lần?',
    type: 'QUICK',
    sources: [
      { ...SOURCES[0], note: 'Rửa sau mỗi cữ bú.' },
      { ...SOURCES[1], note: null },
    ],
    ownFacts: [{ kind: 'STAFF', detail: 'Nhân viên khuyên phơi úp bình.', imageUrl: null }],
  });
  await expect(page.getByLabel('Tên nguồn 1', { exact: true })).toHaveValue(SOURCES[0]!.label);
  await expect(page.getByLabel('Link nguồn 2', { exact: true })).toHaveValue(SOURCES[1]!.url);
  await expect(page.getByTestId('article-claims-unverified')).toContainText('Nước nóng 70 độ');
  const publish = page.getByRole('button', { name: 'Đăng', exact: true });
  await expect(publish).toBeDisabled();
  await shot('sau-khi-soan');
  await page.getByLabel('Nội dung (HTML)').fill('<p>Rửa bình ngay sau mỗi cữ bú.</p>');
  await expect(publish).toBeEnabled();
});
