import type { Page } from '@playwright/test';
import { test, expect, reply, type MockApi } from './support/mock-api';
import { mockDiscovery, NRC, toCard } from './support/discovery-mocks';

/**
 * tubu-w76-01, Mini App ở 375px: Cẩm nang.
 * - Trang chủ: "Cẩm nang" nằm trong hộp "Thêm lối tắt" (hàng lối tắt chỉ có 4 ô), chạm mở /guides.
 * - /guides: lưới chủ đề + danh sách bài; chạm bài mở /guides/:slug (người viết, thẻ sản phẩm giữa bài, Câu hỏi thường gặp mở từng câu, nguồn, lời lưu ý).
 * - /guides/topic/:slug: chỉ bài của chủ đề; chủ đề lạ ra màn "không tìm thấy".
 * - Trang sản phẩm: khối "Cẩm nang liên quan" chỉ có khi máy chủ trả bài; trả [] thì không có khối.
 * API mock toàn bộ.
 */
test.use({ viewport: { width: 375, height: 812 } });

const TOPIC = { slug: 've-sinh-nha-cua', name: 'Vệ sinh nhà cửa', intro: 'Mẹo giữ nhà sạch bằng đồ sinh học.', coverImage: null, articleCount: 2 };
const EMPTY_TOPIC = { slug: 'chu-de-rong', name: 'Chủ đề chưa có bài', intro: '', coverImage: null, articleCount: 0 };
const summary = (slug: string, title: string, topic: { slug: string; name: string } | null = TOPIC) => ({
  slug,
  title,
  description: `Tóm tắt: ${title}.`,
  coverImage: null,
  coverAlt: null,
  publishedAt: '2026-11-20T03:00:00.000Z',
  updatedAt: '2026-11-25T03:00:00.000Z',
  topic,
});
const A1 = summary('rua-chen-bang-bo-hon', 'Rửa chén bằng bồ hòn có sạch dầu không?');
const A2 = summary('khu-mui-tu-lanh', 'Khử mùi tủ lạnh bằng đồ có sẵn trong bếp');
const A3 = summary('qua-tet-cho-bo-me', 'Gợi ý quà Tết cho bố mẹ', { slug: 'qua-tang', name: 'Quà tặng' });

const NRC_CARD = toCard(NRC);
const DETAIL = {
  ...A1,
  bodyHtml: `<p>Bồ hòn là chất giặt rửa có sẵn từ cây.</p><h2>Cách dùng</h2><p>Pha loãng rồi rửa như bình thường.</p><p>{{product:${NRC.slug}}}</p><p>Xả lại bằng nước sạch.</p>`,
  products: [NRC_CARD],
  related: [A2],
  faq: [
    { q: 'Rửa chén bằng bồ hòn có hại da tay không?', a: 'Thường dịu hơn nước rửa chén tẩy mạnh, nhưng da rất nhạy cảm thì thử trước một ít.' },
    { q: 'Một chai dùng được bao lâu?', a: 'Khoảng một tháng cho gia đình bốn người.' },
  ],
  sources: [{ label: 'Hướng dẫn dùng bồ hòn', url: 'https://example.org/bo-hon' }],
  bylineName: 'Biên tập Tubu Tree',
  expertName: 'Nguyễn Thị Hoa',
  expertTitle: 'Dược sĩ',
  reviewedAt: '2026-11-24T03:00:00.000Z',
};

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

function mockGuides(api: MockApi): void {
  mockDiscovery(api, { returning: true });
  api.get('/articles/topics', [TOPIC, EMPTY_TOPIC]);
  api.get('/articles/topics/:slug', ({ params }) => (params.slug === TOPIC.slug ? TOPIC : reply(404, { statusCode: 404, message: 'Không tìm thấy chủ đề' })));
  api.get('/articles', ({ call }) => {
    const topic = call.query.get('topic');
    const data = topic === TOPIC.slug ? [A1, A2] : [A1, A2, A3];
    return { data, meta: { page: 1, limit: 12, total: data.length } };
  });
  api.get('/articles/:slug', ({ params }) => (params.slug === A1.slug ? DETAIL : reply(404, { statusCode: 404, message: 'Không tìm thấy bài viết' })));
}

test.describe('Cẩm nang trên Mini App', () => {
  test('Trang chủ → Thêm lối tắt → Cẩm nang → danh sách có chủ đề và bài, chạm bài mở trang đọc', async ({ page, api }) => {
    mockGuides(api);
    await page.goto('/');
    const shortcuts = page.getByRole('region', { name: 'Lối tắt', exact: true });
    const more = shortcuts.getByRole('button', { name: 'Thêm lối tắt', exact: true });
    await expect(more).toBeVisible({ timeout: 30_000 });
    await expect(shortcuts.getByRole('button', { name: /Cẩm nang/ })).toHaveCount(0);
    await more.click();
    const dialog = page.getByRole('dialog', { name: 'Thêm lối tắt' });
    const entry = dialog.getByRole('button', { name: /Cẩm nang/ });
    await expect(entry).toBeVisible({ timeout: 15_000 });
    expect((await entry.boundingBox())!.height, 'vùng chạm dòng Cẩm nang').toBeGreaterThanOrEqual(44);
    await entry.click();

    await expect(page).toHaveURL(/\/guides$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1, name: 'Cẩm nang' })).toBeVisible({ timeout: 15_000 });
    // Chủ đề rỗng (articleCount 0) không có ô.
    const topics = page.getByRole('region', { name: 'Chủ đề' });
    await expect(topics.getByRole('button')).toHaveCount(1, { timeout: 15_000 });
    await expect(topics.getByRole('button', { name: /Vệ sinh nhà cửa/ })).toContainText('2 bài');
    const cards = page.getByTestId('guide-card');
    await expect(cards).toHaveCount(3);
    await expect(cards.first()).toContainText(A1.title);
    await expect(cards.first()).toContainText('Đăng ');
    expect(await noHorizontalScroll(page)).toBe(true);

    await cards.first().click();
    await expect(page).toHaveURL(new RegExp(`/guides/${A1.slug}$`), { timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1, name: A1.title })).toBeVisible({ timeout: 15_000 });
  });

  test('bài đọc: người viết và chuyên gia, thẻ sản phẩm giữa bài, hỏi đáp mở từng câu, nguồn, lời lưu ý; không tràn ngang', async ({ page, api }) => {
    mockGuides(api);
    await page.goto(`/guides/${A1.slug}`);
    await expect(page.getByRole('heading', { level: 1, name: A1.title })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Biên tập Tubu Tree', { exact: false })).toBeVisible();
    await expect(page.getByText('Nguyễn Thị Hoa, Dược sĩ')).toBeVisible();

    const body = page.getByTestId('guide-body');
    await expect(body).toContainText('Bồ hòn là chất giặt rửa có sẵn từ cây.');
    // `{{product:...}}` thành thẻ sản phẩm, không để lại chữ thô.
    await expect(body).not.toContainText('{{product');
    const card = body.getByRole('button', { name: new RegExp(NRC.name) }).first();
    await expect(card).toBeVisible({ timeout: 15_000 });
    // Món đầu gắn bài đứng ngay sau đoạn mở đầu, trước đề mục đầu tiên.
    const order = await body.locator(':scope > *').evaluateAll((els) => els.map((el) => el.className || el.tagName));
    expect(order).toEqual(['P', 'tubu-guide-product', 'H2', 'P', 'tubu-guide-product', 'P']);
    await expect(body).toContainText('Xả lại bằng nước sạch.');

    const faq = page.getByRole('region', { name: 'Câu hỏi thường gặp' });
    const q1 = faq.getByRole('button', { name: /có hại da tay không/ });
    const q2 = faq.getByRole('button', { name: /Một chai dùng được bao lâu/ });
    await expect(q1).toHaveAttribute('aria-expanded', 'false');
    await expect(faq.getByText('Thường dịu hơn nước rửa chén tẩy mạnh')).toHaveCount(0);
    await q1.click();
    await expect(q1).toHaveAttribute('aria-expanded', 'true');
    await expect(faq.getByText('Thường dịu hơn nước rửa chén tẩy mạnh', { exact: false })).toBeVisible();
    await q2.click();
    await expect(q1).toHaveAttribute('aria-expanded', 'false');
    await expect(q2).toHaveAttribute('aria-expanded', 'true');
    await expect(faq.getByText('Khoảng một tháng cho gia đình bốn người.')).toBeVisible();

    await expect(page.getByRole('region', { name: 'Nguồn tham khảo' })).toContainText('Hướng dẫn dùng bồ hòn');
    await expect(page.getByTestId('guide-disclaimer')).toHaveText('Bài viết chỉ để tham khảo, không thay lời khuyên của bác sĩ.');
    expect(await noHorizontalScroll(page)).toBe(true);

    // Thẻ sản phẩm giữa bài mở trang sản phẩm.
    await card.scrollIntoViewIfNeeded();
    await card.click();
    await expect(page).toHaveURL(new RegExp(`/product/${NRC.slug}$`), { timeout: 15_000 });
  });

  test('chủ đề: chạm ô chủ đề chỉ liệt kê bài của chủ đề; chủ đề lạ và bài lạ ra màn "không tìm thấy" có lối về Cẩm nang', async ({ page, api }) => {
    mockGuides(api);
    await page.goto('/guides');
    const tile = page.getByRole('region', { name: 'Chủ đề' }).getByRole('button', { name: /Vệ sinh nhà cửa/ });
    await expect(tile).toBeVisible({ timeout: 30_000 });
    await tile.click();
    await expect(page).toHaveURL(new RegExp(`/guides/topic/${TOPIC.slug}$`), { timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1, name: TOPIC.name })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('guide-card')).toHaveCount(2);
    expect(api.callsTo('GET', '/articles').some((c) => c.query.get('topic') === TOPIC.slug)).toBe(true);
    expect(await noHorizontalScroll(page)).toBe(true);

    await page.goto('/guides/bai-khong-ton-tai');
    await expect(page.getByText('Không tìm thấy bài viết này')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Về Cẩm nang' }).click();
    await expect(page).toHaveURL(/\/guides$/, { timeout: 15_000 });
    await expect(page.getByTestId('guide-card').first()).toBeVisible({ timeout: 15_000 });
  });

  test('mở slug cũ của bài đã gộp: hiện đúng bài đích, lưu đọc sau theo bài đích', async ({ page, api }) => {
    mockGuides(api);
    api.get('/articles/:slug', DETAIL);
    await page.goto('/guides/rua-chen-bai-cu');
    await expect(page.getByRole('heading', { level: 1, name: A1.title })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Lưu đọc sau' }).click();
    await page.goto(`/guides/${A1.slug}`);
    await expect(page.getByRole('button', { name: /^Đã lưu/ })).toBeVisible({ timeout: 30_000 });
  });

  test('trang sản phẩm có 1 bài gắn: khối "Cẩm nang liên quan" hiện bài đó, chạm mở bài', async ({ page, api }) => {
    mockGuides(api);
    api.get('/articles/for-product/:slug', ({ params }) => (params.slug === NRC.slug ? [A1] : []));
    await page.goto(`/product/${NRC.slug}`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
    const block = page.locator('[data-pdp-block="guides"]');
    await block.scrollIntoViewIfNeeded();
    await expect(block).toBeVisible({ timeout: 15_000 });
    await expect(block.getByRole('heading', { name: 'Cẩm nang liên quan' })).toBeVisible();
    await expect(block.getByRole('button')).toHaveCount(1);
    expect((await block.getByRole('button').boundingBox())!.height, 'vùng chạm dòng bài').toBeGreaterThanOrEqual(44);
    expect(await noHorizontalScroll(page)).toBe(true);
    await block.getByRole('button', { name: A1.title }).click();
    await expect(page).toHaveURL(new RegExp(`/guides/${A1.slug}$`), { timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1, name: A1.title })).toBeVisible({ timeout: 15_000 });
  });

  test('trang sản phẩm chưa có bài nào gắn: không có khối "Cẩm nang liên quan"', async ({ page, api }) => {
    mockGuides(api);
    api.get('/articles/for-product/:slug', []);
    await page.goto(`/product/${NRC.slug}`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => api.callsTo('GET', '/articles/for-product/:slug').length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.locator('[data-pdp-block="guides"]')).toHaveCount(0);
    await expect(page.getByText('Cẩm nang liên quan')).toHaveCount(0);
  });
});
