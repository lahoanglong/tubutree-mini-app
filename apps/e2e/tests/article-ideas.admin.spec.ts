import { test, expect } from './support/mock-api';
import { audit375 } from './support/audit-375';
import { probeTapTargets } from './support/touch-probe';
import { runAxe } from './support/axe';

/** Tab "Ý tưởng" ở /admin/cam-nang trên khổ 375px: duyệt, mở khung Sửa, không tràn ngang, vùng chạm đủ lớn, axe sạch. Có IDEAS_SHOTS thì chụp ảnh. */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const base = { aliases: [], cluster: 'NHA_SACH', status: 'IDEA', pinned: false, searchCount: 0, searchedAt: null, products: [], article: null, covering: null, legacyOverlap: [] };
const IDEAS = {
  data: [
    {
      ...base,
      id: 'i1',
      keyword: 'vệ sinh tủ lạnh trước Tết',
      aliases: ['ve sinh tu lanh'],
      pinned: true,
      searchCount: 18,
      score: 90,
      sources: ['EDITORIAL', 'ZERO_RESULT'],
      products: [{ id: 'p1', name: 'Nước lau đa năng Fuwa3e chai 500ml hương sả chanh', inStock: true }],
    },
    { ...base, id: 'i2', keyword: 'nước rửa chén sinh học', score: 40, sources: ['LEGACY_BLOG'], legacyOverlap: ['nước rửa chén sinh học'] },
    { ...base, id: 'i3', keyword: 'rửa tay đúng cách', cluster: 'CO_THE', score: 20, sources: ['DRAFT_DOC'], covering: { id: 'a1', slug: 'rua-tay', title: 'Rửa tay đúng cách', status: 'PUBLISHED' } },
  ],
  meta: { page: 1, limit: 20, total: 3 },
  counts: { IDEA: 3, APPROVED: 0, WRITING: 0, PUBLISHED: 0, DROPPED: 0 },
  clusters: [
    { key: 'NHA_SACH', label: 'Nhà sạch lành tính' },
    { key: 'CO_THE', label: 'Chăm sóc cơ thể thiên nhiên' },
  ],
};

test('tab Ý tưởng ở 375px: duyệt và sửa', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/article-ideas', IDEAS);
  api.post('/admin/article-ideas/:id/status', { id: 'i1' });
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/cam-nang');
  await page.getByRole('button', { name: 'Ý tưởng', exact: true }).click();
  const card = page.getByRole('region', { name: 'Ý tưởng bài viết' });
  await expect(card.getByRole('listitem')).toHaveCount(3);
  await expect(card.getByText('Trùng blog cũ')).toBeVisible();
  await expect(card.getByText('Đã có bài')).toBeVisible();

  const shots = process.env.IDEAS_SHOTS;
  if (shots) await page.screenshot({ path: `${shots}/ideas-375.png`, fullPage: true });
  await card.getByRole('button', { name: 'Sửa "vệ sinh tủ lạnh trước Tết"' }).click();
  await expect(card.getByRole('button', { name: 'Bỏ ý tưởng' })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/ideas-edit-375.png`, fullPage: true });

  // Nút nổi của `next dev` nằm đè lên góc trái dưới, bản build không có.
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  const a = await audit375(page);
  const taps = await probeTapTargets(page, { scope: '[aria-label="Ý tưởng bài viết"]' });
  // `probeTapTargets` để trang cuộn dở: chip lấp ló dưới thanh đầu dính thì axe tính là vùng chạm bị che.
  await page.evaluate(() => window.scrollTo(0, 0));
  const axe = (await runAxe(page)).filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} ${v.nodes[0]?.target.join(' ')}`);
  expect({ overflowX: a.overflowX, offscreen: a.offscreen, clippedText: a.clippedText, taps, axe }).toEqual({ overflowX: false, offscreen: [], clippedText: [], taps: [], axe: [] });

  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('/admin/article-ideas/i1/status'));
  await card.getByRole('button', { name: 'Duyệt', exact: true }).first().click();
  expect((await sent).postDataJSON()).toEqual({ status: 'APPROVED' });
  await expect(page.getByText('Đã duyệt "vệ sinh tủ lạnh trước Tết".').first()).toBeVisible();
});
