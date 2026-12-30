import { CartService } from '../cart/cart.service';
import { CouponsService } from '../coupons/coupons.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { FlashSaleService } from '../flash-sale/flash-sale.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { ComboService } from '../storefront/combo.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { BadRequestException } from '@nestjs/common';
import type { CheckoutService } from '../checkout/checkout.service';
import { combinedRedeemCap } from '../pricing/redeem-cap';
import { MemberAutoCouponService } from './member-auto-coupon.service';
import { MEMBER_PRICE_FLAG, MemberPricingService, type WalletCoupon } from './member-pricing.service';

/**
 * Tương đương THẬT với giỏ: giá thành viên đi qua CouponsService thật và CartService thật (chỉ DB và Giờ vàng là giả).
 * Với cùng một sản phẩm, một đơn vị, nhập tay đúng mã được chọn vào giỏ thì tổng giỏ phải bằng giá đã hiện.
 */

const USER = 'u1';
const PAST = new Date('2026-01-01T00:00:00.000Z');
const FUTURE = new Date('2027-12-31T00:00:00.000Z');

interface Row {
  id: string;
  code: string;
  type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
  value: number;
  minOrder: number | null;
  maxDiscount: number | null;
  usageLimit: number | null;
  perUserLimit: number;
  applyTo: unknown;
}
const row = (code: string, type: Row['type'], value: number, extra: Partial<Row> = {}): Row => ({
  id: `id-${code}`,
  code,
  type,
  value,
  minOrder: null,
  maxDiscount: null,
  usageLimit: null,
  perUserLimit: 0,
  applyTo: null,
  ...extra,
});

interface Scenario {
  name: string;
  price: number;
  coupons: Row[];
  redeemPct?: number;
  flashPrice?: number;
  /** Số lượt toàn cục đã dùng, theo mã. */
  used?: Record<string, number>;
  /** Số lượt khách này đã dùng, theo mã. */
  usedMine?: Record<string, number>;
  /** product.quantityTiers = null: giỏ rơi về bậc "Mua nhiều giảm sâu" mặc định. */
  defaultTiers?: boolean;
  /** Số sản phẩm cùng giá (p1..pn) trong danh mục để hỏi giá. */
  n?: number;
  flag?: boolean;
  /** Khách chưa có đơn nào: không đủ điều kiện giá thành viên. */
  newCustomer?: boolean;
  /** Tiền giao được miễn khi dùng mã FREESHIP (phí giao của giỏ nhỏ dưới ngưỡng). */
  shipFee?: number;
  /** Giá thấp hơn giá giỏ thu là KHÔNG được; bằng nhau là yêu cầu khi true. */
  exact: boolean;
  expectItem: boolean;
  /** Mã nhập tay vẫn giảm được dù không hiện giá thành viên (mã quá nửa giá). */
  manualStillDiscounts?: boolean;
}

function build(sc: Scenario) {
  const flashMap = new Map(sc.flashPrice ? [['v1', { itemId: 'fi1', flashPrice: sc.flashPrice, quota: 10, soldCount: 0, maxPerUser: 5, remainingForUser: 5, endAt: new Date(Date.now() + 3600_000) }]] : []);
  const byCode = new Map(sc.coupons.map((c) => [c.code, c]));
  const full = (c: Row) => ({ ...c, title: c.code, isActive: true, startAt: PAST, endAt: FUTURE, scope: 'PUBLIC', scopeMeta: null, newCustomerOnly: false });
  let cartCoupon: string | null = null;
  let couponSource: string | null = null;
  type SrcCond = string | null | { not: string };
  interface CartWhere {
    couponCode?: string | null | { not: null };
    couponSource?: SrcCond;
    NOT?: { couponSource?: SrcCond };
    OR?: { couponSource?: SrcCond }[];
  }
  const wheres: CartWhere[] = [];
  const srcMatches = (c: SrcCond): boolean => (c === null ? couponSource === null : typeof c === 'string' ? couponSource === c : couponSource !== null && couponSource !== c.not);
  const matchWhere = (w: CartWhere): boolean =>
    (w.couponCode === undefined || (w.couponCode !== null && typeof w.couponCode === 'object' ? cartCoupon !== null : w.couponCode === cartCoupon)) &&
    (w.couponSource === undefined || srcMatches(w.couponSource)) &&
    (w.NOT?.couponSource === undefined || (couponSource !== null && !srcMatches(w.NOT.couponSource))) &&
    (w.OR === undefined || w.OR.some((o) => o.couponSource === undefined || srcMatches(o.couponSource)));
  const lines: { id: string; variationId: string; quantity: number; productId?: string }[] = [{ id: 'ci1', variationId: 'v1', quantity: 1 }];
  const ids = Array.from({ length: sc.n ?? 1 }, (_, i) => `p${i + 1}`);
  const userFacts = { tierId: null, phone: '0900000001', phoneVerifiedAt: null, zaloId: 'z1' };
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue({ id: USER, ...userFacts, role: 'CUSTOMER', isBlocked: false, mergedIntoId: null }) },
    order: { findFirst: jest.fn().mockResolvedValue(sc.newCustomer ? null : { id: 'o1' }) },
    posPointCredit: { findFirst: jest.fn().mockResolvedValue(null) },
    product: { findMany: jest.fn().mockResolvedValue(ids.map((id) => ({ id, basePrice: sc.price, salePrice: null, storefrontId: null }))) },
    variation: { findMany: jest.fn().mockResolvedValue(ids.map((id, i) => ({ id: `v${i + 1}`, sku: `A${i}`, productId: id, retailPrice: sc.price, salePrice: null, stock: 20 }))) },
    coupon: {
      findUnique: jest.fn(async ({ where }: { where: { code: string } }) => {
        const c = byCode.get(where.code);
        return c ? { ...full(c), _count: { redemptions: sc.usedMine?.[c.code] ?? 0 } } : null;
      }),
      findMany: jest.fn(async ({ where }: { where: { code: { in: string[] } } }) => where.code.in.map((k) => byCode.get(k)).filter((c): c is Row => !!c).map(full)),
    },
    couponRedemption: {
      count: jest.fn(async ({ where }: { where: { couponId: string } }) => sc.used?.[where.couponId.replace('id-', '')] ?? 0),
      groupBy: jest.fn(async ({ where }: { where: { couponId: { in: string[] }; userId?: string } }) =>
        where.userId ? where.couponId.in.map((id) => ({ couponId: id, _count: { _all: sc.usedMine?.[id.replace('id-', '')] ?? 0 } })) : where.couponId.in.map((id) => ({ couponId: id, _count: { _all: sc.used?.[id.replace('id-', '')] ?? 0 } })),
      ),
    },
    couponClaim: { findMany: jest.fn().mockResolvedValue([]) },
    cart: {
      fields: { updatedAt: 'updatedAt' },
      findUnique: jest.fn(async () => ({ id: 'c1', couponCode: cartCoupon, couponSource, user: { ...userFacts, _count: { orders: 1 } } })),
      // Prisma giả theo NGỮ NGHĨA SQL (NULL không bằng, không khác, không NOT-bằng bất cứ giá trị nào): `{ not: 'OFF' }` và `NOT: { ... }` KHÔNG khớp dòng có couponSource NULL.
      updateMany: jest.fn(async ({ where, data }: { where: CartWhere; data: { couponCode?: string | null; couponSource?: string | null } }) => {
        wheres.push(where);
        if (!matchWhere(where)) return { count: 0 };
        if (data.couponCode !== undefined) cartCoupon = data.couponCode;
        if (data.couponSource !== undefined) couponSource = data.couponSource;
        return { count: 1 };
      }),
      upsert: jest.fn(async ({ update }: { update: { couponCode?: string | null; couponSource?: string | null } }) => {
        if (update.couponCode !== undefined) cartCoupon = update.couponCode;
        if (update.couponSource !== undefined) couponSource = update.couponSource;
        return { id: 'c1' };
      }),
      update: jest.fn(async ({ data }: { data: { couponCode?: string | null; couponSource?: string | null } }) => {
        if (data.couponCode !== undefined) cartCoupon = data.couponCode;
        if (data.couponSource !== undefined) couponSource = data.couponSource;
        return { id: 'c1' };
      }),
    },
    cartItem: {
      findMany: jest.fn(async () =>
        lines.map(({ productId, ...l }) => ({
          ...l,
          variation: {
            productId: productId ?? l.variationId.replace('v', 'p'),
            name: '500ml',
            isActive: true,
            pancakeId: 'pk-1',
            retailPrice: sc.price,
            salePrice: null,
            stock: 20,
            weight: 500,
            product: { isActive: true, approvalStatus: 'APPROVED', name: 'Nước rửa chén', slug: 'nuoc-rua-chen', thumbnail: null, fulfilment: 'TUBU', storefrontId: null, quantityTiers: sc.defaultTiers ? null : [], storefront: null },
          },
        })),
      ),
      deleteMany: jest.fn(async () => ({ count: 1 })),
    },
    membershipTier: { findUnique: jest.fn().mockResolvedValue(null) },
    // Hàm thường, không jest.fn: `queries()` chỉ đếm lệnh trên model.
    async $transaction(run: (tx: unknown) => Promise<unknown>) {
      return run(this);
    },
  } as unknown as PrismaService;
  const config = {
    get: jest.fn(async (k: string, fb: unknown) => {
      if (k === MEMBER_PRICE_FLAG) return sc.flag ?? true;
      if (k === 'loyalty.max_redeem_pct' && sc.redeemPct !== undefined) return sc.redeemPct;
      return fb;
    }),
  } as unknown as SystemConfigService;
  const flashSale = { resolveEffective: jest.fn().mockResolvedValue(flashMap) } as unknown as FlashSaleService;
  const coupons = new CouponsService(prisma);
  const wallet: WalletCoupon[] = sc.coupons.map((c) => ({ code: c.code, type: c.type, value: c.value, minOrder: c.minOrder, maxDiscount: c.maxDiscount, endAt: FUTURE, title: c.code, products: null }));
  const loyalty = { getAvailableCoupons: jest.fn().mockResolvedValue(wallet) } as unknown as LoyaltyService;
  const member = new MemberPricingService(prisma, config, loyalty, coupons, flashSale);
  const analytics = { record: jest.fn(), recordMany: jest.fn() } as unknown as AnalyticsEventsService;
  const combo = { computeWithGroups: jest.fn().mockResolvedValue({ total: 0, perLine: {}, groups: [] }) } as unknown as ComboService;
  const cart = new CartService(prisma, coupons, config, flashSale, analytics, combo);
  const queries = () =>
    Object.values(prisma as unknown as Record<string, Record<string, { mock?: { calls: unknown[] } }>>).reduce(
      (n, model) => n + Object.values(model).reduce((m, fn) => m + (fn.mock?.calls.length ?? 0), 0),
      0,
    );
  // Xem trước mã của thanh toán (CheckoutService.couponPreviews) dựng từ CouponsService THẬT + phí giao cố định của kịch bản; logic thật của hàm đó có spec riêng.
  const checkout = {
    couponPreviews: jest.fn(async () => {
      const held = sc.coupons.map((c) => c.code);
      const results = await coupons.previewMany(held, USER, sc.price, [{ productId: 'p1', total: sc.price }]);
      const cap = combinedRedeemCap(sc.price, sc.redeemPct ?? 0.2);
      return {
        coupons: [...results].map(([code, r]) =>
          r instanceof BadRequestException
            ? { code, eligible: false, discount: 0 }
            : { code, eligible: true, discount: Math.min(r.discount, cap), ...(r.freeship ? { freeshipSaving: sc.shipFee ?? 0 } : {}) },
        ),
      };
    }),
  } as unknown as CheckoutService;
  const auto = new MemberAutoCouponService(member, cart, checkout, config);
  auto.onModuleInit();
  return {
    member,
    ids,
    queries,
    cart,
    auto,
    checkout,
    wheres,
    lines,
    prisma,
    state: () => ({ code: cartCoupon, source: couponSource }),
    setState: (code: string | null, source: string | null) => {
      cartCoupon = code;
      couponSource = source;
    },
    /** Tổng tiền hàng của giỏ khi khách nhập tay `code` (null = không nhập mã). */
    async cartTotal(code: string | null) {
      cartCoupon = code;
      const c = await cart.getCart(USER, null);
      return { total: c.subtotal - c.comboDiscount - c.discount, discount: c.discount };
    },
  };
}

const SCENARIOS: Scenario[] = [
  { name: 'PERCENT 10% dưới trần', price: 100_000, coupons: [row('P10', 'PERCENT', 10)], exact: true, expectItem: true },
  { name: 'PERCENT 30% bị trần gộp 20% kẹp', price: 100_000, coupons: [row('P30', 'PERCENT', 30)], exact: true, expectItem: true },
  { name: 'AMOUNT 50.000đ trên 120.000đ bị trần 20% kẹp', price: 120_000, coupons: [row('A50', 'AMOUNT', 50_000)], exact: true, expectItem: true },
  { name: 'trần giảm maxDiscount', price: 100_000, coupons: [row('PM', 'PERCENT', 50, { maxDiscount: 8_000 })], exact: true, expectItem: true },
  { name: 'món 40.000đ, AMOUNT 50.000đ, trần 20%', price: 40_000, coupons: [row('A50', 'AMOUNT', 50_000)], exact: true, expectItem: true },
  { name: 'hai mã: chọn mã giảm nhiều hơn, giỏ cùng số khi nhập mã đó', price: 100_000, coupons: [row('LOW', 'PERCENT', 5), row('HIGH', 'PERCENT', 15)], exact: true, expectItem: true },
  { name: 'Giờ vàng: không có giá thành viên, giỏ cũng không giảm thêm', price: 100_000, flashPrice: 70_000, coupons: [row('A50', 'AMOUNT', 50_000)], exact: true, expectItem: false },
  { name: 'mã hết lượt toàn cục: không có giá, giỏ gỡ mã', price: 100_000, coupons: [row('FULL', 'PERCENT', 10, { usageLimit: 100 })], used: { FULL: 100 }, exact: true, expectItem: false },
  { name: 'mã còn lượt toàn cục: có giá và giỏ khớp', price: 100_000, coupons: [row('LEFT', 'PERCENT', 10, { usageLimit: 100 })], used: { LEFT: 99 }, exact: true, expectItem: true },
  { name: 'đơn tối thiểu cao hơn giá', price: 100_000, coupons: [row('MIN', 'PERCENT', 10, { minOrder: 150_000 })], exact: true, expectItem: false },
  { name: 'mã gắn sản phẩm khác', price: 100_000, coupons: [row('OTHER', 'PERCENT', 10, { applyTo: { productIds: ['p9'] } })], exact: true, expectItem: false },
  { name: 'product.quantityTiers=null: bậc Mua nhiều mặc định tải vào nhưng 1 đơn vị không dính', price: 100_000, defaultTiers: true, coupons: [row('P10', 'PERCENT', 10)], exact: true, expectItem: true },
  { name: 'hết lượt dùng của khách (perUserLimit)', price: 100_000, coupons: [row('ONCE', 'PERCENT', 10, { perUserLimit: 1 })], usedMine: { ONCE: 1 }, exact: true, expectItem: false },
  { name: 'còn lượt của khách', price: 100_000, coupons: [row('TWICE', 'PERCENT', 10, { perUserLimit: 2 })], usedMine: { TWICE: 1 }, exact: true, expectItem: true },
  { name: 'PERCENT 50% trần maxDiscount 8.000đ', price: 100_000, coupons: [row('CAP8', 'PERCENT', 50, { maxDiscount: 8_000 })], exact: true, expectItem: true },
  { name: 'admin nâng trần gộp 100%, mã 60%: quá nửa giá nên KHÔNG hiện giá (không hiện số khác số giỏ thu)', price: 100_000, redeemPct: 1, coupons: [row('P60', 'PERCENT', 60)], exact: true, expectItem: false, manualStillDiscounts: true },
];

describe('giá thành viên == tổng giỏ khi nhập tay cùng mã (CartService + CouponsService thật)', () => {
  it.each(SCENARIOS.map((s) => [s.name, s] as const))('%s', async (_name, sc) => {
    const { member, cartTotal } = build(sc);
    const res = await member.prices(USER, ['p1']);
    const item = res.items[0];
    if (!sc.expectItem) {
      expect(item).toBeUndefined();
      // Không hiện giá thấp hơn thì giỏ cũng không được thu thấp hơn giá bán lẻ/giá Giờ vàng đang hiện.
      const baseline = sc.flashPrice ?? sc.price;
      if (!sc.manualStillDiscounts) for (const c of sc.coupons) expect((await cartTotal(c.code)).total).toBe(baseline);
      return;
    }
    expect(item).toBeDefined();
    const charged = await cartTotal(item!.voucher.code);
    expect(item!.retailPrice).toBe(sc.price);
    expect(item!.price).toBeGreaterThanOrEqual(charged.total);
    if (sc.exact) expect(item!.price).toBe(charged.total);
    expect(item!.price).toBeGreaterThanOrEqual(Math.ceil(sc.price / 2));
    expect(item!.price).toBeGreaterThan(0);
  });

  it('chỉ đọc giỏ (không thêm hàng): giỏ thu đúng giá bán lẻ', async () => {
    const { cartTotal } = build(SCENARIOS[0]!);
    expect((await cartTotal(null)).total).toBe(100_000);
  });
});

describe('số truy vấn không nhân theo số sản phẩm (Opus vòng 2)', () => {
  const coupons = [
    row('A', 'PERCENT', 5),
    row('B', 'PERCENT', 8, { usageLimit: 100 }),
    row('C', 'AMOUNT', 5_000),
    row('D', 'PERCENT', 12, { usageLimit: 50 }),
    row('E', 'PERCENT', 15, { perUserLimit: 3 }),
    row('F', 'PERCENT', 20),
  ];
  it('40 sản phẩm × 6 mã dùng đúng số truy vấn như 1 sản phẩm', async () => {
    const one = build({ name: 'x', price: 100_000, coupons, exact: true, expectItem: true, n: 1 });
    await one.member.prices(USER, one.ids);
    const many = build({ name: 'x', price: 100_000, coupons, exact: true, expectItem: true, n: 40 });
    const res = await many.member.prices(USER, many.ids);
    expect(res.items).toHaveLength(40);
    expect(many.queries()).toBe(one.queries());
    expect(many.queries()).toBeLessThan(15);
  });
});

describe('tự áp mã thành viên khi THÊM hàng: tổng giỏ = giá đã hiện', () => {
  const total = async (h: ReturnType<typeof build>) => {
    const c = await h.cart.getCart(USER, null);
    return { total: c.subtotal - c.comboDiscount - c.discount, code: c.couponCode };
  };
  const base: Scenario = { name: 'x', price: 100_000, coupons: [row('LOW', 'PERCENT', 5), row('HIGH', 'PERCENT', 15)], exact: true, expectItem: true };

  it.each(SCENARIOS.filter((s) => s.expectItem).map((s) => [s.name, s] as const))('thêm một món (nút ＋): tổng = giá thẻ — %s', async (_n, sc) => {
    const h = build(sc);
    const shown = (await h.member.prices(USER, ['p1'])).items[0]!;
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: shown.voucher.code, source: 'MEMBER_AUTO' });
    expect((await total(h)).total).toBe(shown.price);
  });

  it('đường thật addItem → móc sau khi thêm: giỏ trả về đã có mã và đúng tổng', async () => {
    const h = build(base);
    const anyCart = h.cart as unknown as { ensureCart: () => Promise<string>; assertSellable: (v: unknown) => unknown; assertStock: () => void; touchCart: () => Promise<void> };
    anyCart.ensureCart = async () => 'c1';
    anyCart.assertSellable = (v) => v;
    anyCart.assertStock = () => undefined;
    anyCart.touchCart = async () => undefined;
    Object.assign(h.prisma as unknown as Record<string, unknown>, { $transaction: async (fn: (tx: unknown) => Promise<void>) => fn({ cartItem: { upsert: jest.fn() } }) });
    Object.assign((h.prisma as unknown as { variation: Record<string, unknown> }).variation, { findUnique: jest.fn().mockResolvedValue({ id: 'v1' }) });
    Object.assign((h.prisma as unknown as { cartItem: Record<string, unknown> }).cartItem, { findUnique: jest.fn().mockResolvedValue(null) });
    const res = await h.cart.addItem(USER, { variationId: 'v1', quantity: 1 } as never);
    expect(res.couponCode).toBe('HIGH');
    expect(res.subtotal - res.discount).toBe(85_000);
  });

  it('không ghi đè mã khách tự chọn', async () => {
    const h = build(base);
    h.setState('LOW', null);
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: 'LOW', source: null });
  });

  it('khách gỡ mã thì tôn trọng: thêm tiếp cũng không áp lại', async () => {
    const h = build(base);
    await h.auto.apply(USER, undefined);
    await h.cart.removeCoupon(USER);
    expect(h.state()).toEqual({ code: null, source: 'OFF' });
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: null, source: 'OFF' });
  });

  it('khách nhập tay sau khi tự áp: mã của khách (nguồn null), không bị đổi nữa', async () => {
    const h = build(base);
    await h.auto.apply(USER, undefined);
    await h.cart.applyCoupon(USER, 'LOW');
    expect(h.state()).toEqual({ code: 'LOW', source: null });
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: 'LOW', source: null });
  });

  it('đặt đơn xong (clearOrdered) trả trạng thái về đầu: đơn sau lại tự áp', async () => {
    const h = build(base);
    h.setState(null, 'OFF');
    await h.cart.clearOrdered(USER, ['ci1']);
    expect(h.state()).toEqual({ code: null, source: null });
  });

  it('cờ TẮT: không đọc ví, không ghi giỏ', async () => {
    const h = build({ ...base, flag: false });
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: null, source: null });
    expect(h.queries()).toBe(0);
  });

  it('hàng đang Giờ vàng, hoặc mã không áp được: không áp gì', async () => {
    const flash = build({ ...base, flashPrice: 70_000 });
    await flash.auto.apply(USER, undefined);
    expect(flash.state().code).toBeNull();
    const none = build({ ...base, coupons: [row('MIN', 'PERCENT', 10, { minOrder: 900_000 })] });
    await none.auto.apply(USER, undefined);
    expect(none.state().code).toBeNull();
  });

  it('phân loại trong giỏ khác phân loại thẻ đã hiện giá: không áp', async () => {
    const h = build(base);
    h.lines.splice(0, 1, { id: 'ci9', variationId: 'v9', quantity: 1 });
    await h.auto.apply(USER, undefined);
    expect(h.state().code).toBeNull();
  });

  it('cùng sản phẩm nhưng khách thêm phân loại KHÁC phân loại thẻ đã hiện giá: không áp (không ai thấy giá đó)', async () => {
    const h = build(base);
    h.lines.splice(0, 1, { id: 'ci7', variationId: 'v7', quantity: 1, productId: 'p1' });
    await h.auto.apply(USER, undefined);
    expect(h.state().code).toBeNull();
  });

  it('ô mã đổi giữa lúc đọc và lúc ghi (tab khác vừa chọn mã): không ghi đè', async () => {
    const h = build(base);
    h.setState('LOW', null);
    await h.cart.setAutoCoupon(USER, 'HIGH', { code: null, source: null });
    expect(h.state()).toEqual({ code: 'LOW', source: null });
  });

  it('HIGH: ví GIAM12 + mã FREESHIP tiết kiệm 25.000đ (giỏ 120.000đ dưới ngưỡng, phí giao 25.000đ): KHÔNG tự áp GIAM12 (khách trả 120.000đ như khi cờ tắt)', async () => {
    const h = build({ ...base, coupons: [row('GIAM12', 'AMOUNT', 12_000), row('FS25', 'FREESHIP', 0)], shipFee: 25_000 });
    await h.auto.apply(USER, undefined);
    expect(h.state().code).toBeNull();
  });

  it('mã freeship chỉ tiết kiệm 5.000đ, GIAM12 giảm 12.000đ: tự áp GIAM12 (tổng tiết kiệm lớn hơn)', async () => {
    const h = build({ ...base, coupons: [row('GIAM12', 'AMOUNT', 12_000), row('FS5', 'FREESHIP', 0)], shipFee: 5_000 });
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: 'GIAM12', source: 'MEMBER_AUTO' });
  });

  it('mã freeship tiết kiệm đúng bằng GIAM12 (hoà): tự áp GIAM12, khách trả như nhau', async () => {
    const h = build({ ...base, coupons: [row('GIAM12', 'AMOUNT', 12_000), row('AFS', 'FREESHIP', 0)], shipFee: 12_000 });
    await h.auto.apply(USER, undefined);
    expect(h.state().code).toBe('GIAM12');
  });

  it('MED: mã AUTO cũ đã hết hạn (không còn trong ví): thêm hàng vẫn ghi được mã tốt nhất, không để giỏ trống mã', async () => {
    const h = build(base);
    h.setState('OLD10', 'MEMBER_AUTO');
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: 'HIGH', source: 'MEMBER_AUTO' });
  });

  it('MED: giỏ đổi ô mã GIỮA lúc tính và lúc ghi (mã AUTO bị gỡ): đọc lại trước khi ghi nên vẫn ghi đúng', async () => {
    const h = build(base);
    h.setState('OLD10', 'MEMBER_AUTO');
    h.checkout.couponPreviews = jest.fn(async () => {
      h.setState(null, 'MEMBER_AUTO');
      return { coupons: [{ code: 'HIGH', eligible: true, discount: 15_000 }, { code: 'LOW', eligible: true, discount: 5_000 }] };
    }) as never;
    const spy = jest.spyOn(h.cart, 'setAutoCoupon');
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: 'HIGH', source: 'MEMBER_AUTO' });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('LOW: ghi hụt vì lần thêm đồng thời: tính lại đúng một lần rồi ghi', async () => {
    const h = build(base);
    const spy = jest.spyOn(h.cart, 'setAutoCoupon').mockResolvedValueOnce(false);
    await h.auto.apply(USER, undefined);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(h.state()).toEqual({ code: 'HIGH', source: 'MEMBER_AUTO' });
  });

  it('LOW: ghi hụt hai lần liên tiếp thì thôi, không lặp vô hạn', async () => {
    const h = build(base);
    const spy = jest.spyOn(h.cart, 'setAutoCoupon').mockResolvedValue(false);
    await h.auto.apply(USER, undefined);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('MED: /me/member-prices báo autoApply theo trạng thái ô mã của giỏ (chỉ hứa "tự áp" khi true)', async () => {
    const h = build(base);
    const flag = async () => (await h.member.prices(USER, ['p1'])).autoApply;
    expect(await flag()).toBe(true);
    h.setState('X', 'MEMBER_AUTO');
    expect(await flag()).toBe(false);
    h.setState('X', null);
    expect(await flag()).toBe(false);
    h.setState(null, 'OFF');
    expect(await flag()).toBe(false);
  });

  it('thanh toán tự áp mã (client gửi auto): lưu nguồn AUTO để lần sau thay được; khách tự nhập: nguồn NULL', async () => {
    const h = build(base);
    await h.cart.applyCoupon(USER, 'LOW', undefined, true);
    expect(h.state()).toEqual({ code: 'LOW', source: 'AUTO' });
    await h.cart.applyCoupon(USER, 'HIGH');
    expect(h.state()).toEqual({ code: 'HIGH', source: null });
  });

  it('gỡ mã: mã tự áp => OFF; mã khách chọn => NULL; OFF giữ nguyên', async () => {
    const h = build(base);
    h.setState('HIGH', 'AUTO');
    await h.cart.removeCoupon(USER);
    expect(h.state()).toEqual({ code: null, source: 'OFF' });
    await h.cart.removeCoupon(USER);
    expect(h.state()).toEqual({ code: null, source: 'OFF' });
    h.setState('LOW', null);
    await h.cart.removeCoupon(USER);
    expect(h.state()).toEqual({ code: null, source: null });
  });

  it('HIGH (Opus r3): bấm "Bỏ mã" khi nguồn NULL (giỏ cũ, mã khách tự chọn, mã Mini) PHẢI bỏ được mã (SQL: NOT/not không khớp NULL)', async () => {
    const h = build(base);
    h.setState('LOW', null);
    await h.cart.removeCoupon(USER);
    expect(h.state()).toEqual({ code: null, source: null });
  });

  it('HIGH (Opus r3): mọi mã khách tự chọn/Mini (nguồn NULL) gỡ được ngay cả khi chưa từng có giá thành viên', async () => {
    const h = build({ ...base, flag: false });
    h.setState('HIGH', null);
    await h.cart.removeCoupon(USER);
    expect(h.state().code).toBeNull();
  });

  it('điều kiện ghi của removeCoupon viết theo SQL: nguồn NULL được liệt kê rõ (OR couponSource null / not OFF), không dùng NOT', async () => {
    const h = build(base);
    h.setState('LOW', null);
    await h.cart.removeCoupon(USER);
    const where = h.wheres.find((w) => w.OR !== undefined);
    expect(where?.OR).toEqual([{ couponSource: null }, { couponSource: { not: 'OFF' } }]);
    expect(h.wheres.some((w) => w.NOT !== undefined)).toBe(false);
  });

  it('MED (Opus r3): mã tốt nhất là mã freeship (không phải mã thành viên) mà ô đang giữ mã AUTO cũ: trả ô về trống để thanh toán tự chọn', async () => {
    const h = build({ ...base, coupons: [row('GIAM12', 'AMOUNT', 12_000), row('FS25', 'FREESHIP', 0)], shipFee: 25_000 });
    h.setState('GIAM12', 'MEMBER_AUTO');
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: null, source: null });
  });

  it('MED (Opus r3): ô giữ mã KHÁCH chọn thì không bao giờ bị trả về trống, dù mã khác tốt hơn', async () => {
    const h = build({ ...base, coupons: [row('GIAM12', 'AMOUNT', 12_000), row('FS25', 'FREESHIP', 0)], shipFee: 25_000 });
    h.setState('GIAM12', null);
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: 'GIAM12', source: null });
  });

  // Opus r5: nguồn 'AUTO' còn là của thanh toán web tự chọn mã (WELCOME/FREESHIP...). Móc thành viên ghi nguồn riêng 'MEMBER_AUTO' và chỉ xoá đúng nguồn đó.
  it('MED (Opus r5): mã web tự chọn (nguồn AUTO) + khách không còn đủ điều kiện, đổi số lượng: mã GIỮ NGUYÊN', async () => {
    const h = build({ ...base, newCustomer: true });
    h.setState('WELCOME', 'AUTO');
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: 'WELCOME', source: 'AUTO' });
  });

  it('MED (Opus r5): mã web tự chọn (nguồn AUTO) + dòng thành viên bị xoá khỏi giỏ: mã GIỮ NGUYÊN', async () => {
    const h = build(base);
    h.setState('WELCOME', 'AUTO');
    h.lines.splice(0, 1, { id: 'ci9', variationId: 'v9', quantity: 1, productId: 'p9' });
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: 'WELCOME', source: 'AUTO' });
  });

  it('MED (Opus r5): mã tốt nhất là mã freeship mà ô giữ mã web tự chọn (AUTO): GIỮ NGUYÊN, không trả ô về trống', async () => {
    const h = build({ ...base, coupons: [row('GIAM12', 'AMOUNT', 12_000), row('FS25', 'FREESHIP', 0)], shipFee: 25_000 });
    h.setState('GIAM12', 'AUTO');
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: 'GIAM12', source: 'AUTO' });
  });

  it('MED (Opus r5): mã do móc thành viên ghi (MEMBER_AUTO) thì vẫn được trả về trống khi khách hết đủ điều kiện', async () => {
    const h = build({ ...base, newCustomer: true });
    h.setState('HIGH', 'MEMBER_AUTO');
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: null, source: null });
  });

  it('MED (Opus r5): móc thành viên ghi nguồn MEMBER_AUTO (không dùng AUTO của thanh toán web)', async () => {
    const h = build(base);
    await h.auto.apply(USER, undefined);
    expect(h.state().source).toBe('MEMBER_AUTO');
  });

  it('MED (Opus r5): "Bỏ mã" với mã do móc thành viên ghi (MEMBER_AUTO) => OFF như AUTO, không tự áp lại', async () => {
    const h = build(base);
    h.setState('HIGH', 'MEMBER_AUTO');
    await h.cart.removeCoupon(USER);
    expect(h.state()).toEqual({ code: null, source: 'OFF' });
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: null, source: 'OFF' });
  });

  it('MED (Opus r5): clearAutoCoupon chỉ xoá nguồn MEMBER_AUTO; mã web tự chọn (AUTO) và mã khách chọn không đụng', async () => {
    const h = build(base);
    h.setState('LOW', 'AUTO');
    expect(await h.cart.clearAutoCoupon(USER, { code: 'LOW' })).toBe(false);
    expect(h.state()).toEqual({ code: 'LOW', source: 'AUTO' });
    h.setState('LOW', 'MEMBER_AUTO');
    expect(await h.cart.clearAutoCoupon(USER, { code: 'LOW' })).toBe(true);
    expect(h.state()).toEqual({ code: null, source: null });
  });

  it('clearAutoCoupon chỉ trả về trống mã MEMBER_AUTO đúng như đã đọc: mã khách chọn hoặc mã khác thì không đụng', async () => {
    const h = build(base);
    h.setState('LOW', null);
    expect(await h.cart.clearAutoCoupon(USER, { code: 'LOW' })).toBe(false);
    expect(h.state()).toEqual({ code: 'LOW', source: null });
    h.setState('LOW', 'MEMBER_AUTO');
    expect(await h.cart.clearAutoCoupon(USER, { code: 'HIGH' })).toBe(false);
    expect(await h.cart.clearAutoCoupon(USER, { code: 'LOW' })).toBe(true);
    expect(h.state()).toEqual({ code: null, source: null });
  });

  it('MED (Opus r4): xoá dòng có giá thành viên khỏi giỏ: mã AUTO cũ không còn mã thành viên nào để dựa vào => trả ô về trống (không để chặn tự chọn ở thanh toán)', async () => {
    const h = build(base);
    h.setState('HIGH', 'MEMBER_AUTO');
    h.lines.splice(0, 1, { id: 'ci9', variationId: 'v9', quantity: 1, productId: 'p9' });
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: null, source: null });
  });

  it('MED (Opus r4): khách không còn đủ điều kiện (chưa có đơn): mã AUTO cũ cũng được trả về trống', async () => {
    const h = build({ ...base, newCustomer: true });
    h.setState('HIGH', 'MEMBER_AUTO');
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: null, source: null });
  });

  it('MED (Opus r4): mã khách chọn (nguồn NULL) không bị đụng khi dòng thành viên bị xoá', async () => {
    const h = build(base);
    h.setState('HIGH', null);
    h.lines.splice(0, 1, { id: 'ci9', variationId: 'v9', quantity: 1, productId: 'p9' });
    await h.auto.apply(USER, undefined);
    expect(h.state()).toEqual({ code: 'HIGH', source: null });
  });

  it('LOW (Opus r4): trạng thái (mã X, OFF) từ API cũ khi triển khai/rollback: "Bỏ mã" vẫn bỏ được mã, giữ OFF', async () => {
    const h = build(base);
    h.setState('LOW', 'OFF');
    await h.cart.removeCoupon(USER);
    expect(h.state()).toEqual({ code: null, source: 'OFF' });
  });

  it('LOW: đặt một phần giỏ (removeItems) mở lại việc tự áp; mã đang có không bị đổi', async () => {
    const h = build(base);
    h.setState(null, 'OFF');
    await h.cart.removeItems(USER, ['ci1']);
    expect(h.state()).toEqual({ code: null, source: null });
    h.setState('LOW', null);
    await h.cart.removeItems(USER, ['ci1']);
    expect(h.state()).toEqual({ code: 'LOW', source: null });
  });

  it('LOW: xoá dòng / đổi số lượng chạy lại móc tự áp', async () => {
    const h = build(base);
    const hook = jest.fn(async () => undefined);
    h.cart.setAfterAddHook(hook);
    const anyCart = h.cart as unknown as { ensureCart: () => Promise<string> };
    anyCart.ensureCart = async () => 'c1';
    await h.cart.removeItem(USER, 'ci1');
    expect(hook).toHaveBeenCalledTimes(1);
  });

  it('lỗi của việc tự áp không làm hỏng việc thêm giỏ', async () => {
    const h = build(base);
    h.cart.setAfterAddHook(async () => {
      throw new Error('boom');
    });
    await expect((h.cart as unknown as { runAfterAdd: (u: string) => Promise<void> }).runAfterAdd(USER)).resolves.toBeUndefined();
  });
});
