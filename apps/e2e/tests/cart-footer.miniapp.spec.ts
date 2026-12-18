import type { Page } from '@playwright/test';
import { test, expect, makeUser, mockSession } from './support/mock-api';
import { mockCheckout } from './support/checkout-mocks';
import { footerCart, mockFooterCart } from './support/cart-footer-mocks';
import { soldOutRecovery } from '../../../packages/app-core/src/cart/sold-out-recovery';

/**
 * Chân dính của giỏ Mini App ở 375px (review hình bước chốt, P1 #7, sơ đồ CT-04): cao khoảng 140px thay vì 265px, tổng tiền và nút Thanh toán
 * cùng một hàng, đã đạt miễn phí giao thì chỉ còn một dòng chữ (không vẽ thanh đầy), và nội dung cuối giỏ không bị chân che dù chân cao thêm
 * (lời báo hết hàng, dòng giảm) hay máy có vùng an toàn đáy (`--safe-bottom`). API mock toàn bộ.
 */
test.use({ viewport: { width: 375, height: 812 } });

const bar = (page: Page) => page.getByTestId('sticky-bar');
const payButton = (page: Page) => bar(page).getByRole('button', { name: /^Thanh toán/ });
const mid = (b: { y: number; height: number }) => b.y + b.height / 2;
const barHeight = async (page: Page) => Math.round((await bar(page).boundingBox())!.height);

async function setSafeBottom(page: Page, px: number): Promise<void> {
  await page.addInitScript((value) => {
    document.addEventListener('DOMContentLoaded', () => document.documentElement.style.setProperty('--safe-bottom', `${value}px`));
  }, px);
}

async function openCart(page: Page, button: string | RegExp = /^Thanh toán/): Promise<void> {
  await page.goto('/cart');
  await expect(bar(page)).toBeVisible({ timeout: 15_000 });
  await expect(bar(page).getByRole('button', { name: button })).toBeVisible();
}

test.beforeEach(({ api }) => {
  mockSession(api, makeUser({ id: 'user-cart-footer', fullName: 'Khách Giỏ' }));
});

test.describe('Giỏ Mini App: chân dính gọn', () => {
  test('đã đạt miễn phí giao, không giảm gì: cao ≤150px, một dòng chữ không thanh, tổng và nút cùng một hàng', async ({ page, api }) => {
    mockFooterCart(api, { lines: 3, reached: true });
    await openCart(page);

    const h = await barHeight(page);
    expect(h, `chân dính cao ${h}px`).toBeLessThanOrEqual(150);
    // W42A: dòng báo miễn phí giao dời lên đầu giỏ; chân dính chỉ còn tổng và nút.
    await expect(page.getByTestId('freeship-progress')).toHaveAttribute('data-reached', 'true');
    await expect(page.getByTestId('freeship-progress')).toContainText('Miễn phí giao hàng');
    await expect(bar(page).getByTestId('freeship-progress')).toHaveCount(0);
    await expect(page.getByTestId('freeship-bar')).toHaveCount(0);

    const total = (await page.getByTestId('cart-total-value').boundingBox())!;
    const pay = (await payButton(page).boundingBox())!;
    expect(Math.abs(mid(total) - mid(pay)), `tâm tổng ${Math.round(mid(total))}px, tâm nút ${Math.round(mid(pay))}px`).toBeLessThanOrEqual(12);
    expect(pay.x, 'nút nằm bên phải số tiền').toBeGreaterThanOrEqual(total.x + total.width);
    expect(pay.x + pay.width).toBeLessThanOrEqual(375);
  });

  test('chưa đạt miễn phí giao, có dòng giảm combo (kèm dòng Tiết kiệm): vẫn có thanh tiến độ, cao ≤190px', async ({ page, api }) => {
    mockFooterCart(api, { lines: 3, reached: false, combo: 6_000 });
    await openCart(page);

    await expect(page.getByTestId('freeship-bar')).toHaveCount(1);
    // tubu-w47-01: dòng "Giảm giá combo" gập trong chi tiết tính tiền; chân dính đo ở trạng thái mặc định (gập).
    await expect(bar(page).getByText('Giảm giá combo')).toBeHidden();
    const h = await barHeight(page);
    // Trước G2 combo không vào "Tiết kiệm" nên ca này không có dòng đó và cao ≤175; nay có dòng "Tiết kiệm 6k" dưới số tiền (khối tổng cao hơn nút ~10px).
    await expect(page.getByTestId('cart-saving')).toHaveText('Tiết kiệm 6k');
    expect(h, `chân dính cao ${h}px`).toBeLessThanOrEqual(190);
    const total = (await page.getByTestId('cart-total-value').boundingBox())!;
    const pay = (await payButton(page).boundingBox())!;
    expect(Math.abs(mid(total) - mid(pay))).toBeLessThanOrEqual(12);
    await page.getByTestId('cart-total-toggle').click();
    await expect(bar(page).getByText('Giảm giá combo')).toBeVisible();
  });

  for (const safe of [0, 34] as const) {
    test(`giỏ 8 dòng có dòng hết hàng (--safe-bottom ${safe}px): cuộn hết thì dòng cuối nằm trên chân dính, chân cao đúng cộng vùng an toàn`, async ({ page, api }) => {
      mockFooterCart(api, { lines: 8, reached: true, outOfStock: true });
      await setSafeBottom(page, safe);
      // Phần còn lại mua được nên nút chính là "Bỏ món hết hàng và thanh toán" kèm lời báo, không khoá (w26-01).
      const recovery = soldOutRecovery(footerCart({ lines: 8, reached: true, outOfStock: true }).items)!;
      await openCart(page, recovery.cta);
      await expect(bar(page).getByRole('status')).toContainText(recovery.note);

      const scroller = page.locator('.zaui-page', { has: page.getByTestId('cart-line').first() }).first();
      await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop), { timeout: 10_000 }).toBeGreaterThan(300);
      const last = (await page.getByTestId('cart-line').last().boundingBox())!;
      const top = (await bar(page).boundingBox())!.y;
      expect(last.y + last.height, `dòng cuối kết thúc ở ${Math.round(last.y + last.height)}px, chân dính bắt đầu ở ${Math.round(top)}px`).toBeLessThanOrEqual(top);
      expect(Math.round((await bar(page).boundingBox())!.y + (await barHeight(page)))).toBe(812);
      // Lời báo hết hàng làm chân cao thêm một ít; trần này giữ để lời báo không phình chân thành nửa màn.
      expect(await barHeight(page)).toBeLessThanOrEqual(190 + safe);
    });
  }

  // AnimationRoutes gắn trang mới TRƯỚC rồi mới tháo trang cũ sau hiệu ứng thoát: thanh dính của trang Thanh toán tháo SAU thanh của Giỏ. Tháo mà xoá
  // `--sticky-bar-h` thì Giỏ rơi về số dự phòng (150px) thấp hơn chân thật (138px + vùng an toàn 34px) và che dòng cuối.
  test('vào lại giỏ từ trang Thanh toán bằng Quay lại (--safe-bottom 34px): --sticky-bar-h còn đúng và dòng cuối nằm trên chân dính', async ({ page, api }) => {
    mockCheckout(api);
    mockFooterCart(api, { lines: 8, reached: true });
    await setSafeBottom(page, 34);
    await openCart(page);

    await payButton(page).click();
    await expect(page).toHaveURL(/\/checkout/);
    await expect(page.getByRole('button', { name: /Đặt hàng/ })).toBeVisible({ timeout: 15_000 });
    await page.goBack();
    await expect(page).toHaveURL(/\/cart/);
    await expect(payButton(page)).toBeVisible({ timeout: 15_000 });
    // Chờ hiệu ứng thoát của trang Thanh toán xong: lúc đó DOM chỉ còn MỘT thanh dính (của Giỏ) và thanh Thanh toán đã chạy cleanup.
    await expect(bar(page)).toHaveCount(1, { timeout: 15_000 });

    const h = await barHeight(page);
    expect(h, 'chân dính cao đúng đáy + vùng an toàn').toBeGreaterThan(138 - 1);
    const published = await page.evaluate(() => document.documentElement.style.getPropertyValue('--sticky-bar-h'));
    expect(published, `--sticky-bar-h=${published}, chân cao ${h}px`).toBe(`${Math.ceil((await bar(page).boundingBox())!.height)}px`);

    const scroller = page.locator('.zaui-page', { has: page.getByTestId('cart-line').first() }).first();
    await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop), { timeout: 10_000 }).toBeGreaterThan(300);
    const last = (await page.getByTestId('cart-line').last().boundingBox())!;
    const top = (await bar(page).boundingBox())!.y;
    expect(last.y + last.height, `dòng cuối kết thúc ở ${Math.round(last.y + last.height)}px, chân dính bắt đầu ở ${Math.round(top)}px`).toBeLessThanOrEqual(top);
  });

  // Giỏ chuẩn Shopee (chủ 17/12 08:43): có mã dùng được thì cuối hàng "Mã giảm giá" ghi "Áp dụng giảm X" (không mũi tên) và chạm cả hàng là áp mã tốt nhất,
  // không còn nút "Áp dụng" riêng. Máy hẹp 320px chỉ thử số dài nhất (số lẻ bảy chữ số).
  for (const [usable, maxSaving, text, width] of [
    [6, 60_000, 'Áp dụng giảm 60.000đ', 375],
    [9, 123_456, 'Áp dụng giảm 123.456đ', 375],
    [99, 1_234_567, 'Áp dụng giảm 1.234.567đ', 375],
    [99, 1_234_567, 'Áp dụng giảm 1.234.567đ', 320],
  ] as const) {
    test(`${width}px, có ${usable} mã dùng được, mã tốt nhất giảm ${maxSaving}: cuối hàng mã ghi "${text}" trên một dòng, cả hàng là vùng chạm, không còn nút Áp dụng`, async ({ page, api }) => {
      mockFooterCart(api, { lines: 3, reached: true, hint: { usable, maxSaving } });
      if (width === 320) await page.setViewportSize({ width: 320, height: 640 });
      await openCart(page);

      const saving = bar(page).getByTestId('coupon-quick-saving');
      await expect(saving).toHaveText(text);
      const fit = await saving.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      expect(fit.scroll, `chữ cần ${fit.scroll}px, chỗ có ${fit.client}px`).toBeLessThanOrEqual(fit.client);
      const lines = Math.round((await saving.evaluate((el) => el.getBoundingClientRect().height)) / 16);
      expect(lines, `"${text}" chiếm ${lines} dòng`).toBeLessThanOrEqual(1);
      await expect(bar(page).getByTestId('cart-voucher-apply-cta')).toHaveCount(0);
      await expect(bar(page).getByText('Chọn mã')).toHaveCount(0);
      expect(await barHeight(page), 'hàng mã vẫn 44px nên chân dính không cao thêm').toBeLessThanOrEqual(150);
      const row = (await bar(page).getByTestId('coupon-row').boundingBox())!;
      expect(row.height, 'cả hàng mã là vùng chạm ≥44px').toBeGreaterThanOrEqual(44);
      expect(row.x + row.width, 'hàng mã nằm trong màn hình').toBeLessThanOrEqual(width);
    });
  }

  test('máy hẹp 320px: tổng và nút không tràn ngang, nút không rớt xuống dưới số tiền', async ({ page, api }) => {
    mockFooterCart(api, { lines: 3, reached: true, combo: 6_000 });
    await page.setViewportSize({ width: 320, height: 640 });
    await openCart(page);

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const total = (await page.getByTestId('cart-total-value').boundingBox())!;
    const pay = (await payButton(page).boundingBox())!;
    expect(pay.x + pay.width).toBeLessThanOrEqual(320);
    expect(Math.abs(mid(total) - mid(pay))).toBeLessThanOrEqual(16);
  });
});
