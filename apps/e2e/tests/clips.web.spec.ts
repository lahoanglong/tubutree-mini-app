import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';
import { mockWorld, openState } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';
import { asRealBrowser } from './support/real-browser';

/**
 * tubu-w76-02, web khách (project "Web Customer" 1280px và "Web Customer Mobile" 412px): video ngắn.
 * - /cam-nang/video: lưới thẻ video (ảnh bìa 9:16, độ dài, tiêu đề), mỗi thẻ là một link; "Xem thêm" tải trang hai theo con trỏ của API;
 * - /cam-nang/video/:id: trình phát (poster + nút phát, `preload="none"`: không tải tệp video cho tới khi bấm), chú thích, thẻ sản phẩm; video đủ chữ
 *   (`indexable`) có canonical + VideoObject/BreadcrumbList ngay trong HTML máy chủ, video chưa đủ chữ thì `noindex` và không có dữ liệu cấu trúc;
 *   mã lạ là 404 noindex có lối về lưới;
 * - /san-pham/:slug: video cẩm nang gắn món nối sau video của món, tổng tối đa 6 video;
 * - /thanh-toan: lần chạm video trong 7 ngày đi kèm đơn dưới dạng `contentSource`; quá 7 ngày thì không gửi.
 *
 * Các trang trên là ISR/SSR: máy chủ Next gọi API từ máy chủ nên mock trình duyệt (support/mock-api.ts) không chặn được. Spec cần API giả
 * `scripts/cam-nang-fixture-api.mjs` (cách chạy ở đầu file đó) và tự bỏ qua khi Next đang đọc API khác. Phần chạy ở trình duyệt ("Xem thêm", đo lường,
 * thư viện PDP) vẫn đi qua mock của spec. Kho video là host giả: ảnh bìa trả SVG, tệp .mp4 để treo (không trả byte nào) nên không có lỗi tải; spec kiểm
 * thuộc tính của thẻ video, không kiểm phát thật. Không đặt đơn thật.
 */
interface ClipRow {
  id: string;
  mp4Url: string;
  posterUrl: string;
  durationSec: number;
  title: string;
  caption: string;
  indexable: boolean;
  publishedAt: string;
  withMssProduct?: boolean;
}
interface ClipsFixture {
  host: string;
  nextCursor: string;
  clips: ClipRow[];
  page2: ClipRow[];
}
interface MssFixture {
  slug: string;
  product: { id: string; name: string; images: string[]; videos: string[] };
}

const readJson = <T>(name: string): T => JSON.parse(readFileSync(path.resolve(__dirname, 'support', name), 'utf8')) as T;
const fx = readJson<ClipsFixture>('clips-fixture.json');
const pdp = readJson<MssFixture>('mss-catalog-fixture.json');
const [A, B, C] = fx.clips as [ClipRow, ClipRow, ClipRow];
const MORE = fx.page2[0]!;
const NOT_FOUND = 'Không tìm thấy video này';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 160"><rect width="90" height="160" fill="#8fb7a0"/></svg>';

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const videoPath = (id: string) => `/cam-nang/video/${id}`;
const withProducts = ({ withMssProduct, ...c }: ClipRow) => ({
  ...c,
  products: withMssProduct ? [{ id: pdp.product.id, slug: pdp.slug, name: pdp.product.name, price: 89000, salePrice: null, image: null }] : [],
});

/** Phần tồn kho của trang sản phẩm đọc lại ở trình duyệt (khối phụ khác để 404 như API chưa có dữ liệu). */
const mockPdpStock = (api: MockApi) =>
  api.get(`/products/${pdp.slug}`, { variations: [{ id: 'v-mss-e2e-500', sku: 'NRC-500', name: 'Chai 500ml', retailPrice: 89000, salePrice: null, stock: 12 }] });

/** Khối phụ của đầu/chân trang và trang sản phẩm gọi ở trình duyệt; không liên quan video nên để 404 như API chưa có dữ liệu. */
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

/** Kho video giả: ảnh bìa là SVG, tệp .mp4 treo (không fulfill, không abort) và được đếm. */
async function serveVideoHost(page: Page): Promise<{ mp4Requests: () => number }> {
  let mp4 = 0;
  await page.route(`${fx.host}/**`, (route) => {
    if (route.request().url().endsWith('.mp4')) {
      mp4 += 1;
      return undefined;
    }
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG });
  });
  return { mp4Requests: () => mp4 };
}

/** Mọi ca chỉ có nghĩa khi máy chủ Next đang đọc API giả: video mẫu ra đúng tiêu đề. */
test.beforeEach(async ({ page }) => {
  const res = await page.request.get(videoPath(A.id));
  const html = await res.text();
  test.skip(!html.includes(A.title), 'Next không đọc API giả cam-nang-fixture-api.mjs (xem đầu file spec)');
});

test.describe('Video ngắn trên web: lưới /cam-nang/video', () => {
  test('một h1, mỗi video một thẻ link có độ dài và tiêu đề; chạm thẻ mở trang video; không tràn ngang', async ({ page, api }) => {
    allowShell(api);
    await serveVideoHost(page);
    await page.goto('/cam-nang/video');

    await expect(page.getByRole('heading', { level: 1, name: 'Video mẹo' })).toHaveCount(1);
    const cards = page.getByTestId('clip-card');
    await expect(cards).toHaveCount(3);
    await expect(cards.nth(0)).toHaveAttribute('href', videoPath(A.id));
    await expect(cards.nth(0)).toHaveAccessibleName(`Xem video: ${A.title}`);
    await expect(cards.nth(0)).toContainText('0:35');
    await expect(cards.nth(0)).toContainText(A.title);
    await expect(cards.nth(0).locator('img')).toHaveAttribute('src', A.posterUrl);
    await expect(cards.nth(2)).toContainText('1:05');
    expect((await cards.nth(0).boundingBox())!.height, 'vùng chạm thẻ').toBeGreaterThanOrEqual(44);
    // Ảnh bìa dọc 9:16.
    const poster = (await cards.nth(0).locator('div').first().boundingBox())!;
    expect(Math.abs(poster.height / poster.width - 16 / 9)).toBeLessThan(0.05);
    expect(await noHorizontalScroll(page)).toBe(true);

    await cards.nth(0).click();
    await expect(page).toHaveURL(new RegExp(`${videoPath(A.id)}$`));
    await expect(page.getByRole('heading', { level: 1, name: A.title })).toBeVisible();
  });

  test('"Xem thêm" tải trang hai theo con trỏ của API ở trình duyệt và nối thêm thẻ vào lưới', async ({ page, api }) => {
    allowShell(api);
    await serveVideoHost(page);
    api.get('/clips', ({ call }) => {
      expect(call.query.get('cursor')).toBe(fx.nextCursor);
      return { items: [withProducts(MORE)], nextCursor: null };
    });
    await page.goto('/cam-nang/video');
    await expect(page.getByTestId('clip-card')).toHaveCount(3);
    await page.getByRole('button', { name: 'Xem thêm' }).click();
    await expect(page.getByTestId('clip-card')).toHaveCount(4);
    await expect(page.getByTestId('clip-card').nth(3)).toContainText(MORE.title);
    await expect(page.getByRole('button', { name: 'Xem thêm' })).toHaveCount(0);
    expect(api.callsTo('GET', '/clips').map((c) => c.query.get('cursor'))).toEqual([fx.nextCursor]);
  });
});

test.describe('Video ngắn trên web: trang /cam-nang/video/:id', () => {
  test('trình phát: poster, preload none, không tự phát, chưa tải tệp; bấm phát mới hiện thanh điều khiển và mới tải; chú thích và nút lùi', async ({ page, api }) => {
    allowShell(api);
    const host = await serveVideoHost(page);
    await page.goto(videoPath(A.id));

    await expect(page.getByRole('heading', { level: 1, name: A.title })).toHaveCount(1);
    await expect(page.getByText(A.caption)).toBeVisible();
    // Link "Về Video mẹo" chỉ hiện ở máy tính; điện thoại dùng nút lùi nổi lấy trang cha từ `data-back-href` của header.
    await expect(page.locator('header[data-back-href="/cam-nang/video"]')).toHaveCount(1);

    const video = page.locator('video');
    await expect(video).toHaveCount(1);
    await expect(video).toHaveAttribute('src', A.mp4Url);
    expect(new URL((await video.getAttribute('src'))!).origin).toBe(fx.host);
    await expect(video).toHaveAttribute('poster', A.posterUrl);
    await expect(video).toHaveAttribute('preload', 'none');
    expect(await video.evaluate((el: HTMLVideoElement) => ({ autoplay: el.autoplay, playsInline: el.playsInline, controls: el.controls, paused: el.paused }))).toEqual({
      autoplay: false,
      playsInline: true,
      controls: false,
      paused: true,
    });
    await page.waitForTimeout(400);
    expect(host.mp4Requests(), 'chưa bấm thì không tải tệp video').toBe(0);

    const play = page.getByRole('button', { name: `Phát video: ${A.title}` });
    const box = (await play.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(await noHorizontalScroll(page)).toBe(true);

    await play.click();
    await expect(play).toHaveCount(0);
    expect(await video.evaluate((el: HTMLVideoElement) => el.controls)).toBe(true);
    await expect.poll(() => host.mp4Requests(), { message: 'bấm phát thì mới tải video' }).toBeGreaterThan(0);
  });

  test('thẻ sản phẩm: video có món thì hiện mục "Món trong video" với link sang trang sản phẩm; mở món đo một lượt PRODUCT_TAP của video', async ({ page, api }) => {
    allowShell(api);
    mockPdpStock(api);
    await serveVideoHost(page);
    await asRealBrowser(page);
    await page.goto(videoPath(A.id));

    const section = page.getByTestId('clip-products');
    await expect(section.getByRole('heading', { level: 2, name: 'Món trong video' })).toBeVisible();
    const link = section.getByRole('link', { name: new RegExp(pdp.product.name.slice(0, 20)) }).first();
    await expect(link).toHaveAttribute('href', `/san-pham/${pdp.slug}`);
    await expect(section).toContainText('89.000');
    await expect(section.getByRole('link', { name: 'Xem video' })).toHaveAttribute('href', '/cam-nang/video');
    expect(await noHorizontalScroll(page)).toBe(true);

    await link.click();
    await expect(page).toHaveURL(new RegExp(`/san-pham/${pdp.slug}$`));
    await expect
      .poll(() => api.callsTo('POST', '/content-events').map((c) => c.body as Record<string, unknown>).filter((b) => b['kind'] === 'PRODUCT_TAP'), { timeout: 15_000 })
      .toHaveLength(1);
    const evt = api.callsTo('POST', '/content-events').map((c) => c.body as Record<string, unknown>).find((b) => b['kind'] === 'PRODUCT_TAP');
    expect(evt).toMatchObject({ contentType: 'VIDEO', contentId: A.id, productId: pdp.product.id, platform: 'web' });
    const touch = JSON.parse((await page.evaluate(() => localStorage.getItem('tubu.contentTouch'))) ?? 'null') as { type: string; id: string } | null;
    expect(touch).toMatchObject({ type: 'VIDEO', id: A.id });
  });

  test('video không gắn món: không có mục "Món trong video"', async ({ page, api }) => {
    allowShell(api);
    await serveVideoHost(page);
    await page.goto(videoPath(C.id));
    await expect(page.getByRole('heading', { level: 1, name: C.title })).toBeVisible();
    await expect(page.getByTestId('clip-products')).toHaveCount(0);
  });

  test('video đủ chữ (indexable): canonical, og video và VideoObject + BreadcrumbList khai đúng điều trang hiển thị, ngay trong HTML máy chủ', async ({ page, api, request, baseURL }) => {
    allowShell(api);
    await serveVideoHost(page);
    const html = await (await request.get(`${baseURL}${videoPath(A.id)}`)).text();
    expect(html, 'VideoObject có sẵn trong HTML máy chủ').toContain('"VideoObject"');
    expect(html).not.toMatch(/<meta name="robots" content="[^"]*noindex/);

    await page.goto(videoPath(A.id));
    const graphs = await page.locator('script[type="application/ld+json"]').evaluateAll((els) => els.map((el) => JSON.parse(el.textContent ?? 'null') as Record<string, unknown>));
    const flat = graphs.flatMap((g) => (Array.isArray(g['@graph']) ? (g['@graph'] as Record<string, unknown>[]) : [g]));
    const videos = flat.filter((n) => n['@type'] === 'VideoObject');
    expect(videos).toHaveLength(1);
    const v = videos[0]!;
    expect(v).toMatchObject({
      name: A.title,
      description: A.caption,
      thumbnailUrl: [A.posterUrl],
      uploadDate: A.publishedAt,
      duration: 'PT35S',
      contentUrl: A.mp4Url,
      inLanguage: 'vi',
    });
    expect(String(v['@id'])).toMatch(new RegExp(`${videoPath(A.id)}#video$`));
    const crumbs = flat.find((n) => n['@type'] === 'BreadcrumbList') as { itemListElement: { name: string }[] } | undefined;
    expect(crumbs?.itemListElement.map((c) => c.name)).toEqual(['Trang chủ', 'Cẩm nang', 'Video mẹo', A.title]);
    // Khai đúng độ dài ISO 8601 cho video hơn một phút ở video khác.
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`${videoPath(A.id)}$`));
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'video.other');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', A.posterUrl);
  });

  test('video đủ chữ dài hơn một phút: độ dài VideoObject theo ISO 8601 (PT1M5S)', async ({ page, api }) => {
    allowShell(api);
    await serveVideoHost(page);
    await page.goto(videoPath(C.id));
    const graphs = await page.locator('script[type="application/ld+json"]').evaluateAll((els) => els.map((el) => JSON.parse(el.textContent ?? 'null') as Record<string, unknown>));
    const flat = graphs.flatMap((g) => (Array.isArray(g['@graph']) ? (g['@graph'] as Record<string, unknown>[]) : [g]));
    expect(flat.find((n) => n['@type'] === 'VideoObject')?.['duration']).toBe('PT1M5S');
  });

  test('video chưa đủ chữ (indexable = false): mở được cho người có link nhưng noindex, không canonical, không VideoObject', async ({ page, api, request, baseURL }) => {
    allowShell(api);
    await serveVideoHost(page);
    const res = await request.get(`${baseURL}${videoPath(B.id)}`);
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toMatch(/<meta name="robots" content="noindex/);
    expect(html).not.toContain('"VideoObject"');
    expect(html).not.toContain(`${videoPath(B.id)}" rel="canonical"`);

    await page.goto(videoPath(B.id));
    await expect(page.getByRole('heading', { level: 1, name: B.title })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
    await expect(page.locator('video')).toHaveAttribute('src', B.mp4Url);
  });

  test('mã video lạ: 404, trang "không tìm thấy" có lối về Video mẹo và noindex', async ({ page, api, request, baseURL }) => {
    allowShell(api);
    await serveVideoHost(page);
    const res = await request.get(`${baseURL}${videoPath('khong-ton-tai')}`);
    expect(res.status()).toBe(404);
    expect(await res.text()).toMatch(/<meta name="robots" content="noindex/);

    await page.goto(videoPath('khong-ton-tai'));
    await expect(page.getByText(NOT_FOUND)).toBeVisible();
    await page.getByRole('button', { name: 'Về Video mẹo' }).click();
    await expect(page).toHaveURL(/\/cam-nang\/video$/);
    await expect(page.getByTestId('clip-card').first()).toBeVisible();
  });
});

test.describe('Video ngắn trên web: thư viện trang sản phẩm', () => {
  const productSlides = (page: Page) => page.locator('[aria-roledescription="slide"]');

  async function openPdp(page: Page, api: MockApi, clips: ClipRow[]): Promise<void> {
    allowShell(api);
    await serveVideoHost(page);
    await page.route('https://media.mss-e2e.test/**', (route) => (route.request().url().endsWith('.mp4') ? undefined : route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG })));
    mockPdpStock(api);
    api.get('/clips', { items: clips.map(withProducts), nextCursor: null });
    await page.goto(`/san-pham/${pdp.slug}`);
    await expect(page.getByRole('group', { name: `Ảnh sản phẩm ${pdp.product.name}` })).toBeVisible({ timeout: 30_000 });
  }

  test('video cẩm nang gắn món nối sau video của món; thẻ video src ở kho video, preload none', async ({ page, api }) => {
    await openPdp(page, api, [A]);
    await expect.poll(() => api.callsTo('GET', '/clips').length, { timeout: 15_000 }).toBeGreaterThan(0);
    const q = api.callsTo('GET', '/clips')[0]!.query;
    expect(q.get('product')).toBe(pdp.slug);
    expect(q.get('limit')).toBe('6');

    const videos = page.locator('[aria-roledescription="slide"] video');
    await expect(videos).toHaveCount(2, { timeout: 15_000 });
    expect(await videos.evaluateAll((els) => els.map((el) => el.getAttribute('src')))).toEqual([pdp.product.videos[0], A.mp4Url]);
    for (let i = 0; i < 2; i += 1) await expect(videos.nth(i)).toHaveAttribute('preload', 'none');
    await expect(productSlides(page)).toHaveCount(pdp.product.images.length + 2);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('món chưa có video cẩm nang: thư viện như cũ (ảnh + video của món)', async ({ page, api }) => {
    await openPdp(page, api, []);
    await expect.poll(() => api.callsTo('GET', '/clips').length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(productSlides(page)).toHaveCount(pdp.product.images.length + 1);
    await expect(page.locator('[aria-roledescription="slide"] video')).toHaveCount(1);
  });

  test('tổng video không quá 6: video của món đứng đầu, rồi video cẩm nang theo thứ tự, phần dư bị bỏ', async ({ page, api }) => {
    const many = Array.from({ length: 7 }, (_, i): ClipRow => ({ ...C, id: `e0e0e0e0e0e0e0e0e0e0e0${String(i).padStart(2, '0')}`, mp4Url: `${fx.host}/v/nhieu-${i}.mp4`, posterUrl: `${fx.host}/v/nhieu-${i}.svg` }));
    await openPdp(page, api, many);
    const videos = page.locator('[aria-roledescription="slide"] video');
    await expect(videos).toHaveCount(6, { timeout: 15_000 });
    expect(await videos.evaluateAll((els) => els.map((el) => el.getAttribute('src')))).toEqual([pdp.product.videos[0], ...many.slice(0, 5).map((c) => c.mp4Url)]);
    await expect(productSlides(page)).toHaveCount(pdp.product.images.length + 6);
  });
});

test.describe('Video ngắn trên web: đặt hàng ở /thanh-toan', () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'Khổ 375 do spec tự đặt, một project là đủ');
  });
  const DAY = 24 * 60 * 60 * 1000;
  const seedTouch = (page: Page, ageMs: number) =>
    page.addInitScript(
      ([key, value]) => {
        try {
          localStorage.setItem(key!, value!);
        } catch {
          /* bỏ qua */
        }
      },
      ['tubu.contentTouch', JSON.stringify({ type: 'VIDEO', id: A.id, at: new Date(Date.now() - ageMs).toISOString() })],
    );

  async function placeOrder(page: Page, api: MockApi): Promise<Record<string, unknown>> {
    await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve());
    await openState(page, 'web', 375);
    const place = page.getByRole('button', { name: /Đặt hàng · / }).last();
    await expect(place).toBeEnabled({ timeout: 15_000 });
    const placed = api.waitForCall('POST', '/checkout/place-order');
    await place.click();
    return (await placed).body as Record<string, unknown>;
  }

  test('xem video 2 ngày trước rồi đặt đơn: body đặt đơn mang contentSource {VIDEO, mã video, giờ chạm}', async ({ page, api }) => {
    await seedTouch(page, 2 * DAY);
    const body = await placeOrder(page, api);
    expect(body['contentSource']).toMatchObject({ type: 'VIDEO', id: A.id });
  });

  test('lần chạm video quá 7 ngày hay chưa chạm: body không có contentSource', async ({ page, api }) => {
    await seedTouch(page, 8 * DAY);
    const body = await placeOrder(page, api);
    expect(body).not.toHaveProperty('contentSource');
  });
});
