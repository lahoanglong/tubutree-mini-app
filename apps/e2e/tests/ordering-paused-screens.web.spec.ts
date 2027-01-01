import type { Page, TestInfo } from '@playwright/test';
import { test, expect, publicConfig, type MockApi } from './support/mock-api';
import { asRealBrowser } from './support/real-browser';

/**
 * Web khi `orderingPaused` bật: ảnh 390px và kiểm các lời hứa mua, giao đã ẩn ở những màn đọc cấu hình phía trình duyệt.
 * `/channels` và trang hoa theo dịp đọc khoá ở máy chủ Next nên mock trình duyệt không bật được: hai trang đó kiểm ở vitest của web.
 */

const NOTICE = 'Tubu Tree đang nhận tư vấn, chưa nhận đặt hàng trên web.';
const HOUR = 3_600_000;

const pausedConfig = () => ({
  ...publicConfig(),
  freeshipThreshold: 199_000,
  webGuestCartEnabled: true,
  webGuestCheckoutEnabled: true,
  guestCartReminderEnabled: true,
  orderingPaused: true,
});

function mockConfig(api: MockApi): void {
  api.get('/config/public', pausedConfig());
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.allowUnmocked('GET /products', 'GET /products/for-you', 'GET /affiliate/me', 'POST /affiliate/touch', 'POST /events', 'GET /clips', 'GET /coupons/available', 'GET /me/wishlist/ids');
}

async function shoot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await testInfo.attach(name, { body: await page.screenshot({ type: 'jpeg', quality: 70, fullPage: true }), contentType: 'image/jpeg' });
}

test.describe('Web khi tạm ngưng đặt hàng', () => {
  test.beforeEach(async ({ page }) => {
    await asRealBrowser(page);
    await page.setViewportSize({ width: 390, height: 844 });
  });

  test('Trang chủ, khách còn giỏ cũ: không nhắc giỏ, không nút giỏ', async ({ page, api }, testInfo) => {
    mockConfig(api);
    const line = { variationId: 'v-old', slug: 'mon-cu', quantity: 1, addedAt: Date.now() - 2 * HOUR };
    await page.addInitScript((v) => localStorage.setItem('tubu.guestCart.v1', v), JSON.stringify([line]));
    await page.goto('/');
    const header = page.getByTestId('home-header');
    await expect(header).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => api.callsTo('GET', '/config/public').length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(header.locator('a[href="/gio-hang"]')).toHaveCount(0);
    // Dòng nhắc giỏ chờ báo giá khoảng 600ms rồi mới hiện: đợi quá nhịp đó thì "không có" mới có nghĩa.
    await page.waitForTimeout(1_500);
    await expect(page.getByTestId('guest-cart-reminder')).toHaveCount(0);
    await expect(page.getByTestId('home-recycle-row')).toBeVisible();
    await expect(page.getByTestId('home-recycle-row')).not.toContainText(/miễn ship/i);
    await expect(page.getByRole('region', { name: 'Quà khách mới' }).getByText(/miễn phí giao|định kỳ/i)).toHaveCount(0);
    await shoot(page, testInfo, 'web-trang-chu-390');
  });

  test('Kiểm tra giao hàng: nói giao tới hay chưa, không hứa ngày giờ', async ({ page, api }, testInfo) => {
    mockConfig(api);
    api.get('/geo/communes', [{ code: '84_VN129_T1', name: 'Phường Bến Thành' }]);
    api.get('/waste/warehouses', []);
    await page.goto('/kiem-tra-giao-hang');
    const checker = page.getByTestId('zone-checker');
    await expect(checker.getByLabel('Phường/xã nhận hàng')).toBeEnabled({ timeout: 20_000 });
    await checker.getByLabel('Phường/xã nhận hàng').fill('Bến Thành');
    await checker.getByRole('button', { name: 'Phường Bến Thành' }).click();
    const result = page.getByTestId('zone-checker-result');
    await expect(result).toContainText('Thực phẩm');
    await expect(result).toContainText('Hoa tươi');
    await expect(result).not.toContainText(/giao ngày|hoả tốc|Đặt trước|đơn đặt|khi đặt/i);
    await shoot(page, testInfo, 'web-kiem-tra-giao-hang-390');
  });

  test('Bộ quà tặng: chỉ mời nhận tư vấn', async ({ page, api }, testInfo) => {
    mockConfig(api);
    const item = (id: string, name: string, price: number) => ({
      productId: id,
      variationId: `v-${id}`,
      maxQty: 1,
      addonPrice: null,
      inStock: true,
      product: { id, slug: `sp-${id}`, brand: 'Tubu', name, thumbnail: null, basePrice: price, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}` },
    });
    api.get('/bundles/gift-landing', {
      combos: [{ id: 'c1', kind: 'BUNDLE_PCT', title: 'Combo khởi đầu bếp xanh', pct: 10, endAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), anchorProductId: null, items: [item('a', 'Nước rửa chén bồ hòn 500ml', 120_000), item('b', 'Miếng rửa xơ mướp', 85_000)] }],
      freeshipThreshold: 199_000,
      giftTrialMinOrder: 299_000,
    });
    // HTML mang dữ liệu máy chủ; đẩy giờ trình duyệt lên để bản đó đã cũ và trang tải lại qua mock.
    await page.clock.install({ time: Date.now() + 5 * 60_000 });
    await page.goto('/bo-qua-tang');
    const main = page.locator('main');
    await expect(main.getByText('Combo khởi đầu bếp xanh')).toBeVisible({ timeout: 20_000 });
    await expect(main.getByRole('button', { name: 'Nhận tư vấn' }).first()).toBeVisible();
    await expect(main).not.toContainText(/thêm vào giỏ|miễn phí giao/i);
    await shoot(page, testInfo, 'web-bo-qua-tang-390');
  });

  test('Kho quà đủ điểm: mã giảm giá không đổi được, quà hiện vật vẫn đổi được', async ({ page, api }, testInfo) => {
    const user = { id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER', pointsBalance: 60_000, pointsConvertedBalance: 0, walletBalance: 0 };
    const voucher = { id: 'reward-freeship', kind: 'VOUCHER', name: 'Miễn phí vận chuyển', description: 'Đơn từ 99.000đ', label: null, pointsCost: 20_000, imageUrl: null, stockRemaining: null, soldOut: false, canRedeem: true, claimInstructions: null, voucher: { type: 'FREESHIP', value: 0, minOrder: 99000, maxDiscount: null, validDays: 30 }, sortOrder: 1 };
    const gift = { ...voucher, id: 'gift-seed', kind: 'SEED_PACK', name: 'Gói hạt giống Tubu', description: 'Hạt rau mầm', pointsCost: 25_000, stockRemaining: 3, claimInstructions: 'Nhận tại kho Tubu TP.HCM', voucher: null, sortOrder: 2 };
    mockConfig(api);
    await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
    api.post('/auth/refresh', { accessToken: 'e2e-token', user });
    api.get('/me', user);
    api.get('/me/loyalty', { pointsBalance: 60_000, pointsConvertedBalance: 0, lockedPoints: 0, redeemablePoints: 60_000, tier: null, nextTier: null, tiers: [] });
    api.get('/me/loyalty/rewards', {
      pointsBalance: 60_000,
      pointsConvertedBalance: 0,
      lockedPoints: 0,
      redeemablePoints: 60_000,
      giftClaimDays: 60,
      claimPoint: { name: 'Kho Tubu TP.HCM', addressLine: '99 Nguyễn Văn Linh', communeName: 'Phường Tân Phong', provinceName: 'TP.HCM', openingHours: {} },
      rewards: [voucher, gift],
    });
    await page.goto('/kho-qua');

    const card = (name: string) => page.locator('[data-reward]').filter({ hasText: name });
    await expect(card(voucher.name)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(NOTICE)).toBeVisible();
    await expect(card(voucher.name).getByRole('button', { name: 'Đổi' })).toHaveCount(0);
    await shoot(page, testInfo, 'web-kho-qua-ma-390');

    await page.getByRole('tab', { name: 'Cây và hạt' }).click();
    await expect(card(gift.name).getByRole('button', { name: 'Đổi' })).toBeVisible();
    await shoot(page, testInfo, 'web-kho-qua-hien-vat-390');
  });
});
