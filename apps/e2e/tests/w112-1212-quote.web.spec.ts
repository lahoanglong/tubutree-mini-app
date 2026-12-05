import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test, expect, type APIRequestContext } from '@playwright/test';

/**
 * W112: mã 12.12 trên API THẬT (DB tạm của web-gate.sh, không mock): tạo hai mã đúng mẫu của apps/api/src/modules/bundles/campaign-1212-tet.ts, bỏ hàng vào giỏ,
 * áp mã, báo giá. Kiểm số tiền máy chủ tính: TUBU1212 giảm 50.000đ từ 499.000đ; XANH1212 giảm 12% từ 299.000đ, tối đa 60.000đ; đơn thiếu tối thiểu thì
 * mã không áp; từ 199.000đ miễn phí giao. Không đặt đơn (không chạm Pancake/Zalo/cổng thanh toán). Mã ghi vào DB tạm rồi xoá sau spec.
 * Cần DB tạm: chạy qua apps/e2e/scripts/web-gate.sh; ngoài đó spec tự bỏ qua.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const SECRET = process.env.JWT_ACCESS_SECRET ?? '';
// W550: spec dùng NGƯỜI MUA RIÊNG và HAI MÃ RIÊNG (cùng điều khoản TUBU1212/XANH1212). Trước đây dùng chung người mua của E2E_API_TOKEN (giỏ, địa chỉ) và chính mã
// TUBU1212 với w176-flags-on.web.spec.ts và support/w176-flags-db.ts: chạy chung 2 worker thì spec kia xoá giỏ/mã giữa chừng (400 khi áp mã, 201 khi đơn dưới tối thiểu).
const BUYER_ID = 'e2e-w112-buyer';
const CODE_TUBU = 'E2E112TUBU';
const CODE_XANH = 'E2E112XANH';
const DB = process.env.DATABASE_URL ?? '';
const FREESHIP_FROM = 199_000;
const WINDOW = { startAt: new Date(Date.now() - 86_400_000), endAt: new Date(Date.now() + 7 * 86_400_000) };

interface Prisma {
  user: { upsert(a: Record<string, unknown>): Promise<unknown>; deleteMany(a: Record<string, unknown>): Promise<unknown> };
  coupon: { upsert(a: Record<string, unknown>): Promise<unknown>; deleteMany(a: Record<string, unknown>): Promise<unknown> };
  couponRedemption: { deleteMany(a: Record<string, unknown>): Promise<unknown> };
  $disconnect(): Promise<void>;
}
function prismaClient(): Prisma {
  const req = createRequire(path.resolve(__dirname, '../../api/package.json'));
  const { PrismaClient } = req('@prisma/client') as { PrismaClient: new (o: { datasources: { db: { url: string } } }) => Prisma };
  return new PrismaClient({ datasources: { db: { url: DB } } });
}

const b64 = (v: Buffer | string) => Buffer.from(v).toString('base64url');
function jwt(sub: string, role: string): string {
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ sub, role, zaloId: `z-${sub}`, iat: now, iatMs: Date.now(), exp: now + 3600 }));
  return `${head}.${body}.${b64(createHmac('sha256', SECRET).update(`${head}.${body}`).digest())}`;
}

const TOKEN = SECRET ? jwt(BUYER_ID, 'CUSTOMER') : '';

const headers = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };

async function call<T>(request: APIRequestContext, method: 'get' | 'post' | 'delete', url: string, data?: unknown): Promise<{ status: number; body: T }> {
  const res = await request[method](`${API}${url}`, { headers, data });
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
  subtotal: number;
  discount: number;
  couponCode: string | null;
  couponNotice?: string | null;
}
interface Quote {
  subtotal: number;
  discount: number;
  shippingFee: number;
  total: number;
}

async function cheapSellable(request: APIRequestContext): Promise<{ id: string; unit: number } | null> {
  const list = await request.get(`${API}/products?limit=40`).catch(() => null);
  if (!list?.ok()) return null;
  const slugs = ((await list.json()) as { data?: { slug: string }[] }).data?.map((p) => p.slug) ?? [];
  // W550b: bỏ phân loại đang có suất Giờ vàng (spec khác gieo đợt Giờ vàng trong cùng DB): hàng Giờ vàng không tính vào điều kiện của mã nên mã báo 0đ hoặc bị từ chối.
  const active = await request.get(`${API}/flash-sales/active`).catch(() => null);
  const flashIds = new Set<string>(active?.ok() ? (((await active.json().catch(() => [])) as { variationId?: string }[]) ?? []).map((f) => String(f.variationId)) : []);
  for (const slug of slugs) {
    const d = await request.get(`${API}/products/${encodeURIComponent(slug)}`).catch(() => null);
    if (!d?.ok()) continue;
    const p = (await d.json()) as { variations: Variation[] };
    const v = p.variations.find((x) => !flashIds.has(x.id) && x.stock >= 50 && (x.salePrice ?? x.retailPrice) >= 20_000 && (x.salePrice ?? x.retailPrice) <= 200_000);
    if (v) return { id: v.id, unit: v.salePrice ?? v.retailPrice };
  }
  return null;
}

test.describe('API 12.12: áp mã và báo giá', () => {
  // W550c NGUYÊN NHÂN THẬT: playwright.config có fullyParallel nên 2 worker chia các ca của spec này; beforeAll/afterAll chạy ở MỖI worker và afterAll của worker xong trước xoá
  // người mua và hai mã trong DB tạm dùng chung khi worker kia còn chạy (thêm giỏ P2003 "Tham chiếu không hợp lệ", áp mã 400, mã biến mất nên đơn dưới tối thiểu vẫn 201).
  // Chế độ serial dồn mọi ca vào MỘT worker nên dữ liệu chỉ gieo và xoá một lần.
  test.describe.configure({ mode: 'serial' });
  let prisma: Prisma | null = null;
  let addressId = '';
  let variation: { id: string; unit: number } | null = null;

  test.beforeAll(async ({ request }, testInfo) => {
    if (testInfo.project.name !== 'Web Customer Mobile') return;
    if (!TOKEN || !DB) return;
    prisma = prismaClient();
    await prisma.user.upsert({ where: { id: BUYER_ID }, update: { isBlocked: false }, create: { id: BUYER_ID, zaloId: `z-${BUYER_ID}`, role: 'CUSTOMER', fullName: 'E2E W112 Buyer', referralCode: 'W112BUY0' } });
    const common = { scope: 'PUBLIC', isActive: true, usageLimit: 50, perUserLimit: 5, listed: false, ...WINDOW };
    await prisma.coupon.upsert({
      where: { code: CODE_TUBU },
      update: { ...common, usedCount: 0 },
      create: { code: CODE_TUBU, type: 'AMOUNT', value: 50_000, minOrder: 499_000, ...common },
    });
    await prisma.coupon.upsert({
      where: { code: CODE_XANH },
      update: { ...common, usedCount: 0 },
      create: { code: CODE_XANH, type: 'PERCENT', value: 12, minOrder: 299_000, maxDiscount: 60_000, ...common },
    });
    const addr = await call<{ id: string }>(request, 'post', '/me/addresses', {
      recipient: 'Khách E2E 12.12',
      phone: '0901234567',
      province: 'TP. Hồ Chí Minh',
      district: '',
      ward: 'Phường Sài Gòn',
      street: '1 Đường thử',
      provinceCode: '84_VN79',
      districtCode: '',
      wardCode: '84_VN79_26734',
      isDefault: true,
    });
    addressId = addr.body?.id ?? '';
    variation = await cheapSellable(request);
  });

  test.afterAll(async ({ request }) => {
    if (!prisma) return;
    await clearCart(request).catch(() => undefined);
    if (addressId) await call(request, 'delete', `/me/addresses/${addressId}`).catch(() => undefined);
    await prisma.couponRedemption.deleteMany({ where: { coupon: { code: { in: [CODE_TUBU, CODE_XANH] } } } }).catch(() => undefined);
    await prisma.coupon.deleteMany({ where: { code: { in: [CODE_TUBU, CODE_XANH] } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: BUYER_ID } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  async function clearCart(request: APIRequestContext) {
    await call(request, 'delete', '/cart/coupon').catch(() => undefined);
    const cart = await call<Cart>(request, 'get', '/cart');
    for (const it of cart.body?.items ?? []) await call(request, 'delete', `/cart/items/${it.id}`);
  }

  /** Giỏ có tổng ≥ `target` (làm tròn lên số lượng), áp `code`, báo giá. */
  async function quoteFor(request: APIRequestContext, target: number, code: string | null) {
    await clearCart(request);
    const qty = Math.ceil(target / variation!.unit);
    const add = await call<Cart>(request, 'post', '/cart/items', { variationId: variation!.id, quantity: qty });
    expect(add.status, `thêm giỏ: ${JSON.stringify(add.body)}`).toBeLessThan(300);
    if (code) {
      const applied = await call<Cart>(request, 'post', '/cart/coupon', { code });
      expect(applied.status, `áp mã ${code}: ${JSON.stringify(applied.body)}`).toBeLessThan(300);
    }
    const cart = (await call<Cart>(request, 'get', '/cart')).body;
    const quote = await call<Quote>(request, 'post', '/checkout/quote', { addressId });
    expect(quote.status, `báo giá: ${JSON.stringify(quote.body)}`).toBeLessThan(300);
    return { cart, quote: quote.body, subtotal: variation!.unit * qty };
  }

  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'Một project là đủ');
    test.skip(!TOKEN || !DB, 'Cần DB tạm của web-gate.sh (E2E_API_TOKEN và DATABASE_URL)');
    test.skip(!variation || !addressId, 'DB tạm chưa có sản phẩm bán được hoặc không tạo được địa chỉ');
  });

  test('TUBU1212: đơn từ 499.000đ giảm đúng 50.000đ và miễn phí giao', async ({ request }) => {
    const r = await quoteFor(request, 520_000, CODE_TUBU);
    expect(r.subtotal).toBeGreaterThanOrEqual(499_000);
    expect(r.cart.couponCode).toBe(CODE_TUBU);
    expect(r.quote.discount).toBe(50_000);
    expect(r.quote.shippingFee).toBe(0);
    expect(r.quote.total).toBe(r.quote.subtotal - 50_000);
  });

  test('TUBU1212: đơn dưới 499.000đ bị máy chủ từ chối áp mã (400, nói cần đơn tối thiểu), giỏ không giữ mã, báo giá giảm 0đ', async ({ request }) => {
    await clearCart(request);
    const qty = Math.ceil(300_000 / variation!.unit);
    expect((await call<Cart>(request, 'post', '/cart/items', { variationId: variation!.id, quantity: qty })).status).toBeLessThan(300);
    const applied = await call<{ message?: string }>(request, 'post', '/cart/coupon', { code: CODE_TUBU });
    expect(variation!.unit * qty).toBeLessThan(499_000);
    expect(applied.status).toBe(400);
    expect(String(applied.body?.message ?? '')).toMatch(/tối thiểu|đơn từ|499/i);
    const cart = (await call<Cart>(request, 'get', '/cart')).body;
    expect(cart.couponCode).toBeNull();
    const quote = (await call<Quote>(request, 'post', '/checkout/quote', { addressId })).body;
    expect(quote.discount).toBe(0);
  });

  test('XANH1212: giảm 12% khi dưới trần', async ({ request }) => {
    const r = await quoteFor(request, 320_000, CODE_XANH);
    expect(r.quote.subtotal).toBeGreaterThanOrEqual(299_000);
    const expected = Math.floor((r.quote.subtotal * 12) / 100);
    expect(expected).toBeLessThanOrEqual(60_000);
    expect(r.quote.discount).toBe(expected);
  });

  test('XANH1212: đơn lớn chạm trần 60.000đ, không giảm quá', async ({ request }) => {
    const r = await quoteFor(request, 900_000, CODE_XANH);
    expect(Math.floor((r.quote.subtotal * 12) / 100)).toBeGreaterThan(60_000);
    expect(r.quote.discount).toBe(60_000);
  });

  test('freeship: đủ ngưỡng 199.000đ thì phí giao 0đ, dưới ngưỡng thì có phí', async ({ request }) => {
    const over = await quoteFor(request, FREESHIP_FROM + 1_000, null);
    expect(over.quote.subtotal).toBeGreaterThanOrEqual(FREESHIP_FROM);
    expect(over.quote.shippingFee).toBe(0);
    const under = await quoteFor(request, variation!.unit, null);
    if (under.quote.subtotal < FREESHIP_FROM) expect(under.quote.shippingFee).toBeGreaterThan(0);
    else test.info().annotations.push({ type: 'note', description: 'giá một đơn vị đã đủ ngưỡng freeship, bỏ phần dưới ngưỡng' });
  });
});
