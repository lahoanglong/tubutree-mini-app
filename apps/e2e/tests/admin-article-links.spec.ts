import { test, expect, type MockApi } from './support/mock-api';

/**
 * Danh sách gợi ý liên kết trong màn soạn Cẩm nang, API giả hoàn toàn: chạy bằng E2E_SCOPE=web-admin.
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
  slug: 'giat-quan-ao-cho-be-co-can-nuoc-giat-rieng',
  title: 'Giặt quần áo cho bé: có cần nước giặt riêng không?',
  status: 'DRAFT',
  topicId: 't1',
  publishedAt: null,
  contentUpdatedAt: AT,
  updatedAt: AT,
  coverImage: 'https://tubutree.com/icon.png',
  description: 'Cách giặt đồ cho bé theo khuyến cáo.',
  coverAlt: null,
  bodyHtml:
    '<p>Xem thêm <a href="/cam-nang/ve-sinh-binh-sua-va-do-an-uong-cho-be">cách rửa bình sữa</a>.</p><p>Có thể đổi sang loại không hương dành cho người lớn.</p><p>Đong nước giặt theo nhãn.</p><p>Xả thêm một lần với đồ dày như khăn quấn, chăn nhỏ.</p><p>Cất nước giặt đóng nắp kín, ở nơi bé không với tới.</p>',
  focusKeyword: 'giặt quần áo cho bé',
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
const HAND = 'Biên tập đã chọn chỗ này.';
const LINKS = [
  { kind: 'article', anchor: 'loại không hương', context: 'Có thể đổi sang loại không hương dành cho người lớn.', before: 'Có thể đổi sang ', after: ' dành cho người lớn.', href: '/cam-nang/doc-nhan-san-pham-tay-rua', label: 'Đọc nhãn sản phẩm tẩy rửa: "không chứa", "ít VOC", "từ thiên nhiên" cho biết gì và chưa cho biết gì', reason: HAND },
  { kind: 'article', anchor: 'Cất nước giặt đóng nắp kín', context: 'Cất nước giặt đóng nắp kín, ở nơi bé không với tới.', before: '', after: ', ở nơi bé không với tới.', href: '/cam-nang/cat-giu-chat-tay-rua-khi-nha-co-tre-nho', label: 'Cất giữ chất tẩy rửa khi nhà có trẻ nhỏ: 5 thói quen', reason: HAND },
  { kind: 'product', anchor: 'nước giặt', context: 'Đong nước giặt theo nhãn.', before: 'Đong ', after: ' theo nhãn.', href: '/san-pham/nuoc-giat-huong-cam-fuwa3e-500ml-2d5635', label: 'Nước giặt hương Cam Fuwa3e 500ml', reason: 'Trùng tên sản phẩm đã gắn kèm bài, còn hàng.' },
  { kind: 'article', anchor: 'khăn quấn, chăn nhỏ', context: 'Xả thêm một lần với đồ dày như khăn quấn, chăn nhỏ.', before: 'Xả thêm một lần với đồ dày như ', after: '.', href: '/cam-nang/giat-chan-man-cuoi-nam', label: 'Giặt chăn màn cuối năm: cách giặt, phơi và cất', reason: 'Chỗ phụ, bỏ qua cũng được.' },
];
const FULL = 'Bài đã đủ 4 liên kết tới trang Tubu Tree. Thêm nữa dễ rối nên không gợi ý tiếp.';

function mockEditor(api: MockApi) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/articles', [ARTICLE]);
  api.get('/admin/articles/a1', ARTICLE);
  api.get('/admin/articles/a1/link-suggestions', LINKS);
  api.get('/admin/article-topics', [{ id: 't1', slug: 'me-va-be', name: 'Mẹ và bé', intro: '', position: 0, active: true, articleCount: 1 }]);
  api.get('/admin/articles/quality-gate', { enabled: false });
}

for (const [width, height] of [[390, 844], [1280, 900]] as const) {
  test(`${width}px: chỗ chọn tay đứng đầu, chỗ phụ cuối; chèn đủ 4 liên kết thì ngừng gợi ý, chưa ghi gì`, async ({ page, api }) => {
    mockEditor(api);
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await page.goto('/admin/cam-nang');
    await page.locator('li', { hasText: ARTICLE.title }).getByRole('button', { name: 'Sửa' }).click({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Gợi ý liên kết' }).click();
    const panel = page.getByTestId('link-suggestions');
    const rows = panel.getByRole('listitem');
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0)).toContainText(HAND);
    await expect(rows.nth(3)).toContainText('Chỗ phụ, bỏ qua cũng được.');
    await expect(panel).not.toContainText(FULL);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const shot = async (name: string) => {
      if (!process.env.ARTICLE_SHOTS) return;
      await panel.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: `${process.env.ARTICLE_SHOTS}/${name}-${width}.png` });
    };
    await shot('goi-y');

    for (const l of LINKS.slice(0, 3)) await panel.getByRole('button', { name: `Chèn liên kết cho "${l.anchor}"`, exact: true }).click();
    await expect(panel).toContainText(FULL);
    await expect(rows).toHaveCount(3);
    await expect(panel.getByRole('button', { name: /^Chèn/ })).toHaveCount(0);
    await expect(page.getByLabel('Nội dung (HTML)')).toHaveValue(/đổi sang <a href="\/cam-nang\/doc-nhan-san-pham-tay-rua">loại không hương<\/a> dành/);
    await shot('du-4');
    expect(api.callsTo('PATCH', '/admin/articles/a1')).toHaveLength(0);
  });
}
