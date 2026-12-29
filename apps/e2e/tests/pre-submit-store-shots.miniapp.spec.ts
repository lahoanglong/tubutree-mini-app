import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import type { AuthUser } from '@tubutree/shared-types';
import { expect, type MockApi, mockSession, test } from './support/mock-api';
import { miniPath } from './support/pre-submit';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';
import { installVisualMode, settle } from './support/visual';

/**
 * Bộ ảnh màn hình cho hồ sơ gửi duyệt Mini App trên Zalo, chụp từ bản build `www` (playwright.mini-www.config.ts) với cùng dữ liệu giả của
 * bản tham quan. Chỉ chạy khi đặt `STORE_SHOTS_OUT=<thư mục>`, nên không vào CI.
 *
 * Tài liệu Zalo không ghi kích thước ảnh: mặc định 360x640 CSS px nhân 3 = 1080x1920 (dọc 9:16, khổ ảnh điện thoại phổ biến nhất).
 * Ô tải lên trên console đòi khổ khác thì đặt `STORE_SHOTS_SIZE=<rộng>x<cao>x<tỉ lệ>` (vd `390x844x3` ra 1170x2532).
 *
 * Chỉ chụp màn mua sắm của khách. Không chụp game, vòng quay, quản trị, cổng đối tác: chính sách duyệt của Zalo soi kỹ trò chơi và trả thưởng.
 */
const OUT = process.env.STORE_SHOTS_OUT;
test.skip(!OUT, 'đặt STORE_SHOTS_OUT=<thư mục> để chụp bộ ảnh gửi duyệt');

const [W, H, SCALE] = (process.env.STORE_SHOTS_SIZE ?? '360x640x3').split('x').map(Number) as [number, number, number];
test.use({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE, hasTouch: true, isMobile: true });

/**
 * `01-`…`08-`: ảnh giới thiệu, thứ tự là thứ tự trên console (ảnh đầu kể Mini App bán gì, các ảnh sau đi đúng đường mua một đơn).
 * `quyen-`: màn có nút xin quyền, dán kèm lý do ở mục Quyền Mini App (Zalo đòi "mô tả lý do & hình ảnh của quyền").
 */
const SHOTS: {
  file: string;
  tour: string;
  caption: string;
  user?: Partial<AuthUser>;
  setup?: (api: MockApi) => void;
  open?: (page: Page) => Promise<void>;
}[] = [
  { file: '01-trang-chu', tour: '/', caption: 'Trang chủ: sản phẩm xanh cho gia đình' },
  { file: '02-danh-muc', tour: '/browse', caption: 'Danh mục và tìm kiếm' },
  { file: '03-chi-tiet-san-pham', tour: '/product/:slug', caption: 'Chi tiết sản phẩm' },
  { file: '04-gio-hang', tour: '/cart', caption: 'Giỏ hàng' },
  { file: '05-thanh-toan', tour: '/checkout', caption: 'Đặt hàng: giao tận nơi, trả khi nhận hàng' },
  { file: '06-don-hang', tour: '/order/:code', caption: 'Theo dõi đơn hàng' },
  { file: '07-uu-dai', tour: '/offers', caption: 'Ưu đãi và mã giảm giá' },
  { file: '08-doi-rac', tour: '/recycle', caption: 'Đổi vỏ chai, rác tái chế lấy quà' },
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

for (const shot of SHOTS) {
  test(`ảnh gửi duyệt ${shot.file} (${shot.tour})`, async ({ page, api }) => {
    const entry = tourEntries().find((e) => e.key === shot.tour);
    expect(entry, `route-map thiếu ${shot.tour}`).toBeTruthy();
    const user = { ...tourUser(entry!.role), ...shot.user };
    mockSession(api, user);
    mockTourWorld(api, user);
    entry!.setup?.(api);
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
