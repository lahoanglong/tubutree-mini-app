import { expect, test, type MockApi } from './support/mock-api';
import { mockPilotCart } from './support/pilot-mocks';

const DIR = process.env.AUDIT_DIR ?? 'anh';
const user = { id: 'u1', fullName: 'Khách thử', referralCode: 'KT123', phone: '0900000000', role: 'CUSTOMER', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0 };
const line = (id: string, name: string, quantity: number, unitPrice: number) => ({
  id, variationId: `v-${id}`, slug: `sp-${id}`, productName: name, variationName: 'Mặc định', thumbnail: null, unitPrice, quantity, stock: 500, total: unitPrice * quantity,
});
const items = [
  line('c1', 'Túi rác sinh học phân huỷ cuộn lớn cho gia đình nhiều người dùng hằng ngày', 99, 12_000),
  line('c2', 'Nước lau sàn Sả chanh', 1, 65_000),
];
const gift = {
  claimId: 'g1', label: 'Ly tre', productName: 'Ly tre quà tặng', slug: 'ly-tre', imageUrl: null, listPrice: 45_000, expiresAt: '2027-01-05T00:00:00Z',
  freeshipThresholdVnd: 199_000, flatFee: 19_000, freeLine: 'Đơn đã được miễn phí giao', moreLine: 'Mua thêm {0} để được miễn phí giao',
};

function mockCart(api: MockApi) {
  const total = items.reduce((s, i) => s + i.total, 0);
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user }));
  api.get('/me', () => user);
  api.get('/me/coupons', []);
  api.get('/me/wishlist/ids', []);
  api.get('/config/public', { freeshipThreshold: 199000, support: { hotline: '0900000000', email: 'a@example.com' }, waste: { enabled: false } });
  api.get('/cart', { items, couponCode: null, subtotal: total, discount: 0, freeship: true, freeshipThreshold: 199000, itemCount: 100, unavailableItems: [] });
  api.get('/cart/selection', { items: items.slice(0, 1), subtotal: items[0]!.total, discount: 0, freeship: true, freeshipThreshold: 199000, itemCount: 99, couponCode: null });
  api.get('/event-wheel/cart-gift', { gift, suggestions: [] });
  api.get('/flash-sales/active', []);
  api.get('/addresses', []);
  api.allowUnmocked('POST /coupons/preview', 'GET /coupons/available', 'GET /products', 'GET /event-wheel/active', 'GET /products/for-you', 'POST /events', 'GET /img', 'POST /auth/guest');
}

for (const [app, url, width] of [
  ['web', 'http://localhost:3112/gio-hang', 390],
  ['web', 'http://localhost:3112/gio-hang', 1280],
  ['mini', 'http://localhost:3391/cart', 390],
] as const) {
  test(`${app} giỏ ${width}: bỏ chọn một món, tải lại`, async ({ page, api }) => {
    if (app === 'mini') mockPilotCart(api);
    mockCart(api);
    await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
    await page.setViewportSize({ width, height: 900 });
    await page.goto(url);
    const box = page.getByRole('checkbox', { name: /Nước lau sàn/ });
    await expect(box).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: `${DIR}/${app}-${width}-truoc.png`, fullPage: true });
    await box.click();
    await page.reload();
    await expect(box).not.toBeChecked({ timeout: 60_000 });
    await expect(page.getByText('Quà giao cùng đơn hàng').first()).toBeVisible();
    await page.screenshot({ path: `${DIR}/${app}-${width}-mo-lai.png`, fullPage: true });
  });
}
