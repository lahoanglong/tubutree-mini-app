import { mkdirSync } from 'node:fs';
import type { Page, TestInfo } from '@playwright/test';
import type { RewardCatalogDTO, RewardItemDTO } from '@tubutree/shared-types';
import { test, expect, makeUser, mockSession, publicConfig, type MockApi } from './support/mock-api';
import { mockPilotCart, PILOT_CART, PILOT_PRODUCT_NAME, PILOT_SLUG } from './support/pilot-mocks';
import { mockDiscovery } from './support/discovery-mocks';
import { HOME_PUBLIC, MERGED_FOR_YOU,mockMergedHome } from './support/home-merged';

/**
 * Mini App khi `orderingPaused` bật: ảnh 390px của Trang chủ, trang món, Kho quà, giỏ và kiểm các lời hứa mua, giao đã ẩn.
 * Có PAUSED_SHOTS_DIR thì chép ảnh ra thư mục đó.
 */

const NOTICE_MINI = 'Tubu Tree đang nhận tư vấn, chưa nhận đặt hàng.';
const CART_CLOSED_MINI = 'Tubu Tree chưa nhận đặt hàng. Bạn xem sản phẩm nhé.';

function mockPaused(api: MockApi): void {
  mockPilotCart(api);
  api.get('/config/public', {
    ...publicConfig(),
    orderingPaused: true,
    loyalty: { earnPct: 2, vndPerPoint: 50, vndPerPointRedeem: 1, maxRedeemPct: 0.2 },
  });
}

/** Trang Mini cuộn trong khung riêng nên `fullPage` chỉ thấy một màn: nới khổ cao bằng phần còn khuất rồi mới chụp. */
async function shoot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const hidden = await page.evaluate(() =>
    Math.max(0, ...[...document.querySelectorAll('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => e.scrollHeight - e.clientHeight)),
  );
  await page.setViewportSize({ width: 390, height: 844 + hidden });
  await page.evaluate(() => document.fonts.ready);
  const body = await page.screenshot({ type: 'jpeg', quality: 70, fullPage: true, animations: 'disabled', path: shotPath(name) });
  await testInfo.attach(name, { body, contentType: 'image/jpeg' });
  await page.setViewportSize({ width: 390, height: 844 });
}

function shotPath(name: string): string | undefined {
  const dir = process.env.PAUSED_SHOTS_DIR;
  if (!dir) return undefined;
  mkdirSync(dir, { recursive: true });
  return `${dir}/${name}.jpg`;
}

const voucher: RewardItemDTO = {
  id: 'reward-freeship',
  kind: 'VOUCHER',
  name: 'Miễn phí vận chuyển',
  description: 'Đơn từ 99.000đ',
  label: null,
  pointsCost: 20_000,
  imageUrl: null,
  stockRemaining: null,
  soldOut: false,
  canRedeem: true,
  claimInstructions: null,
  voucher: { type: 'FREESHIP', value: 0, minOrder: 99000, maxDiscount: null, validDays: 30 },
  sortOrder: 1,
};
const gift: RewardItemDTO = {
  ...voucher,
  id: 'gift-seed',
  kind: 'SEED_PACK',
  name: 'Gói hạt giống Tubu',
  description: 'Hạt rau mầm',
  pointsCost: 25_000,
  stockRemaining: 3,
  claimInstructions: 'Nhận tại kho Tubu TP.HCM',
  voucher: null,
  sortOrder: 2,
};

test.describe('Mini App khi tạm ngưng đặt hàng', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
  });

  test('Trang chủ (giỏ đang có món): không nút giỏ, không lời hứa giao', async ({ page, api }, testInfo) => {
    mockDiscovery(api, { returning: true });
    mockMergedHome(api);
    api.get('/cart', PILOT_CART);
    api.get('/config/public', { ...publicConfig(), orderingPaused: true });
    // `/home` mang `publicConfig` dựng bằng cùng hàm với `/config/public`: thiếu cờ ở đây thì nó đè cấu hình.
    api.get('/home', { ...HOME_PUBLIC, publicConfig: { ...publicConfig(), orderingPaused: true } });
    await page.goto('/');
    await expect(page.getByTestId('home-recycle-row')).toBeVisible({ timeout: 15_000 });
    // Lưới Gợi ý chỉ tải khi gần màn hình; cuộn tới để ảnh và phép kiểm thấy cả thẻ sản phẩm.
    await page.getByRole('region', { name: 'Gợi ý cho bạn' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('region', { name: 'Gợi ý cho bạn' }).getByText(MERGED_FOR_YOU)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Giỏ hàng/ })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Mua lại' })).toHaveCount(0);
    await expect(page.getByTestId('shortcut-grid')).not.toContainText(/Mua chung|Định kỳ/);
    await expect(page.getByRole('button', { name: /^(Mua lại|Mua ngay)$|Thêm .*vào giỏ/ })).toHaveCount(0);
    await expect(page.getByTestId('home-recycle-row')).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/trên web|miễn phí giao|miễn ship|Đặt định kỳ/i);
    await shoot(page, testInfo, 'mini-trang-chu-390');
  });

  test('trang món: chỉ mời nhận tư vấn', async ({ page, api }, testInfo) => {
    mockPaused(api);
    await page.goto(`/product/${PILOT_SLUG}`);
    await expect(page.getByText(PILOT_PRODUCT_NAME).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Nhận tư vấn' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Thêm vào giỏ|Mua ngay/ })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/trên web|miễn phí giao|Đặt định kỳ|Tubu Tree giao hàng|Giao hàng cẩn thận|Mua nhiều giảm sâu/i);
    await shoot(page, testInfo, 'mini-san-pham-390');
  });

  test('giỏ có món: chỉ báo chưa nhận đặt hàng, không nút thanh toán', async ({ page, api }, testInfo) => {
    mockPaused(api);
    api.get('/cart', PILOT_CART);
    await page.goto('/cart');
    await expect(page.getByText(CART_CLOSED_MINI)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: /Thanh toán/ })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/trên web|miễn phí giao/i);
    await shoot(page, testInfo, 'mini-gio-390');
  });

  test('Kho quà đủ điểm: mã giảm giá không đổi được, quà hiện vật vẫn đổi được', async ({ page, api }, testInfo) => {
    const points = 60_000;
    mockSession(api, makeUser({ id: 'user-paused', fullName: 'Lê Thành Viên', pointsBalance: points }));
    api.get('/config/public', { ...publicConfig(), orderingPaused: true });
    api.post('/events', { accepted: 1 });
    api.get('/me/loyalty', { pointsBalance: points, tierPoints: 60, tier: { id: 't1', name: 'Mầm Xanh', multiplier: 1, perks: [] }, nextTier: null, tiers: [] });
    api.get('/me/coupons', []);
    api.get('/me/loyalty/rewards', {
      pointsBalance: points,
      pointsConvertedBalance: 0,
      lockedPoints: 0,
      redeemablePoints: points,
      giftClaimDays: 60,
      claimPoint: { name: 'Kho Tubu TP.HCM', addressLine: '1 Đường A', communeName: 'Phường B', provinceName: 'TP. Hồ Chí Minh', openingHours: {} },
      rewards: [voucher, gift],
    } as RewardCatalogDTO);
    await page.goto('/rewards');

    const card = (name: string) => page.locator('[data-reward]').filter({ hasText: name });
    await expect(card(voucher.name)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(NOTICE_MINI)).toBeVisible();
    await expect(card(voucher.name).getByRole('button', { name: 'Đổi' })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/trên web/i);
    await shoot(page, testInfo, 'mini-kho-qua-ma-390');

    await page.getByText('Cây và hạt', { exact: true }).click();
    await expect(card(gift.name).getByRole('button', { name: 'Đổi' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/trên web/i);
    await shoot(page, testInfo, 'mini-kho-qua-hien-vat-390');
  });
});
