import { readFileSync } from 'fs';
import { test, expect, type MockApi } from './support/mock-api';

/**
 * Bảng "Sức khoẻ bài viết" ở /admin/cam-nang, API giả hoàn toàn: chạy bằng E2E_SCOPE=web-admin.
 * ARTICLE_HEALTH_SHOTS=<thư mục có board-*.json> thì chụp ảnh từng tệp ở 375px và 1280px.
 */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const AT = '2026-08-01T01:00:00.000Z';
const row = (id: string, title: string, verdict: string, text: string) => ({
  id,
  slug: id,
  title,
  ageDays: 120,
  unchangedDays: 120,
  milestone: 90,
  windowDays: 90,
  views: 150,
  productTaps: 4,
  addToCarts: 1,
  orders: 0,
  revenue: 0,
  google: { impressions: 2_400, clicks: 11 },
  verdict,
  reasons: [{ code: verdict, text }],
  mergeInto: null,
});
const BOARD = {
  google: true,
  thresholds: { minImpressions: 100, lowCtrPct: 1, minViews: 50, nearZeroImpressions: 10 },
  items: [row('a1', 'Rửa tay đúng cách: 5 bước, ít nhất 20 giây', 'KEEP', 'Đang ổn: 5 lượt bấm sản phẩm hoặc thêm giỏ.'), row('a2', 'Nấm mốc trong nhà: lau sạch thế nào', 'REFRESH', 'Google hiện 2.400 lần, chỉ 11 lượt bấm (0,5%). Sửa tiêu đề và mô tả.')],
};
const ARTICLE = {
  id: 'a2',
  slug: 'nam-moc-trong-nha',
  title: BOARD.items[1]!.title,
  status: 'PUBLISHED',
  topicId: null,
  publishedAt: AT,
  contentUpdatedAt: AT,
  updatedAt: AT,
  coverImage: null,
  description: 'Lau và giữ khô.',
  coverAlt: null,
  bodyHtml: '<p>Lau từ trên xuống.</p>',
  focusKeyword: 'nấm mốc trong nhà',
  faq: [],
  sources: [],
  bylineName: 'Biên tập Tubu Tree',
  expertName: null,
  expertTitle: null,
  reviewedAt: null,
  warnAck: [],
  productIds: [],
  products: [],
};

async function openHealth(page: import('@playwright/test').Page, api: MockApi, board: unknown) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/article-health', board as object);
  api.get('/admin/articles/a2', ARTICLE);
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/cam-nang');
  await page.getByRole('button', { name: 'Sức khoẻ', exact: true }).click({ timeout: 15_000 });
  await expect(page.getByTestId('article-health-list')).toBeVisible();
}

test('375px: bài cần làm mới đứng trước, lọc được, bấm Sửa bài mở đúng bài', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openHealth(page, api, BOARD);
  const rows = page.getByTestId('article-health-list').locator('> li');
  await expect(rows.first()).toContainText('Sửa tiêu đề và mô tả');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Giữ (1)' }).click();
  await expect(rows).toHaveCount(1);
  await page.getByRole('button', { name: 'Làm mới (1)' }).click();
  const edit = rows.first().getByRole('button', { name: /^Sửa bài/ });
  expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await edit.click();
  await expect(page.getByLabel('Nội dung (HTML)')).toHaveValue(ARTICLE.bodyHtml);
});

const SHOTS = process.env.ARTICLE_HEALTH_SHOTS;
for (const name of SHOTS ? ['that', 'gia-lap-google', 'gia-lap-khong-google'] : [])
  for (const width of [375, 1280])
    test(`chụp ${name} ${width}px`, async ({ page, api }) => {
      await page.setViewportSize({ width, height: 900 });
      await openHealth(page, api, JSON.parse(readFileSync(`${SHOTS}/board-${name}.json`, 'utf8')));
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
    });
