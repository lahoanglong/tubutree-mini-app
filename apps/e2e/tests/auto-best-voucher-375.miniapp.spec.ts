import { writeFileSync, mkdirSync } from 'node:fs';
import { test, expect, makeUser, mockSession } from './support/mock-api';
import { CHECKOUT_ADDRESS, CHECKOUT_CART, CHECKOUT_QUOTE } from './support/checkout-mocks';

/**
 * Mini App 375px, thanh toán: mã tự áp nói số tiền tiết kiệm và số mã bị vượt; dòng nằm trọn một hàng trong màn hình, không đè nút "Gỡ".
 * API mock toàn bộ. Ảnh ghi vào SHOT_DIR khi có biến môi trường.
 */
test.use({ viewport: { width: 375, height: 812 } });

const END = new Date(Date.now() + 12 * 86_400_000).toISOString();
const WALLET = [
  { code: 'GIAM20K', type: 'AMOUNT', value: 20_000, minOrder: null, maxDiscount: null, endAt: END },
  { code: 'SHIPFREE', type: 'FREESHIP', value: 0, minOrder: null, maxDiscount: null, endAt: END },
  { code: 'GIAM30K', type: 'AMOUNT', value: 30_000, minOrder: null, maxDiscount: null, endAt: END },
];
const PREVIEWS = [
  { code: 'GIAM20K', eligible: true, discount: 20_000 },
  { code: 'SHIPFREE', eligible: true, discount: 0, freeshipSaving: 25_000 },
  { code: 'GIAM30K', eligible: true, discount: 30_000 },
];

test('mã tự áp: "Mã tốt nhất, tiết kiệm {x}, hơn {n} mã khác" trọn trong 375px cạnh nút Gỡ', async ({ page, api }) => {
  mockSession(api, makeUser({ id: 'user-auto-voucher', fullName: 'Khách Tự Áp' }));
  let code: string | null = null;
  api.get('/cart', () => ({ ...CHECKOUT_CART, couponCode: code }));
  api.post('/cart/coupon', ({ call }) => {
    code = String((call.body as { code?: string }).code ?? '').toUpperCase();
    return { ...CHECKOUT_CART, couponCode: code };
  });
  api.get('/me/addresses', [CHECKOUT_ADDRESS]);
  api.get('/me/wallet', { walletBalance: 0, cashbackPending: 0, commissionApproved: 0, commissionPending: 0 });
  api.get('/me/coupons', WALLET);
  api.post('/checkout/coupon-previews', { coupons: PREVIEWS });
  api.post('/checkout/quote', { ...CHECKOUT_QUOTE, discount: 30_000 });
  api.allowUnmocked('GET /payments/bank-qr/:code');

  await page.goto('/checkout');
  const label = page.getByTestId('coupon-auto-label');
  await expect(label).toHaveText('Tốt nhất trong 3 mã, tiết kiệm 30.000đ', { timeout: 20_000 });
  expect(code).toBe('GIAM30K');
  const [l, r] = await Promise.all([label.boundingBox(), page.getByTestId('coupon-auto-remove').boundingBox()]);
  expect(l!.height).toBeLessThanOrEqual(20); // một dòng: không làm hàng mã giảm giá cao thêm
  expect(l!.x).toBeGreaterThanOrEqual(0);
  expect(l!.x + l!.width).toBeLessThanOrEqual(r!.x + 1);
  expect(r!.x + r!.width).toBeLessThanOrEqual(375);
  const dir = process.env.SHOT_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/auto-best-voucher-375-mini.png`, await page.getByTestId('coupon-row').locator('xpath=..').screenshot());
    await page.screenshot({ path: `${dir}/auto-best-voucher-375-mini-full.png` });
  }
});
