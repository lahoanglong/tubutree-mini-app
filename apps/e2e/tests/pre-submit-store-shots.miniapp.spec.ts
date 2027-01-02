import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import type { AuthUser } from '@tubutree/shared-types';
import { expect, type MockApi, mockSession, publicConfig, test } from './support/mock-api';
import { miniPath } from './support/pre-submit';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourOrder, tourUser } from './support/tour-world';
import { installVisualMode, settle } from './support/visual';

/**
 * Bộ ảnh màn hình cho hồ sơ gửi duyệt Mini App trên Zalo, chụp từ bản build `www` (playwright.mini-www.config.ts). Món, giá, ảnh lấy từ
 * API công khai của cửa hàng (chỉ đọc); tài khoản, địa chỉ, đơn hàng là dữ liệu giả của bản tham quan. Chỉ chạy khi đặt `STORE_SHOTS_OUT=<thư mục>`, nên không vào CI.
 *
 * Tài liệu Zalo không ghi kích thước ảnh: mặc định 360x640 CSS px nhân 3 = 1080x1920 (dọc 9:16, khổ ảnh điện thoại phổ biến nhất).
 * Ô tải lên trên console đòi khổ khác thì đặt `STORE_SHOTS_SIZE=<rộng>x<cao>x<tỉ lệ>` (vd `390x844x3` ra 1170x2532).
 *
 * Chỉ chụp màn mua sắm của khách. Không chụp Ưu đãi (mã trong ảnh có thể không còn trên cửa hàng), game, vòng quay, quản trị, cổng đối tác: chính sách duyệt của Zalo soi kỹ trò chơi và trả thưởng.
 */
const OUT = process.env.STORE_SHOTS_OUT;
test.skip(!OUT, 'đặt STORE_SHOTS_OUT=<thư mục> để chụp bộ ảnh gửi duyệt');

const [W, H, SCALE] = (process.env.STORE_SHOTS_SIZE ?? '360x640x3').split('x').map(Number) as [number, number, number];
test.use({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE, hasTouch: true, isMobile: true });

/**
 * `01-`…`07-`: ảnh giới thiệu, thứ tự là thứ tự trên console (ảnh đầu kể Mini App bán gì, các ảnh sau đi đúng đường mua một đơn).
 * `quyen-`: màn có nút xin quyền, dán kèm lý do ở mục Quyền Mini App (Zalo đòi "mô tả lý do & hình ảnh của quyền").
 */
const SHOTS: {
  file: string;
  tour: string;
  caption: string;
  /** Màn có ảnh món: chờ ảnh thật hiện đủ rồi mới chụp. */
  photos?: boolean;
  user?: Partial<AuthUser>;
  setup?: (api: MockApi) => void;
  open?: (page: Page) => Promise<void>;
}[] = [
  { file: '01-trang-chu', tour: '/', caption: 'Trang chủ: sản phẩm xanh cho gia đình', photos: true },
  { file: '02-danh-muc', tour: '/browse', caption: 'Danh mục và tìm kiếm', photos: true },
  { file: '03-chi-tiet-san-pham', tour: '/product/:slug', caption: 'Chi tiết sản phẩm', photos: true },
  { file: '04-gio-hang', tour: '/cart', caption: 'Giỏ hàng', photos: true },
  { file: '05-thanh-toan', tour: '/checkout', caption: 'Đặt hàng: giao tận nơi, trả khi nhận hàng', photos: true },
  { file: '06-don-hang', tour: '/order/:code', caption: 'Theo dõi đơn hàng' },
  { file: '07-doi-rac', tour: '/recycle', caption: 'Đổi vỏ chai, rác tái chế lấy quà' },
  {
    file: 'quyen-so-dien-thoai-ten',
    tour: '/addresses',
    caption: 'scope.userPhonenumber + scope.userInfo: nút Điền nhanh từ Zalo trong biểu mẫu địa chỉ',
    // Nút chỉ hiện khi tài khoản chưa có tên hoặc số: chụp đúng lúc khách mới thêm địa chỉ đầu tiên.
    user: { fullName: null, phone: null },
    setup: (api) => {
      api.get('/geo/provinces', [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }]);
      api.get('/geo/communes', [{ code: '84_VN79_26734', name: 'Phường Sài Gòn' }]);
    },
    open: async (page) => {
      await page.getByRole('button', { name: 'Thêm địa chỉ mới' }).click();
      await expect(page.getByText('Điền nhanh từ Zalo')).toBeVisible();
    },
  },
  {
    file: 'quyen-vi-tri',
    tour: '/recycle/points',
    caption: 'scope.userLocation: nút Dùng vị trí của tôi ở danh sách điểm nhận rác',
    // Mở thẳng /recycle/points thiếu nháp yêu cầu nên trang về Bước 1: đi đúng đường khách đi để tới danh sách điểm.
    open: async (page) => {
      const card = page.locator('[data-item]').filter({ hasText: 'Thùng carton cũ' });
      await card.getByRole('button', { name: 'Tăng số lượng' }).click();
      await page.getByRole('button', { name: 'Tiếp tục' }).click();
      await page.getByRole('radio', { name: /Mang tới điểm nhận/ }).click();
      await page.getByRole('button', { name: 'Chọn điểm nhận' }).click();
      await expect(page.getByRole('button', { name: 'Dùng vị trí của tôi' })).toBeVisible();
    },
  },
];

const LIVE_API = 'https://api.tubutree.com/api';
/** Món đầu mở ở trang chi tiết; cả hai nằm trong giỏ và đơn hàng. */
const LIVE_SLUGS = ['nuoc-rua-chen-fuwa3e-3-8l-ef3979', 'nuoc-ngam-rua-thuc-pham-fuwa3e-3-8l-7ececb'] as const;

interface LiveDetail {
  id: string;
  slug: string;
  name: string;
  thumbnail: string | null;
  basePrice: number;
  salePrice: number | null;
  variations: { id: string; name: string; retailPrice: number; salePrice: number | null; stock: number; weight: number }[];
}

/** Header kênh Mini App: API ẩn các nhóm hàng Mini App không bán, thiếu header thì ảnh có hàng mà người duyệt không tìm thấy. */
async function liveGet<T>(pathname: string): Promise<T> {
  const res = await fetch(`${LIVE_API}${pathname}`, { headers: { 'X-Client-Platform': 'miniapp' } });
  if (!res.ok) throw new Error(`GET ${pathname}: ${res.status}`);
  return (await res.json()) as T;
}

async function fetchLiveShop() {
  const [list, details, categories, config] = await Promise.all([
    liveGet<object>('/products?sort=best_seller_30d&limit=20'),
    Promise.all(LIVE_SLUGS.map((slug) => liveGet<LiveDetail>(`/products/${slug}`))),
    liveGet<object[]>('/categories'),
    liveGet<{ freeshipThreshold: number; shippingFlatFee: number; waste: ReturnType<typeof publicConfig>['waste'] }>('/config/public'),
  ]);
  return { list, details, categories, config };
}

let liveShop: ReturnType<typeof fetchLiveShop> | undefined;

/** Hàng, giá, ảnh và phí giao đang công khai trên cửa hàng: người duyệt đối chiếu ảnh với Mini App nên ảnh không được bịa món hay ngưỡng miễn phí giao. */
async function mockLiveShop(page: Page, api: MockApi): Promise<{ totalText: string }> {
  liveShop ??= fetchLiveShop();
  const { list, details, categories, config } = await liveShop;
  const { freeshipThreshold, shippingFlatFee, waste } = config;
  const lines = details.map((d, i) => {
    const v = d.variations[0]!;
    const unitPrice = v.salePrice ?? v.retailPrice;
    return { id: `line-${i + 1}`, variationId: v.id, productName: d.name, variationName: v.name, thumbnail: d.thumbnail, unitPrice, quantity: 1, total: unitPrice, stock: v.stock };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.total, 0);
  const shippingFee = subtotal >= freeshipThreshold ? 0 : shippingFlatFee;

  api.get('/config/public', { ...publicConfig({ aiAdvisorEnabled: true, freeshipThreshold, waste }), shippingFlatFee });
  api.get('/products', list);
  api.get('/products/:slug', details[0]!);
  api.get('/categories', categories);
  api.get('/me/coupons', []);
  api.get('/cart', {
    items: lines.map((l, i) => ({ ...l, slug: details[i]!.slug, weight: details[i]!.variations[0]!.weight })),
    couponCode: null, subtotal, discount: 0, freeship: shippingFee === 0, freeshipThreshold, itemCount: lines.length,
  });
  const total = subtotal + shippingFee;
  api.post('/checkout/quote', { subtotal, discount: 0, comboDiscount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee, total, pointsEarned: 0, pointsBalance: 1800 });
  api.get('/orders/:code',({ params }) => ({
    ...tourOrder(params.code!, 'SHIPPING'),
    subtotal,
    shippingFee,
    total,
    items: lines.map((l, i) => ({ ...l, productSlug: details[i]!.slug, backorderedQty: 0, reviewId: null, reviewable: false, available: true, currentPrice: l.unitPrice })),
  }));

  await page.route(
    (url) => url.hostname === 'content.pancake.vn' || /^\/api\/(img|public-image)(\/|$)/.test(url.pathname),
    async (route) => {
      const url = new URL(route.request().url());
      const target = url.hostname === 'content.pancake.vn' ? url.href : `${new URL(LIVE_API).origin}${url.pathname}${url.search}`;
      try {
        await route.fulfill({ response: await route.fetch({ url: target, timeout: 15_000 }) });
      } catch {
        // Ảnh ngoài khung hình còn đang tải khi test đóng trang; ảnh trong khung hình thiếu thì expectPhotos đã báo đỏ.
        await route.abort().catch(() => {});
      }
    },
  );
  return { totalText: `${total.toLocaleString('vi-VN')}đ` };
}

/** Mọi ảnh trong khung hình đã tải xong. */
async function expectPhotos(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const seen = [...document.querySelectorAll('img')].filter((img) => {
            const r = img.getBoundingClientRect();
            return r.width >= 40 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
          });
          return seen.length > 0 && seen.every((img) => img.complete && img.naturalWidth > 0);
        }),
      { timeout: 20_000, message: 'ảnh món chưa hiện đủ' },
    )
    .toBe(true);
}

for (const shot of SHOTS) {
  test(`ảnh gửi duyệt ${shot.file} (${shot.tour})`, async ({ page, api }) => {
    const entry = tourEntries().find((e) => e.key === shot.tour);
    expect(entry, `route-map thiếu ${shot.tour}`).toBeTruthy();
    const user = { ...tourUser(entry!.role), ...shot.user };
    mockSession(api, user);
    mockTourWorld(api, user);
    entry!.setup?.(api);
    const { totalText } = await mockLiveShop(page, api);
    shot.setup?.(api);
    api.allowUnmocked('GET /auth/me', 'GET /waste/requests', 'POST /cart/coupon', 'GET /game/album');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem('tubu_garden_hint_seen', '1');
      } catch {
        // không có localStorage: màn vẫn dựng
      }
    });
    await installVisualMode(page);
    await page.setViewportSize({ width: W, height: H });
    await page.goto(miniPath(entry!.miniapp));
    await expect
      .poll(() => api.callsTo('POST', '/auth/guest').length + api.callsTo('POST', '/auth/zalo-mini-app').length + api.callsTo('POST', '/auth/refresh').length, { timeout: 8000 })
      .toBeGreaterThan(0);
    await settle(page);
    await shot.open?.(page);
    if (shot.photos) await expectPhotos(page);
    if (shot.tour === '/checkout') await expect(page.getByRole('button', { name: /^Đặt hàng/ })).toContainText(totalText);
    await page.waitForTimeout(600);

    const errorText = await page.getByText(/Chưa tải được|Đã có lỗi|Không tìm thấy/).count();
    expect(errorText, `${shot.tour} hiện câu lỗi, ảnh không dùng được`).toBe(0);

    mkdirSync(OUT!, { recursive: true });
    await page.screenshot({ path: path.join(OUT!, `${shot.file}.png`) });
    writeFileSync(
      path.join(OUT!, `${shot.file}.json`),
      JSON.stringify({ file: `${shot.file}.png`, route: entry!.miniapp, caption: shot.caption, cssViewport: `${W}x${H}`, pixels: `${W * SCALE}x${H * SCALE}` }, null, 2),
    );
  });
}
