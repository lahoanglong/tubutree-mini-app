import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';

/**
 * tubu-w76-01, web khách (project "Web Customer" 1280px và "Web Customer Mobile" 412px): Cẩm nang.
 * - /cam-nang: hàng pill chủ đề (chủ đề chưa có bài không có pill) + danh sách bài, "Xem thêm" tải trang hai;
 * - /cam-nang/:slug: người viết, thẻ sản phẩm giữa bài, Câu hỏi thường gặp (`<details>`), nguồn (nofollow), lời lưu ý, "Bài khác";
 * - /cam-nang/chu-de/:slug: chỉ bài của chủ đề; chủ đề lạ và bài lạ ra trang "không tìm thấy" noindex;
 * - /san-pham/:slug: khối "Cẩm nang liên quan" khi sản phẩm có bài gắn.
 *
 * Mọi trang trên là ISR/SSR: máy chủ Next gọi API từ máy chủ nên mock trình duyệt (support/mock-api.ts) không chặn được. Spec cần API giả
 * `scripts/cam-nang-fixture-api.mjs` (cách chạy ở đầu file đó) và tự bỏ qua khi Next đang đọc API khác (vd web-gate.sh với DB thật). Phần chạy ở
 * trình duyệt (trang hai của "Xem thêm") vẫn đi qua mock của spec. Không đặt đơn thật.
 */
interface Article {
  slug: string;
  title: string;
}
interface Fixture {
  topic: { slug: string; name: string; intro: string };
  extraProduct: { slug: string; name: string };
  emptyTopic: { slug: string; name: string };
  mergedSlug: string;
  lateMergedSlug: string;
  noindexSlug: string;
  articles: Article[];
  page2: Article[];
  detail: { faq: { q: string; a: string }[]; sources: { label: string; url: string }[]; bylineName: string; expertName: string; expertTitle: string };
}
interface MssFixture {
  slug: string;
  product: { name: string };
}

const readJson = <T>(name: string): T => JSON.parse(readFileSync(path.resolve(__dirname, 'support', name), 'utf8')) as T;
const fx = readJson<Fixture>('cam-nang-fixture.json');
const pdp = readJson<MssFixture>('mss-catalog-fixture.json');
const [A1, A2, A3] = fx.articles as [Article, Article, Article];
const MORE = fx.page2[0]!;
const NO_CAM_NANG = 'Không tìm thấy bài viết này';

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** Khối phụ của đầu/chân trang và trang sản phẩm gọi ở trình duyệt; không liên quan Cẩm nang nên để 404 như API chưa có dữ liệu. */
function allowShell(api: MockApi): void {
  api.get('/flash-sales/active', []);
  api.allowUnmocked(
    'GET /cart',
    'GET /me/wishlist/ids',
    'GET /me/coupons',
    'GET /products/best-sellers',
    'GET /products/for-you',
    'GET /products/:slug/related',
    'GET /products/:slug/bought-together',
    'GET /products/:slug/reviews',
    'GET /products/:slug/reviews/can-review',
    'GET /products/:slug/stock',
    'GET /affiliate/me',
    'POST /events',
    'POST /events/web',
  );
}

/** Mọi ca chỉ có nghĩa khi máy chủ Next đang đọc API giả: bài mẫu ra đúng tiêu đề. */
test.beforeEach(async ({ page }) => {
  const res = await page.request.get(`/cam-nang/${A1.slug}`);
  const html = await res.text();
  test.skip(!html.includes(A1.title), 'Next không đọc API giả cam-nang-fixture-api.mjs (xem đầu file spec)');
});

test.describe('Cẩm nang trên web', () => {
  test('danh sách: một h1, chủ đề có bài thành pill (chủ đề rỗng thì không), mỗi bài một thẻ link; chạm thẻ mở bài; không tràn ngang', async ({ page, api }) => {
    allowShell(api);
    await page.goto('/cam-nang');
    await expect(page.getByRole('heading', { level: 1, name: 'Cẩm nang' })).toHaveCount(1);
    // Hàng pill: "Bài mới" đang chọn, "Video" (API giả có video), rồi từng chủ đề có bài kèm số bài (chủ đề rỗng không có pill).
    await expect(page.getByTestId('guide-topics').locator('[aria-current="page"]')).toHaveText('Bài mới');
    await expect(page.getByTestId('guide-video-pill')).toBeInViewport();
    await expect(page.getByTestId('guide-video-pill')).toHaveAttribute('href', '/cam-nang/video');
    const pills = page.getByTestId('guide-topic-pill');
    await expect(pills).toHaveCount(1);
    await expect(pills.first()).toContainText(fx.topic.name);
    await expect(pills.first()).toContainText('2');
    await expect(pills.first()).toHaveAttribute('href', `/cam-nang/chu-de/${fx.topic.slug}`);
    await expect(page.getByText(fx.emptyTopic.name)).toHaveCount(0);

    const cards = page.getByTestId('article-card');
    await expect(cards).toHaveCount(3);
    await expect(cards.first()).toContainText(A1.title);
    await expect(cards.first()).toHaveAttribute('href', `/cam-nang/${A1.slug}`);
    expect(await noHorizontalScroll(page)).toBe(true);

    await cards.first().click();
    await expect(page).toHaveURL(new RegExp(`/cam-nang/${A1.slug}$`));
    await expect(page.getByRole('heading', { level: 1, name: A1.title })).toBeVisible();
  });

  test('"Xem thêm" tải trang hai ở trình duyệt và nối thêm bài vào danh sách', async ({ page, api }) => {
    allowShell(api);
    api.get('/articles', ({ call }) => {
      expect(call.query.get('page')).toBe('2');
      return { data: [{ ...MORE, description: '', coverImage: null, coverAlt: null, publishedAt: '2026-11-10T03:00:00.000Z', updatedAt: '2026-11-10T03:00:00.000Z', topic: null }], meta: { page: 2, limit: 12, total: 13 } };
    });
    await page.goto('/cam-nang');
    await expect(page.getByTestId('article-card')).toHaveCount(3);
    await page.getByRole('button', { name: 'Xem thêm' }).click();
    await expect(page.getByTestId('article-card')).toHaveCount(4);
    await expect(page.getByTestId('article-card').nth(3)).toContainText(MORE.title);
    expect(api.callsTo('GET', '/articles').map((c) => c.query.get('page'))).toEqual(['2']);
  });

  test('bài đọc: người viết và chuyên gia, thẻ sản phẩm giữa bài, hỏi đáp mở từng câu, nguồn nofollow, lời lưu ý, bài khác', async ({ page, api }) => {
    allowShell(api);
    await page.goto(`/cam-nang/${A1.slug}`);
    await expect(page.getByRole('heading', { level: 1, name: A1.title })).toHaveCount(1);
    const byline = page.getByTestId('article-byline');
    await expect(byline).toContainText(fx.detail.bylineName);
    await expect(byline).toContainText('Đã duyệt');
    await expect(byline).toContainText(`${fx.detail.expertName}, ${fx.detail.expertTitle}`);

    const body = page.getByTestId('article-body');
    await expect(body).toContainText('Bồ hòn là chất giặt rửa có sẵn từ cây.');
    await expect(body.getByRole('heading', { level: 2, name: 'Cách dùng' })).toBeVisible();
    // Đoạn `{{product:...}}` thành thẻ sản phẩm giữa bài, không để lại chữ thô.
    await expect(body).not.toContainText('{{product');
    const slots = body.getByTestId('article-product-slot');
    await expect(slots).toHaveCount(2);
    for (const slot of [slots.first(), slots.last()]) {
      await expect(slot).toContainText(pdp.product.name);
      await expect(slot.getByRole('link', { name: new RegExp(pdp.product.name.slice(0, 20)) }).first()).toHaveAttribute('href', `/san-pham/${pdp.slug}`);
    }
    await expect(body).toContainText('Xả lại bằng nước sạch.');

    // Món đầu gắn bài đứng ngay sau đoạn mở đầu; thẻ của biên tập nằm giữa hai đoạn văn của bài, không bị đẩy xuống cuối.
    const order = await body.locator(':scope > *').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.testid ?? el.tagName));
    expect(order).toEqual(['P', 'article-product-slot', 'H2', 'P', 'article-product-slot', 'P']);

    const faq = page.getByTestId('article-faq');
    await expect(faq.getByRole('heading', { level: 2, name: 'Câu hỏi thường gặp' })).toBeVisible();
    const items = faq.locator('details');
    await expect(items).toHaveCount(fx.detail.faq.length);
    const first = items.nth(0);
    const second = items.nth(1);
    await expect(first).not.toHaveAttribute('open', '');
    await first.locator('summary').click();
    await expect(first).toHaveAttribute('open', '');
    await expect(first.getByText(fx.detail.faq[0]!.a)).toBeVisible();
    // Mở câu khác thì câu đang mở đóng lại (cùng `name`).
    await second.locator('summary').click();
    await expect(second).toHaveAttribute('open', '');
    await expect(first).not.toHaveAttribute('open', '');
    await expect(second.getByText(fx.detail.faq[1]!.a)).toBeVisible();

    const link = page.getByTestId('article-sources').getByRole('link', { name: fx.detail.sources[0]!.label });
    await expect(link).toHaveAttribute('href', fx.detail.sources[0]!.url);
    await expect(link).toHaveAttribute('rel', /nofollow/);
    await expect(link).toHaveAttribute('target', '_blank');

    await expect(page.getByTestId('article-disclaimer')).toHaveText('Bài viết chỉ để tham khảo, không thay lời khuyên của bác sĩ.');
    const shop = page.getByTestId('article-products');
    await expect(shop.getByRole('heading', { level: 2, name: 'Mua chính hãng tại Tubu Tree' })).toBeVisible();
    // Khối cuối bài chỉ có món chưa chèn giữa bài: món có thẻ trong thân bài không lặp lại ở đây.
    await expect(shop).toContainText(fx.extraProduct.name);
    await expect(shop).not.toContainText(pdp.product.name);

    const related = page.getByTestId('article-related');
    await expect(related.getByTestId('article-card')).toHaveCount(2);
    await expect(related).toContainText(A2.title);
    await expect(related).toContainText(A3.title);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('bài đọc: dữ liệu có cấu trúc Article + FAQPage chỉ khai điều trang hiển thị', async ({ page, api }) => {
    allowShell(api);
    await page.goto(`/cam-nang/${A1.slug}`);
    const graphs = await page.locator('script[type="application/ld+json"]').evaluateAll((els) => els.map((el) => JSON.parse(el.textContent ?? 'null') as Record<string, unknown>));
    const flat = graphs.flatMap((g) => (Array.isArray(g['@graph']) ? (g['@graph'] as Record<string, unknown>[]) : [g]));
    const article = flat.find((n) => n['@type'] === 'Article');
    expect(article?.['headline']).toBe(A1.title);
    expect(article?.['author']).toMatchObject({ '@type': 'Person', name: fx.detail.expertName });
    const faqPage = flat.find((n) => n['@type'] === 'FAQPage') as { mainEntity: { name: string }[] } | undefined;
    expect(faqPage?.mainEntity.map((q) => q.name)).toEqual(fx.detail.faq.map((q) => q.q));
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/cam-nang/${A1.slug}$`));
  });

  test('chủ đề: chỉ bài của chủ đề, có lời giới thiệu; chạm pill chủ đề từ danh sách mở trang chủ đề', async ({ page, api }) => {
    allowShell(api);
    await page.goto('/cam-nang');
    await page.getByTestId('guide-topic-pill').first().click();
    // Lượt web-env chạy dev server: lần chạm đầu phải chờ biên dịch trang chủ đề, quá 5 giây mặc định.
    await expect(page).toHaveURL(new RegExp(`/cam-nang/chu-de/${fx.topic.slug}$`), { timeout: 20_000 });
    await expect(page.getByRole('heading', { level: 1, name: fx.topic.name })).toHaveCount(1);
    await expect(page.getByText(fx.topic.intro)).toBeVisible();
    const cards = page.getByTestId('article-card');
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toContainText(A1.title);
    await expect(cards.nth(1)).toContainText(A2.title);
    await expect(page.getByText(A3.title)).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('chủ đề lạ và bài lạ: 404, trang "không tìm thấy" có lối về Cẩm nang và noindex', async ({ page, api, request, baseURL }) => {
    test.setTimeout(60_000);
    allowShell(api);
    for (const url of ['/cam-nang/bai-khong-ton-tai', '/cam-nang/chu-de/khong-co']) {
      const res = await request.get(`${baseURL}${url}`);
      expect(res.status(), url).toBe(404);
      expect(await res.text(), url).toMatch(/<meta name="robots" content="noindex/);
    }
    await page.goto('/cam-nang/bai-khong-ton-tai');
    await expect(page.getByText(NO_CAM_NANG)).toBeVisible();
    // Nút chỉ chạy sau khi React gắn xong (`next dev` gắn chậm): bấm trước đó không làm gì, nên bấm lại tới khi sang được /cam-nang.
    await expect(async () => {
      await page.getByRole('button', { name: 'Về Cẩm nang' }).click({ timeout: 2000 });
      await expect(page).toHaveURL(/\/cam-nang$/, { timeout: 3000 });
    }).toPass({ timeout: 40_000 });
    await expect(page.getByTestId('article-card').first()).toBeVisible();
  });

  test('slug cũ của bài đã gộp: HTTP 301 thật một bước, giữ query; mở bằng trình duyệt ra đúng bài đích', async ({ page, api, request }) => {
    allowShell(api);
    for (const url of [`/cam-nang/${fx.mergedSlug}`, `/cam-nang/${fx.mergedSlug}/`]) {
      const res = await request.get(`${url}?utm_source=zalo`, { maxRedirects: 0 });
      expect(res.status(), url).toBe(301);
      const to = new URL(res.headers().location!, 'http://x');
      expect(`${to.pathname}${to.search}`).toBe(`/cam-nang/${A1.slug}?utm_source=zalo`);
    }
    // Middleware chưa có slug này: trang tự chuyển hướng tạm, vẫn là mã HTTP chứ không phải 200 kèm thẻ meta.
    const late = await request.get(`/cam-nang/${fx.lateMergedSlug}`, { maxRedirects: 0 });
    expect(late.status()).toBe(307);
    expect(late.headers().location).toContain(`/cam-nang/${A1.slug}`);

    await page.goto(`/cam-nang/${fx.mergedSlug}`);
    await expect(page).toHaveURL(new RegExp(`/cam-nang/${A1.slug}$`));
    await expect(page.getByRole('heading', { level: 1, name: A1.title })).toBeVisible();
  });

  test('bài ẩn khỏi Google: vẫn đọc được, có robots noindex, không khai canonical', async ({ request }) => {
    const hidden = await request.get(`/cam-nang/${fx.noindexSlug}`);
    expect(hidden.status()).toBe(200);
    const html = await hidden.text();
    expect(html).toContain(A1.title);
    expect(html).toMatch(/<meta name="robots" content="noindex, follow"/);
    expect(html).not.toContain('rel="canonical"');
    expect(await (await request.get(`/cam-nang/${A1.slug}`)).text()).toContain('rel="canonical"');
  });

  test('trang sản phẩm có bài gắn: khối "Cẩm nang liên quan" một dòng link, chạm mở bài', async ({ page, api }) => {
    allowShell(api);
    // Phần tồn kho của trang sản phẩm đọc lại ở trình duyệt; khối phụ khác (liên quan, mua kèm, đánh giá) để 404 như API chưa có dữ liệu.
    api.get(`/products/${pdp.slug}`, { variations: [{ id: 'v-mss-e2e-500', sku: 'NRC-500', name: 'Chai 500ml', retailPrice: 89000, salePrice: null, stock: 12 }] });
    await page.goto(`/san-pham/${pdp.slug}`);
    const block = page.getByTestId('related-articles');
    await expect(block).toBeVisible({ timeout: 30_000 });
    await expect(block.getByRole('heading', { level: 2, name: 'Cẩm nang liên quan' })).toBeVisible();
    const links = block.getByRole('link');
    await expect(links).toHaveCount(1);
    await expect(links.first()).toHaveText(A1.title);
    await expect(links.first()).toHaveAttribute('href', `/cam-nang/${A1.slug}`);
    expect((await links.first().boundingBox())!.height, 'vùng chạm dòng bài').toBeGreaterThanOrEqual(44);
    expect(await noHorizontalScroll(page)).toBe(true);
    await links.first().click();
    await expect(page).toHaveURL(new RegExp(`/cam-nang/${A1.slug}$`));
    await expect(page.getByRole('heading', { level: 1, name: A1.title })).toBeVisible();
  });
});
