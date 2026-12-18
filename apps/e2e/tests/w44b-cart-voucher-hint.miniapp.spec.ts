import type { Page } from '@playwright/test';
import { test, expect, makeUser, mockSession, reply, type MockApi } from './support/mock-api';
import { mockPilotCart } from './support/pilot-mocks';
import { footerCart } from './support/cart-footer-mocks';
import { APPLY_CODE, APPLY_DISCOUNT, mockVoucherHint, type HintWallet } from './support/cart-voucher-hint-mocks';

/**
 * W44B + W166, Mini App ở 320/375/393px: gợi ý mã giảm giá ở Giỏ. API mock toàn bộ. Giỏ có 3 dòng, tạm tính 90.000đ:
 * GIAM20 đủ điều kiện (giảm 20.000đ), GIAM80 đòi đơn tối thiểu 120.000đ nên còn thiếu 30.000đ (thanh đạt 75%).
 * Giỏ chuẩn Shopee (17/12): không còn nút "Áp dụng"; có mã dùng được thì cuối hàng "Mã giảm giá" ghi "Áp dụng giảm X" (không mũi tên) và chạm cả hàng là áp luôn mã tốt nhất. Dải dưới thanh Miễn phí giao hàng chỉ còn
 * dòng nhắc mã sắp mở khoá, không còn câu "Bạn có mã giảm giá … đủ điều kiện". Từ tubu-w47-01 giỏ chỉ có MỘT thanh mốc: mã GIAM80 còn thiếu 30.000đ gần
 * hơn mốc Miễn phí giao hàng (còn thiếu 110.000đ) nên chính thanh `freeship-progress` nói mã (`data-goal="voucher"`), không còn dải nhắc riêng bên dưới.
 * Không đặt đơn thật.
 */
const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 375, height: 812 },
  { width: 393, height: 852 },
] as const;

function mockCart(api: MockApi, o: { wallet?: HintWallet; couponCode?: string; applyError?: string } = {}): void {
  mockSession(api, makeUser({ id: 'user-w44b', fullName: 'Khách Giỏ' }));
  mockPilotCart(api);
  let applied: string | null = o.couponCode ?? null;
  const cart = () => footerCart({ lines: 3, reached: false, ...(applied ? { coupon: { code: applied, discount: APPLY_DISCOUNT } } : {}) });
  api.get('/cart', cart);
  mockVoucherHint(api, o.wallet ?? 'both');
  api.post('/cart/coupon', ({ call }) => {
    if (o.applyError) return reply(400, { statusCode: 400, message: o.applyError });
    applied = (call.body as { code: string }).code;
    return cart();
  });
}

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const strip = (page: Page) => page.locator('[data-testid="freeship-progress"][data-goal="voucher"]');
const cta = (page: Page) => page.getByTestId('cart-voucher-apply-cta');
const stickyRow = (page: Page) => page.getByTestId('coupon-row');

async function openCart(page: Page): Promise<void> {
  await page.goto('/cart');
  await expect(page.getByTestId('freeship-progress')).toBeVisible({ timeout: 20_000 });
}

for (const vp of VIEWPORTS) {
  test.describe(`Mini App ${vp.width}px: Giỏ, gợi ý mã giảm giá`, () => {
    test.use({ viewport: vp });

    test('mã đủ điều kiện: cuối hàng mã ghi "Áp dụng giảm 20.000đ" (không nút "Áp dụng", không mũi tên); dải thân giỏ là thanh mốc duy nhất nhắc mã sắp mở khoá, trên "Chọn tất cả", hàng mã từ 44px, không tràn ngang', async ({ page, api }) => {
      mockCart(api);
      await openCart(page);
      await expect(strip(page)).toBeVisible();

      await expect(page.getByTestId('cart-voucher-apply')).toHaveCount(0);
      await expect(strip(page)).not.toContainText('Bạn có mã giảm giá');
      await expect(page.getByTestId('cart-voucher-unlock')).toContainText('Mua thêm 30.000đ để mở mã giảm giá 80.000đ');
      const bar = page.getByTestId('cart-voucher-unlock-bar');
      await expect(bar).toHaveAttribute('role', 'progressbar');
      await expect(bar).toHaveAttribute('aria-valuenow', '75');
      await expect(bar).toHaveAttribute('aria-label', 'Đã đạt 75% đơn tối thiểu của mã giảm giá');
      await expect(cta(page), 'giỏ chuẩn Shopee: không còn nút Áp dụng riêng').toHaveCount(0);
      await expect(stickyRow(page).getByTestId('coupon-quick-saving')).toHaveText(`Áp dụng giảm ${APPLY_DISCOUNT.toLocaleString('vi-VN')}đ`);
      await expect(page.getByTestId('coupon-cta')).toHaveCount(0);

      await expect(page.getByTestId('cart-voucher-hint'), 'không còn dải nhắc mã riêng dưới thanh').toHaveCount(0);
      await expect(page.getByTestId('freeship-progress'), 'một thanh mốc duy nhất').toHaveCount(1);
      const box = (await strip(page).boundingBox())!;
      const selectAll = (await page.getByText('Chọn tất cả', { exact: true }).first().boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(selectAll.y + 1);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(vp.width);

      const row = (await stickyRow(page).boundingBox())!;
      expect(row.height, 'cả hàng mã là vùng chạm từ 44px').toBeGreaterThanOrEqual(44);
      expect(row.x + row.width).toBeLessThanOrEqual(vp.width);
      const sticky = (await page.getByTestId('sticky-bar').boundingBox())!;
      expect(row.y).toBeGreaterThanOrEqual(sticky.y - 1);
      expect(row.y + row.height).toBeLessThanOrEqual(sticky.y + sticky.height + 1);
      expect(await noHorizontalScroll(page)).toBe(true);
    });

    test('chạm hàng mã áp luôn mã tốt nhất: đúng một lệnh POST /cart/coupon GIAM20, không mở tấm chọn mã, hàng chuyển sang trạng thái đã áp', async ({ page, api }) => {
      mockCart(api);
      await openCart(page);
      const row = stickyRow(page);
      await expect(row.getByTestId('coupon-quick-saving')).toBeVisible();
      await expect(row).toHaveAttribute('aria-label', `Mã giảm giá, áp dụng giảm ${APPLY_DISCOUNT.toLocaleString('vi-VN')}đ với mã ${APPLY_CODE}`);

      const applying = api.waitForCall('POST', '/cart/coupon');
      await row.click();
      expect((await applying).body).toEqual({ code: APPLY_CODE });

      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByTestId('coupon-code')).toHaveText(APPLY_CODE);
      await expect(page.getByTestId('coupon-discount')).toHaveText(`-${APPLY_DISCOUNT.toLocaleString('vi-VN')}đ`);
      await expect(page.getByTestId('coupon-quick-saving')).toHaveCount(0);
      expect(api.callsTo('POST', '/cart/coupon')).toHaveLength(1);
      expect(await noHorizontalScroll(page)).toBe(true);
    });

    test('đã áp mã: chạm hàng mã mở tấm chọn mã để đổi, không gửi thêm lệnh áp mã', async ({ page, api }) => {
      mockCart(api, { couponCode: 'DACO' });
      await openCart(page);
      await expect(stickyRow(page).getByTestId('coupon-code')).toHaveText('DACO');
      await stickyRow(page).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(api.callsTo('POST', '/cart/coupon')).toHaveLength(0);
      expect(await noHorizontalScroll(page)).toBe(true);
    });

    test('áp không được: lời báo của máy chủ hiện ngay dưới hàng mã (role=alert), hàng mã còn nguyên để chạm lại, không mở tấm chọn mã', async ({ page, api }) => {
      mockCart(api, { applyError: 'Mã giảm giá đã hết lượt dùng.' });
      await openCart(page);

      await stickyRow(page).click();
      const alert = page.getByTestId('cart-voucher-error');
      await expect(alert).toHaveAttribute('role', 'alert');
      await expect(alert).toContainText('Mã giảm giá đã hết lượt dùng.');
      await expect(stickyRow(page)).not.toHaveAttribute('aria-busy', 'true');
      await expect(stickyRow(page).getByTestId('coupon-quick-saving')).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(api.callsTo('POST', '/cart/coupon')).toHaveLength(1);
      const a = (await alert.boundingBox())!;
      const row = (await stickyRow(page).boundingBox())!;
      expect(a.y, 'lời báo nằm dưới hàng mã').toBeGreaterThanOrEqual(row.y + row.height - 1);
      expect(a.x + a.width).toBeLessThanOrEqual(vp.width);
      expect(await noHorizontalScroll(page)).toBe(true);
    });

    test('ví chỉ có mã còn thiếu: chỉ dòng nhắc mở khoá, cả dải là MỘT nút "Mua thêm" từ 44px, hàng mã giữ "Chọn mã" (không có nút "Áp dụng") và không tràn ngang', async ({ page, api }) => {
      mockCart(api, { wallet: 'unlock' });
      await openCart(page);
      await expect(page.getByTestId('cart-voucher-unlock')).toBeVisible();
      await expect(page.getByTestId('cart-voucher-apply')).toHaveCount(0);
      await expect(cta(page)).toHaveCount(0);
      await expect(page.getByTestId('coupon-cta')).toContainText('Chọn mã');
      const buttons = strip(page).getByRole('button');
      await expect(buttons).toHaveCount(1);
      await expect(buttons).toHaveAccessibleName('Mua thêm: Mua thêm 30.000đ để mở mã giảm giá 80.000đ');
      await expect(buttons).toHaveAttribute('data-testid', 'freeship-shop-more-cta');
      const b = (await page.getByTestId('freeship-shop-more-cta').boundingBox())!;
      expect(b.width, 'chiều rộng vùng chạm Mua thêm').toBeGreaterThanOrEqual(44);
      expect(b.height, 'chiều cao vùng chạm Mua thêm').toBeGreaterThanOrEqual(44);
      expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
      expect(await noHorizontalScroll(page)).toBe(true);
    });

    test('giỏ đã có mã: không vẽ dải gợi ý và không hỏi xem trước từng mã', async ({ page, api }) => {
      mockCart(api, { couponCode: 'DACO' });
      await openCart(page);
      await page.waitForTimeout(800);
      await expect(strip(page)).toHaveCount(0);
      expect(api.callsTo('POST', '/checkout/coupon-previews')).toHaveLength(0);
    });

    test('giảm chuyển động: thanh mở khoá không đổi bề rộng bằng transition, vẫn không tràn ngang', async ({ page, api }) => {
      mockCart(api);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await openCart(page);
      await expect(page.getByTestId('cart-voucher-unlock-bar')).toBeVisible();
      const transition = await page.getByTestId('cart-voucher-unlock-bar').locator('.tubu-freeship-fill').evaluate((el) => getComputedStyle(el).transitionProperty);
      expect(transition).toBe('none');
      expect(await noHorizontalScroll(page)).toBe(true);
    });
  });
}
