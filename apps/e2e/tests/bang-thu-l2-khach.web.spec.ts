import type { APIRequestContext, Page } from '@playwright/test';
import type { OrderDTO } from '@tubutree/shared-types';
import { mockBuyer, seedSession } from './support/a11y-buyer';
import { mockWorld } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';
import { placedOrderFor } from './support/checkout-mocks';
import { MA_DAI } from './support/du-lieu-dai';
import { mockWheel, wheelState } from './support/event-wheel-mocks';
import { expect, makeOrder, makeUser, mockSession, publicConfig, reply, test, type MockApi } from './support/mock-api';
import { noisePng } from './support/noise-png';
import { hubPanel, hubTab, mockRewardsCatalog } from './support/offers-mocks';
import { STATES, itemOf, mockWorld as mockOrderWorld, type OrderState } from './support/order-detail-states';
import { assertProductOnCi, firstProduct, singleVariationProduct } from './support/pdp-product';
import { SHORT_COD } from './support/pre-submit';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, productCard, seedCatalog, tourUser } from './support/tour-world';
import { mockCollectable, mockWallet } from './support/voucher-mocks';

/**
 * Bảng thử tay, lượt tự kiểm thứ hai: chỉ phần các spec khác chưa kiểm của những dòng phía khách. Mọi lời gọi /api/** từ trình duyệt đi qua mock,
 * đăng nhập giả: không đơn thật, không gửi mã thật. Ca dòng 4 và 22 đọc một sản phẩm ở API của DB tạm vì trang sản phẩm dựng ở máy chủ.
 */
test.beforeEach(async ({ page }, testInfo) => {
  await page.setViewportSize(testInfo.project.name === 'Web Customer Mobile' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
});

const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test.describe('bảng thử dòng 4', () => {
  const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
  const PROVINCE = { code: '84_VN79', name: 'TP. Hồ Chí Minh' };
  const WARDS = [
    { code: '84_VN7901', name: 'Phường Bến Thành' },
    { code: '84_VN7902', name: 'Phường Sài Gòn' },
  ];

  interface Detail {
    slug: string;
    name: string;
    thumbnail: string | null;
    variations: { id: string; name: string; retailPrice: number; salePrice: number | null; stock: number }[];
  }

  async function inStockProduct(request: APIRequestContext): Promise<Detail | null> {
    const p = await singleVariationProduct(request, 50, 1);
    assertProductOnCi(p, 'sản phẩm một phân loại còn hàng');
    if (!p) return null;
    const r = await request.get(`${API_ORIGIN}/api/products/${encodeURIComponent(p.slug)}`).catch(() => null);
    return r?.ok() ? ((await r.json()) as Detail) : null;
  }

  test('dòng 4: khách chưa đăng nhập chọn tỉnh thì phường để trống, chọn lại đúng tỉnh đó cũng xoá phường đã chọn', async ({ page, api, request }) => {
    test.setTimeout(90_000);
    const d = await inStockProduct(request);
    test.skip(!d, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
    const v = d!.variations[0]!;
    const unit = v.salePrice ?? v.retailPrice;
    api.get('/config/public', { ...publicConfig(), freeshipThreshold: unit + 1_000_000, webGuestCartEnabled: true, webGuestCheckoutEnabled: true, loginZaloFirst: true });
    api.get('/flash-sales/active', []);
    api.get('/flash-sales/upcoming', []);
    api.get(`/products/${d!.slug}`, d);
    api.get(`/products/${d!.slug}/related`, []);
    api.get(`/products/${d!.slug}/bought-together`, []);
    api.get('/products/for-you', []);
    api.get(`/products/${d!.slug}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [] });
    api.get('/geo/provinces', [PROVINCE]);
    api.get('/geo/communes', WARDS);
    api.post('/checkout/guest/quote', {
      flashNotice: false, blockedPaymentMethods: {}, codMax: unit + 19_000, subtotal: unit, discount: 0, comboDiscount: 0, shippingFee: 19_000, total: unit + 19_000,
      items: [{ id: v.id, variationId: v.id, productName: d!.name, variationName: v.name, slug: d!.slug, thumbnail: d!.thumbnail, unitPrice: unit, quantity: 1, total: unit }],
    });
    api.allowUnmocked('GET /affiliate/me', 'GET /products/:slug/reviews/can-review', 'POST /coupons/preview', 'GET /coupons/available', 'POST /affiliate/touch', 'GET /me/wishlist/ids', 'GET /products', 'GET /dang-nhap', 'GET /flash-sales/me/allowance', 'POST /events');

    await page.goto(`/san-pham/${d!.slug}`);
    const add = page.locator('[data-testid="pdp-add-to-cart"]:visible').first();
    await expect(add).toBeEnabled({ timeout: 30_000 });
    await add.click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('tubu.guestCart.v1'))).toContain(v.id);
    await page.goto('/gio-hang');
    await expect(page.locator('[data-testid="cart-line"]:visible')).toHaveAttribute('data-state', 'ok', { timeout: 20_000 });
    await page.locator('[data-testid="guest-cart-login"]:visible').click();
    await page.waitForURL('**/thanh-toan', { timeout: 20_000 });

    const form = page.getByTestId('guest-checkout');
    await expect(form).toBeVisible({ timeout: 15_000 });
    const province = form.getByLabel('Tỉnh/Thành phố');
    const ward = form.getByLabel('Phường/Xã');
    const pickProvince = async () => {
      await province.click();
      await page.getByRole('option', { name: PROVINCE.name }).click();
      // Sheet Phường/Xã tự mở: đóng lại mà không chọn gì.
      await expect(page.getByRole('option', { name: WARDS[0]!.name })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    };

    await pickProvince();
    await expect(ward).toContainText('Chọn phường/xã');
    for (const w of WARDS) await expect(ward).not.toContainText(w.name);

    await ward.click();
    await page.getByRole('option', { name: WARDS[1]!.name }).click();
    await expect(ward).toContainText(WARDS[1]!.name);

    await pickProvince();
    await expect(ward).toContainText('Chọn phường/xã');
    await expect(ward).not.toContainText(WARDS[1]!.name);
  });
});

test('dòng 13: sửa số nhà và ghi chú, gửi đúng phần đã đổi, tải lại trang vẫn thấy bản mới', async ({ page, api }) => {
  const confirmed = STATES.find((s) => s.key === 'confirmed')!;
  const world = await mockOrderWorld(api, page, 'web', confirmed, Date.now());
  const address = {
    recipient: 'Nguyễn Văn A', phone: '0901234567', province: 'TP. Hồ Chí Minh', district: '', ward: 'Phường Sài Gòn', street: '123 Lê Lợi',
    provinceCode: '84_VN79', districtCode: '', wardCode: '84_VN79_26734',
  };
  let order: Record<string, unknown> = { ...world.order, shippingAddress: address, canEdit: true };
  const code = world.order.code;
  api.get('/orders/:code', () => order);
  api.get('/geo/communes', [{ code: address.wardCode, name: address.ward }]);
  api.patch('/orders/:code/delivery', ({ call }) => {
    const body = call.body as { address?: Partial<typeof address>; note?: string | null };
    order = { ...order, shippingAddress: { ...address, ...body.address }, note: body.note };
    return { code, shippingAddress: order.shippingAddress, note: body.note ?? null, notifyRecipientZalo: true, editsLeft: 2 };
  });

  await page.goto(`/tai-khoan/don-hang/${code}`);
  await page.getByTestId('order-edit-open').filter({ visible: true }).click({ timeout: 20_000 });
  const sheet = page.getByTestId('order-edit-sheet').filter({ visible: true });
  await sheet.getByLabel('Số nhà, tên đường').fill('45 Nguyễn Huệ');
  await sheet.getByRole('textbox', { name: /Ghi chú cho đơn/ }).fill('Giao sau 18 giờ');
  const patch = api.waitForCall('PATCH', '/orders/:code/delivery');
  await page.getByRole('button', { name: 'Lưu thay đổi' }).click();
  expect((await patch).body).toMatchObject({ address: { street: '45 Nguyễn Huệ' }, note: 'Giao sau 18 giờ' });
  await expect(page.getByTestId('order-edit-notice')).toContainText('Còn 2 lần sửa');

  await page.reload();
  await expect(page.getByText('45 Nguyễn Huệ').filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Giao sau 18 giờ').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('123 Lê Lợi')).toHaveCount(0);
});

function mockAccountHub(api: MockApi, fullName: () => string | null) {
  const me = () => ({
    id: 'u1', fullName: fullName(), email: null, dob: null, avatarUrl: null, phone: '0912345678', role: 'CUSTOMER', referralCode: 'AN123', onboarded: true,
    segments: [], pointsBalance: 120, pointsConvertedBalance: 0, walletBalance: 0,
  });
  // mockSession lo các lời gọi của vỏ web khi đã đăng nhập (huy hiệu đơn, giỏ); các mock đăng ký sau thắng.
  mockSession(api, makeUser({ id: 'u1', fullName: fullName() }));
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: me() }));
  api.get('/me', () => me());
  api.get('/auth/me', () => ({ ...me(), ownsBrand: false }));
  api.get('/me/loyalty', { tier: { name: 'Hạt Giống' }, pointsBalance: 120, pointsConvertedBalance: 0 });
  api.get('/me/coupons', []);
  api.get('/me/notifications', []);
  api.get('/config/public', { aiAdvisorEnabled: false });
  api.get('/dealer/me', { status: 'NONE', isDealer: false });
  api.get('/orders', { data: [], meta: { page: 1, limit: 20, total: 0 } });
  return me;
}

test('dòng 18: từ Cá nhân bấm Chờ thanh toán, Đang xử lý, Đang giao, Đã giao thì mỗi mục chỉ có đơn đúng trạng thái', async ({ page, api }) => {
  await seedSession(page);
  mockAccountHub(api, () => 'Nguyễn Văn An');
  const orders = [
    makeOrder({ code: 'TUBU-CHO-TT', status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER' }),
    makeOrder({ code: 'TUBU-DA-XN', status: 'CONFIRMED' }),
    makeOrder({ code: 'TUBU-DANG-GIAO', status: 'SHIPPING' }),
    makeOrder({ code: 'TUBU-DA-GIAO', status: 'DELIVERED' }),
  ];
  // Lọc như orders.service: `status` khớp một trạng thái, `group=processing` gồm CONFIRMED và PACKED.
  api.get('/orders', ({ call }) => {
    const status = call.query.get('status');
    const group = call.query.get('group');
    const data = orders.filter((o) => (status ? o.status === status : group === 'processing' ? o.status === 'CONFIRMED' || o.status === 'PACKED' : true));
    return { data, meta: { page: 1, limit: 20, total: data.length } };
  });
  api.get('/orders/me/returns', []);

  const sections = [
    { tile: /^Chờ thanh toán/, tab: /Chờ thanh toán/, code: 'TUBU-CHO-TT', badge: 'Chờ thanh toán' },
    { tile: /^Đang xử lý/, tab: /Đang xử lý/, code: 'TUBU-DA-XN', badge: 'Đã xác nhận' },
    { tile: /^Đang giao/, tab: /Đang giao/, code: 'TUBU-DANG-GIAO', badge: 'Đang giao' },
    { tile: /^Đã giao/, tab: /Đã giao/, code: 'TUBU-DA-GIAO', badge: 'Giao thành công' },
  ];
  for (const s of sections) {
    await page.goto('/tai-khoan');
    await page.getByRole('main').getByRole('link', { name: s.tile }).first().click();
    await expect(page.getByRole('tab', { name: s.tab })).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
    const card = page.getByTestId('order-card');
    await expect(card).toHaveCount(1);
    await expect(card.getByRole('link', { name: `Đơn ${s.code}` })).toBeVisible();
    await expect(card.getByText(s.badge, { exact: true })).toBeVisible();
  }
});

test('dòng 22: đi từ Đơn đã giao, bấm Đánh giá, chọn sao, viết chữ, thêm ảnh thì gửi đúng đơn và báo đã gửi', async ({ page, api, request }) => {
  test.setTimeout(90_000);
  const p = await firstProduct(request);
  assertProductOnCi(p, 'sản phẩm để đánh giá');
  test.skip(!p, 'DB e2e chưa có sản phẩm nào');
  const code = 'TUBU-DA-GIAO-22';
  const orderId = 'ord-dong-22';
  const delivered: OrderState = {
    key: 'dong-22',
    name: 'Đã giao, chờ đánh giá',
    ready: async () => {},
    world: () => ({
      order: {
        ...makeOrder({ code, status: 'DELIVERED', items: [itemOf(1, { productName: 'Nước rửa chén thử', productSlug: p!.slug, reviewable: true })] }),
        id: orderId,
        pendingReviewCount: 1,
      } as OrderDTO & Record<string, unknown>,
      returns: [],
      refunds: [],
    }),
  };
  await mockOrderWorld(api, page, 'web', delivered, Date.now());
  api.get('/flash-sales/active', []);
  api.get(`/products/${p!.slug}`, { variations: p!.variations });
  api.get(`/products/${p!.slug}/related`, []);
  api.get(`/products/${p!.slug}/bought-together`, []);
  api.get('/products/for-you', []);
  api.get(`/products/${p!.slug}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [], nextCursor: null });
  api.get(`/products/${p!.slug}/reviews/can-review`, {
    canReview: true, reason: null, rewardAvailable: true, purchaseCount: 1, reviewableOrders: [{ orderId, code, deliveredAt: new Date().toISOString() }], myReviews: [],
  });
  api.post(`/products/${p!.slug}/reviews`, { id: 'rv-22', updated: false, pointsEarned: 0, awaitingApproval: true });
  api.allowUnmocked('GET /me/coupons', 'GET /affiliate/me', 'GET /cart', 'GET /me/wallet', 'GET /me/wishlist/ids', 'POST /events', 'POST /affiliate/touch');

  await page.goto('/tai-khoan/don-hang?tab=delivered');
  await page.getByRole('link', { name: `Đánh giá (1 SP) của đơn ${code}` }).click({ timeout: 20_000 });
  await expect(page).toHaveURL(new RegExp(`/tai-khoan/don-hang/${code}`));
  await page.locator('a[href*="#danh-gia"]').filter({ visible: true }).first().click({ timeout: 20_000 });
  const form = page.getByRole('form', { name: 'Viết đánh giá' });
  await expect(form).toBeVisible({ timeout: 30_000 });
  await form.getByRole('radio', { name: '4 sao' }).click();
  await form.locator('textarea').fill('Dùng êm tay');
  await form.locator('input[type="file"][accept="image/*"]').setInputFiles({ name: 'anh.png', mimeType: 'image/png', buffer: noisePng() });
  await expect(form.getByRole('img', { name: 'Ảnh đánh giá 1' })).toBeVisible({ timeout: 20_000 });
  const posted = api.waitForCall('POST', `/products/${p!.slug}/reviews`);
  await form.getByRole('button', { name: 'Gửi đánh giá' }).click();
  const body = (await posted).body as { rating: number; comment: string; orderId: string; images: string[] };
  expect(body).toMatchObject({ rating: 4, comment: 'Dùng êm tay', orderId });
  expect(body.images).toHaveLength(1);
  expect(body.images[0]).toMatch(/^data:image\//);
  await expect(page.getByText('Đã gửi. Ảnh đang chờ Tubu duyệt, duyệt xong đánh giá sẽ hiện.').filter({ visible: true }).first()).toBeVisible();
});

test.describe('đăng nhập xong thấy tên ở Cá nhân', () => {
  const NAME = 'Lê Thị Đăng Nhập';
  const USER = { id: 'u1', fullName: NAME, avatarUrl: null, role: 'CUSTOMER', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0, referralCode: 'AN123' };

  function mockSignIn(api: MockApi) {
    let signedIn = false;
    mockAccountHub(api, () => NAME);
    api.post('/auth/refresh', () => (signedIn ? { accessToken: 'e2e-token', user: USER } : reply(401, { message: 'Chưa đăng nhập' })));
    api.get('/config/public', { emailLoginConfigured: true, googleLoginConfigured: false, loginZaloFirst: true });
    const enter = () => {
      signedIn = true;
      return { accessToken: 'e2e-token', refreshToken: '', user: USER };
    };
    api.post('/auth/email-otp/request', { email: 'an@tubu.vn', resendAfterSec: 60, expiresInSec: 600 });
    api.post('/auth/email-otp/verify', enter);
    api.post('/auth/zalo-oauth', enter);
  }

  test('dòng 25: đăng nhập bằng email rồi về Cá nhân thấy tên tài khoản', async ({ page, api }) => {
    mockSignIn(api);
    await page.goto('/dang-nhap?returnTo=%2Ftai-khoan');
    await expect(page.getByRole('heading', { level: 1, name: 'Đăng nhập' })).toBeVisible();
    // Bản build có Zalo thì form Email nằm sau liên kết "Dùng email".
    if ((await page.getByRole('button', { name: 'Đăng nhập với Zalo' }).count()) > 0) await page.getByRole('button', { name: 'Dùng email' }).click();
    await page.getByLabel('Email').fill('an@tubu.vn');
    await page.getByRole('button', { name: 'Nhận mã qua Email' }).click();
    await page.getByLabel('Mã đăng nhập').pressSequentially('246810');
    await page.waitForURL(/\/tai-khoan$/, { timeout: 20_000 });
    await expect(page.getByRole('main').getByText(NAME)).toBeVisible();
  });

  test('dòng 24: Zalo (giả lập) trả khách về thì quay đúng trang đang xem và tên hiện ở Cá nhân', async ({ page, api }) => {
    mockSignIn(api);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_zalo_attempts', JSON.stringify([{ state: 'e2e-state', verifier: 'e2e-verifier', at: Date.now(), to: '/tai-khoan', link: null }]));
      } catch {
        // không có localStorage: callback báo lỗi và ca này đỏ ở bước chờ URL
      }
    });
    await page.goto('/dang-nhap/callback?code=e2e-code&state=e2e-state');
    await page.waitForURL(/\/tai-khoan$/, { timeout: 20_000 });
    await expect(page.getByRole('main').getByText(NAME)).toBeVisible();
    expect(api.callsTo('POST', '/auth/zalo-oauth')).toHaveLength(1);
  });
});

test('dòng 26: sửa tên rồi mở lại vẫn còn; chữ cỡ Lớn không làm trang Hồ sơ, Cài đặt, Cá nhân tràn ngang', async ({ page, api }) => {
  await seedSession(page);
  let fullName = 'Nguyễn Văn An';
  const me = mockAccountHub(api, () => fullName);
  api.patch('/me', ({ call }) => {
    fullName = (call.body as { fullName: string }).fullName;
    return me();
  });
  api.get('/me/notifications/prefs', { notifyPromo: true, notifyGarden: true });

  await page.goto('/tai-khoan/ho-so');
  const name = page.getByLabel('Họ và tên');
  await expect(name).toHaveValue('Nguyễn Văn An');
  await name.fill('Nguyễn Thị Phương Thảo Nguyên');
  await page.getByRole('button', { name: 'Lưu thay đổi' }).click();
  await expect(page.getByText('Đã cập nhật hồ sơ')).toBeVisible();
  await page.reload();
  await expect(name).toHaveValue('Nguyễn Thị Phương Thảo Nguyên');

  await page.goto('/tai-khoan/cai-dat');
  await page.getByRole('radio', { name: /Lớn/ }).click();
  await expect(page.locator('html')).toHaveCSS('font-size', '18px');
  await noSideScroll(page);
  for (const path of ['/tai-khoan/ho-so', '/tai-khoan']) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveCSS('font-size', '18px');
    await expect(page.getByRole('main')).toBeVisible();
    await noSideScroll(page);
  }
  await expect(page.getByRole('main').getByText('Nguyễn Thị Phương Thảo Nguyên')).toBeVisible();
});

test('dòng 28: khách đã đăng nhập đổi một mã ngay ở tab Đổi quà thì gửi một lượt đổi và báo mã đã vào ví', async ({ page, api }) => {
  await seedSession(page);
  mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An', pointsBalance: 40_000 }));
  api.get('/flash-sales/active', []);
  mockCollectable(api);
  mockWallet(api);
  mockRewardsCatalog(api);
  api.get('/me/loyalty/rewards/mine', []);
  api.post('/me/loyalty/rewards/:id/redeem', {
    success: true, message: 'ok', pointsSpent: 20_000, remainingPoints: 20_000,
    redemption: {
      id: 'red-1', giftId: 'reward-freeship', giftKind: 'VOUCHER', giftName: 'Miễn phí vận chuyển', pointsCost: 20_000, status: 'FULFILLED', code: null,
      claimExpiresAt: null, claimPoint: null, fulfilledAt: null, cancelledAt: null, cancelReason: null, refundedPoints: null, couponCode: 'FREESHIP-L2',
      createdAt: new Date().toISOString(),
    },
    coupon: { code: 'FREESHIP-L2', type: 'FREESHIP', value: 0, minOrder: 99_000, maxDiscount: null, endAt: '2027-01-31T16:59:59.000Z' },
  });
  api.allowUnmocked('POST /events');

  await page.goto('/uu-dai?tab=rewards');
  await expect(hubTab(page, 'Đổi quà')).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
  await hubPanel(page, 'Đổi quà').getByRole('button', { name: 'Đổi' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Xác nhận đổi quà' });
  await dialog.getByRole('button', { name: 'Xác nhận đổi' }).click();
  await expect(page.getByText('Mã FREESHIP-L2 đã vào ví mã giảm giá')).toBeVisible();
  const posts = api.callsTo('POST', '/me/loyalty/rewards/:id/redeem');
  expect(posts).toHaveLength(1);
  expect(posts[0]!.path).toBe('/me/loyalty/rewards/reward-freeship/redeem');
  await expect(page.getByRole('link', { name: 'Xem ví mã' })).toHaveAttribute('href', /^\/kho-qua\/cua-toi\?.*FREESHIP-L2/);
});

test.describe('vòng quay', () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seedSession(page);
  });

  test('dòng 29: quay một lượt thì còn đúng 2, nhận lượt của nhiệm vụ thì cộng 1 và nhiệm vụ đó ẩn đi', async ({ page, api }) => {
    mockBuyer(api);
    mockWheel(api);
    const mission = (kind: 'claim' | 'done') => ({
      code: 'FOLLOW_SHOPEE_PINEBOO', title: 'Follow Shopee Pineboo', url: 'https://shopee.vn/pineboo', sub: '+1 lượt', kind, label: kind === 'claim' ? 'Nhận +1 lượt' : 'Đã nhận', waitMs: 0,
    });
    const state = (tickets: number, kind: 'claim' | 'done') => {
      const base = wheelState(tickets, 0);
      return { ...base, me: { ...base.me, groups: [{ title: 'Shopee · Ưu tiên', collapsed: false, items: [mission(kind)] }] } };
    };
    api.post('/event-wheel/events/christmas-2026/enter', state(3, 'claim'));
    api.post('/event-wheel/events/christmas-2026/spin', {
      result: { id: 's1', prizeId: 'p0', label: '50 Điểm Xanh', type: 'POINTS', line: 'Điểm Xanh đã cộng vào tài khoản của bạn.' },
      state: state(2, 'claim'),
    });
    api.post('/event-wheel/missions/FOLLOW_SHOPEE_PINEBOO/claim', state(3, 'done'));

    await page.goto('/quay-qua');
    await page.getByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' }).click({ timeout: 60_000 });
    const dialog = page.getByRole('dialog', { name: '50 Điểm Xanh' });
    // Nút này chỉ đóng hộp kết quả, không quay thêm.
    await dialog.getByRole('button', { name: 'Quay tiếp · còn 2 lượt' }).click({ timeout: 15_000 });
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'QUAY NGAY. Còn 2 lượt' })).toBeVisible();

    const claim = page.getByRole('button', { name: 'Nhận lượt Pineboo trên Shopee' });
    await claim.click();
    await expect(page.getByRole('button', { name: 'QUAY NGAY. Còn 3 lượt' })).toBeVisible();
    await expect(page.getByText('Đã cộng 1 lượt quay cho bạn.')).toBeVisible();
    await expect(claim).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Nhiệm vụ' }).getByRole('listitem')).toHaveCount(0);
    expect(api.callsTo('POST', '/event-wheel/events/christmas-2026/spin')).toHaveLength(1);
  });

  test('dòng 30: túi quà ở /quay-qua hiện hình món trúng, hạn nhận và nút nhận quà', async ({ page, api }) => {
    mockBuyer(api);
    const imageUrl = `data:image/png;base64,${noisePng(64).toString('base64')}`;
    api.get('/event-wheel/active', { slug: null });
    api.get('/event-wheel/gifts', { gifts: wheelState(0, 0).me.gifts.map((g) => ({ ...g, imageUrl })) });
    await page.goto('/quay-qua');
    const bag = page.getByRole('heading', { name: 'Túi quà của tôi' }).locator('..');
    await expect(bag).toContainText('Ly tre Pineboo', { timeout: 60_000 });
    await expect(bag).toContainText('Còn 7 ngày để nhận');
    await expect(bag.locator(`img[src="${imageUrl}"]`)).toBeVisible();
    await expect(bag.getByRole('button', { name: 'Nhận quà ngay' })).toBeEnabled();
  });

  test('dòng 30: Quà của tôi hiện cả quà trúng ở vòng quay lẫn mã đã đổi, không tràn ngang; nhận quà thì mở giỏ', async ({ page, api }, testInfo) => {
    mockBuyer(api);
    api.get('/event-wheel/gifts', { gifts: wheelState(0, 0).me.gifts });
    api.post('/event-wheel/gifts/c1/cart', { ok: true });
    api.get('/me/loyalty/rewards/mine', [
      {
        id: 'red-dai', giftId: 'reward-freeship', giftKind: 'VOUCHER', giftName: 'Miễn phí vận chuyển', pointsCost: 20_000, status: 'FULFILLED', code: null,
        claimExpiresAt: null, claimPoint: null, fulfilledAt: null, cancelledAt: null, cancelReason: null, refundedPoints: null,
        couponCode: MA_DAI, couponEndAt: '2099-12-31T05:00:00.000Z', couponUsed: false, createdAt: '2026-12-17T03:00:00.000Z',
      },
    ]);
    await page.goto('/kho-qua/cua-toi');
    const bag = page.getByRole('heading', { name: 'Túi quà của tôi' }).locator('..');
    await expect(bag).toContainText('Ly tre Pineboo', { timeout: 60_000 });
    await expect(bag).toContainText('Còn 7 ngày để nhận');
    await expect(page.locator('[data-redemption]').getByText(MA_DAI)).toBeVisible();
    await expect(page.getByText('Bạn chưa đổi quà nào')).toHaveCount(0);
    await noSideScroll(page);
    await testInfo.attach(`man-qua-cua-toi-${page.viewportSize()!.width}.png`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    const taken = api.waitForCall('POST', '/event-wheel/gifts/c1/cart');
    await bag.getByRole('button', { name: 'Nhận quà ngay' }).click();
    expect((await taken).body).toMatchObject({ on: true });
    await expect(page).toHaveURL(/\/gio-hang$/);
  });
});

test('dòng 36: Mở nhóm ngay, mời bạn; người được mời mở đúng nhóm và biết còn mấy suất, giảm bao nhiêu', async ({ page, api }) => {
  await seedSession(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: { url?: string }) => {
        sessionStorage.setItem('e2e-shared-url', data.url ?? '');
      },
    });
  });
  const card = productCard(seedCatalog()[0]!);
  const group = (over: Record<string, unknown>) => ({
    id: 'g36', product: { name: card.name, slug: card.slug, thumbnail: null }, targetSize: 3, currentSize: 1, unitPrice: 85_000, basePrice: 100_000,
    discountPct: 15, status: 'OPEN', expiresAt: new Date(Date.now() + 40 * 3_600_000).toISOString(), joined: false, isOwner: false, ...over,
  });
  let opened = false;
  mockSession(api, makeUser({ id: 'u1', fullName: 'Người Mở Nhóm', referralCode: 'AN123' }));
  api.get('/flash-sales/active', []);
  api.get('/products', { data: [card], meta: { page: 1, limit: 8, total: 1 } });
  api.get('/group-buy', () => (opened ? [group({ joined: true, isOwner: true })] : []));
  api.get('/group-buy/g36', () => group({ joined: true, isOwner: true }));
  api.post('/group-buy', () => {
    opened = true;
    return { id: 'g36' };
  });
  api.allowUnmocked('POST /events', 'POST /affiliate/touch');

  await page.goto('/mua-chung');
  await page.getByRole('button', { name: `Mở nhóm ngay cho ${card.name}` }).click({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/mua-chung\/g36/);
  expect(api.callsTo('POST', '/group-buy')[0]!.body).toEqual({ productId: card.id });
  await expect(page.getByText('cần thêm 2 người')).toBeVisible();
  await page.getByRole('button', { name: 'Mời bạn bè' }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('e2e-shared-url'))).toContain('/mua-chung/g36');
  const shared = new URL((await page.evaluate(() => sessionStorage.getItem('e2e-shared-url')))!);

  // Người được mời: tài khoản khác, chưa ở trong nhóm.
  mockSession(api, makeUser({ id: 'u2', fullName: 'Người Được Mời' }));
  api.get('/group-buy', [group({})]);
  api.get('/group-buy/g36', group({}));
  await page.goto(`${shared.pathname}${shared.search}`);
  await expect(page.getByText('Bạn được mời vào nhóm này')).toBeVisible();
  await expect(page.getByRole('article').getByText(card.name, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Còn 2 suất · Tiết kiệm/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tham gia mua chung (−15%)' })).toBeVisible();

  // Trang danh sách cũng ghi còn thiếu mấy người và giảm bao nhiêu.
  await page.goto('/mua-chung');
  await expect(page.getByText('Còn thiếu 2 người')).toBeVisible();
  await expect(page.getByText('−15%', { exact: true })).toBeVisible();
});

test('dòng 37: đổi rác tới bước cuối thấy đổi món gì, bao nhiêu điểm và địa chỉ nơi mang tới', async ({ page, api }) => {
  await seedSession(page);
  const user = { id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER', pointsBalance: 9000, pointsConvertedBalance: 0, walletBalance: 0 };
  const item = {
    id: 'item-carton', code: 'CARTON', name: 'Thùng carton', unitLabel: 'thùng', unitsPerPoint: 1, pointsPerGroup: 1000, dropsPerUnit: 0, dailyCapQty: 10,
    monthlyCapQty: 20, status: 'ACTIVE', prepInstructions: 'Gấp phẳng, bỏ băng keo', imageUrl: null, gramsPerUnit: null, hazardous: false, sortOrder: 1,
    monthRemainingQty: 20, dayRemainingQty: 10,
  };
  api.post('/auth/refresh', { accessToken: 'e2e-token', user });
  api.get('/me', user);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 200_000, itemCount: 0 });
  api.get('/config/public', { freeshipThreshold: 500_000, waste: { enabled: true, dropoff: true, mailin: true, pickup: false } });
  api.get('/waste/me', {
    programmeEnabled: true, eligibility: 'OK', blocked: false, shipLockedAt: null, laneFlags: { dropoff: true, mailin: true, pickup: false },
    parcelLimits: { maxWeightKg: 10, maxEdgeCm: 60 }, balance: { pointsBalance: 9000, pointsConvertedBalance: 0, redeemablePoints: 9000 },
    monthUsage: { capMonthKey: '2026-12', pointsUsed: 0, pointsCap: 200_000 }, impactGrams: 0,
    thresholds: { mailinMinPoints: 15_000, pickupMinPoints: 10_000, maxOpenRequests: 3 }, items: [item], openRequests: [], deskPoints: [],
  });
  api.get('/waste/catalogue', [item]);
  api.get('/waste/requests', []);
  api.get('/waste/points', [
    {
      id: 'pt-1', kind: 'PARTNER', name: 'Đại lý Cô Ba', addressLine: '12 Lê Lợi', provinceCode: '79', provinceName: 'TP.HCM', communeCode: '26734',
      communeName: 'Phường Bến Thành', lat: 10.77, lng: 106.7, phone: '0901234567', openingHours: { MON: [{ open: '08:00', close: '18:00' }] },
      acceptedItemIds: ['item-carton'], perkText: null, quotaFull: false, distanceKm: null,
    },
  ]);
  api.get('/geo/provinces', [{ code: '79', name: 'TP.HCM' }]);
  api.post('/waste/preview', {
    estimatedPoints: 2000, estimatedDrops: 0, estimatedGrams: null, pointsValueVnd: 2000, blocks: [], feeEstimate: null, itemCaps: [], pointsMonthRemaining: 198_000,
  });

  api.allowUnmocked('GET /me/loyalty/rewards', 'GET /waste/rules', 'POST /events');
  const address = '12 Lê Lợi, Phường Bến Thành, TP.HCM';
  await page.goto('/doi-rac/tao');
  await expect(page.getByText('Thùng carton').first()).toBeVisible({ timeout: 20_000 });
  const plus = page.getByRole('button', { name: 'Tăng số lượng' });
  await plus.click();
  await plus.click();
  await expect(page.getByText('Điểm tạm tính 2.000 điểm').filter({ visible: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByRole('radio', { name: /Mang tới điểm nhận/ }).click();
  await page.getByRole('button', { name: 'Chọn điểm nhận' }).click();
  await expect(page.getByText(address).filter({ visible: true }).first()).toBeVisible();
  await page.getByRole('radio', { name: /Đại lý Cô Ba/ }).click();
  await page.getByRole('button', { name: 'Chọn điểm này' }).click();
  await expect(page.getByText('Bước 2/2: Chọn cách giao')).toBeVisible();
  await expect(page.getByText(address).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tạo yêu cầu' })).toBeVisible();
});

test('dòng 38: điểm danh báo đúng điểm và giọt vừa cộng, tải lại vẫn khoá và chỉ gửi một lần', async ({ page, api }) => {
  await seedSession(page);
  await page.addInitScript(() => localStorage.setItem('tubu_garden_hint_seen', '1'));
  mockTourWorld(api, tourUser());
  SETUPS['/game']!(api);
  let done = false;
  api.get('/game/profile', () => ({
    totalSeeds: done ? 1260 : 1250, streakDays: done ? 3 : 2, treeStage: 1, treeHealth: 'HEALTHY', streakFreezes: 1,
    lastDewAt: new Date().toISOString(), lastCheckInAt: done ? new Date().toISOString() : null,
    ecoImpact: { progress: 600, target: 1000, treeType: 'Cây Sưa', treesPlanted: 2 }, streakFreezeCost: 80, treePointsPrice: 20_000, spinCostPoints: 10,
  }));
  api.get('/me/daily-check-in', () => ({
    checkedInToday: done, pointsDone: done, waterDone: done, streakDays: done ? 3 : 2, currentCycleDay: 3, todayPoints: done ? 0 : 1000, todayWater: done ? 0 : 10, rewards: [],
  }));
  api.post('/me/daily-check-in', () => {
    done = true;
    return {
      points: { success: true, cycleDay: 3, streakDays: 3, pointsEarned: 1000, totalPoints: 2000, message: '' },
      water: { seedsEarned: 10, streakDays: 3, totalSeeds: 1260, streakFrozeUsed: false, bonusNote: '' },
      alreadyDone: false,
      pending: [],
    };
  });
  api.allowUnmocked('GET /auth/me', 'GET /game/season-pass');

  const action = page.getByRole('button', { name: /^(Điểm danh|Nhận Điểm Xanh hôm nay)/ });
  await page.goto('/vuon-xanh');
  await action.first().click({ timeout: 20_000 });
  await expect(page.getByRole('status').getByText('+1.000 Điểm Xanh · +10 giọt nước')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('garden-checkin-done')).toBeVisible({ timeout: 20_000 });
  await expect(action).toHaveCount(0);
  expect(api.callsTo('POST', '/me/daily-check-in')).toHaveLength(1);
});

test('dòng 49: tắt hẳn mạng rồi bấm Đặt hàng thì báo rõ; bật mạng, bấm lại chỉ ra một đơn', async ({ page, api, context }) => {
  await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve());
  const orders = new Map<string, OrderDTO>();
  api.post('/checkout/place-order', ({ call }) => {
    const key = call.headers['idempotency-key']!;
    const order = orders.get(key) ?? { ...placedOrderFor(call.body as Record<string, unknown>), id: `id-${orders.size}`, code: SHORT_COD };
    orders.set(key, order);
    return order;
  });
  let offline = false;
  const droppedKeys: string[] = [];
  // Lời gọi đã mock không đi ra mạng nên `setOffline` không chặn được: chặn tay trong lúc mất mạng.
  await page.route('**/api/checkout/place-order', async (route) => {
    if (route.request().method() !== 'POST' || !offline) return route.fallback();
    droppedKeys.push(route.request().headers()['idempotency-key']!);
    return route.abort('internetdisconnected');
  });

  await page.goto('/thanh-toan');
  const place = page.getByRole('button', { name: /^(Đặt hàng|Thử lại) · / }).filter({ visible: true });
  await expect(place).toBeEnabled({ timeout: 20_000 });
  offline = true;
  await context.setOffline(true);
  await place.click();
  const alert = page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({ visible: true });
  await expect(alert.filter({ hasText: 'Mất kết nối. Kiểm tra mạng rồi thử lại nhé.' })).toBeVisible();
  expect(droppedKeys).toHaveLength(1);
  expect(orders.size).toBe(0);

  offline = false;
  await context.setOffline(false);
  await expect(place).toBeEnabled({ timeout: 20_000 });
  await place.click();
  await expect(page.getByText('Cảm ơn bạn đã chọn Tubu').filter({ visible: true })).toBeVisible({ timeout: 15_000 });
  expect(api.callsTo('POST', '/checkout/place-order')).toHaveLength(1);
  expect(api.callsTo('POST', '/checkout/place-order')[0]!.headers['idempotency-key']).toBe(droppedKeys[0]);
  expect(orders.size).toBe(1);
});

test('dòng 56: chi tiết đơn có khối Cần hỗ trợ với nút gọi đúng hotline', async ({ page, api }) => {
  const confirmed = STATES.find((s) => s.key === 'confirmed')!;
  const world = await mockOrderWorld(api, page, 'web', confirmed, Date.now());
  await page.goto(`/tai-khoan/don-hang/${world.order.code}`);
  const support = page.getByRole('region', { name: 'Cần hỗ trợ?' });
  await expect(support.locator('a[href="tel:0984606774"]')).toBeVisible({ timeout: 20_000 });
});
