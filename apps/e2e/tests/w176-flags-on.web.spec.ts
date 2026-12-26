import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test, expect, type APIRequestContext } from '@playwright/test';

/**
 * W176: bật từng cờ mới của đêm 03–04/12 trên API THẬT (DB tạm của web-gate.sh) rồi chạy luồng mua chính để chắc bật trên PROD không vỡ.
 * Cờ được bật/tắt qua `PUT /admin/config` thật (kiểm luôn luật ghi cấu hình và việc xoá cache), không ghi thẳng DB giữa chừng.
 * Chạy: E2E_W176_FLAGS_ON=1 apps/e2e/scripts/web-gate.sh tests/w176-flags-on.web.spec.ts --project="Web Customer Mobile"
 * (E2E_W176_FLAGS_ON=1 bật sẵn mọi cờ trước khi API chạy và web dựng, nên trang ISR `/tet` có banner mã). Ngoài web-gate spec tự bỏ qua.
 */
const ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
const API = `${ORIGIN}/api`;
const WEB = `http://localhost:${process.env.E2E_WEB_PORT}`;
const TOKEN = process.env.E2E_API_TOKEN ?? '';
const DB = process.env.DATABASE_URL ?? '';
const SECRET = process.env.JWT_ACCESS_SECRET ?? '';
const ADMIN_ID = 'e2e-w176-admin';
const BUYER2_ID = 'e2e-w176-buyer2';

const FLAGS_ON = [
  'checkout.gift_wrap_enabled',
  'campaign.tet_landing_enabled',
  'campaign.sale1212_home_enabled',
  'coupons.claim_expiry_notice_enabled',
  'remarketing.cart_abandon_enabled',
  'catalog.search_fuzzy_enabled',
  'catalog.search_popular_enabled',
  'reviews.reminder_card_enabled',
  'cart.waiting_card_enabled',
  'brands.follow_digest_enabled',
] as const;

type Row = Record<string, unknown>;
interface Prisma {
  user: { upsert(a: Row): Promise<unknown>; deleteMany(a: Row): Promise<unknown> };
  coupon: { upsert(a: Row): Promise<unknown>; deleteMany(a: Row): Promise<unknown> };
  order: { findUnique(a: Row): Promise<{ note: string | null; total: number } | null> };
  $disconnect(): Promise<void>;
}
function prismaClient(): Prisma {
  const req = createRequire(path.resolve(__dirname, '../../api/package.json'));
  const { PrismaClient } = req('@prisma/client') as { PrismaClient: new (o: unknown) => Prisma };
  return new PrismaClient({ datasources: { db: { url: DB } } });
}

const b64 = (v: Buffer | string) => Buffer.from(v).toString('base64url');
function jwt(sub: string, role: string): string {
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ sub, role, zaloId: `z-${sub}`, iat: now, iatMs: Date.now(), exp: now + 3600 }));
  return `${head}.${body}.${b64(createHmac('sha256', SECRET).update(`${head}.${body}`).digest())}`;
}

async function call<T = unknown>(request: APIRequestContext, token: string, method: 'get' | 'post' | 'put' | 'delete', url: string, data?: unknown, extra: Record<string, string> = {}) {
  const res = await request[method](`${API}${url}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...extra }, data });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status(), body: body as T };
}

interface Variation {
  id: string;
  stock: number;
  retailPrice: number;
  salePrice: number | null;
}
interface Cart {
  items: { id: string }[];
}

test.describe('W176: bật cờ mới rồi chạy luồng mua (API thật)', () => {
  test.skip(process.env.E2E_W176_FLAGS_ON !== '1', 'chỉ chạy qua web-gate.sh với E2E_W176_FLAGS_ON=1: cờ phải bật trước khi API chạy (CI không đặt)');
  let prisma: Prisma | null = null;
  let adminToken = '';
  let addressId = '';
  let slug = '';
  let variation: { id: string; unit: number } | null = null;
  const orderCodes: string[] = [];

  const setFlag = async (request: APIRequestContext, key: string, value: unknown) => call(request, adminToken, 'put', '/admin/config', { key, value });
  const cfg = async (request: APIRequestContext) => (await request.get(`${API}/config/public`)).json() as Promise<Record<string, unknown>>;

  test.beforeAll(async ({ request }, testInfo) => {
    if (testInfo.project.name !== 'Web Customer Mobile' || !TOKEN || !DB || !SECRET) return;
    prisma = prismaClient();
    await prisma.user.upsert({ where: { id: ADMIN_ID }, update: { role: 'ADMIN', isBlocked: false }, create: { id: ADMIN_ID, zaloId: 'z-e2e-w176-admin', role: 'ADMIN', fullName: 'E2E W176 Admin', referralCode: 'W176ADM0' } });
    adminToken = jwt(ADMIN_ID, 'ADMIN');
    const common = { scope: 'PUBLIC', isActive: true, usageLimit: 300, perUserLimit: 1, listed: false, startAt: new Date(Date.now() - 86_400_000), endAt: new Date(Date.now() + 14 * 86_400_000) };
    await prisma.coupon.upsert({ where: { code: 'TUBU1212' }, update: { ...common, usedCount: 0 }, create: { code: 'TUBU1212', type: 'AMOUNT', value: 50_000, minOrder: 499_000, ...common } });
    const addr = await call<{ id: string }>(request, TOKEN, 'post', '/me/addresses', {
      recipient: 'Khách E2E W176', phone: '0901234567', province: 'TP. Hồ Chí Minh', district: '', ward: 'Phường Sài Gòn', street: '1 Đường thử',
      provinceCode: '84_VN79', districtCode: '', wardCode: '84_VN79_26734', isDefault: true,
    });
    addressId = addr.body?.id ?? '';
    const list = await request.get(`${API}/products?limit=40`);
    const slugs = ((await list.json()) as { data?: { slug: string }[] }).data?.map((p) => p.slug) ?? [];
    for (const s of slugs) {
      const d = await request.get(`${API}/products/${encodeURIComponent(s)}`);
      if (!d.ok()) continue;
      const p = (await d.json()) as { variations: Variation[] };
      const v = p.variations.find((x) => x.stock >= 60 && (x.salePrice ?? x.retailPrice) >= 20_000 && (x.salePrice ?? x.retailPrice) <= 200_000);
      if (v) {
        slug = s;
        variation = { id: v.id, unit: v.salePrice ?? v.retailPrice };
        break;
      }
    }
  });

  test.afterAll(async ({ request }) => {
    if (!prisma) return;
    for (const code of orderCodes) await call(request, TOKEN, 'post', `/orders/${code}/cancel`, {}).catch(() => undefined);
    await clearCart(request).catch(() => undefined);
    if (addressId) await call(request, TOKEN, 'delete', `/me/addresses/${addressId}`).catch(() => undefined);
    await prisma.$disconnect();
  });

  async function clearCart(request: APIRequestContext, token = TOKEN) {
    await call(request, token, 'delete', '/cart/coupon').catch(() => undefined);
    const cart = await call<Cart>(request, token, 'get', '/cart');
    for (const it of cart.body?.items ?? []) await call(request, token, 'delete', `/cart/items/${it.id}`);
  }

  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'một project là đủ: dữ liệu thử chỉ gieo ở project Web Customer Mobile');
    test.skip(!prisma || !variation || !addressId, 'cần DB tạm của web-gate.sh, sản phẩm tồn đủ và địa chỉ thử');
  });

  test('1. mọi cờ bật: cấu hình công khai, khối 12.12 và /tet khớp', async ({ request, page }) => {
    const c = await cfg(request);
    expect(c.giftWrapEnabled, 'giftWrapEnabled').toBe(true);
    expect(c.sale1212Enabled, 'sale1212Enabled').toBe(true);
    const sale = await request.get(`${API}/campaigns/sale-1212`);
    expect(sale.status()).toBe(200);
    const s = (await sale.json()) as { enabled: boolean; endsAt: string | null; coupon: { code: string } | null };
    expect(s.enabled).toBe(true);
    expect(s.coupon?.code).toBe('TUBU1212');
    const tet = await request.get(`${API}/campaigns/tet-landing`);
    expect(tet.status()).toBe(200);
    expect(((await tet.json()) as { enabled: boolean }).enabled).toBe(true);

    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const bad: string[] = [];
    page.on('response', (r) => {
      if (r.url().startsWith(ORIGIN) && r.status() >= 500) bad.push(`${r.status()} ${r.url()}`);
    });
    const home = await page.goto(`${WEB}/`);
    expect(home?.status()).toBe(200);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const tetPage = await page.goto(`${WEB}/tet`);
    expect(tetPage?.status(), '/tet khi cờ bật từ trước lúc dựng').toBe(200);
    await expect(page.locator('h1')).toBeVisible();
    // `TET_OFFERS_ON` (apps/web/src/lib/tet-landing-copy.ts) đang false: mã đã nhập cũng không hiện.
    await expect(page.getByTestId('tet-coupon')).toHaveCount(0);
    const pdp = await page.goto(`${WEB}/san-pham/${slug}`);
    expect(pdp?.status()).toBe(200);
    expect(errors, 'không lỗi JS trên Trang chủ, /tet, trang món').toEqual([]);
    expect(bad, 'không có 5xx từ API').toEqual([]);
  });

  test('2. đổi cờ qua admin có hiệu lực ngay; giá trị sai kiểu bị chặn', async ({ request }) => {
    for (const key of FLAGS_ON) {
      const bad = await setFlag(request, key, 'true');
      expect(bad.status, `${key}="true" (chuỗi) phải bị chặn`).toBe(400);
    }
    expect((await setFlag(request, 'coupon.abuse_guard_mode', 'nonsense')).status, 'chế độ lạ').toBe(400);
    for (const mode of ['off', 'block', 'report']) expect((await setFlag(request, 'coupon.abuse_guard_mode', mode)).status, `chế độ ${mode}`).toBeLessThan(300);

    expect((await setFlag(request, 'checkout.gift_wrap_enabled', false)).status).toBeLessThan(300);
    expect((await cfg(request)).giftWrapEnabled).toBe(false);
    expect((await setFlag(request, 'campaign.sale1212_home_enabled', false)).status).toBeLessThan(300);
    expect((await cfg(request)).sale1212Enabled).toBe(false);
    const off = (await (await request.get(`${API}/campaigns/sale-1212`)).json()) as { enabled: boolean; coupon: unknown };
    expect(off.enabled).toBe(false);
    expect(off.coupon).toBeNull();
    for (const key of ['checkout.gift_wrap_enabled', 'campaign.sale1212_home_enabled']) expect((await setFlag(request, key, true)).status).toBeLessThan(300);
    expect((await cfg(request)).giftWrapEnabled).toBe(true);
  });

  async function fillCart(request: APIRequestContext, target: number, code: string | null) {
    await clearCart(request);
    const qty = Math.ceil(target / variation!.unit);
    const add = await call(request, TOKEN, 'post', '/cart/items', { variationId: variation!.id, quantity: qty });
    expect(add.status, 'thêm giỏ').toBeLessThan(300);
    if (code) expect((await call(request, TOKEN, 'post', '/cart/coupon', { code })).status, `áp mã ${code}`).toBeLessThan(300);
  }

  test('3. luồng mua với cờ bật: tìm, giỏ, mã, báo giá, đặt đơn COD kèm gói quà, xem đơn, huỷ', async ({ request }) => {
    const popular = await request.get(`${API}/search/popular`);
    expect(popular.status(), 'gợi ý phổ biến').toBe(200);
    const typo = await request.get(`${API}/products?q=${encodeURIComponent('shampo')}&limit=5`);
    expect(typo.status(), 'tìm gõ sai').toBe(200);
    expect((await request.get(`${API}/products?limit=12&sort=best_seller_30d`)).status()).toBe(200);
    expect((await request.get(`${API}/home`)).status(), 'khối Trang chủ gộp').toBe(200);

    await fillCart(request, 520_000, 'TUBU1212');
    const quote = await call<{ subtotal: number; discount: number; total: number }>(request, TOKEN, 'post', '/checkout/quote', { addressId });
    expect(quote.status, 'báo giá').toBeLessThan(300);
    expect(quote.body.discount, 'TUBU1212 giảm 50.000đ').toBe(50_000);

    const message = 'Chúc mừng năm mới';
    const placed = await call<Record<string, unknown>>(
      request, TOKEN, 'post', '/checkout/place-order',
      { addressId, paymentMethod: 'COD', pointsToUse: 0, expectedTotal: quote.body.total, note: 'giao giờ hành chính', giftWrap: { message } },
      { 'idempotency-key': `w176-${Date.now()}`, 'x-client-platform': 'web' },
    );
    expect(placed.status, `đặt đơn: ${JSON.stringify(placed.body)}`).toBeLessThan(300);
    const code = JSON.stringify(placed.body).match(/"code":"([A-Z0-9]+)"/)?.[1];
    expect(code, 'có mã đơn').toBeTruthy();
    orderCodes.push(code!);

    const row = await prisma!.order.findUnique({ where: { code } });
    expect(row?.total, 'tổng đơn = tổng báo giá').toBe(quote.body.total);
    expect(row?.note?.split('\n')[0]).toBe(`[Gói quà] Thiệp: ${message}`);
    expect(row?.note).toContain('giao giờ hành chính');

    const detail = await call<{ note?: string | null }>(request, TOKEN, 'get', `/orders/${code}`);
    expect(detail.status, 'khách xem đơn').toBe(200);
    expect(detail.body.note ?? '', 'khách không thấy dòng gói quà nội bộ').not.toContain('[Gói quà]');
    expect((await call(request, TOKEN, 'get', '/orders/status-counts')).status).toBe(200);
    expect((await call(request, TOKEN, 'get', '/orders/home-todo')).status).toBe(200);
    expect((await call(request, adminToken, 'get', `/admin/orders?search=${code}`)).status, 'admin liệt kê đơn').toBe(200);
    expect((await call(request, adminToken, 'get', '/admin/dashboard/campaign-ops')).status, 'thẻ Vận hành 12.12').toBe(200);

    const cancel = await call(request, TOKEN, 'post', `/orders/${code}/cancel`, {});
    expect(cancel.status, 'huỷ đơn').toBeLessThan(300);
    orderCodes.pop();
  });

  test('4. gói quà: cờ tắt thì đặt đơn kèm gói quà bị từ chối rõ ràng, bật lại thì chạy', async ({ request }) => {
    await fillCart(request, 220_000, null);
    expect((await setFlag(request, 'checkout.gift_wrap_enabled', false)).status).toBeLessThan(300);
    const refused = await call<{ message?: string | string[] }>(request, TOKEN, 'post', '/checkout/place-order', { addressId, paymentMethod: 'COD', pointsToUse: 0, giftWrap: { message: 'x' } }, { 'idempotency-key': `w176-off-${Date.now()}` });
    expect(refused.status).toBe(400);
    expect((await setFlag(request, 'checkout.gift_wrap_enabled', true)).status).toBeLessThan(300);
    const tooLong = await call(request, TOKEN, 'post', '/checkout/place-order', { addressId, paymentMethod: 'COD', pointsToUse: 0, giftWrap: { message: 'a'.repeat(300) } }, { 'idempotency-key': `w176-long-${Date.now()}` });
    expect(tooLong.status, 'lời chúc quá dài').toBe(400);
    await clearCart(request);
  });

  test('5. chống lạm dụng mã: report không chặn, block chặn khi trùng SĐT người nhận giữa hai tài khoản', async ({ request }) => {
    await prisma!.user.upsert({ where: { id: BUYER2_ID }, update: { isBlocked: false }, create: { id: BUYER2_ID, zaloId: 'z-e2e-w176-b2', role: 'CUSTOMER', fullName: 'E2E W176 Buyer 2', referralCode: 'W176BY20' } });
    const token2 = jwt(BUYER2_ID, 'CUSTOMER');
    const addr2 = await call<{ id: string }>(request, token2, 'post', '/me/addresses', {
      recipient: 'Khách E2E W176 hai', phone: '0901234567', province: 'TP. Hồ Chí Minh', district: '', ward: 'Phường Sài Gòn', street: '1 Đường thử',
      provinceCode: '84_VN79', districtCode: '', wardCode: '84_VN79_26734', isDefault: true,
    });
    const code1: string[] = [];
    try {
      await prisma!.coupon.upsert({ where: { code: 'W176ONCE' }, update: { usedCount: 0, isActive: true }, create: { code: 'W176ONCE', type: 'AMOUNT', value: 10_000, minOrder: 100_000, scope: 'PUBLIC', isActive: true, usageLimit: 50, perUserLimit: 1, listed: false, startAt: new Date(Date.now() - 86_400_000), endAt: new Date(Date.now() + 7 * 86_400_000) } });
      const order = async (token: string, address: string, mode: string) => {
        expect((await setFlag(request, 'coupon.abuse_guard_mode', mode)).status).toBeLessThan(300);
        await clearCart(request, token);
        expect((await call(request, token, 'post', '/cart/items', { variationId: variation!.id, quantity: Math.ceil(120_000 / variation!.unit) })).status).toBeLessThan(300);
        expect((await call(request, token, 'post', '/cart/coupon', { code: 'W176ONCE' })).status).toBeLessThan(300);
        return call<Record<string, unknown>>(request, token, 'post', '/checkout/place-order', { addressId: address, paymentMethod: 'COD', pointsToUse: 0 }, { 'idempotency-key': `w176-ab-${mode}-${token.slice(-6)}-${Date.now()}` });
      };
      const first = await order(TOKEN, addressId, 'report');
      expect(first.status, 'tài khoản 1 đặt đơn có mã').toBeLessThan(300);
      code1.push(JSON.stringify(first.body).match(/"code":"([A-Z0-9]+)"/)?.[1] ?? '');
      const reported = await order(token2, addr2.body.id, 'report');
      expect(reported.status, 'chế độ report không chặn').toBeLessThan(300);
      const reportedCode = JSON.stringify(reported.body).match(/"code":"([A-Z0-9]+)"/)?.[1];
      if (reportedCode) await call(request, token2, 'post', `/orders/${reportedCode}/cancel`, {});
      const blocked = await order(token2, addr2.body.id, 'block');
      expect(blocked.status, 'block chặn tài khoản 2 trùng SĐT người nhận với tài khoản 1').toBe(400);
      expect(JSON.stringify(blocked.body)).toContain('COUPON_PER_PERSON');
    } finally {
      await setFlag(request, 'coupon.abuse_guard_mode', 'report').catch(() => undefined);
      for (const c of code1) if (c) await call(request, TOKEN, 'post', `/orders/${c}/cancel`, {}).catch(() => undefined);
      await clearCart(request, token2).catch(() => undefined);
      if (addr2.body?.id) await call(request, token2, 'delete', `/me/addresses/${addr2.body.id}`).catch(() => undefined);
      await prisma!.coupon.deleteMany({ where: { code: 'W176ONCE' } }).catch(() => undefined);
    }
  });

  test('7. cờ của release #5 (thẻ nhắc đánh giá, thẻ giỏ đang chờ, bản tin thương hiệu): bật thì đường thẻ trả 200 đúng dạng, tắt thì card=null', async ({ request }) => {
    await fillCart(request, 220_000, null);
    for (const [path, key] of [['/cart/waiting', 'cart.waiting_card_enabled'], ['/me/review-reminder', 'reviews.reminder_card_enabled']] as const) {
      expect((await setFlag(request, key, true)).status, key).toBeLessThan(300);
      const on = await call<{ card?: unknown }>(request, TOKEN, 'get', path);
      expect(on.status, `${path} khi bật`).toBe(200);
      expect(on.body, `${path} có trường card`).toHaveProperty('card');
      expect((await setFlag(request, key, false)).status).toBeLessThan(300);
      const off = await call<{ card: unknown }>(request, TOKEN, 'get', path);
      expect(off.status, `${path} khi tắt`).toBe(200);
      expect(off.body.card, `${path} tắt thì không có thẻ`).toBeNull();
      expect((await setFlag(request, key, true)).status).toBeLessThan(300);
    }
    expect((await setFlag(request, 'brands.follow_digest_enabled', 'true')).status, 'chuỗi "true" bị chặn').toBe(400);
    await clearCart(request);
  });

  test('6. tắt hết cờ: Trang chủ và đặt đơn chạy y như trước, API không trả khối 12.12', async ({ request }) => {
    for (const key of FLAGS_ON) expect((await setFlag(request, key, false)).status, key).toBeLessThan(300);
    try {
      const c = await cfg(request);
      expect(c.giftWrapEnabled).toBe(false);
      expect(c.sale1212Enabled).toBe(false);
      expect(((await (await request.get(`${API}/campaigns/tet-landing`)).json()) as { enabled: boolean }).enabled).toBe(false);
      expect((await request.get(`${API}/home`)).status()).toBe(200);
      expect((await request.get(`${API}/products?q=shampo&limit=5`)).status()).toBe(200);
      await fillCart(request, 220_000, null);
      const quote = await call<{ total: number }>(request, TOKEN, 'post', '/checkout/quote', { addressId });
      expect(quote.status).toBeLessThan(300);
      const placed = await call<Record<string, unknown>>(request, TOKEN, 'post', '/checkout/place-order', { addressId, paymentMethod: 'COD', pointsToUse: 0, expectedTotal: quote.body.total }, { 'idempotency-key': `w176-alloff-${Date.now()}` });
      expect(placed.status, `đặt đơn khi mọi cờ tắt: ${JSON.stringify(placed.body)}`).toBeLessThan(300);
      const code = JSON.stringify(placed.body).match(/"code":"([A-Z0-9]+)"/)?.[1];
      if (code) orderCodes.push(code);
    } finally {
      for (const key of FLAGS_ON) await setFlag(request, key, true).catch(() => undefined);
    }
  });
});
