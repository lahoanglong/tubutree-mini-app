import type { Page } from '@playwright/test';
import type { CartSummary } from '../../miniapp/src/services/shop-api';
import type { CouponDTO } from '../../../packages/app-core/src/api/loyalty';
import { baseWorld, mockWorld, STATES } from './support/checkout-states';
import { hubPanel, hubTab } from './support/offers-mocks';
import { mockCollectable, mockCollectableMine } from './support/voucher-mocks';
import { expect, makeOrder, makeUser, mockSession, reply, test, type MockApi } from './support/mock-api';

/** Ba dòng của bảng thử website (khách đăng nhập: mã giảm giá, Điểm Xanh, đăng xuất). Mọi lời gọi /api/** đi qua mock. */

const SHIPPING = 19_000;
const SUBTOTAL = baseWorld().cart.subtotal;
const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

interface Money {
  coupons: CouponDTO[];
  applied: string | null;
}

function coupon(code: string, value: number): CouponDTO {
  const endAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
  return { code, title: `Giảm ${value / 1000}K`, type: 'AMOUNT', value, minOrder: 99_000, maxDiscount: null, endAt };
}

/** Giỏ, ví mã và báo giá cùng đọc một trạng thái, để số trên màn đổi đúng theo mã đang áp và điểm đang dùng. */
async function mockMoney(api: MockApi, page: Page, money: Money, points: number): Promise<void> {
  await mockWorld(api, page, 'web', STATES[0]!, Promise.resolve());
  const discount = () => money.coupons.find((c) => c.code === money.applied)?.value ?? 0;
  const cart = (): CartSummary => ({ ...baseWorld().cart, couponCode: money.applied, discount: discount() });
  api.get('/cart', () => cart());
  api.get('/me/coupons', () => money.coupons);
  api.post('/checkout/coupon-previews', { coupons: [] });
  api.post('/cart/coupon', ({ call }) => {
    const { code } = call.body as { code: string };
    if (!money.coupons.some((c) => c.code === code)) {
      return reply(400, { statusCode: 400, message: 'Mã giảm giá không tồn tại. Bạn kiểm tra lại mã rồi thử lại nhé.' });
    }
    money.applied = code;
    return cart();
  });
  api.post('/checkout/quote', ({ call }) => {
    const pointsUsed = (call.body as { pointsToUse?: number }).pointsToUse ?? 0;
    return {
      subtotal: SUBTOTAL, discount: discount(), comboDiscount: 0, pointsUsed, pointsDiscount: pointsUsed, pointsMax: points,
      redeemablePoints: points, pointsBalance: points, pointsConvertedBalance: 0, shippingFee: SHIPPING,
      total: SUBTOTAL - discount() - pointsUsed + SHIPPING, pointsEarned: 0,
    };
  });
}

/** Tổng cộng đang hiện đúng số mong đợi VÀ đúng bằng phép cộng các dòng tiền khách nhìn thấy phía trên. */
async function expectTotal(page: Page, expected: number): Promise<void> {
  const total = page
    .locator('[data-ds="checkout-summary-total"] > span:last-child, [data-mini-part="place-order"] > div:first-child > span:last-child')
    .filter({ visible: true });
  await expect(total).toHaveText(vnd(expected));
  await expect
    .poll(async () => {
      const rows = await page.locator('[data-mini-block="summary"] > div').evaluateAll((els) =>
        els.map((el) => [el.children[0]?.textContent ?? '', el.children[1]?.textContent ?? '']),
      );
      return rows
        .filter(([label]) => label !== 'Giao dự kiến')
        .reduce((sum, [, value]) => sum + (value!.startsWith('-') ? -1 : 1) * Number(value!.replace(/\D/g, '')), 0);
    })
    .toBe(expected);
}

const couponBlock = (page: Page) => page.locator('[data-mini-block="coupon"]');
const appliedCode = (page: Page) =>
  couponBlock(page).locator('[data-testid="coupon-code"], [data-testid="coupon-code-desktop"]').filter({ visible: true });

/** Mã dài không được đẩy nút của hộp mã ra khỏi hộp, không đẩy hộp ra khỏi cột tóm tắt, không làm trang cuộn ngang. */
async function expectControlsInside(page: Page, code: string): Promise<void> {
  const block = couponBlock(page);
  const desktop = page.viewportSize()!.width >= 768;
  const controls = desktop
    ? [block.getByRole('button', { name: 'Đổi mã' }), block.getByRole('button', { name: `Bỏ mã giảm giá ${code}` })]
    : [block.getByTestId('coupon-cta')];
  const box = (await block.boundingBox())!;
  const column = (await page.locator('[data-mini-block="summary"]').boundingBox())!;
  expect(box.x + box.width, 'hộp mã rộng hơn cột tóm tắt').toBeLessThanOrEqual(column.x + column.width + 1);
  for (const control of controls) {
    await expect(control).toBeVisible();
    const b = (await control.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(box.x - 1);
    expect(b.x + b.width).toBeLessThanOrEqual(Math.min(box.x + box.width, page.viewportSize()!.width) + 1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

test('bảng thử dòng 7: chọn mã dài trừ đúng tiền, mã sai báo lý do, bật tắt Điểm Xanh, Tổng cộng khớp các dòng', async ({ page, api }) => {
  // Mã tự cấp theo id khách: một chuỗi dài không có chỗ ngắt dòng tự nhiên.
  const code = 'WELCOME-CMF3K9Q2X0001LONGCUSTOMERID99';
  const money: Money = { coupons: [coupon(code, 30_000)], applied: null };
  await mockMoney(api, page, money, 1_000);
  await page.goto('/thanh-toan');
  await expectTotal(page, SUBTOTAL + SHIPPING);

  await couponBlock(page).getByTestId('coupon-row').click();
  await page.getByRole('button', { name: 'Dùng mã Quà chào mừng thành viên mới' }).click();
  await expect(appliedCode(page)).toHaveText(code);
  await expect(page.locator('[data-mini-block="summary"]').getByText('-30.000đ', { exact: true })).toBeVisible();
  await expectTotal(page, SUBTOTAL - 30_000 + SHIPPING);
  await expectControlsInside(page, code);
  const width = page.viewportSize()!.width;
  if (width >= 768) {
    // Cột tóm tắt hẹp nhất là ở máy tính cỡ nhỏ và máy tính bảng.
    for (const narrow of [1024, 768]) {
      await page.setViewportSize({ width: narrow, height: 800 });
      await expectControlsInside(page, code);
    }
    await page.setViewportSize({ width, height: 800 });
  }

  const change = couponBlock(page)
    .getByRole('button', { name: 'Đổi mã' })
    .or(couponBlock(page).getByTestId('coupon-change'))
    .filter({ visible: true });
  await change.click();
  await page.getByLabel('Nhập mã giảm giá khác').fill('SAIMA');
  await page.getByRole('button', { name: 'Áp dụng', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Mã giảm giá không tồn tại.' })).toBeVisible();
  if (width >= 768) await change.click();
  else await page.keyboard.press('Escape');
  await expect(appliedCode(page)).toHaveText(code);
  await expectTotal(page, SUBTOTAL - 30_000 + SHIPPING);

  const points = page.getByRole('switch', { name: /Điểm Xanh/ });
  await expect(points).not.toBeChecked();
  await points.click();
  await expect(points).toBeChecked();
  await expectTotal(page, SUBTOTAL - 30_000 - 1_000 + SHIPPING);
  await points.click();
  await expect(points).not.toBeChecked();
  await expectTotal(page, SUBTOTAL - 30_000 + SHIPPING);
});

test('bảng thử dòng 28: Lưu mã ở Ưu đãi thì mã hiện trong Mã của tôi và chọn được khi thanh toán', async ({ page, api }) => {
  const money: Money = { coupons: [], applied: null };
  await mockMoney(api, page, money, 0);
  const stock = [coupon('THU20K', 20_000), coupon('THU10K', 10_000)].map((c) => ({
    ...c, title: c.title!, startAt: '2026-01-01T00:00:00.000Z', newCustomerOnly: false, claimedCount: 0, usageLimit: null,
  }));
  mockCollectable(api, stock);
  mockCollectableMine(api, { claimed: [], newCustomerOnly: [] });
  api.post('/coupons/claim', ({ call }) => {
    const claimed = stock.find((c) => c.code === (call.body as { code: string }).code)!;
    money.coupons = [claimed];
    return { ...claimed, alreadyClaimed: false };
  });

  await page.goto('/uu-dai');
  const collect = page.getByRole('region', { name: 'Nhận mã', exact: true });
  const sent = api.waitForCall('POST', '/coupons/claim');
  await collect.getByRole('button', { name: 'Lưu mã' }).first().click();
  expect((await sent).body).toEqual({ code: 'THU20K' });
  await expect(page.getByRole('status').filter({ hasText: 'Đã lưu vào Mã của tôi' })).toBeVisible();

  await hubTab(page, 'Mã của tôi').click();
  await expect(page).toHaveURL(/\/uu-dai\?tab=wallet/);
  await expect(hubPanel(page, 'Mã của tôi').getByTestId('voucher-code')).toHaveText(['THU20K']);

  await page.goto('/thanh-toan');
  await couponBlock(page).getByTestId('coupon-row').click();
  const applied = api.waitForCall('POST', '/cart/coupon');
  await page.getByRole('button', { name: 'Dùng mã THU20K' }).click();
  expect((await applied).body).toEqual({ code: 'THU20K' });
  await expect(appliedCode(page)).toHaveText('THU20K');
  await expectTotal(page, SUBTOTAL - 20_000 + SHIPPING);
});

test('bảng thử dòng 52: đăng xuất rồi bấm quay lại không còn thấy đơn, địa chỉ, số điện thoại', async ({ page, api }) => {
  const code = 'TUBU2912000052';
  const address = {
    id: 'a52', recipient: 'Trần Thị Riêng Tư', phone: '0977111222', province: 'TP. Hồ Chí Minh', district: '', ward: 'Phường Sài Gòn',
    street: '45 Ngõ Kín Đáo', provinceCode: '84_VN79', districtCode: '', wardCode: '84_VN79_26734', isDefault: true,
  };
  const user = mockSession(api, makeUser({ id: 'user-52', fullName: 'Trần Thị Riêng Tư' }));
  let loggedOut = false;
  api.post('/auth/refresh', () => (loggedOut ? reply(401, { statusCode: 401, message: 'no session' }) : { accessToken: 'e2e-token', user }));
  api.post('/auth/logout', () => {
    loggedOut = true;
    return { ok: true };
  });
  api.get('/orders/:code', makeOrder({ code, shippingAddress: address }));
  api.get('/orders/me/returns', []);
  api.get('/me/addresses', [address]);
  api.get('/me/notifications', []);
  api.get('/me/notifications/prefs', { notifyPromo: true, notifyGarden: true });
  api.get('/me/wallet', { walletBalance: 0, cashbackPending: 0, commissionApproved: 0, commissionPending: 0 });
  api.allowUnmocked('GET /auth/me', 'POST /events');
  await page.addInitScript(() => {
    // Chỉ đặt cờ ở lần mở đầu: đặt lại ở mỗi lần tải trang sẽ xoá mất tác dụng của đăng xuất.
    if (sessionStorage.getItem('e2e_seeded')) return;
    sessionStorage.setItem('e2e_seeded', '1');
    localStorage.setItem('tubu_web_session', '1');
  });
  // Đi bằng router phía trình duyệt như khách bấm link: tải lại trang thì dữ liệu còn trong bộ nhớ đã mất sẵn, không kiểm được gì.
  const push = (path: string) =>
    page.evaluate((to) => (window as unknown as { next: { router: { push: (href: string) => void } } }).next.router.push(to), path);
  const main = page.getByRole('main');

  await page.goto(`/tai-khoan/don-hang/${code}`);
  await expect(main.getByTestId('order-address')).toContainText(address.phone);
  await push('/tai-khoan/dia-chi');
  // Trang đơn cũng ghi "tên · số": không chờ địa chỉ trang đổi thì câu dưới đạt ngay ở trang đơn, và trang địa chỉ không vào lịch sử.
  await expect(page).toHaveURL(/\/tai-khoan\/dia-chi$/);
  await expect(main.getByText(`${address.recipient} · ${address.phone}`)).toBeVisible();
  await push('/tai-khoan/cai-dat');
  await expect(page).toHaveURL(/\/tai-khoan\/cai-dat$/);
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await expect(main.getByText('Đăng nhập để chỉnh cài đặt của bạn.')).toBeVisible();

  for (const path of ['/tai-khoan/dia-chi', `/tai-khoan/don-hang/${code}`]) {
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    // Chờ màn mời đăng nhập dựng xong rồi mới đếm, kẻo đếm lúc trang còn trống.
    await expect(main.getByRole('link', { name: 'Đăng nhập', exact: true })).toBeVisible();
    await expect(page.getByText(address.phone)).toHaveCount(0);
    await expect(page.getByText(address.street)).toHaveCount(0);
    await expect(page.getByText(address.recipient)).toHaveCount(0);
    await expect(main.getByTestId('order-address')).toHaveCount(0);
    await expect(main.getByText('Nước Rửa Chén Sinh Học Tubu 500ml')).toHaveCount(0);
  }
});
