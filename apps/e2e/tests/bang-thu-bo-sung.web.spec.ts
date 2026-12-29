import type { APIRequestContext, Page } from '@playwright/test';
import { seedSession } from './support/a11y-buyer';
import { baMon, bienThe, moCuaHang, PHI_GIAO, PHUONG, TINH, type Mon } from './support/cua-hang-gia';
import { NGUOI_NHAN_DAI, tranKhung } from './support/du-lieu-dai';
import { mockNoSession } from './support/flash-slot-mocks';
import { expect, makeUser, mockSession, publicConfig, test } from './support/mock-api';
import { refetchStale } from './support/refetch-stale';
import { money } from './support/w148-world';

/** Bảng test website, phần các dòng chưa spec nào kiểm. Chạy ở một project, mỗi ca tự đặt khổ màn. */

const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const PHU = ['GET /:a', 'GET /:a/:b', 'GET /:a/:b/:c', 'POST /events', 'POST /events/:a', 'POST /events/:a/:b', 'POST /affiliate/touch'];
const HEP = { width: 390, height: 844 };
const RONG = { width: 1280, height: 900 };

const shown = (page: Page, testId: string) => page.locator(`[data-testid="${testId}"]:visible`);
const line = (page: Page, mon: Mon) => shown(page, 'cart-line').filter({ hasText: mon.name });
const placeButton = (page: Page) => page.getByRole('button', { name: /^Đặt hàng/ }).locator('visible=true').first();

async function monThuong(request: APIRequestContext) {
  const m = await baMon(request);
  test.skip(!m, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
  return m!;
}

async function dienDiaChiKhach(page: Page, tinh: string, phuong: string) {
  const form = page.getByTestId('guest-checkout');
  await form.getByLabel('Họ tên người nhận').fill('Khách Thử');
  await form.getByLabel('Số điện thoại', { exact: true }).fill('0900000002');
  await form.getByLabel('Tỉnh/Thành phố').click();
  await page.getByRole('option', { name: tinh }).click();
  await page.getByRole('option', { name: phuong }).click();
  await form.getByLabel('Số nhà, tên đường').fill('12 Lê Lợi');
}

test.beforeEach(async ({}, info) => {
  test.skip(info.project.name !== 'Web Customer', 'mỗi ca tự đặt khổ màn, một project là đủ');
});

test('dòng 1: tìm “nước rửa chén” ra đúng món, trang món khớp tên, giá, dung tích', async ({ page, api, request }) => {
  const q = 'nước rửa chén';
  const res = await request.get(`${API}/products?q=${encodeURIComponent(q)}&limit=20`);
  const found = (await res.json()) as { data: { slug: string; name: string }[] };
  const hit = found.data.find((p) => /rửa chén/i.test(p.name));
  expect(hit, 'máy chủ tìm ra một món rửa chén').toBeTruthy();
  const detail = (await (await request.get(`${API}/products/${hit!.slug}`)).json()) as {
    name: string;
    images: string[];
    variations: { name: string; retailPrice: number; salePrice: number | null }[];
  };
  api.get('/products', found);
  api.get(`/products/${hit!.slug}`, detail);
  api.allowUnmocked(...PHU);
  await page.setViewportSize(RONG);

  await page.goto(`/san-pham?q=${encodeURIComponent(q)}`);
  await page.locator(`main a[href^="/san-pham/${hit!.slug}"]`).filter({ visible: true }).first().click({ timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(detail.name, { timeout: 30_000 });
  const v = detail.variations[0]!;
  await expect(page.locator('main').getByText(money(v.salePrice ?? v.retailPrice)).filter({ visible: true }).first()).toBeVisible();
  const dungTich = /\d+([.,]\d+)?\s?(ml|l|lít|g|kg)(?![\p{L}])/iu.exec(`${v.name} ${detail.name}`)?.[0];
  expect(dungTich, 'tên món hoặc phân loại ghi dung tích').toBeTruthy();
  await expect(page.locator('main').getByText(dungTich!).filter({ visible: true }).first()).toBeVisible();
  if (detail.images.length > 0) await expect(page.locator('main img').filter({ visible: true }).first()).toBeVisible();
});

for (const dangNhap of [false, true]) {
  test(`dòng 3: ${dangNhap ? 'đã' : 'chưa'} đăng nhập, tổng ở giỏ đổi ngay khi tăng, giảm, bỏ chọn, xoá`, async ({ page, api, request }) => {
    const { cu } = await monThuong(request);
    const them = bienThe(cu, 'mon-them', 'Xà phòng thêm vào giỏ', 47_000);
    await page.setViewportSize(HEP);
    await moCuaHang(page, api, [cu, them], [cu, them], dangNhap);
    if (dangNhap) {
      let dong = [cu, them].map((m) => ({ m, qty: 1 }));
      const gio = (chon?: string[]) => {
        const items = dong.filter(({ m }) => !chon || chon.includes(`dong-${m.variationId}`)).map(({ m, qty }) => ({
          id: `dong-${m.variationId}`, variationId: m.variationId, slug: m.slug, productName: m.name, variationName: 'Mặc định', thumbnail: null,
          unitPrice: m.price, quantity: qty, stock: 20, weight: 300, total: m.price * qty,
        }));
        return { items, couponCode: null, subtotal: items.reduce((s, i) => s + i.total, 0), discount: 0, freeship: false, freeshipThreshold: 9_000_000, itemCount: items.length };
      };
      // Như máy chủ thật: hỏi giá phần đang chọn (?itemIds=) thì chỉ tính các dòng đó.
      api.get('/cart', ({ call }) => gio(call.query.get('itemIds')?.split(',')));
      api.patch('/cart/items/:id', ({ params, call }) => {
        const d = dong.find((x) => `dong-${x.m.variationId}` === params.id);
        if (d) d.qty = (call.body as { quantity: number }).quantity;
        return gio();
      });
      api.delete('/cart/items/:id', ({ params }) => {
        dong = dong.filter((x) => `dong-${x.m.variationId}` !== params.id);
        return gio();
      });
    }
    await page.goto('/gio-hang');
    await expect(shown(page, 'cart-line')).toHaveCount(2, { timeout: 20_000 });
    await page.waitForLoadState('networkidle');
    const total = shown(page, 'cart-total-value').first();
    const tien = async () => Number(((await total.innerText()).match(/[\d.]+(?=đ)/g)?.at(-1) ?? '').replace(/\./g, ''));
    const goc = await tien();
    expect(goc).toBeGreaterThanOrEqual(cu.price + them.price);

    await page.getByRole('button', { name: `Tăng số lượng ${cu.name}` }).locator('visible=true').click();
    await expect.poll(tien, { message: 'tăng' }).toBe(goc + cu.price);
    await page.getByRole('button', { name: `Giảm số lượng ${cu.name}` }).locator('visible=true').click();
    await expect.poll(tien, { message: 'giảm' }).toBe(goc);
    const chon = page.getByRole('checkbox', { name: `Chọn ${them.name} để thanh toán` }).locator('visible=true');
    await chon.uncheck();
    await expect.poll(tien, { message: 'bỏ chọn' }).toBe(goc - them.price);
    await chon.check();
    await expect.poll(tien, { message: 'chọn lại' }).toBe(goc);
    await page.getByRole('button', { name: `Xoá ${them.name} khỏi giỏ hàng` }).locator('visible=true').click();
    await expect(line(page, them)).toHaveCount(0);
    await expect.poll(tien, { message: 'xoá' }).toBe(goc - them.price);
  });
}

test('dòng 6: địa chỉ vừa lưu ở sổ địa chỉ được dùng ở Thanh toán và đi vào đơn', async ({ page, api, request }) => {
  const { cu } = await monThuong(request);
  await page.setViewportSize(RONG);
  await moCuaHang(page, api, [cu], [cu], true);
  const moi = {
    id: 'addr-moi', recipient: 'Nguyễn Văn An', phone: '0912345678', province: TINH.name, district: '', ward: PHUONG.name, street: '45 Nguyễn Huệ',
    provinceCode: TINH.code, districtCode: '', wardCode: PHUONG.code, isDefault: true,
  };
  let saved: (typeof moi)[] = [];
  api.get('/me/addresses', () => saved);
  api.post('/me/addresses', () => {
    saved = [moi];
    return moi;
  });
  api.allowUnmocked(...PHU);

  await page.goto('/tai-khoan/dia-chi');
  await page.getByRole('button', { name: 'Thêm địa chỉ mới' }).click({ timeout: 20_000 });
  const form = page.getByRole('form', { name: 'Thêm địa chỉ' });
  await form.getByLabel('Người nhận').fill(moi.recipient);
  await form.getByLabel('Số điện thoại').fill(moi.phone);
  await form.getByLabel('Tỉnh/Thành phố').click();
  await page.getByRole('option', { name: TINH.name }).click();
  await page.getByRole('option', { name: PHUONG.name }).click();
  await form.getByLabel('Số nhà, tên đường').fill(moi.street);
  await form.getByRole('button', { name: 'Lưu' }).click();
  await expect(form).toHaveCount(0);

  await page.goto('/thanh-toan');
  await expect(page.locator('main').getByText(moi.street).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(placeButton(page)).toHaveText(/^Đặt hàng · [\d.]+đ$/, { timeout: 20_000 });
  const sent = api.waitForCall('POST', '/checkout/place-order');
  await placeButton(page).click();
  expect((await sent).body).toMatchObject({ addressId: moi.id });
});

/** Chữ bị khối của chính nó cắt (ba chấm, kẹp dòng, khung cao hay rộng cố định). */
const chuBiCat = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('main *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if (!own || el.clientWidth <= 1 || el.closest('.sr-only, [hidden], [inert]')) continue;
      const s = getComputedStyle(el);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const ngang = /hidden|clip/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1;
      const doc = /hidden|clip/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1;
      if (ngang || doc) out.push(el.textContent!.trim().slice(0, 60));
    }
    return out;
  });

test('dòng 26: chữ cỡ Lớn và tên dài không bị cắt ở từng ô tại 390px', async ({ page, api }) => {
  await page.setViewportSize(HEP);
  await seedSession(page);
  mockSession(api, makeUser({ id: 'u1', fullName: NGUOI_NHAN_DAI }));
  api.get('/me', {
    id: 'u1', fullName: NGUOI_NHAN_DAI, email: null, dob: null, avatarUrl: null, phone: '0912345678', role: 'CUSTOMER', referralCode: 'AN123', onboarded: true,
    segments: [], pointsBalance: 120, pointsConvertedBalance: 0, walletBalance: 0,
  });
  api.get('/me/notifications/prefs', { notifyPromo: true, notifyGarden: true });
  api.allowUnmocked(...PHU);

  await page.goto('/tai-khoan/cai-dat');
  await page.getByRole('radio', { name: /Lớn/ }).click();
  await expect(page.locator('html')).toHaveCSS('font-size', '18px');
  for (const path of ['/tai-khoan/cai-dat', '/tai-khoan/ho-so', '/tai-khoan']) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveCSS('font-size', '18px');
    if (path === '/tai-khoan') await expect(page.getByRole('main').getByText(NGUOI_NHAN_DAI).first()).toBeVisible({ timeout: 20_000 });
    else await expect(page.getByRole('main')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await chuBiCat(page), `${path}: chữ bị cắt`).toEqual([]);
    expect(await tranKhung(page), `${path}: chữ thò khỏi khung`).toEqual([]);
  }
});

test('dòng 34: trang Tiết kiệm với Refill nói mức tiết kiệm, "Thêm" đưa đúng loại can vào giỏ', async ({ page, api }) => {
  await page.setViewportSize(HEP);
  await seedSession(page);
  mockSession(api, makeUser({ id: 'u1' }));
  api.get('/config/public', { ...publicConfig(), refillFirstEnabled: true });
  api.get('/catalog/refill-pairs/landing', {
    enabled: true,
    pairs: [
      {
        bottle: { productId: 'p-chai', slug: 'chai-rua-chen', name: 'Nước Rửa Chén Tubu 500ml', thumbnail: null, price: 65_000, compareAt: null, sizeLabel: '500ml', inStock: true },
        refill: {
          productId: 'p-can', slug: 'can-rua-chen-10l', name: 'Refill Nước Rửa Chén Tubu 10L', thumbnail: null, variationId: 'v-can-10l',
          price: 890_000, compareAt: null, sizeLabel: '10L', inStock: true, tubu: true,
        },
        savingPct: 31,
      },
    ],
  });
  const gio = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 9_000_000, itemCount: 0 };
  api.get('/cart', gio);
  api.post('/cart/items', { ...gio, itemCount: 1 });
  api.allowUnmocked(...PHU);

  await page.goto('/tiet-kiem-refill');
  await refetchStale(page, api, 'GET', '/catalog/refill-pairs/landing');
  const row = page.getByTestId('refill-landing-row').filter({ hasText: '10L' });
  await expect(row).toContainText('tiết kiệm 410.000đ', { timeout: 20_000 });
  await expect(row).toContainText('890.000đ');
  const sent = api.waitForCall('POST', '/cart/items');
  await row.getByTestId('pdp-refill-add').click();
  expect((await sent).body).toMatchObject({ variationId: 'v-can-10l', quantity: 1 });
});

test('dòng 41: trang Cộng tác viên nói mức hoa hồng và nơi nhận tiền', async ({ page, api, request }) => {
  const cfg = (await (await request.get(`${API}/config/public`)).json()) as { affiliateDefaultRatePct?: number };
  expect(cfg.affiliateDefaultRatePct).toBeGreaterThan(0);
  mockNoSession(api);
  api.allowUnmocked(...PHU);
  await page.setViewportSize(HEP);
  await page.goto('/ctv');
  await expect(page.getByTestId('ctv-rate')).toContainText(`${cfg.affiliateDefaultRatePct}%`, { timeout: 20_000 });
  await expect(page.locator('main').getByText(/Ví Tubu/).filter({ visible: true }).first()).toBeVisible();
});

test('dòng 43: gõ phường thấy có giao và ngày giao; chính sách đổi trả ghi số ngày', async ({ page, api }) => {
  mockNoSession(api);
  api.get('/geo/communes', [{ code: '84_VN129_T1', name: PHUONG.name }]);
  api.get('/waste/warehouses', []);
  api.allowUnmocked(...PHU);
  await page.setViewportSize(HEP);

  await page.goto('/kiem-tra-giao-hang');
  const checker = page.getByTestId('zone-checker');
  await expect(checker.getByLabel('Phường/xã nhận hàng')).toBeEnabled({ timeout: 20_000 });
  await checker.getByLabel('Phường/xã nhận hàng').fill('Bến Thành');
  await checker.getByRole('button', { name: PHUONG.name }).click();
  const result = page.getByTestId('zone-checker-result');
  await expect(result).toContainText('Thực phẩm:');
  await expect(result).toContainText(/giao ngày[^.]*\d{2}\/\d{2}/);

  await page.goto('/chinh-sach/doi-tra');
  await expect(page.locator('main')).toContainText(/trong vòng [1-9]\d* ngày/);
});

test('dòng 53: địa chỉ tỉnh khác thấy phí giao và ngày giao dự kiến trước khi đặt', async ({ page, api, request }) => {
  const { cu } = await monThuong(request);
  const tinh = { code: '84_VN01', name: 'Hà Nội' };
  const phuong = { code: '84_VN0101', name: 'Phường Ba Đình' };
  await page.setViewportSize(HEP);
  await moCuaHang(page, api, [cu], [cu], false);
  api.get('/config/public', { ...publicConfig(), freeshipThreshold: 9_000_000, webGuestCartEnabled: true, webGuestCheckoutEnabled: true, shippingEta: { minDays: 2, maxDays: 4 } });
  api.get('/geo/provinces', [tinh]);
  api.get('/geo/communes', [phuong]);
  api.post('/checkout/guest/quote', ({ call }) => {
    const full = !!(call.body as { address?: unknown }).address;
    const id = `dong-${cu.variationId}`;
    return {
      subtotal: cu.price, discount: 0, comboDiscount: 0, total: full ? cu.price + 34_000 : null, shippingFee: full ? 34_000 : null, shipTo: null,
      shippingEstimate: PHI_GIAO, totalEstimate: cu.price + PHI_GIAO, blockedPaymentMethods: {}, codMax: 900_000, flashNotice: false,
      items: [{ id, variationId: cu.variationId, productName: cu.name, variationName: 'Mặc định', slug: cu.slug, thumbnail: null, unitPrice: cu.price, quantity: 1, total: cu.price }],
      shipments: [{ itemIds: [id], fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' }, shippingFee: 34_000 }],
    };
  });

  await page.goto('/thanh-toan');
  const form = page.getByTestId('guest-checkout');
  await expect(form).toBeVisible({ timeout: 30_000 });
  await dienDiaChiKhach(page, tinh.name, phuong.name);
  await expect(form.getByText('34.000đ').filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(form.getByText('Giao dự kiến', { exact: true })).toBeVisible();
  await expect(form.getByText(/^\d{2}\/\d{2} – \d{2}\/\d{2}$/)).toBeVisible();
  expect(api.callsTo('POST', '/checkout/guest/orders')).toHaveLength(0);
});

test('dòng 56: Trang chủ ghi đúng số điện thoại hỗ trợ ở 390px và 1280px', async ({ page, api }) => {
  mockNoSession(api);
  api.allowUnmocked(...PHU, 'GET /products/:a/:b/:c');
  for (const size of [HEP, RONG]) {
    await page.setViewportSize(size);
    await page.goto('/');
    const tel = page.locator('footer a[href^="tel:"]').filter({ visible: true }).first();
    await expect(tel).toHaveAttribute('href', 'tel:0984606774', { timeout: 20_000 });
    await expect(tel).toContainText('0984 606 774');
  }
});

for (const dangNhap of [false, true]) {
  test(`dòng 59: ${dangNhap ? 'đã' : 'chưa'} đăng nhập, bỏ chọn một gian chỉ tính gian còn lại, quay lại chọn đủ thấy 2 kiện`, async ({ page, api, request }) => {
    const { cu, choDeli } = await monThuong(request);
    await page.setViewportSize(HEP);
    await moCuaHang(page, api, [cu, choDeli], [cu, choDeli], dangNhap);
    const diThanhToan = async (n: number) => {
      const nut = dangNhap ? page.getByRole('link', { name: new RegExp(`^Thanh toán \\(${n}\\)`) }) : page.getByTestId('guest-cart-login');
      await nut.locator('visible=true').first().click();
      await page.waitForURL('**/thanh-toan', { timeout: 20_000 });
      if (!dangNhap) {
        const ten = page.getByTestId('guest-checkout').getByLabel('Họ tên người nhận');
        await expect(ten).toBeVisible({ timeout: 20_000 });
        if ((await ten.inputValue()) === '') await dienDiaChiKhach(page, TINH.name, PHUONG.name);
      }
    };
    const chon = () => page.getByRole('checkbox', { name: `Chọn ${choDeli.name} để thanh toán` }).locator('visible=true');

    await page.goto('/gio-hang');
    await chon().uncheck({ timeout: 20_000 });
    await diThanhToan(1);
    await expect(placeButton(page)).toHaveText(`Đặt hàng · ${money(cu.price + PHI_GIAO)}`, { timeout: 20_000 });
    await expect(page.locator('main').getByText(choDeli.name).filter({ visible: true })).toHaveCount(0);

    await page.goBack();
    await expect(shown(page, 'cart-line')).toHaveCount(2, { timeout: 20_000 });
    await chon().check();
    await diThanhToan(2);
    await expect(page.getByText('2 kiện giao riêng').locator('visible=true').first()).toBeVisible({ timeout: 20_000 });
    for (const m of [cu, choDeli]) await expect(page.locator('main').getByText(m.name).filter({ visible: true }).first()).toBeVisible();
    await expect(placeButton(page)).toHaveText(`Đặt hàng · ${money(cu.price + choDeli.price + 2 * PHI_GIAO)}`, { timeout: 20_000 });
  });
}

for (const dangNhap of [false, true]) {
  test(`dòng 64: ${dangNhap ? 'đã' : 'chưa'} đăng nhập, số lượng dừng ở số còn trong kho và báo "Chỉ còn 3 sản phẩm"`, async ({ page, api, request }) => {
    const { cu } = await monThuong(request);
    const itHang = bienThe(cu, 'mon-it-hang', 'Dầu gội sắp hết', 52_000, 3);
    await page.setViewportSize(HEP);
    await moCuaHang(page, api, [itHang], [itHang], dangNhap);
    if (dangNhap) {
      let qty = 1;
      const gio = () => ({
        items: [{
          id: 'dong-it-hang', variationId: itHang.variationId, slug: itHang.slug, productName: itHang.name, variationName: 'Mặc định', thumbnail: null,
          unitPrice: itHang.price, quantity: qty, stock: 3, weight: 300, total: itHang.price * qty,
        }],
        couponCode: null, subtotal: itHang.price * qty, discount: 0, freeship: false, freeshipThreshold: 9_000_000, itemCount: qty,
      });
      api.get('/cart', gio);
      api.patch('/cart/items/:id', ({ call }) => {
        qty = (call.body as { quantity: number }).quantity;
        return gio();
      });
    }
    await page.goto('/gio-hang');
    const dong = line(page, itHang);
    const tang = page.getByRole('button', { name: `Tăng số lượng ${itHang.name}` }).locator('visible=true');
    // Giỏ khách dùng QuantitySelector: số nằm ở span trước nút cộng, không có aria-live như giỏ đã đăng nhập.
    const so = dangNhap ? dong.locator('[aria-live="polite"]').first() : tang.locator('xpath=preceding-sibling::span[1]');
    await expect(so).toHaveText('1', { timeout: 20_000 });
    await tang.click();
    await expect(so).toHaveText('2');
    await tang.click();
    await expect(so).toHaveText('3');
    await expect(dong).toContainText('Chỉ còn 3 sản phẩm');
    // Khách chưa đăng nhập: nút chỉ báo aria-disabled nên vẫn bấm thử được.
    if (dangNhap) await expect(tang).toBeDisabled();
    else await tang.click({ force: true });
    await expect(so).toHaveText('3');
  });
}
