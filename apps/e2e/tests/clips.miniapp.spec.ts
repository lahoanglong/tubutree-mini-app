import type { Page } from '@playwright/test';
import { test, expect, reply, replyEmptyBody, type MockApi } from './support/mock-api';
import { mockDiscovery, NRC } from './support/discovery-mocks';
import { mockStoryHome } from './support/story-mocks';
import { CART_AFTER_ADD } from './support/buy-flow-mocks';
import { mockPilotProduct, PILOT_PRODUCT, PILOT_SLUG } from './support/pilot-mocks';
import { mockWorld, openState } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';

/**
 * tubu-w76-02, Mini App ở 375px: video ngắn.
 * - Trang chủ: đủ 3 video thì dải "Video mẹo" thế chỗ vòng Câu chuyện; chạm vòng mở /clips/:id bắt đầu từ video đó (bỏ bản trùng ở trang nối sau).
 * - /clips: dải dọc, thẻ <video> chỉ dựng cho ô gần ô đang xem, `src` là địa chỉ trên kho video; thẻ sản phẩm mở trang sản phẩm, "Thêm giỏ" thêm đúng một dòng.
 * - /clips/home rỗng (hay dưới 3 video): không có "Video mẹo", Trang chủ giữ vòng Câu chuyện.
 * - Trang sản phẩm: video cẩm nang vào thư viện sau video Pancake, tổng tối đa 6 video.
 * - Đặt hàng: lần chạm video trong 7 ngày đi kèm đơn dưới dạng `contentSource`; quá 7 ngày thì không gửi.
 * API mock toàn bộ. Kho video là host giả: ảnh bìa trả SVG, còn tệp .mp4 để treo (không trả byte nào) nên không có lỗi tải làm ô báo "không phát được"
 * và spec chỉ kiểm thuộc tính của thẻ video, không kiểm phát thật.
 */
test.use({ viewport: { width: 375, height: 812 } });

const VIDEO_HOST = 'https://video.e2e.test';
const SVG = (c: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 160"><rect width="90" height="160" fill="${c}"/></svg>`;

interface Clip {
  id: string;
  mp4Url: string;
  posterUrl: string;
  durationSec: number;
  title: string;
  caption: string;
  indexable: boolean;
  publishedAt: string;
  products: { id: string; slug: string; name: string; price: number; salePrice: number | null; image: string | null }[];
}

const NRC_PRODUCT = { id: NRC.id, slug: NRC.slug, name: NRC.name, price: NRC.basePrice, salePrice: NRC.salePrice, image: null };

const clip = (n: number, over: Partial<Clip> = {}): Clip => ({
  id: `c0ffee${String(n).padStart(2, '0')}`,
  mp4Url: `${VIDEO_HOST}/v/${n}.mp4`,
  posterUrl: `${VIDEO_HOST}/v/${n}.svg`,
  durationSec: 30 + n,
  title: `Mẹo số ${n}: khử mùi bếp`,
  caption: `Chú thích của video số ${n}.`,
  indexable: true,
  publishedAt: '2026-11-28T03:00:00.000Z',
  products: [],
  ...over,
});

/** Ba video đầu có sản phẩm để thử nút "Thêm giỏ"; video 1 gắn NRC. */
const C1 = clip(1, { products: [NRC_PRODUCT] });
const C2 = clip(2);
const C3 = clip(3);
const THREE = [C1, C2, C3];

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const slides = (page: Page) => page.getByTestId('clip-slide');
const slideIds = (page: Page) => slides(page).evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.clipId));
const rings = (page: Page) => page.getByTestId('story-reel-item');

/** Kho video giả: ảnh bìa là SVG, tệp .mp4 treo (không fulfill, không abort) để thẻ video không gặp lỗi tải. */
async function serveVideoHost(page: Page): Promise<{ mp4Requests: () => number }> {
  let mp4 = 0;
  await page.route(`${VIDEO_HOST}/**`, (route) => {
    if (route.request().url().endsWith('.mp4')) {
      mp4 += 1;
      return undefined;
    }
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG('#8fb7a0') });
  });
  return { mp4Requests: () => mp4 };
}

function mockClips(api: MockApi, opts: { home?: Clip[]; pages?: { items: Clip[]; nextCursor: string | null }[]; byId?: Clip[] } = {}): void {
  const { home = THREE, pages = [{ items: THREE, nextCursor: null }], byId = THREE } = opts;
  api.get('/clips/home', home);
  api.get('/clips', ({ call }) => {
    const cursor = call.query.get('cursor');
    const at = cursor ? Number(cursor.replace('c', '')) - 1 : 0;
    return pages[at] ?? { items: [], nextCursor: null };
  });
  api.get('/clips/:id', ({ params }) => byId.find((c) => c.id === params.id) ?? reply(404, { statusCode: 404, message: 'Không tìm thấy video' }));
  api.post('/content-events', replyEmptyBody(204));
}

async function openHomeReel(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('story-reel-strip')).toBeVisible({ timeout: 30_000 });
  await expect(rings(page).first()).toBeVisible();
}

test.describe('Video ngắn trên Mini App: Trang chủ', () => {
  test('đủ 3 video: dải "Video mẹo" thế chỗ vòng Câu chuyện, mỗi vòng một video, vùng chạm từ 44px, không tràn ngang', async ({ page, api }) => {
    mockDiscovery(api);
    mockClips(api);
    await serveVideoHost(page);
    await openHomeReel(page);

    await expect(page.getByRole('heading', { level: 2, name: 'Video mẹo' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Câu chuyện sản phẩm' })).toHaveCount(0);
    await expect(rings(page)).toHaveCount(3);
    await expect(rings(page).nth(0)).toHaveAccessibleName(`Xem video: ${C1.title}`);
    await expect(rings(page).nth(1)).toHaveAttribute('data-slug', C2.id);
    for (let i = 0; i < 3; i += 1) {
      const box = (await rings(page).nth(i).boundingBox())!;
      expect(box.width, `vòng ${i + 1} rộng`).toBeGreaterThanOrEqual(44);
      expect(box.height, `vòng ${i + 1} cao`).toBeGreaterThanOrEqual(44);
    }
    // Cùng khung với dải Story: vẫn một ô `stories`, cao 144px.
    expect(Math.abs((await page.getByTestId('story-reel-strip').boundingBox())!.height - 144)).toBeLessThanOrEqual(1);
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(api.callsTo('GET', '/clips/home')).toHaveLength(1);
  });

  test('chạm vòng thứ 2 mở /clips/<mã> bắt đầu từ video đó: ô đầu có <video> src ở kho video, các video sau nối tiếp không trùng', async ({ page, api }) => {
    mockDiscovery(api);
    mockClips(api);
    await serveVideoHost(page);
    await openHomeReel(page);

    await rings(page).nth(1).click();
    await expect(page).toHaveURL(new RegExp(`/clips/${C2.id}$`), { timeout: 15_000 });
    await expect(page.getByTestId('clips-screen')).toBeVisible({ timeout: 15_000 });
    // Video được chạm đứng đầu, các video còn lại theo thứ tự của máy chủ, không lặp lại video đầu.
    await expect.poll(() => slideIds(page), { timeout: 15_000 }).toEqual([C2.id, C1.id, C3.id]);
    expect(api.callsTo('GET', '/clips/:id').map((c) => c.path)).toContain(`/clips/${C2.id}`);

    const first = slides(page).first();
    const video = first.getByTestId('clip-video');
    await expect(video).toHaveAttribute('src', C2.mp4Url);
    expect(new URL((await video.getAttribute('src'))!).origin).toBe(VIDEO_HOST);
    await expect(video).toHaveAttribute('poster', C2.posterUrl);
    await expect(video).toHaveAttribute('preload', 'auto');
    expect(await video.evaluate((el: HTMLVideoElement) => ({ muted: el.muted, loop: el.loop, playsInline: el.playsInline, controls: el.controls }))).toEqual({
      muted: true,
      loop: true,
      playsInline: true,
      controls: false,
    });
    await expect(first).toContainText(C2.caption);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('xem một video xong quay lại Trang chủ: vòng đó đổi sang "đã xem", vòng khác vẫn chưa xem', async ({ page, api }) => {
    mockDiscovery(api);
    mockClips(api);
    await serveVideoHost(page);
    await openHomeReel(page);
    await expect(rings(page).nth(1)).toHaveAttribute('data-seen', 'false');

    await rings(page).nth(1).click();
    await expect(page).toHaveURL(new RegExp(`/clips/${C2.id}$`), { timeout: 15_000 });
    await expect(page.getByTestId('clips-screen')).toBeVisible({ timeout: 15_000 });
    await page.goBack();
    await expect(rings(page).nth(1)).toHaveAttribute('data-seen', 'true', { timeout: 30_000 });
    await expect(rings(page).nth(0)).toHaveAttribute('data-seen', 'false');
  });

  test('/clips/home rỗng: không có "Video mẹo", Trang chủ giữ vòng Câu chuyện như trước', async ({ page, api }) => {
    mockStoryHome(api);
    mockClips(api, { home: [] });
    await serveVideoHost(page);
    await openHomeReel(page);

    await expect.poll(() => api.callsTo('GET', '/clips/home').length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.getByRole('heading', { level: 2, name: 'Câu chuyện sản phẩm' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Video mẹo' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Xem video:/ })).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('mới có 2 video (dưới ngưỡng 3): vẫn là vòng Câu chuyện', async ({ page, api }) => {
    mockStoryHome(api);
    mockClips(api, { home: [C1, C2] });
    await serveVideoHost(page);
    await openHomeReel(page);

    await expect.poll(() => api.callsTo('GET', '/clips/home').length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.getByRole('heading', { level: 2, name: 'Câu chuyện sản phẩm' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Video mẹo' })).toHaveCount(0);
  });

  test('API cũ chưa có /clips/home (404): dải Câu chuyện hiện bình thường, không báo lỗi', async ({ page, api }) => {
    mockStoryHome(api);
    api.get('/clips/home', reply(404, { statusCode: 404, message: 'Cannot GET /api/clips/home' }));
    await serveVideoHost(page);
    await openHomeReel(page);
    await expect(page.getByRole('heading', { level: 2, name: 'Câu chuyện sản phẩm' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Video mẹo' })).toHaveCount(0);
  });
});

test.describe('Video ngắn trên Mini App: màn lướt /clips', () => {
  test('mở /clips: mỗi video một ô toàn màn, <video> chỉ dựng cho ô gần ô đang xem, ô xa chỉ có ảnh bìa; lướt sang ô kế thì nó thành ô đang xem', async ({ page, api }) => {
    const many = Array.from({ length: 8 }, (_, i) => clip(i + 1));
    mockDiscovery(api);
    mockClips(api, { home: [], pages: [{ items: many, nextCursor: null }], byId: many });
    await serveVideoHost(page);
    await page.goto('/clips');

    await expect(page.getByTestId('clips-screen')).toBeVisible({ timeout: 30_000 });
    await expect(slides(page)).toHaveCount(8);
    expect(await slideIds(page)).toEqual(many.map((c) => c.id));
    // Ô đang xem là ô 0: dựng video cho ô 0..2, các ô xa chỉ là ảnh bìa.
    await expect(page.getByTestId('clip-video')).toHaveCount(3);
    await expect(slides(page).nth(0).getByTestId('clip-video')).toHaveAttribute('preload', 'auto');
    await expect(slides(page).nth(1).getByTestId('clip-video')).toHaveAttribute('preload', 'auto');
    await expect(slides(page).nth(2).getByTestId('clip-video')).toHaveAttribute('preload', 'metadata');
    await expect(slides(page).nth(5).locator('img')).toHaveAttribute('src', many[5]!.posterUrl);
    await expect(slides(page).nth(5).getByTestId('clip-video')).toHaveCount(0);

    // Ô nào cũng cao đúng một màn (cuộn từng ô một).
    const [a, b] = [(await slides(page).nth(0).boundingBox())!, (await slides(page).nth(1).boundingBox())!];
    expect(Math.round(a.height)).toBe(812);
    expect(Math.round(b.y - a.y)).toBe(812);
    expect(await noHorizontalScroll(page)).toBe(true);

    await page.locator('.tubu-clips-feed').evaluate((el) => el.scrollTo({ top: el.clientHeight * 3 }));
    await expect(slides(page).nth(4).getByTestId('clip-video')).toHaveAttribute('preload', 'auto', { timeout: 15_000 });
    await expect(slides(page).nth(3).getByTestId('clip-video')).toHaveAttribute('preload', 'auto');
    await expect(slides(page).nth(0).getByTestId('clip-video')).toHaveCount(0);
    await expect(page.getByTestId('clip-video')).toHaveCount(5);
  });

  test('nút loa dùng chung cho cả dải: bật một lần thì video đang xem hết bị tắt tiếng', async ({ page, api }) => {
    mockDiscovery(api);
    mockClips(api);
    await serveVideoHost(page);
    await page.goto('/clips');
    await expect(page.getByTestId('clips-screen')).toBeVisible({ timeout: 30_000 });

    const mute = slides(page).first().getByTestId('clip-mute');
    await expect(mute).toHaveAccessibleName('Bật tiếng');
    expect((await mute.boundingBox())!.width).toBeGreaterThanOrEqual(44);
    await mute.click();
    await expect(mute).toHaveAccessibleName('Tắt tiếng');
    for (let i = 0; i < 3; i += 1) {
      expect(await slides(page).nth(i).getByTestId('clip-video').evaluate((el: HTMLVideoElement) => el.muted), `video ${i + 1} tắt tiếng`).toBe(false);
    }
    await mute.click();
    await expect(mute).toHaveAccessibleName('Bật tiếng');
    expect(await slides(page).first().getByTestId('clip-video').evaluate((el: HTMLVideoElement) => el.muted)).toBe(true);
  });

  test('gần cuối dải thì tải trang kế theo con trỏ của máy chủ và nối video mới, không lặp', async ({ page, api }) => {
    const next = [clip(4), clip(5), C3];
    mockDiscovery(api);
    mockClips(api, {
      pages: [
        { items: THREE, nextCursor: 'c2' },
        { items: next, nextCursor: null },
      ],
    });
    await serveVideoHost(page);
    await page.goto('/clips');
    await expect(page.getByTestId('clips-screen')).toBeVisible({ timeout: 30_000 });

    // Dải chỉ có 3 ô nên ô đầu đã "gần cuối": trang hai được hỏi, có con trỏ c2; C3 trùng ở trang sau bị bỏ.
    await expect.poll(() => slideIds(page), { timeout: 15_000 }).toEqual([C1.id, C2.id, C3.id, 'c0ffee04', 'c0ffee05']);
    const cursors = api.callsTo('GET', '/clips').map((c) => c.query.get('cursor'));
    expect(cursors).toEqual([null, 'c2']);
  });

  test('thẻ sản phẩm: một thẻ có ảnh/tên/giá và đúng MỘT nút "Thêm giỏ"; video không gắn sản phẩm thì không có thanh sản phẩm', async ({ page, api }) => {
    mockDiscovery(api);
    mockClips(api);
    await serveVideoHost(page);
    await page.goto('/clips');
    await expect(page.getByTestId('clips-screen')).toBeVisible({ timeout: 30_000 });

    const bar = slides(page).nth(0).getByTestId('clip-product-bar');
    await expect(bar).toBeVisible({ timeout: 15_000 });
    await expect(bar).toHaveAttribute('data-count', '1');
    await expect(bar.getByRole('button', { name: NRC.name })).toBeVisible();
    await expect(bar).toContainText('120.000');
    await expect(bar.getByRole('button', { name: 'Thêm giỏ' })).toHaveCount(1);
    expect((await bar.getByRole('button', { name: 'Thêm giỏ' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(slides(page).nth(1).getByTestId('clip-product-bar')).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('bấm tên sản phẩm mở trang sản phẩm và đo một lượt PRODUCT_TAP của đúng video', async ({ page, api }) => {
    mockDiscovery(api);
    mockClips(api);
    await serveVideoHost(page);
    await page.goto('/clips');
    await expect(page.getByTestId('clips-screen')).toBeVisible({ timeout: 30_000 });

    await slides(page).nth(0).getByTestId('clip-product-bar').getByRole('button', { name: NRC.name }).click();
    await expect(page).toHaveURL(new RegExp(`/product/${NRC.slug}$`), { timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20_000 });

    const taps = api.callsTo('POST', '/content-events').map((c) => c.body as Record<string, unknown>).filter((b) => b['kind'] === 'PRODUCT_TAP');
    expect(taps).toHaveLength(1);
    expect(taps[0]).toMatchObject({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: C1.id, productId: NRC.id, platform: 'miniapp' });
    expect(String(taps[0]!['sessionId'])).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  test('"Thêm giỏ" thêm đúng một dòng vào giỏ, báo đã thêm, đo ADD_TO_CART và nhớ video là nguồn chạm cuối', async ({ page, api }) => {
    mockDiscovery(api);
    mockClips(api);
    api.post('/cart/items', CART_AFTER_ADD);
    await serveVideoHost(page);
    await page.goto('/clips');
    await expect(page.getByTestId('clips-screen')).toBeVisible({ timeout: 30_000 });

    const add = slides(page).nth(0).getByTestId('clip-product-bar').getByRole('button', { name: 'Thêm giỏ' });
    const adding = api.waitForCall('POST', '/cart/items');
    await add.click();
    const call = await adding;
    expect(call.body).toMatchObject({ variationId: `var-${NRC.id}`, quantity: 1 });
    await expect(page.getByText(/Đã thêm vào giỏ/).first()).toBeVisible({ timeout: 15_000 });
    expect(api.callsTo('POST', '/cart/items')).toHaveLength(1);
    // Vẫn ở màn lướt: thêm giỏ không điều hướng.
    await expect(page).toHaveURL(/\/clips$/);

    await expect
      .poll(() => api.callsTo('POST', '/content-events').map((c) => c.body as Record<string, unknown>).filter((b) => b['kind'] === 'ADD_TO_CART'), { timeout: 15_000 })
      .toHaveLength(1);
    const evt = api.callsTo('POST', '/content-events').map((c) => c.body as Record<string, unknown>).find((b) => b['kind'] === 'ADD_TO_CART');
    expect(evt).toMatchObject({ contentType: 'VIDEO', contentId: C1.id, productId: NRC.id, platform: 'miniapp' });
    const touch = JSON.parse((await page.evaluate(() => localStorage.getItem('tubu.contentTouch'))) ?? 'null') as { type: string; id: string; at: string } | null;
    expect(touch).toMatchObject({ type: 'VIDEO', id: C1.id });
    expect(Date.now() - Date.parse(touch!.at)).toBeLessThan(60_000);
  });

  test('chú thích dài chỉ hiện 2 dòng, bấm "Xem thêm" mở rộng và "Thu gọn" đóng lại', async ({ page, api }) => {
    const long = clip(1, { caption: 'Mẹo dùng nước rửa chén sinh học cho bếp luôn thơm: pha loãng, ngâm bát đĩa vài phút, rửa lại bằng nước sạch rồi để ráo tự nhiên.' });
    mockDiscovery(api);
    mockClips(api, { pages: [{ items: [long, C2, C3], nextCursor: null }], byId: [long, C2, C3] });
    await serveVideoHost(page);
    await page.goto('/clips');
    await expect(page.getByTestId('clips-screen')).toBeVisible({ timeout: 30_000 });

    const caption = slides(page).nth(0).getByTestId('clip-caption');
    await expect(caption).toHaveAttribute('aria-expanded', 'false');
    await expect(caption).toContainText('Xem thêm');
    await caption.click();
    await expect(caption).toHaveAttribute('aria-expanded', 'true');
    await expect(caption).toContainText('Thu gọn');
    await caption.click();
    await expect(caption).toHaveAttribute('aria-expanded', 'false');
  });

  test('chưa có video nào: màn sáng "Chưa có video nào" có lối sang sản phẩm, không có dải đen trống', async ({ page, api }) => {
    mockDiscovery(api);
    mockClips(api, { home: [], pages: [{ items: [], nextCursor: null }], byId: [] });
    await serveVideoHost(page);
    await page.goto('/clips');

    await expect(page.getByText('Chưa có video nào')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('clips-screen')).toHaveCount(0);
    await page.getByRole('button', { name: 'Xem sản phẩm' }).click();
    await expect(page).toHaveURL(/\/browse$/, { timeout: 15_000 });
  });

  test('mã video lạ (/clips/:id 404): vẫn lướt được danh sách chung thay vì màn trống', async ({ page, api }) => {
    mockDiscovery(api);
    mockClips(api);
    await serveVideoHost(page);
    await page.goto('/clips/khong-ton-tai');
    await expect(page.getByTestId('clips-screen')).toBeVisible({ timeout: 30_000 });
    expect(await slideIds(page)).toEqual([C1.id, C2.id, C3.id]);
  });

  test('video lỗi ở dòng dữ liệu (địa chỉ không phải http/https) bị bỏ, không vẽ ô phát không chạy', async ({ page, api }) => {
    const bad = clip(9, { mp4Url: 'javascript:alert(1)' });
    mockDiscovery(api);
    mockClips(api, { pages: [{ items: [C1, bad, C2], nextCursor: null }], byId: THREE });
    await serveVideoHost(page);
    await page.goto('/clips');
    await expect(page.getByTestId('clips-screen')).toBeVisible({ timeout: 30_000 });
    expect(await slideIds(page)).toEqual([C1.id, C2.id]);
  });
});

test.describe('Video ngắn trên Mini App: trang sản phẩm', () => {
  const IMG = (n: string) => `https://img.test/${n}.svg`;
  const PANCAKE_VIDEO = 'https://cdn.test/pancake.mp4';

  async function setup(page: Page, api: MockApi, product: Record<string, unknown>, clips: Clip[]): Promise<void> {
    mockPilotProduct(api);
    api.get('/products/:slug', { ...PILOT_PRODUCT, ...product });
    mockClips(api, { home: [], pages: [{ items: clips, nextCursor: null }], byId: clips });
    await page.route('https://img.test/**', (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG('#9bbf8a') }));
    await page.route('https://cdn.test/**', () => undefined);
    await serveVideoHost(page);
  }

  const open = async (page: Page) => {
    await page.goto(`/product/${PILOT_SLUG}`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  };
  const track = (page: Page) => page.getByRole('region', { name: 'Ảnh sản phẩm' });

  test('sản phẩm có video cẩm nang: thư viện thêm một ô video sau ảnh, <video> src ở kho video, chưa tải gì cho tới khi bấm phát', async ({ page, api }) => {
    await setup(page, api, { images: [IMG('a'), IMG('b')], videos: [] }, [C1]);
    await open(page);

    await expect.poll(() => api.callsTo('GET', '/clips').length, { timeout: 15_000 }).toBeGreaterThan(0);
    const q = api.callsTo('GET', '/clips')[0]!.query;
    expect(q.get('product')).toBe(PILOT_SLUG);
    expect(q.get('limit')).toBe('6');

    await expect(track(page).locator(':scope > *')).toHaveCount(3, { timeout: 15_000 });
    const video = page.getByTestId('pdp-video').locator('video');
    await expect(video).toHaveCount(1);
    await expect(video).toHaveAttribute('src', C1.mp4Url);
    await expect(video).toHaveAttribute('preload', 'none');
    expect(await video.evaluate((el: HTMLVideoElement) => ({ autoplay: el.autoplay, paused: el.paused }))).toEqual({ autoplay: false, paused: true });
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('không có video cẩm nang nào cho sản phẩm: thư viện như cũ, không ô video', async ({ page, api }) => {
    await setup(page, api, { images: [IMG('a'), IMG('b')], videos: [] }, []);
    await open(page);
    await expect.poll(() => api.callsTo('GET', '/clips').length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(track(page).locator(':scope > *')).toHaveCount(2);
    await expect(page.getByTestId('pdp-video')).toHaveCount(0);
  });

  test('API video lỗi (404): thư viện như cũ, trang vẫn mở', async ({ page, api }) => {
    await setup(page, api, { images: [IMG('a')], videos: [] }, []);
    api.get('/clips', reply(404, { statusCode: 404, message: 'Cannot GET /api/clips' }));
    await open(page);
    await expect.poll(() => api.callsTo('GET', '/clips').length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(track(page).locator(':scope > *')).toHaveCount(1);
    await expect(page.getByTestId('pdp-video')).toHaveCount(0);
  });

  test('video Pancake đứng trước, video cẩm nang theo sau, tổng tối đa 6 video; clip trùng địa chỉ với video Pancake bị bỏ', async ({ page, api }) => {
    const clips = Array.from({ length: 7 }, (_, i) => clip(i + 1));
    const dup = clip(8, { mp4Url: PANCAKE_VIDEO });
    await setup(page, api, { images: [IMG('a')], videos: [PANCAKE_VIDEO] }, [dup, ...clips]);
    await open(page);

    const videos = page.getByTestId('pdp-video').locator('video');
    await expect(videos).toHaveCount(6, { timeout: 15_000 });
    const srcs = await videos.evaluateAll((els) => els.map((el) => el.getAttribute('src')));
    expect(srcs).toEqual([PANCAKE_VIDEO, ...clips.slice(0, 5).map((c) => c.mp4Url)]);
    // 1 ảnh + 6 video.
    await expect(track(page).locator(':scope > *')).toHaveCount(7);
  });
});

test.describe('Video ngắn trên Mini App: đặt hàng', () => {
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
      ['tubu.contentTouch', JSON.stringify({ type: 'VIDEO', id: C1.id, at: new Date(Date.now() - ageMs).toISOString() })],
    );

  async function placeOrder(page: Page, api: MockApi): Promise<Record<string, unknown>> {
    await mockWorld(api, page, 'miniapp', FLOW_PLAIN, Promise.resolve());
    await openState(page, 'miniapp', 375);
    const place = page.getByRole('button', { name: /Đặt hàng · / });
    await expect(place).toBeEnabled({ timeout: 15_000 });
    const placed = api.waitForCall('POST', '/checkout/place-order');
    await place.click();
    return (await placed).body as Record<string, unknown>;
  }

  test('xem video 2 ngày trước rồi đặt đơn: body đặt đơn mang contentSource {VIDEO, mã video, giờ chạm}', async ({ page, api }) => {
    await seedTouch(page, 2 * DAY);
    const body = await placeOrder(page, api);
    expect(body['contentSource']).toMatchObject({ type: 'VIDEO', id: C1.id });
    expect(Math.abs(Date.now() - 2 * DAY - Date.parse((body['contentSource'] as { at: string }).at))).toBeLessThan(5 * 60_000);
  });

  test('lần chạm video quá 7 ngày: đơn vẫn đặt được, body không có contentSource', async ({ page, api }) => {
    await seedTouch(page, 8 * DAY);
    const body = await placeOrder(page, api);
    expect(body).not.toHaveProperty('contentSource');
  });

  test('chưa chạm video nào: body không có contentSource', async ({ page, api }) => {
    const body = await placeOrder(page, api);
    expect(body).not.toHaveProperty('contentSource');
  });
});
