import type { APIRequestContext, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { expect, publicConfig, reply, test, type MockApi } from './support/mock-api';
import { mockNoSession } from './support/flash-slot-mocks';
import { asRealBrowser } from './support/real-browser';

/**
 * Kệ mua tiếp sau khi quét ở /quet-ma cho khách sàn chưa đăng nhập (cờ `loyalty.scan_shop_shelf_enabled`): gửi mã giả, thấy tối đa 6 món Tubu bán chạy còn hàng,
 * thêm một món vào giỏ trình duyệt rồi đặt đơn mà không đăng nhập; phễu `scan_funnel` ghi đủ shelf, add, order. API bán chạy lỗi thì trang quét vẫn dùng được;
 * cờ tắt thì trang y như trước và không gọi API bán chạy.
 * Danh sách bán chạy và chi tiết món lấy từ API thật của DB e2e (kiểm luôn câu hỏi `inStock=true`), trả cho trình duyệt qua mock và chèn một món hết hàng lên đầu.
 * Có SCAN_SHOP_SHOTS_DIR thì chụp ảnh 375px (project Mobile) và 1280px (project máy tính).
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const SHOTS = process.env.SCAN_SHOP_SHOTS_DIR;
const CODE = 'SPXVN123456789';
const PHONE = '0912345678';
const ORDER = 'TUBU2026122300042';
const PROVINCE = { code: '84_VN79', name: 'TP. Hồ Chí Minh' };
const WARD = { code: '84_VN7901', name: 'Phường Bến Thành' };

interface Card {
  id: string;
  slug: string;
  name: string;
  inStock: boolean;
  fulfiller?: { kind: string };
}
interface Detail {
  slug: string;
  name: string;
  thumbnail: string | null;
  variations: { id: string; name: string; retailPrice: number; salePrice: number | null; stock: number }[];
}

const isMobile = (project: string) => project === 'Web Customer Mobile';

async function bestSellers(request: APIRequestContext): Promise<{ cards: Card[]; details: Detail[]; single: Detail }> {
  const res = await request.get(`${API}/products?sort=best_seller_30d&inStock=true&limit=12`);
  expect(res.status()).toBe(200);
  const cards = ((await res.json()) as { data: Card[] }).data;
  const tubu = cards.filter((c) => c.inStock && c.fulfiller?.kind === 'TUBU');
  expect(tubu.length, 'DB e2e phải có hơn 6 món Tubu còn hàng để kiểm trần').toBeGreaterThan(6);
  const details = await Promise.all(tubu.map(async (c) => (await (await request.get(`${API}/products/${encodeURIComponent(c.slug)}`)).json()) as Detail));
  const single = details.slice(0, 6).find((d) => d.variations.length === 1 && d.variations[0]!.stock > 0);
  expect(single, 'cần một món một phân loại còn hàng trong 6 món đầu').toBeTruthy();
  return { cards, details, single: single! };
}

function config(shelf: boolean) {
  return {
    ...publicConfig(),
    freeshipThreshold: 199_000,
    webGuestCartEnabled: true,
    webGuestCheckoutEnabled: true,
    loginZaloFirst: true,
    newCustomer: { welcomeVoucher: { amount: 30_000, minOrder: 199_000 }, firstOrderFreeShip: { enabled: true, minSubtotal: 99_000 } },
    loyalty: {
      earnPct: 2,
      marketplaceEarnPct: 1,
      marketplaceClaimEnabled: true,
      marketplaceClaimGuestEnabled: true,
      scanFunnelEventsEnabled: true,
      ...(shelf ? { scanShopShelfEnabled: true } : {}),
      vndPerPoint: 50,
      vndPerPointRedeem: 1,
      maxRedeemPct: 0.2,
    },
  };
}

function mockScan(api: MockApi, shelf: boolean): void {
  mockNoSession(api);
  api.get('/config/public', config(shelf));
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.post('/external-points/guest-claims', {
    status: 'CLAIMED',
    claimId: 'c-guest-1',
    channel: 'Shopee',
    maskedCode: 'SPX***789',
    points: 1250,
    expectedCreditAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    message: 'ok',
  });
  api.allowUnmocked('GET /:a', 'GET /:a/:b', 'GET /:a/:b/:c', 'GET /:a/:b/:c/:d', 'POST /affiliate/touch', 'POST /coupons/preview');
}

/** Gom tên bước `scan_funnel` từ mọi đường gửi (fetch lẫn beacon lúc rời trang) kèm nguyên văn thân để kiểm không lộ mã hay SĐT. */
function watchFunnel(page: Page): { steps: string[]; bodies: string[] } {
  const seen = { steps: [] as string[], bodies: [] as string[] };
  page.on('request', (r) => {
    if (r.method() !== 'POST' || !r.url().includes('/events/web')) return;
    const raw = decodeURIComponent((r.postData() ?? '').replace(/\+/g, ' '));
    seen.bodies.push(raw);
    for (const m of raw.matchAll(/"eventName":"scan_funnel".*?"step":"(\w+)"/g)) seen.steps.push(m[1]!);
  });
  return seen;
}

async function scan(page: Page): Promise<void> {
  await page.goto('/quet-ma?utm_source=shopee');
  await page.getByTestId('guest-phone').locator('input').fill(PHONE, { timeout: 30_000 });
  await page.getByTestId('claim-manual-toggle').click();
  await page.getByLabel('Hoặc nhập mã vận đơn').fill(CODE);
  await page.locator('form').getByRole('button', { name: 'Tích điểm' }).click();
  await expect(page.getByTestId('claim-result')).toBeVisible({ timeout: 15_000 });
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: 'disabled' });
}

const visible = (page: Page, testId: string) => page.locator(`[data-testid="${testId}"]:visible`).first();

test('quét mã giả → kệ bán chạy → có hàng trong giỏ → đặt đơn, không đăng nhập', async ({ page, api, request }, testInfo) => {
  const mobile = isMobile(testInfo.project.name);
  const width = mobile ? 375 : 1280;
  await page.setViewportSize({ width, height: 800 });
  const { cards, details, single } = await bestSellers(request);
  mockScan(api, true);
  const soldOut = { ...cards[0]!, id: 'het-hang', slug: 'het-hang', name: 'Món đã hết hàng', inStock: false };
  api.get('/products', { data: [soldOut, ...cards], meta: { page: 1, limit: 12, total: cards.length + 1 } });
  for (const d of details) api.get(`/products/${d.slug}`, d);
  const v = single.variations[0]!;
  const unit = v.salePrice ?? v.retailPrice;
  const total = unit + 19_000;
  api.get('/geo/provinces', [PROVINCE]);
  api.get('/geo/communes', [WARD]);
  api.post('/checkout/guest/quote', {
    flashNotice: false,
    blockedPaymentMethods: {},
    codMax: 500_000,
    subtotal: unit,
    discount: 0,
    comboDiscount: 0,
    shippingFee: 19_000,
    total,
    items: [{ id: v.id, variationId: v.id, productName: single.name, variationName: v.name, slug: single.slug, thumbnail: single.thumbnail, unitPrice: unit, quantity: 1, total: unit }],
  });
  api.post('/checkout/guest/orders', { code: ORDER, status: 'CONFIRMED', paymentMethod: 'COD', total, codes: [ORDER], keyAccepted: true });
  await asRealBrowser(page);
  const funnel = watchFunnel(page);

  await scan(page);
  const shelf = page.getByTestId('scan-shop-shelf');
  await expect(shelf).toBeVisible({ timeout: 20_000 });
  await expect(shelf.getByRole('button', { name: /^Thêm .* vào giỏ/ })).toHaveCount(6);
  await expect(page.getByText('Món đã hết hàng')).toHaveCount(0);
  await expect(page.getByTestId('scan-shop-offer')).toHaveText('Đăng nhập Zalo để nhận ưu đãi thành viên');
  await expect(page.getByTestId('scan-shop-now')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await shoot(page, `quet-ma-ke-mua-tiep-${width}`);

  await shelf.getByRole('button', { name: `Thêm ${single.name} vào giỏ` }).click();
  await expect(page.getByText('Đã thêm vào giỏ!')).toBeVisible({ timeout: 10_000 });
  expect(new URL(page.url()).pathname).toBe('/quet-ma');
  const stored = await page.evaluate(() => localStorage.getItem('tubu.guestCart.v1'));
  expect(JSON.parse(stored ?? '[]')).toEqual([expect.objectContaining({ variationId: v.id, slug: single.slug, quantity: 1 })]);
  expect(api.callsTo('POST', '/cart/items')).toHaveLength(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/quet-ma-da-them-${width}.png`, animations: 'disabled' });

  await page.getByRole('link', { name: 'Xem giỏ hàng' }).click();
  await page.waitForURL('**/gio-hang', { timeout: 15_000 });
  await expect(page.getByTestId('cart-line').filter({ hasText: single.name })).toBeVisible({ timeout: 15_000 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gio-hang-sau-quet-${width}.png`, animations: 'disabled' });

  // `goto` tải lại cả trang: sự kiện còn trong hàng đợi 5 giây có thể mất theo trang cũ khi máy tải cao.
  await expect.poll(() => funnel.steps, { timeout: 15_000 }).toContain('add');
  await page.goto('/thanh-toan');
  const form = page.getByTestId('guest-checkout');
  await form.getByLabel('Họ tên người nhận').fill('Nguyễn Văn An', { timeout: 20_000 });
  await form.getByLabel('Số điện thoại', { exact: true }).fill(PHONE);
  await form.getByLabel('Tỉnh/Thành phố').click();
  await page.getByRole('option', { name: PROVINCE.name }).click();
  await page.getByRole('option', { name: WARD.name }).click();
  await form.getByLabel('Số nhà, tên đường').fill('12 Lê Lợi');
  const place = visible(page, 'guest-place-order');
  await expect(place).toBeEnabled({ timeout: 15_000 });
  await place.click();
  await expect.poll(() => api.callsTo('POST', '/checkout/guest/orders').length, { timeout: 15_000 }).toBe(1);

  await expect.poll(() => funnel.steps, { timeout: 20_000 }).toEqual(expect.arrayContaining(['view', 'form', 'shelf', 'add', 'order']));
  for (const step of ['shelf', 'add', 'order']) expect(funnel.steps.filter((s) => s === step), step).toHaveLength(1);
  expect(funnel.bodies.join('\n')).not.toContain(CODE);
  expect(funnel.bodies.join('\n')).not.toContain(PHONE);
});

test('API bán chạy lỗi: không có kệ, kết quả quét và các lối đi tiếp vẫn dùng được', async ({ page, api }, testInfo) => {
  test.skip(!isMobile(testInfo.project.name), 'một khổ là đủ');
  await page.setViewportSize({ width: 375, height: 800 });
  mockScan(api, true);
  api.get('/products', reply(500, { statusCode: 500, message: 'lỗi' }));
  await scan(page);
  await expect.poll(() => api.callsTo('GET', '/products').length, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId('scan-shop-shelf')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('claim-result')).toBeVisible();
  await expect(page.getByTestId('scan-shop-now').getByRole('button')).toBeEnabled();
  await shoot(page, 'quet-ma-api-loi-375');
  await page.getByTestId('scan-another').getByRole('button').click();
  await expect(page.getByTestId('claim-result')).toHaveCount(0);
  await expect(page.getByTestId('guest-phone')).toBeVisible();
});

test('cờ tắt: không có kệ, không gọi API bán chạy', async ({ page, api }, testInfo) => {
  test.skip(!isMobile(testInfo.project.name), 'một khổ là đủ');
  await page.setViewportSize({ width: 375, height: 800 });
  mockScan(api, false);
  await scan(page);
  await expect(page.getByTestId('scan-shop-now')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('scan-shop-shelf')).toHaveCount(0);
  expect(api.callsTo('GET', '/products')).toHaveLength(0);
  await shoot(page, 'quet-ma-co-tat-375');
});
