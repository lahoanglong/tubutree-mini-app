import type { APIRequestContext, Locator, Page } from '@playwright/test';
import type { AdminOrder } from '../../web/src/lib/admin-client';
import { seedSession } from './support/a11y-buyer';
import { CHECKOUT_ADDRESS, ORDER_CODE_COD } from './support/checkout-mocks';
import { baMon, bienThe, moCuaHang, type Mon } from './support/cua-hang-gia';
import { MA_DAI, TEN_MON_DAI } from './support/du-lieu-dai';
import { mockNoSession } from './support/flash-slot-mocks';
import { expect, makeOrder, makeUser, mockSession, publicConfig, reply, test, type MockApi } from './support/mock-api';
import { mockWorld, STATES } from './support/order-detail-states';
import { assertProductOnCi, firstProduct } from './support/pdp-product';
import { refetchStale } from './support/refetch-stale';

/**
 * 12 đường chính × ba vai (chưa đăng nhập, khách, nhân viên ít quyền) × 390 và 1280px, bắt đầu từ dữ liệu không rỗng (giỏ có sẵn món khác, hai gian,
 * mã giảm giá và tên món dài). Mỗi màn: dựng được, không tràn ngang, nút chính bấm được; ở 390px thêm tải lại và quay lại. Mỗi đường rớt một lời gọi
 * một lần: phải có lời báo và bấm lại thì xong. Một ca một đường cho nhanh.
 */

const VAI = ['chưa đăng nhập', 'khách', 'nhân viên'] as const;
const KHO = [390, 1280] as const;
const PHU = ['GET /:a', 'GET /:a/:b', 'GET /:a/:b/:c', 'POST /events', 'POST /events/:a', 'POST /events/:a/:b', 'POST /affiliate/touch'];
const HONG = () => reply(500, { statusCode: 500, message: 'Lỗi máy chủ, bạn thử lại nhé' });

const nhanVien = (api: MockApi, quyen: string[] = []) => {
  mockSession(api, makeUser({ id: 'staff-1', role: 'STAFF', fullName: 'Nhân Viên Thử' }));
  api.get('/admin/ops/access', { role: 'STAFF', staffPermissions: quyen });
};

const hien = (l: Locator) => l.filter({ visible: true }).first();

/** Lời báo lỗi khách đọc được: vùng báo nói chuyện hỏng, hoặc nút "Thử lại". */
const loiBao = (page: Page) =>
  hien(
    page
      .locator('[role="alert"], [role="status"]')
      .filter({ hasText: /thử lại|lỗi|chưa (tải|gửi|thêm|đặt|lấy|kết nối)|không (tải|gửi|thêm|đặt|lấy|kết nối)/i })
      .or(page.getByRole('button', { name: /Thử lại/ })),
  );

async function nutBamDuoc(nut: Locator, nhan: string): Promise<void> {
  const el = hien(nut);
  await expect(el, `${nhan}: thấy nút chính`).toBeVisible({ timeout: 20_000 });
  await el.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await expect
    .poll(
      () =>
        el.evaluate((e) => {
          const r = e.getBoundingClientRect();
          const trong = r.left >= -1 && r.right <= document.documentElement.clientWidth + 1;
          const tren = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return trong && !!tren && (e.contains(tren) || tren.contains(e));
        }),
      { message: `${nhan}: nút chính không bị che, không ra ngoài màn` },
    )
    .toBe(true);
}

interface Man {
  url: string;
  dau: (page: Page) => Locator;
  /** Thứ phải thấy sau khi tải lại và quay lại, khi trang cố ý khác lần mở đầu; bỏ trống thì như `dau`. */
  dauLai?: (page: Page) => Locator;
  nut?: (page: Page, rong: number) => Locator;
}

async function soat(page: Page, man: Man, vai: string): Promise<void> {
  for (const rong of KHO) {
    const nhan = `${vai} ${rong}px ${man.url}`;
    await page.setViewportSize({ width: rong, height: rong === 390 ? 844 : 900 });
    const thay = async (khi: string, moc = man.dau) => {
      await expect(hien(moc(page)), `${nhan}: ${khi}`).toBeVisible({ timeout: 30_000 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `${nhan}: tràn ngang ${khi}` })
        .toBeLessThanOrEqual(0);
    };
    await page.goto(man.url);
    await thay('mở trang');
    if (man.nut) await nutBamDuoc(man.nut(page, rong), nhan);
    if (rong !== 390) continue;
    await page.reload();
    await thay('tải lại', man.dauLai);
    await page.goto('/chinh-sach/doi-tra');
    await page.goBack();
    await thay('quay lại', man.dauLai);
  }
}

const dau = (testId: string) => (page: Page) => page.getByTestId(testId);
const chu = (text: string | RegExp) => (page: Page) => page.locator('main').getByText(text);
const nutTen = (name: string | RegExp) => (page: Page) => page.getByRole('button', { name });
// Chỉ trong <main>: đầu trang lúc nào cũng có lối "Đăng nhập", không nói lên gì về màn đang mở.
const dangNhapLink = (page: Page) => {
  const main = page.getByRole('main');
  return main.getByRole('link', { name: /Đăng nhập/ }).or(main.getByRole('button', { name: /Đăng nhập|Dùng email|Nhận mã/ }));
};

interface Gio {
  mua: Mon;
  cu: Mon;
  choDeli: Mon;
}

/** Cửa hàng cho khách chưa đăng nhập: giỏ có sẵn món tên dài của Tubu và món Chợ Deli. */
async function moGio(page: Page, api: MockApi, request: APIRequestContext): Promise<Gio> {
  const m = await baMon(request);
  test.skip(!m, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
  const gio: Gio = { mua: m!.mua, cu: bienThe(m!.cu, 'mon-ten-dai', TEN_MON_DAI, 61_000), choDeli: m!.choDeli };
  await moCuaHang(page, api, [gio.mua, gio.cu, gio.choDeli], [gio.cu, gio.choDeli], false);
  api.allowUnmocked(...PHU);
  return gio;
}

/** Chuyển sang đã đăng nhập: giỏ máy chủ có hai gian, địa chỉ sẵn, mã 33 ký tự đang áp. */
async function vaoTaiKhoan(page: Page, api: MockApi, gio: Gio): Promise<void> {
  await page.evaluate(() => localStorage.removeItem('tubu.guestCart.v1'));
  await seedSession(page);
  mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An' }));
  const items = [gio.cu, gio.choDeli].map((m) => ({
    id: `dong-${m.variationId}`, variationId: m.variationId, slug: m.slug, productName: m.name, variationName: 'Mặc định', thumbnail: null,
    unitPrice: m.price, quantity: 1, stock: 20, weight: 300, total: m.price,
    fulfiller: m.store === 'TUBU' ? { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' } : { kind: 'MERCHANT', storefrontId: 'sf-cho-deli', name: 'Chợ Deli' },
  }));
  const summary = () => ({
    items, couponCode: MA_DAI, subtotal: gio.cu.price + gio.choDeli.price, discount: 10_000, freeship: false, freeshipThreshold: 9_000_000, itemCount: items.length,
  });
  api.get('/cart', summary);
  api.post('/cart/items', summary);
  api.get('/me/addresses', [CHECKOUT_ADDRESS]);
}

test.beforeEach(async ({}, info) => {
  test.skip(info.project.name !== 'Web Customer', 'mỗi ca tự đặt khổ màn, một project là đủ');
  test.setTimeout(150_000);
});

test('tìm món', async ({ page, api, request }) => {
  const q = 'rửa chén';
  const res = await request.get(`http://localhost:${process.env.E2E_API_PORT}/api/products?q=${encodeURIComponent(q)}&limit=20`);
  const found = (await res.json()) as { data: { slug: string }[] };
  const slug = found.data[0]?.slug;
  expect(slug, 'máy chủ tìm ra món').toBeTruthy();
  const gio = await moGio(page, api, request);
  // Mỗi lần đổi vai, mockSession ghi đè /products bằng danh sách rỗng: đăng ký lại sau đó.
  const mockTim = () => api.get('/products', found);
  mockTim();
  const man: Man = {
    url: `/san-pham?q=${encodeURIComponent(q)}`,
    dau: (p) => p.locator(`main a[href^="/san-pham/${slug}"]`),
    nut: (p) => p.locator(`main a[href^="/san-pham/${slug}"]`),
  };
  await soat(page, man, VAI[0]);
  await vaoTaiKhoan(page, api, gio);
  mockTim();
  await soat(page, man, VAI[1]);
  nhanVien(api);
  mockTim();
  await soat(page, man, VAI[2]);

  // Lần tải lại nền hỏng: khách vẫn thấy danh sách đang xem, không bị trắng trang.
  await page.goto(man.url);
  // Danh sách tìm theo từ khoá tải ở trình duyệt: chờ nó hiện rồi mới cho máy chủ hỏng, không thì lần tải đầu trúng 500.
  await expect(hien(man.dau(page))).toBeVisible({ timeout: 30_000 });
  api.get('/products', HONG);
  const rot = page.waitForResponse((r) => r.url().includes('/api/products?') && r.status() === 500);
  await refetchStale(page, api, 'GET', '/products', api.callsTo('GET', '/products').length + 1);
  await rot;
  await expect(hien(man.dau(page))).toBeVisible();
});

test('giỏ', async ({ page, api, request }) => {
  const gio = await moGio(page, api, request);
  const dong = (p: Page) => p.getByTestId('cart-line').filter({ hasText: gio.choDeli.name });
  await soat(page, { url: '/gio-hang', dau: dong, nut: dau('guest-cart-login') }, VAI[0]);
  await vaoTaiKhoan(page, api, gio);
  const man: Man = { url: '/gio-hang', dau: dong, nut: (p) => p.getByRole('link', { name: /^Thanh toán \(\d+\)/ }) };
  await soat(page, man, VAI[1]);
  nhanVien(api);
  await soat(page, man, VAI[2]);

  let hong = true;
  const items = [gio.cu, gio.choDeli].map((m) => ({
    id: `dong-${m.variationId}`, variationId: m.variationId, slug: m.slug, productName: m.name, variationName: 'Mặc định', thumbnail: null,
    unitPrice: m.price, quantity: 1, stock: 20, weight: 300, total: m.price,
  }));
  api.get('/cart', () => (hong ? HONG() : { items, couponCode: null, subtotal: 144_000, discount: 0, freeship: false, freeshipThreshold: 9_000_000, itemCount: 2 }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/gio-hang');
  await expect(loiBao(page)).toBeVisible({ timeout: 30_000 });
  hong = false;
  await hien(page.getByRole('button', { name: /Thử lại/ })).click();
  await expect(hien(dong(page))).toBeVisible({ timeout: 20_000 });
});

test('mua ngay', async ({ page, api, request }) => {
  const gio = await moGio(page, api, request);
  const man: Man = {
    url: `/san-pham/${gio.mua.slug}`,
    dau: (p) => p.getByRole('heading', { level: 1 }),
    nut: (p, rong) => p.getByTestId(rong === 390 ? 'buy-now' : 'pdp-buy-now'),
  };
  await soat(page, man, VAI[0]);
  await vaoTaiKhoan(page, api, gio);
  await soat(page, man, VAI[1]);
  nhanVien(api);
  await soat(page, man, VAI[2]);

  let hong = true;
  api.post('/cart/items', () =>
    hong
      ? HONG()
      : {
          items: [{ id: `dong-${gio.mua.variationId}`, variationId: gio.mua.variationId, slug: gio.mua.slug, productName: gio.mua.name, variationName: 'Mặc định', thumbnail: null, unitPrice: gio.mua.price, quantity: 1, stock: 20, total: gio.mua.price }],
          couponCode: null, subtotal: gio.mua.price, discount: 0, freeship: false, freeshipThreshold: 9_000_000, itemCount: 1,
        },
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(man.url);
  const mua = page.getByTestId('buy-now');
  await expect(mua).toBeEnabled({ timeout: 30_000 });
  await mua.click();
  await expect(loiBao(page)).toBeVisible({ timeout: 20_000 });
  hong = false;
  await mua.click();
  await page.waitForURL('**/thanh-toan', { timeout: 20_000 });
});

const datHang = (p: Page) => p.getByRole('button', { name: /^Đặt hàng/ });

test('mã và điểm', async ({ page, api, request }) => {
  const gio = await moGio(page, api, request);
  await soat(page, { url: '/thanh-toan', dau: dau('guest-checkout'), nut: datHang }, VAI[0]);
  await vaoTaiKhoan(page, api, gio);
  api.get('/me/coupons', [
    { id: 'c-dai', code: MA_DAI, type: 'FIXED', value: 10_000, minOrder: 0, maxDiscount: null, endAt: '2099-12-31T16:59:59.000Z', title: null },
  ]);
  const man: Man = { url: '/thanh-toan', dau: chu(MA_DAI), nut: datHang };
  await soat(page, man, VAI[1]);
  nhanVien(api);
  await soat(page, man, VAI[2]);

  let hong = true;
  api.post('/checkout/quote', () =>
    hong
      ? HONG()
      : { subtotal: 144_000, discount: 10_000, comboDiscount: 0, shippingFee: 19_000, total: 153_000, pointsUsed: 0, pointsDiscount: 0, pointsMax: 0, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0 },
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/thanh-toan');
  await expect(loiBao(page)).toBeVisible({ timeout: 30_000 });
  hong = false;
  await hien(page.getByRole('button', { name: /Thử lại/ })).click();
  await expect(hien(datHang(page))).toHaveText(/153\.000đ/, { timeout: 20_000 });
});

test('đặt COD', async ({ page, api, request }) => {
  const gio = await moGio(page, api, request);
  await soat(page, { url: '/thanh-toan', dau: dau('guest-checkout'), nut: datHang }, VAI[0]);
  await vaoTaiKhoan(page, api, gio);
  const man: Man = { url: '/thanh-toan', dau: chu(gio.choDeli.name), nut: datHang };
  await soat(page, man, VAI[1]);
  nhanVien(api);
  await soat(page, man, VAI[2]);

  let hong = true;
  const order = makeOrder({ code: ORDER_CODE_COD, status: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'UNPAID', fulfiller: 'TUBU', total: 182_000 });
  api.post('/checkout/place-order', () => (hong ? HONG() : order));
  api.get('/orders/:code', order);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/thanh-toan');
  await expect(hien(datHang(page))).toHaveText(/^Đặt hàng · [\d.]+đ$/, { timeout: 30_000 });
  await hien(datHang(page)).click();
  await expect(loiBao(page)).toBeVisible({ timeout: 20_000 });
  hong = false;
  await hien(page.getByRole('button', { name: /^(Đặt hàng|Thử lại)/ })).click();
  await expect(hien(page.getByText(ORDER_CODE_COD))).toBeVisible({ timeout: 30_000 });
});

const stateOf = (key: string) => STATES.find((s) => s.key === key)!;

/** Ba vai trên chi tiết một đơn: chưa đăng nhập phải được mời đăng nhập, hai vai còn lại thấy nút chính của đơn. Trả đơn giả, còn đăng nhập vai nhân viên. */
async function soatDon(page: Page, api: MockApi, key: string, nut: string) {
  mockNoSession(api);
  api.allowUnmocked(...PHU);
  const code = stateOf(key).world(Date.now()).order.code;
  const url = `/tai-khoan/don-hang/${code}`;
  await soat(page, { url, dau: dangNhapLink }, VAI[0]);
  const w = await mockWorld(api, page, 'web', stateOf(key), Date.now());
  const man: Man = { url, dau: (p) => p.getByTestId('status-hero'), nut: nutTen(nut) };
  await soat(page, man, VAI[1]);
  // mockSession ghi đè cấu hình và danh sách đơn của mockWorld.
  const lai = () => {
    api.get('/config/public', publicConfig({ returnWindowDays: 7 }));
    api.get('/orders', { data: [w.order], meta: { page: 1, limit: 20, total: 1 } });
  };
  nhanVien(api);
  lai();
  await soat(page, man, VAI[2]);
  await page.setViewportSize({ width: 390, height: 844 });
  return { w, url };
}

test('chuyển khoản', async ({ page, api }) => {
  const { url } = await soatDon(page, api, 'pending-payment', 'Thanh toán ngay');
  let hong = true;
  const w = stateOf('pending-payment').world(Date.now());
  api.get('/payments/bank-qr/:code', () =>
    hong
      ? HONG()
      : {
          orderCode: w.order.code, amount: w.order.total, paymentStatus: 'UNPAID', paymentDeadline: null, memo: w.order.code, qrString: 'x',
          bank: { bin: '970436', name: 'Vietcombank', accountNo: '123456789', accountName: 'CONG TY TUBU TREE' },
          qrImageUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==',
        },
  );
  await page.goto(url);
  await hien(page.getByRole('button', { name: 'Thanh toán ngay' })).click({ timeout: 20_000 });
  await expect(loiBao(page)).toBeVisible({ timeout: 30_000 });
  hong = false;
  await hien(page.getByRole('button', { name: /Thử lại/ })).click();
  await expect(hien(page.getByText(/123\s?456\s?789/))).toBeVisible({ timeout: 20_000 });
});

test('huỷ đơn', async ({ page, api }) => {
  const { w, url } = await soatDon(page, api, 'confirmed', 'Huỷ đơn');
  let order: Record<string, unknown> = { ...w.order, canCancel: true };
  let hong = true;
  api.get('/orders/:code', () => order);
  api.post('/orders/:code/cancel', () => {
    if (hong) return HONG();
    order = { ...order, status: 'CANCELLED', canCancel: false };
    return order;
  });
  await page.goto(url);
  const xacNhan = async () => {
    const hop = page.getByRole('alertdialog');
    if (!(await hop.isVisible())) await hien(page.getByRole('button', { name: 'Huỷ đơn' })).click();
    await hop.getByRole('radio', { name: 'Đổi ý, không muốn mua nữa' }).check();
    await hop.getByRole('button', { name: 'Huỷ đơn' }).click();
  };
  await xacNhan();
  await expect(loiBao(page)).toBeVisible({ timeout: 20_000 });
  hong = false;
  await xacNhan();
  await expect(page.getByTestId('status-hero').getByRole('heading', { level: 2 })).toHaveText('Đã huỷ', { timeout: 20_000 });
});

test('mua lại', async ({ page, api }) => {
  const { w, url } = await soatDon(page, api, 'delivered', 'Mua lại đơn này');
  let hong = true;
  api.post('/orders/:code/repurchase', () =>
    hong
      ? HONG()
      : {
          items: [], couponCode: null, subtotal: 280_000, discount: 0, freeship: false, freeshipThreshold: 500_000, itemCount: 3,
          results: w.order.items.map((i) => ({ orderItemId: i.id, status: 'added', addedQuantity: i.quantity })),
        },
  );
  await page.goto(url);
  const mua = () => hien(page.getByRole('button', { name: 'Mua lại đơn này' })).click();
  await mua();
  await expect(loiBao(page)).toBeVisible({ timeout: 20_000 });
  hong = false;
  await mua();
  await expect(page).toHaveURL(/\/gio-hang/, { timeout: 20_000 });
});

test('đổi trả', async ({ page, api }) => {
  const { w, url } = await soatDon(page, api, 'delivered', 'Thêm thao tác');
  let hong = true;
  api.post('/orders/:code/return-estimate', { isFull: false, goods: 130_000, shipping: 0, refund: 130_000, pointsUsedBack: 0, moneyRefundable: true });
  api.post('/orders/:code/return-request', () =>
    hong ? HONG() : { id: 'ret-1', orderId: w.order.id, reason: 'Chai bị nứt', reasonCode: 'DAMAGED', status: 'REQUESTED', adminNote: null, items: [], createdAt: new Date().toISOString() },
  );
  await page.goto(url);
  await hien(page.getByRole('button', { name: 'Thêm thao tác' })).click();
  await page.getByRole('group', { name: 'Thao tác với đơn' }).getByRole('button', { name: 'Yêu cầu đổi/trả' }).click();
  const form = page.locator('form[aria-labelledby="return-form-title"]');
  await form.getByRole('checkbox', { name: /Nước Rửa Chén/ }).check();
  await form.getByRole('radio', { name: 'Bể vỡ, móp méo khi vận chuyển' }).check();
  await form.getByLabel('Mô tả thêm').fill('Chai bị nứt');
  await form.getByLabel('Chọn ảnh minh chứng').setInputFiles({
    name: 'chai.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
  });
  await expect(form.getByAltText('Ảnh minh chứng 1')).toBeVisible();
  const gui = form.getByRole('button', { name: /Gửi yêu cầu|Thử lại/ });
  await gui.click();
  await expect(loiBao(page)).toBeVisible({ timeout: 20_000 });
  hong = false;
  await gui.click();
  await expect(hien(page.getByText('Đã gửi yêu cầu đổi/trả.'))).toBeVisible({ timeout: 20_000 });
});

test('đánh giá', async ({ page, api, request }) => {
  const product = await firstProduct(request);
  assertProductOnCi(product, 'sản phẩm để đánh giá');
  test.skip(!product, 'DB e2e chưa có sản phẩm nào');
  const slug = product!.slug;
  const url = `/san-pham/${slug}?danh-gia=ord-duong`;
  mockNoSession(api);
  api.allowUnmocked(...PHU, 'GET /products/:a/:b/:c');
  api.get(`/products/${slug}/reviews`, {
    average: 5, count: 1, videoCount: 0, distribution: { 5: 1 }, nextCursor: null,
    items: [{ id: 'rv-dai', rating: 5, comment: TEN_MON_DAI, images: [], videoUrl: null, createdAt: '2026-12-29T03:00:00.000Z', author: 'Nguyễn Thị Phương Thảo Nguyên Hồng Ngọc', verifiedPurchase: true }],
  });
  await soat(page, { url, dau: (p) => p.getByRole('heading', { level: 1 }) }, VAI[0]);

  await seedSession(page);
  mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An' }));
  api.get(`/products/${slug}/reviews/can-review`, {
    canReview: true, reason: null, rewardAvailable: true, purchaseCount: 1, myReviews: [],
    reviewableOrders: [{ orderId: 'ord-duong', code: 'TUBU-DUONG', deliveredAt: new Date().toISOString() }],
  });
  // Trang gỡ ?danh-gia= ngay khi mở form (product-reviews.tsx, forgetOrderParam): tải lại hay quay lại chỉ còn nút, form không tự mở lần nữa.
  const man: Man = { url, dau: (p) => p.getByRole('form', { name: 'Viết đánh giá' }), dauLai: dau('review-write'), nut: nutTen('Gửi đánh giá') };
  await soat(page, man, VAI[1]);
  nhanVien(api);
  await soat(page, man, VAI[2]);

  let hong = true;
  api.post(`/products/${slug}/reviews`, () => (hong ? HONG() : { id: 'rv-moi', updated: false, pointsEarned: 0, awaitingApproval: false }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  const form = page.getByRole('form', { name: 'Viết đánh giá' });
  await form.getByRole('radio', { name: '4 sao' }).click({ timeout: 30_000 });
  await form.locator('textarea').fill('Dùng êm tay');
  const gui = form.getByRole('button', { name: /Gửi đánh giá|Thử lại/ });
  await gui.click();
  await expect(loiBao(page)).toBeVisible({ timeout: 20_000 });
  hong = false;
  await gui.click();
  await expect(form).toHaveCount(0, { timeout: 20_000 });
});

test('đăng nhập', async ({ page, api }) => {
  const user = makeUser({ id: 'u1', fullName: 'Nguyễn Văn An' });
  let vao = false;
  mockNoSession(api);
  api.allowUnmocked(...PHU);
  api.get('/config/public', { emailLoginConfigured: true, googleLoginConfigured: false, loginZaloFirst: true });
  await soat(page, { url: '/dang-nhap?returnTo=%2Ftai-khoan', dau: (p) => p.getByRole('heading', { level: 1, name: 'Đăng nhập' }), nut: nutTen(/Đăng nhập với Zalo|Nhận mã qua Email/) }, VAI[0]);

  let hong = true;
  api.post('/auth/email-otp/request', () => (hong ? HONG() : { email: 'an@tubu.vn', resendAfterSec: 60, expiresInSec: 600 }));
  api.post('/auth/email-otp/verify', () => {
    vao = true;
    return { accessToken: 'e2e-token', refreshToken: '', user };
  });
  api.post('/auth/refresh', () => (vao ? { accessToken: 'e2e-token', user } : reply(401, { message: 'Chưa đăng nhập' })));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dang-nhap?returnTo=%2Ftai-khoan');
  if ((await page.getByRole('button', { name: 'Đăng nhập với Zalo' }).count()) > 0) await page.getByRole('button', { name: 'Dùng email' }).click();
  await page.getByLabel('Email').fill('an@tubu.vn');
  await page.getByRole('button', { name: 'Nhận mã qua Email' }).click();
  await expect(loiBao(page)).toBeVisible({ timeout: 20_000 });
  hong = false;
  await page.getByRole('button', { name: /Nhận mã qua Email|Thử lại/ }).click();
  await page.getByLabel('Mã đăng nhập').pressSequentially('246810');
  await page.waitForURL(/\/tai-khoan$/, { timeout: 20_000 });

  await seedSession(page);
  api.get('/me', { id: 'u1', fullName: 'Nguyễn Văn An', email: null, avatarUrl: null, dob: null, onboarded: true, segments: [], walletBalance: 0 });
  const man: Man = { url: '/tai-khoan', dau: chu('Nguyễn Văn An') };
  await soat(page, man, VAI[1]);
  nhanVien(api);
  api.get('/me', { id: 'staff-1', fullName: 'Nguyễn Văn An', email: null, avatarUrl: null, dob: null, onboarded: true, segments: [], walletBalance: 0 });
  await soat(page, man, VAI[2]);
});

test('quản trị đơn', async ({ page, api }) => {
  const order: AdminOrder = {
    id: 'o1', code: 'TB2612300001', status: 'CONFIRMED', type: 'RETAIL', paymentMethod: 'COD', paymentStatus: 'UNPAID', subtotal: 200_000, discount: 0,
    shippingFee: 25_000, total: 225_000, note: null, createdAt: '2026-12-30T03:00:00.000Z',
    user: { id: 'u1', phone: '0900000123', fullName: 'Nguyễn Thị Phương Thảo Nguyên Hồng Ngọc' },
    items: [{ id: 'i1', productName: TEN_MON_DAI, variationName: '1L', unitPrice: 100_000, quantity: 2, total: 200_000 }],
  };
  mockNoSession(api);
  api.allowUnmocked(...PHU, 'GET /admin/waste/users/:id/flags', 'POST /admin/screen-views');
  const url = '/admin?tab=orders';
  await soat(page, { url, dau: (p) => p.getByText('Cần đăng nhập quản trị.'), nut: (p) => p.getByRole('link', { name: 'Đăng nhập', exact: true }) }, VAI[0]);

  await seedSession(page);
  mockSession(api, makeUser({ id: 'u1' }));
  await soat(page, { url, dau: (p) => p.getByText('Bạn không có quyền truy cập trang quản trị.') }, VAI[1]);

  // Nhóm Marketing không có mục Đơn hàng: phải thấy lời báo, không chuyển màn im lặng.
  nhanVien(api, ['MARKETING']);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  for (const rong of KHO) {
    await page.setViewportSize({ width: rong, height: 900 });
    await page.goto(url);
    await expect(page.locator('[data-denied-tab]'), `${rong}px`).toContainText('Bạn chưa có quyền mở Đơn hàng.', { timeout: 30_000 });
  }

  nhanVien(api, ['KHO']);
  let hong = false;
  api.get('/admin/orders', () => (hong ? HONG() : { data: [order], meta: { page: 1, limit: 20, total: 1 } }));
  api.get('/admin/orders/status-counts', { all: 1, byStatus: { CONFIRMED: 1 } });
  await soat(page, { url, dau: (p) => p.getByText(order.code) }, VAI[2]);
  hong = true;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(url);
  await expect(loiBao(page)).toBeVisible({ timeout: 30_000 });
  hong = false;
  await hien(page.getByRole('button', { name: /Thử lại/ })).click();
  await expect(hien(page.getByText(order.code))).toBeVisible({ timeout: 20_000 });
});
