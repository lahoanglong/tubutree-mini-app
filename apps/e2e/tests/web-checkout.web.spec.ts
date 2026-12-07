import { expect, reply, test, type MockApi } from './support/mock-api';

/**
 * Web khách: thanh toán bằng Ví Tubu, mua một phần giỏ và số dư làm mới sau khi đặt (R2-BUYERWEB-2/3/5/6).
 * Mọi lời gọi /api/** từ trình duyệt đi qua mock (fixture `api`), nên spec không cần dữ liệu DB; chỉ phần Next gọi API
 * phía server (chân trang) vẫn đi tới API thật như các smoke khác. Host phải là localhost (baseURL) vì middleware coi
 * nhãn đầu của Host là subdomain gian hàng.
 */

const TUBU = { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' };
const ADDR = {
  id: 'a1', recipient: 'Nguyễn Văn An', phone: '0912345678', province: 'Hà Nội', district: '', ward: 'Phường Ba Đình',
  street: '12 Phố Huế', provinceCode: '84_VN01', districtCode: '', wardCode: '84_VN01_00004', isDefault: true,
};
const LINES = [
  { id: 'i1', variationId: 'v1', productName: 'Dầu gội bồ kết hữu cơ', variationName: '500ml', slug: 'dau-goi', thumbnail: null, unitPrice: 150000, quantity: 1, stock: 8, total: 150000, fulfiller: TUBU },
  { id: 'i2', variationId: 'v2', productName: 'Xà phòng thảo mộc', variationName: '100g', slug: 'xa-phong', thumbnail: null, unitPrice: 50000, quantity: 2, stock: 5, total: 100000, fulfiller: TUBU },
];

interface Balances {
  wallet: number;
  points: number;
}

function mockBuyer(api: MockApi, balances: Balances, opts: { coupons?: unknown[] } = {}) {
  const user = () => ({
    id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
    pointsBalance: balances.points, pointsConvertedBalance: 0, walletBalance: balances.wallet,
  });
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: user() }));
  api.get('/me', () => user());
  api.get('/me/addresses', [ADDR]);
  api.get('/me/coupons', opts.coupons ?? []);
  // Danh sách đơn rỗng có kệ món bán chạy; ca đặt đơn đi qua trang này nên kệ có thể kịp gọi trước khi rời trang.
  api.get('/products', { data: [], meta: { page: 1, limit: 30, total: 0 } });
  api.get('/config/public', { freeshipThreshold: 500000 });
  api.get('/cart', () => {
    const subtotal = LINES.reduce((s, l) => s + l.total, 0);
    return { items: LINES, couponCode: null, subtotal, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 3 };
  });
  api.post('/checkout/quote', ({ call }) => {
    const ids = (call.body as { itemIds?: string[] }).itemIds;
    const subtotal = LINES.filter((l) => !ids || ids.includes(l.id)).reduce((s, l) => s + l.total, 0);
    return {
      subtotal, discount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee: 30000, total: subtotal + 30000,
      pointsEarned: 0, pointsBalance: balances.points, redeemablePoints: balances.points,
    };
  });
  api.get('/orders', { data: [], meta: { page: 1, limit: 20, total: 0 } });
  api.get('/me/loyalty', { tier: { name: 'Hạt Giống' }, pointsBalance: balances.points, pointsConvertedBalance: 0 });
  api.get('/me/notifications', []);
  api.get('/auth/me', () => ({ ...user(), ownsBrand: false }));
  api.get('/dealer/me', { status: 'NONE', isDealer: false });
  api.get('/me/purchased-items', { items: [], nextCursor: null });
  api.get('/me/new-customer-offer', { isNewCustomer: false, welcomeVoucher: null });
}

test.describe('Web khách: thanh toán', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: spec vẫn chạy, chỉ không có phiên khôi phục
      }
    });
  });

  for (const vp of [{ width: 1366, height: 768 }, { width: 1280, height: 720 }]) {
    test(`${vp.width}×${vp.height}: mở bảng mã giảm giá dài thì nút Đặt hàng (kèm tổng) nằm trong khung nhìn ngay từ đầu trang và khi cuộn`, async ({ page, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'Web Customer', 'Cột tóm tắt dính chỉ có ở máy tính');
      const coupons = [1, 2, 3, 4, 5, 6].map((n) => ({ code: `GIAM${n}0K`, type: 'FIXED', value: n * 10000, minOrder: 100000, maxDiscount: null, endAt: '2026-12-31T05:00:00Z' }));
      mockBuyer(api, { wallet: 0, points: 0 }, { coupons });
      api.post('/checkout/coupon-previews', { previews: [] });
      await page.setViewportSize(vp);
      await page.goto('/thanh-toan');
      await page.getByRole('button', { name: /Chọn mã/ }).click();
      await expect(page.getByText('GIAM10K').first()).toBeVisible();
      const place = page.getByRole('button', { name: /^Đặt hàng/ });
      // Đầu trang (chưa cuộn): khung tóm tắt chưa dính vào thanh đầu nên đáy khung phải đã nằm trong màn.
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expect(place).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('button', { name: /^Đặt hàng/ })).toBeVisible();
      // Cuộn vừa đủ để khung dính vào dưới thanh đầu: nút vẫn trong khung nhìn.
      await page.evaluate(() => window.scrollTo(0, 400));
      await expect(place).toBeInViewport({ ratio: 1 });
    });
  }

  test('1280: cây trợ năng của thanh toán và giỏ hàng có tổng tiền kèm số (dòng cạnh nút không bị aria-hidden)', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer', 'Dòng tổng cạnh nút chỉ có từ lg');
    mockBuyer(api, { wallet: 0, points: 0 });
    api.post('/checkout/coupon-previews', { previews: [] });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/thanh-toan');
    await expect(page.getByRole('button', { name: /^Đặt hàng/ })).toBeVisible();
    // Nút hiện trước khi báo giá về: chờ tới khi cây có số tiền rồi mới so.
    await expect.poll(() => page.getByRole('main').ariaSnapshot()).toMatch(/280\.000đ/);
    const checkout = await page.getByRole('main').ariaSnapshot();
    expect(checkout).toMatch(/Tổng cộng/);
    expect(checkout.match(/Tổng cộng/g)).toHaveLength(1);

    await page.goto('/gio-hang');
    await expect(page.getByRole('link', { name: /^Thanh toán \(/ })).toBeVisible();
    await expect.poll(() => page.getByRole('main').ariaSnapshot()).toMatch(/250\.000đ/);
    const cart = await page.getByRole('main').ariaSnapshot();
    // Giỏ không giảm gì: số cạnh nút ghi "Tạm tính" (chưa gồm phí giao nên không gọi "Tổng"), hàng tạm tính phía trên gộp vào nên chỉ còn một.
    expect(cart).toMatch(/Tạm tính/);
    expect(cart.match(/Tạm tính/g)).toHaveLength(1);
  });

  test('1280: khách chưa có địa chỉ, nút Đặt hàng bấm được để chỉ chỗ thiếu và lý do nằm ngay cạnh nút, trong màn (K2 c)', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer', 'Khung tóm tắt có nút Đặt hàng riêng chỉ từ lg');
    mockBuyer(api, { wallet: 0, points: 0 });
    api.get('/me/addresses', []);
    // Sổ địa chỉ trống thì form thêm địa chỉ tự mở và tải danh sách tỉnh.
    api.get('/geo/provinces', []);
    api.post('/checkout/coupon-previews', { previews: [] });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/thanh-toan');
    const part = page.locator('[data-mini-part="place-order"]');
    const place = part.getByRole('button', { name: /^Đặt hàng/ });
    await expect(place).toBeVisible();
    await expect(place).toBeEnabled();
    const reason = part.getByRole('status').filter({ hasText: 'Chọn địa chỉ giao hàng để đặt hàng.' });
    await expect(reason).toBeVisible();
    await expect(reason).toBeInViewport({ ratio: 1 });
    // Khung không dính ở khổ này; lý do nằm sát dưới nút (không cách xa vài trăm px).
    const [b, r] = await Promise.all([place.boundingBox(), reason.boundingBox()]);
    expect(r!.y - (b!.y + b!.height)).toBeLessThan(24);
    expect(r!.y).toBeGreaterThanOrEqual(b!.y + b!.height - 1);
    // Bấm nút không đặt đơn: báo thiếu địa chỉ ngay dưới khối địa chỉ.
    await place.click();
    await expect(page.locator('#checkout-address-error')).toBeVisible();
    expect(api.callsTo('POST', '/checkout/place-order')).toHaveLength(0);
  });

  test('375: thanh toán, giỏ hàng, tài khoản, Kho quà không tràn ngang', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer', 'đặt khổ 375 trong một project');
    mockBuyer(api, { wallet: 0, points: 1681 });
    api.post('/checkout/coupon-previews', { previews: [] });
    const longLines = LINES.map((l, i) => ({ ...l, productName: `Sản phẩm số ${i + 1} dầu gội bồ kết hữu cơ` }));
    api.get('/cart', { items: longLines, couponCode: null, subtotal: 250000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 3 });
    api.get('/me/loyalty/rewards', { pointsBalance: 0, pointsConvertedBalance: 0, lockedPoints: 0, redeemablePoints: 0, giftClaimDays: 60, claimPoint: null, rewards: [] });
    await page.setViewportSize({ width: 375, height: 812 });
    for (const path of ['/thanh-toan', '/gio-hang', '/tai-khoan', '/kho-qua']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(800);
      const wide = await page.evaluate(() => {
        const w = window.innerWidth;
        const bad = [...document.querySelectorAll('body *')]
          .filter((el) => el.getBoundingClientRect().right > w + 0.5 && getComputedStyle(el).position !== 'fixed')
          .slice(0, 4)
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`);
        return { scrollWidth: document.documentElement.scrollWidth, w, bad };
      });
      expect(wide.scrollWidth, `${path} tràn ngang: ${JSON.stringify(wide)}`).toBeLessThanOrEqual(wide.w);
    }
  });

  test('đặt đơn bằng Ví Tubu rồi số dư ở Tài khoản giảm ngay, không chờ làm mới trang', async ({ page, api }) => {
    const balances: Balances = { wallet: 500000, points: 0 };
    mockBuyer(api, balances);
    const placedOrder = (total: number, paymentMethod: string) => ({
      id: 'n1', code: 'TUBU2026101499999', status: 'CONFIRMED', subtotal: 250000, discount: 0, shippingFee: 30000,
      total, paymentMethod, paymentStatus: 'PAID', createdAt: new Date().toISOString(), items: [],
    });
    api.post('/checkout/place-order', ({ call }) => {
      const body = call.body as { paymentMethod: string; expectedTotal: number };
      if (body.paymentMethod === 'WALLET') balances.wallet -= body.expectedTotal;
      return placedOrder(body.expectedTotal, body.paymentMethod);
    });
    api.get('/orders/TUBU2026101499999', () => placedOrder(280000, 'WALLET'));
    api.get('/orders/me/refunds', []);

    await page.goto('/thanh-toan');
    const wallet = page.getByRole('radio', { name: /Ví Tubu/ });
    await expect(wallet).toBeEnabled();
    await expect(page.getByText('Ví Tubu (500.000đ)')).toBeVisible();
    await wallet.check();

    const placed = api.waitForCall('POST', '/checkout/place-order');
    await page.getByRole('button', { name: 'Đặt hàng' }).click();
    const body = (await placed).body as { paymentMethod: string; expectedTotal: number };
    expect(body.paymentMethod).toBe('WALLET');
    expect(body.expectedTotal).toBe(280000);

    await expect(page.getByRole('heading', { name: 'Cảm ơn bạn đã chọn Tubu' })).toBeVisible();
    const desktop = (page.viewportSize()?.width ?? 0) >= 768;
    await expect(page.getByTestId('order-success-desktop')).toBeVisible({ visible: desktop });
    await expect(page.getByTestId('order-success-mobile')).toBeVisible({ visible: !desktop });
    // Đi bằng điều hướng phía client (không goto) để kiểm số dư mới mà không tải lại trang. Trang Tài khoản tự lấy lại /me khi mở nên ca này không bắt riêng việc thiếu invalidateBalances.
    if (desktop) await page.getByTestId('order-success-desktop').getByRole('link', { name: 'Đơn hàng', exact: true }).click();
    else await page.getByRole('button', { name: 'Theo dõi đơn' }).click();
    await expect(page).toHaveURL(/\/tai-khoan\/don-hang/);
    // Chi tiết đơn ở điện thoại không có thanh tab (như Mini App); nút lùi về trang cha bằng router.replace vì trang mở thẳng nên chưa có lịch sử trong web.
    // Cha trực tiếp của chi tiết đơn là danh sách đơn (không nhảy qua Tài khoản), nên về Tài khoản phải lùi thêm một bậc.
    if (desktop) await page.locator('a[href="/tai-khoan"]:visible').first().click();
    else {
      // Nút lùi nổi đọc trang cha từ tiêu đề trang hoặc từ khung chờ của nhóm /tai-khoan (khung chờ khai /tai-khoan): đợi tiêu đề thật khai đúng cha rồi mới bấm.
      await expect(page.locator('[data-back-href="/tai-khoan/don-hang"]')).toBeAttached();
      await page.getByRole('button', { name: 'Quay lại' }).click();
      await expect(page).toHaveURL(/\/tai-khoan\/don-hang$/);
      await expect(page.locator('[data-back-href="/tai-khoan"]')).toBeAttached();
      await page.getByRole('button', { name: 'Quay lại' }).click();
    }
    await expect(page).toHaveURL(/\/tai-khoan$/);
    await expect(page.getByText('220.000đ')).toBeVisible();
    await expect(page.getByText('500.000đ')).toHaveCount(0);
  });

  test('bỏ chọn một món ở giỏ: thanh toán chỉ báo giá và đặt đúng phần đã chọn', async ({ page, api }) => {
    mockBuyer(api, { wallet: 0, points: 0 });
    api.post('/checkout/place-order', ({ call }) => ({
      id: 'n2', code: 'TUBU2026101499998', status: 'CONFIRMED', subtotal: 150000, discount: 0, shippingFee: 30000,
      total: (call.body as { expectedTotal: number }).expectedTotal, paymentMethod: 'COD', paymentStatus: 'UNPAID',
      createdAt: new Date().toISOString(), items: [],
    }));

    await page.goto('/gio-hang');
    await page.getByLabel('Chọn Xà phòng thảo mộc để thanh toán').uncheck();
    await page.getByRole('link', { name: /^Thanh toán \(\d+\)/ }).click();
    await expect(page).toHaveURL(/\/thanh-toan/);
    await expect(page.getByRole('button', { name: 'Đặt hàng' })).toBeEnabled();

    const quotes = api.callsTo('POST', '/checkout/quote');
    expect((quotes[quotes.length - 1]!.body as { itemIds?: string[] }).itemIds).toEqual(['i1']);

    const placed = api.waitForCall('POST', '/checkout/place-order');
    await page.getByRole('button', { name: 'Đặt hàng' }).click();
    const body = (await placed).body as { itemIds?: string[]; expectedTotal: number };
    expect(body.itemIds).toEqual(['i1']);
    expect(body.expectedTotal).toBe(180000);
  });

  test('mất mạng lúc khôi phục phiên: báo không kết nối kèm nút Thử lại, không mời đăng nhập', async ({ page, api }) => {
    mockBuyer(api, { wallet: 0, points: 0 });
    let down = true;
    const user = { id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0 };
    api.post('/auth/refresh', () => (down ? reply(503, { message: 'down' }) : { accessToken: 'e2e-token', user }));

    await page.goto('/tai-khoan');
    await expect(page.getByText('Không kết nối được với Tubu Tree')).toBeVisible();
    await expect(page.getByRole('link', { name: /Đăng nhập/ })).toHaveCount(0);

    down = false;
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('heading', { name: 'Cá nhân', level: 1 })).toBeVisible();
  });
});
