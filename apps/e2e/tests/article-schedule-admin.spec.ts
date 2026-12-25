import { test, expect, type MockApi } from './support/mock-api';

/** Hẹn giờ đăng bài Cẩm nang ở /admin/cam-nang: lịch 4 tuần, đổi giờ, huỷ hẹn, hẹn từ form. Mock mọi lệnh gọi /api. Ảnh chỉ chụp khi đặt SHOT_DIR. */

const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const NOW = '2027-01-05T03:00:00.000Z';
const row = (id: string, title: string, over: Record<string, unknown> = {}) => ({
  id, slug: id, title, status: 'PUBLISHED', topicId: 't1', scheduledAt: null, publishedAt: '2027-01-04T01:00:00.000Z', contentUpdatedAt: '2027-01-04T01:00:00.000Z',
  updatedAt: '2027-01-04T01:00:00.000Z', coverImage: 'https://cdn.example.com/c.jpg', ...over,
});
const scheduled = (id: string, title: string, at: string) => row(id, title, { scheduledAt: at, publishedAt: at, contentUpdatedAt: at });
const HEN = scheduled('rua-binh-sua', 'Cách rửa bình sữa cho bé sạch cặn mà không cần nước quá nóng', '2027-01-08T00:00:00.000Z');
const NHAP = row('giat-do-so-sinh', 'Giặt đồ sơ sinh', { status: 'IN_REVIEW', publishedAt: null });
const full = (r: Record<string, unknown>) => ({
  ...r, description: 'Mô tả ngắn.', coverAlt: 'Đồ sơ sinh gấp gọn', bodyHtml: '<p>Nội dung.</p>', focusKeyword: null, faq: [], sources: [], bylineName: 'Biên tập Tubu Tree', expertName: null, expertTitle: null,
  reviewedAt: null, warnAck: [], productIds: ['p1'], products: [{ id: 'p1', name: 'Nước rửa bình', slug: 'nuoc-rua-binh', onSale: true }],
});

function mockAdmin(api: MockApi) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/admin/articles', [row('meo-1', 'Mẹo đã đăng'), HEN, scheduled('meo-2', 'Chọn nước giặt', '2027-01-08T12:30:00.000Z'), NHAP]);
  api.get('/admin/article-topics', [{ id: 't1', slug: 'me-va-be', name: 'Mẹ và bé', intro: 'x', coverImage: null, articleCount: 1, sortOrder: 0, isActive: true }]);
  api.get('/admin/articles/giat-do-so-sinh', full(NHAP));
  api.allowUnmocked('GET /admin/:a', 'GET /admin/:a/:b', 'GET /admin/:a/:b/:c', 'GET /me/:a', 'GET /config/public', 'GET /me/:a/:b', 'GET /:a', 'GET /:a/:b');
}

for (const vp of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
  test(`lịch đăng 4 tuần, đổi giờ, huỷ hẹn, hẹn từ form (${vp.width} px)`, async ({ page: p, api }) => {
    mockAdmin(api);
    const sent: { url: string; body: unknown }[] = [];
    p.on('request', (r) => {
      if (r.method() !== 'GET' && r.method() !== 'OPTIONS' && r.url().includes('/admin/articles/')) sent.push({ url: new URL(r.url()).pathname.replace('/api', ''), body: r.postDataJSON() });
    });
    api.post('/admin/articles/rua-binh-sua/publish', full(HEN));
    api.post('/admin/articles/rua-binh-sua/unpublish', full({ ...HEN, status: 'DRAFT', scheduledAt: null, publishedAt: null }));
    api.patch('/admin/articles/giat-do-so-sinh', full(NHAP));
    api.post('/admin/articles/giat-do-so-sinh/publish', full({ ...NHAP, status: 'PUBLISHED', scheduledAt: '2027-01-09T00:00:00.000Z', publishedAt: '2027-01-09T00:00:00.000Z' }));
    const noOverflow = async () => expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const shot = async (name: string) => {
      if (process.env.SHOT_DIR) await p.screenshot({ path: `${process.env.SHOT_DIR}/${name}-${vp.width}.png`, fullPage: true });
    };

    await p.setViewportSize(vp);
    await p.clock.setFixedTime(new Date(NOW));
    await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await p.goto('/admin/cam-nang');
    await p.getByRole('button', { name: 'Lịch đăng', exact: true }).click();
    await expect(p.locator('[data-day]')).toHaveCount(28);
    await expect(p.getByText('Còn 26 ngày trống')).toBeVisible();
    await p.locator('[data-day="2027-01-08"]').click();
    await expect(p.getByText('07:00', { exact: true })).toBeVisible();
    await noOverflow();
    await shot('lich');

    await p.getByRole('button', { name: 'Đổi giờ' }).first().click();
    await p.getByLabel('Giờ đăng mới: giờ').selectOption('19');
    await noOverflow();
    await shot('doi-gio');
    await p.getByRole('button', { name: 'Lưu giờ' }).click();
    await expect.poll(() => sent).toEqual([{ url: '/admin/articles/rua-binh-sua/publish', body: { warnAck: [], expectedUpdatedAt: HEN.updatedAt, scheduledAt: '2027-01-08T12:00:00.000Z' } }]);

    // Ô sửa giờ chưa đóng thì bài đầu chưa có nút "Huỷ hẹn", `first()` sẽ trúng bài thứ hai.
    await expect(p.getByRole('button', { name: 'Lưu giờ' })).toHaveCount(0);
    await p.getByRole('button', { name: 'Huỷ hẹn' }).first().click();
    await p.getByRole('alertdialog').getByRole('button', { name: 'Huỷ hẹn' }).click();
    await expect.poll(() => sent.at(-1)?.url).toBe('/admin/articles/rua-binh-sua/unpublish');

    await p.getByRole('group', { name: 'Chọn bảng Cẩm nang' }).getByRole('button', { name: 'Bài viết' }).click();
    await shot('danh-sach');
    await p.getByRole('listitem').filter({ hasText: 'Giặt đồ sơ sinh' }).getByRole('button', { name: 'Sửa' }).click();
    await p.getByLabel('Hẹn giờ đăng: ngày', { exact: true }).fill('09/01/2027');
    await p.getByLabel('Hẹn giờ đăng: giờ').selectOption('07');
    await noOverflow();
    await shot('form');
    await p.getByRole('button', { name: 'Hẹn giờ đăng', exact: true }).click();
    await expect.poll(() => sent.at(-1)).toMatchObject({ url: '/admin/articles/giat-do-so-sinh/publish', body: { scheduledAt: '2027-01-09T00:00:00.000Z' } });
    await expect(p.getByText('Đã hẹn đăng lúc 07:00 09/01/2027').first()).toBeVisible();
  });
}
