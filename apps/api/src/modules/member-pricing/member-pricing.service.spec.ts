import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { FlashSaleService } from '../flash-sale/flash-sale.service';
import { BadRequestException } from '@nestjs/common';
import { couponAmount } from '../coupons/coupons.service';
import type { CouponsService } from '../coupons/coupons.service';
import { MEMBER_PRICE_ALLOWLIST_KEY, MEMBER_PRICE_FLAG, MEMBER_PRICE_LABEL_KEY, MemberPricingService, pickBestVoucher, type WalletCoupon } from './member-pricing.service';

const NOW = new Date('2026-12-07T03:00:00.000Z');
const END = (d: number) => new Date(NOW.getTime() + d * 86_400_000);

const coupon = (extra: Partial<WalletCoupon> = {}): WalletCoupon => ({
  code: 'MEM10',
  type: 'PERCENT',
  value: 10,
  minOrder: null,
  maxDiscount: null,
  endAt: END(10),
  title: 'Thành viên 10%',
  products: null,
  ...extra,
});

describe('pickBestVoucher: chọn mã cho số giảm lớn nhất, xác định', () => {
  it('mã giảm nhiều hơn thắng; kết quả = giá lẻ − giảm', () => {
    const r = pickBestVoucher('p1', 100_000, [coupon({ code: 'A', value: 5 }), coupon({ code: 'B', value: 15 }), coupon({ code: 'C', type: 'AMOUNT', value: 12_000 })]);
    expect(r).toEqual({ price: 85_000, voucher: { code: 'B', title: 'Thành viên 10%', endAt: END(10), discount: 15_000, perOrder: false } });
  });

  it('hoà số giảm: mã hết hạn sớm hơn thắng; hoà tiếp: code tăng dần', () => {
    const a = coupon({ code: 'ZZ', value: 10, endAt: END(5) });
    const b = coupon({ code: 'AA', value: 10, endAt: END(9) });
    expect(pickBestVoucher('p1', 100_000, [b, a])?.voucher.code).toBe('ZZ');
    const c = coupon({ code: 'BB', value: 10, endAt: END(5) });
    expect(pickBestVoucher('p1', 100_000, [a, c])?.voucher.code).toBe('BB');
    expect(pickBestVoucher('p1', 100_000, [c, a])?.voucher.code).toBe('BB');
  });

  it('mã freeship không đổi giá hàng: bỏ qua', () => {
    expect(pickBestVoucher('p1', 100_000, [coupon({ type: 'FREESHIP', value: 0 })])).toBeNull();
  });

  it('đơn tối thiểu lớn hơn giá một đơn vị thì không hiện trên thẻ; bằng đúng thì hiện', () => {
    expect(pickBestVoucher('p1', 100_000, [coupon({ minOrder: 100_001 })])).toBeNull();
    expect(pickBestVoucher('p1', 100_000, [coupon({ minOrder: 100_000 })])?.price).toBe(90_000);
  });

  it('mã gắn sản phẩm chỉ áp cho đúng sản phẩm đó', () => {
    const scoped = coupon({ products: [{ id: 'p2', name: 'X' }] });
    expect(pickBestVoucher('p1', 100_000, [scoped])).toBeNull();
    expect(pickBestVoucher('p2', 100_000, [scoped])?.price).toBe(90_000);
  });

  it('trần giảm (maxDiscount) và giảm tiền mặt không vượt giá', () => {
    expect(pickBestVoucher('p1', 100_000, [coupon({ value: 50, maxDiscount: 8_000 })])?.price).toBe(92_000);
    expect(pickBestVoucher('p1', 5_000, [coupon({ type: 'AMOUNT', value: 20_000 })])).toBeNull();
    expect(pickBestVoucher('p1', 5_000, [coupon({ type: 'AMOUNT', value: 2_500 })])?.price).toBe(2_500);
  });

  it('không mã nào giảm > 0: không có giá thành viên', () => {
    expect(pickBestVoucher('p1', 100_000, [])).toBeNull();
    expect(pickBestVoucher('p1', 100_000, [coupon({ value: 0 })])).toBeNull();
    expect(pickBestVoucher('p1', 0, [coupon()])).toBeNull();
  });

  it('không đổi mảng ví truyền vào', () => {
    const wallet = [coupon({ code: 'B', value: 5 }), coupon({ code: 'A', value: 9 })];
    const snapshot = JSON.stringify(wallet);
    pickBestVoucher('p1', 100_000, wallet);
    expect(JSON.stringify(wallet)).toBe(snapshot);
  });
});

type SetupOver = {
  rejected?: string[];
  flash?: Map<string, unknown>;
  redeemPct?: number;
  label?: string;
  flag?: boolean;
  allow?: unknown;
  user?: Record<string, unknown> | null;
  orders?: boolean;
  pos?: boolean;
  wallet?: WalletCoupon[];
  products?: Record<string, unknown>[];
  variations?: Record<string, unknown>[];
};

function setup(over: SetupOver = {}) {
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(over.user === undefined ? { id: 'u1', phone: '0900000001', zaloId: 'z1', phoneVerifiedAt: null, isBlocked: false, mergedIntoId: null, tierId: null } : over.user) },
    order: { findFirst: jest.fn().mockResolvedValue(over.orders ? { id: 'o1' } : null) },
    posPointCredit: { findFirst: jest.fn().mockResolvedValue(over.pos ? { id: 'c1' } : null) },
    cart: { findUnique: jest.fn().mockResolvedValue(null) },
    product: {
      findMany: jest.fn().mockResolvedValue(
        over.products ?? [
          { id: 'p1', basePrice: 100_000, salePrice: null, storefrontId: null },
          { id: 'p2', basePrice: 200_000, salePrice: 180_000, storefrontId: null },
        ],
      ),
    },
    variation: {
      findMany: jest.fn().mockResolvedValue(
        over.variations ??
          ((over.products ?? [{ id: 'p1', basePrice: 100_000, salePrice: null }, { id: 'p2', basePrice: 200_000, salePrice: 180_000 }]) as { id: string; basePrice: number; salePrice: number | null }[]).map((p) => ({
            id: `v-${p.id}`,
            sku: `S-${p.id}`,
            productId: p.id,
            retailPrice: p.basePrice,
            salePrice: p.salePrice,
            stock: 5,
          })),
      ),
    },
  };
  const config = {
    get: jest.fn(async (k: string, fb: unknown) => {
      if (k === MEMBER_PRICE_FLAG) return over.flag ?? true;
      if (k === MEMBER_PRICE_ALLOWLIST_KEY && over.allow !== undefined) return over.allow;
      if (k === 'loyalty.max_redeem_pct' && over.redeemPct !== undefined) return over.redeemPct;
      if (k === MEMBER_PRICE_LABEL_KEY && over.label !== undefined) return over.label;
      return fb;
    }),
  };
  const wallet = over.wallet ?? [coupon()];
  const loyalty = { getAvailableCoupons: jest.fn().mockResolvedValue(wallet) };
  // Bước nạp + bước đánh giá giả trung thực: mã bị từ chối (hết lượt toàn cục...) trả BadRequestException, còn lại đúng công thức của mã.
  const coupons = {
    loadPreviewFacts: jest.fn(async (codes: string[]) => ({ codes })),
    evaluatePreview: jest.fn((facts: { codes: string[] }, _u: string, subtotal: number) => {
      const out = new Map<string, unknown>();
      for (const code of facts.codes) {
        const c = wallet.find((w) => w.code === code)!;
        out.set(code, over.rejected?.includes(code) ? new BadRequestException('Mã giảm giá đã hết lượt sử dụng.') : { code, ...couponAmount(c, subtotal), productIds: null });
      }
      return out;
    }),
  };
  const flashSale = { resolveEffective: jest.fn(async (_ids: string[], ..._rest: unknown[]) => over.flash ?? new Map()) };
  const svc = new MemberPricingService(
    prisma as unknown as PrismaService,
    config as unknown as SystemConfigService,
    loyalty as unknown as LoyaltyService,
    coupons as unknown as CouponsService,
    flashSale as unknown as FlashSaleService,
  );
  return { svc, prisma, config, loyalty, coupons, flashSale };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
});
afterEach(() => jest.useRealTimers());

describe('MemberPricingService.enabledFor: chế độ thử theo danh sách userId', () => {
  it('danh sách rỗng hoặc chưa có (mặc định): cờ bật thì mọi khách được', async () => {
    expect(await setup({}).svc.enabledFor('u1')).toBe(true);
    expect(await setup({ allow: [] }).svc.enabledFor('u1')).toBe(true);
  });
  it('có danh sách: chỉ người trong danh sách, người khác bị NotFound như cờ tắt', async () => {
    const { svc } = setup({ allow: ['owner'], orders: true });
    expect(await svc.enabledFor('owner')).toBe(true);
    expect(await svc.enabledFor('u1')).toBe(false);
    await expect(svc.prices('u1', ['p1'])).rejects.toBeInstanceOf(NotFoundException);
  });
  it('cờ chính TẮT: người trong danh sách vẫn thấy giá, người khác thì không', async () => {
    const { svc } = setup({ flag: false, allow: ['owner'], orders: true });
    expect(await svc.enabledFor('owner')).toBe(true);
    expect(await svc.enabledFor('u1')).toBe(false);
    await expect(svc.prices('u1', ['p1'])).rejects.toBeInstanceOf(NotFoundException);
  });
  it('cờ chính tắt và danh sách rỗng: không ai thấy', async () => {
    expect(await setup({ flag: false, allow: [] }).svc.enabledFor('u1')).toBe(false);
    expect(await setup({ flag: false }).svc.enabledFor('u1')).toBe(false);
  });
  it('danh sách sai kiểu: đóng (không ai thấy), không mở cho mọi khách', async () => {
    expect(await setup({ allow: [1, null, 'owner'] }).svc.enabledFor('u1')).toBe(false);
    expect(await setup({ allow: 'owner' }).svc.enabledFor('owner')).toBe(false);
  });
});

describe('MemberPricingService.prices: cờ tắt và khách chưa đủ điều kiện chỉ thấy giá lẻ', () => {
  it('cờ TẮT (mặc định): NotFound, không đọc khách, ví hay sản phẩm', async () => {
    const { svc, prisma, loyalty } = setup({ flag: false, orders: true });
    await expect(svc.prices('u1', ['p1'])).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(loyalty.getAvailableCoupons).not.toHaveBeenCalled();
    expect(prisma.product.findMany).not.toHaveBeenCalled();
  });

  it('cờ chưa có dòng trong system_configs: mặc định TẮT', async () => {
    const { svc, config } = setup({ orders: true });
    config.get.mockImplementation(async (_k: string, fb: unknown) => fb);
    await expect(svc.prices('u1', ['p1'])).rejects.toBeInstanceOf(NotFoundException);
    expect(config.get).toHaveBeenCalledWith(MEMBER_PRICE_FLAG, false);
  });

  it('khách mới hoàn toàn (không đơn, không mua tại quầy): eligible=false, không có giá nào, không đọc ví', async () => {
    const { svc, loyalty, prisma } = setup();
    await expect(svc.prices('u1', ['p1', 'p2'])).resolves.toEqual({ eligible: false, items: [] });
    expect(loyalty.getAvailableCoupons).not.toHaveBeenCalled();
    expect(prisma.product.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['tài khoản khách (guest_) chưa đăng nhập thật', { id: 'u1', phone: null, zaloId: 'guest_dev1', phoneVerifiedAt: null, isBlocked: false, mergedIntoId: null }],
    ['tài khoản bị khoá', { id: 'u1', phone: '0900000001', zaloId: 'z1', phoneVerifiedAt: null, isBlocked: true, mergedIntoId: null }],
    ['dòng đã gộp vào tài khoản khác', { id: 'u1', phone: '0900000001', zaloId: 'z1', phoneVerifiedAt: null, isBlocked: false, mergedIntoId: 'u2' }],
    ['không tìm thấy khách', null],
  ])('%s: eligible=false dù có đơn cũ', async (_name, user) => {
    const { svc, prisma } = setup({ user, orders: true });
    await expect(svc.prices('u1', ['p1'])).resolves.toEqual({ eligible: false, items: [] });
    expect(prisma.order.findFirst).not.toHaveBeenCalled();
  });
});

describe('MemberPricingService.prices: khách cũ', () => {
  it('khách có đơn (ngoài đơn huỷ): thấy giá thành viên, giữ nguyên thứ tự yêu cầu', async () => {
    const { svc, prisma } = setup({ orders: true });
    const r = await svc.prices('u1', ['p2', 'p1']);
    expect(r.eligible).toBe(true);
    expect(r.items.map((i) => i.productId)).toEqual(['p2', 'p1']);
    expect(r.items[0]).toMatchObject({ productId: 'p2', retailPrice: 180_000, price: 162_000, voucher: { code: 'MEM10', discount: 18_000 } });
    expect(r.items[1]).toMatchObject({ productId: 'p1', retailPrice: 100_000, price: 90_000 });
    expect(prisma.order.findFirst.mock.calls[0]?.[0]).toMatchObject({ where: { userId: 'u1', status: { not: 'CANCELLED' }, OR: [{ paymentStatus: 'PAID' }, { status: 'DELIVERED' }] } });
  });

  it('khách có hoá đơn mua tại quầy (không có đơn app) cũng là khách cũ', async () => {
    const { svc, prisma } = setup({ pos: true });
    const r = await svc.prices('u1', ['p1']);
    expect(r.eligible).toBe(true);
    expect(prisma.posPointCredit.findFirst.mock.calls[0]?.[0]).toMatchObject({ where: { memberId: 'u1' } });
  });

  it('giá lẻ lấy từ phân loại đại diện của thẻ, không từ cột sản phẩm; không bao giờ đổi giá gốc', async () => {
    const { svc } = setup({
      orders: true,
      products: [{ id: 'p1', basePrice: 180_000, salePrice: null, storefrontId: null }],
      variations: [{ id: 'v1', sku: 'A', productId: 'p1', retailPrice: 159_000, salePrice: null, stock: 5 }],
    });
    const r = await svc.prices('u1', ['p1']);
    expect(r.items[0]).toMatchObject({ retailPrice: 159_000, price: 143_100 });
  });

  it('chỉ sản phẩm Tubu đang bán: hàng gian hàng đối tác bị loại khỏi điều kiện truy vấn', async () => {
    const { svc, prisma } = setup({ orders: true });
    await svc.prices('u1', ['p1']);
    expect(prisma.product.findMany.mock.calls[0]?.[0].where).toMatchObject({ id: { in: ['p1'] }, storefrontId: null, isActive: true, approvalStatus: 'APPROVED' });
  });

  it('sản phẩm không có mã giảm được: không có dòng, nhưng eligible vẫn true', async () => {
    const { svc } = setup({ orders: true, wallet: [coupon({ products: [{ id: 'p9', name: 'X' }] })] });
    await expect(svc.prices('u1', ['p1'])).resolves.toEqual({ eligible: true, label: 'AFTER_VOUCHER', autoApply: true, items: [] });
  });

  it('ví rỗng: eligible=true, không có dòng', async () => {
    const { svc } = setup({ orders: true, wallet: [] });
    await expect(svc.prices('u1', ['p1'])).resolves.toEqual({ eligible: true, label: 'AFTER_VOUCHER', autoApply: true, items: [] });
  });

  it('id lặp chỉ tính một lần; id không tồn tại bị bỏ qua', async () => {
    const { svc } = setup({ orders: true });
    const r = await svc.prices('u1', ['p1', 'p1', 'nope']);
    expect(r.items.map((i) => i.productId)).toEqual(['p1']);
  });

  it('giá thành viên luôn thấp hơn giá lẻ và không âm', async () => {
    const { svc } = setup({ orders: true, wallet: [coupon({ type: 'AMOUNT', value: 999_999 })] });
    const r = await svc.prices('u1', ['p1', 'p2']);
    for (const i of r.items) {
      expect(i.price).toBeLessThan(i.retailPrice);
      expect(i.price).toBeGreaterThanOrEqual(0);
    }
  });

  it('lấy ví đúng một lần cho cả lượt, truyền khách đã đọc để khỏi đọc lại', async () => {
    const { svc, loyalty, prisma } = setup({ orders: true });
    await svc.prices('u1', ['p1', 'p2']);
    expect(loyalty.getAvailableCoupons).toHaveBeenCalledTimes(1);
    expect(loyalty.getAvailableCoupons.mock.calls[0]?.[0]).toBe('u1');
    expect(loyalty.getAvailableCoupons.mock.calls[0]?.[1]).toMatchObject({ hasPriorOrder: true });
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
  });
});

describe('MemberPricingService: nhớ "khách cũ" 60 giây (chỉ kết quả dương)', () => {
  it('lần hai trong 60 giây không hỏi đơn nữa; sau 60 giây hỏi lại', async () => {
    const { svc, prisma } = setup({ orders: true });
    await svc.prices('u1', ['p1']);
    await svc.prices('u1', ['p1']);
    expect(prisma.order.findFirst).toHaveBeenCalledTimes(1);
    jest.setSystemTime(new Date(NOW.getTime() + 60_000 - 1));
    await svc.prices('u1', ['p1']);
    expect(prisma.order.findFirst).toHaveBeenCalledTimes(1);
    jest.setSystemTime(new Date(NOW.getTime() + 60_000));
    await svc.prices('u1', ['p1']);
    expect(prisma.order.findFirst).toHaveBeenCalledTimes(2);
  });

  it('khách mới hoàn toàn KHÔNG được nhớ: vừa đặt đơn đầu là thấy giá thành viên ngay', async () => {
    const { svc, prisma } = setup();
    await expect(svc.prices('u1', ['p1'])).resolves.toMatchObject({ eligible: false });
    prisma.order.findFirst.mockResolvedValue({ id: 'o1' });
    await expect(svc.prices('u1', ['p1'])).resolves.toMatchObject({ eligible: true });
  });

  it('nhớ theo từng khách, không lẫn', async () => {
    const { svc, prisma } = setup({ orders: true });
    await svc.prices('u1', ['p1']);
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', phone: '0900000002', zaloId: 'z2', phoneVerifiedAt: null, isBlocked: false, mergedIntoId: null, tierId: null });
    prisma.order.findFirst.mockResolvedValue(null);
    await expect(svc.prices('u2', ['p1'])).resolves.toMatchObject({ eligible: false });
  });
});

describe('MemberPricingService.prices: giá hiện không bao giờ thấp hơn giá giỏ thu (Opus 10:15)', () => {
  const one = (r: Awaited<ReturnType<MemberPricingService['prices']>>) => r.items[0];

  it('kẹp theo trần gộp loyalty.max_redeem_pct (mặc định 20%): PERCENT 30% trên 100.000đ hiện 80.000đ', async () => {
    const { svc } = setup({ orders: true, wallet: [coupon({ value: 30 })] });
    expect(one(await svc.prices('u1', ['p1']))).toMatchObject({ price: 80_000, voucher: { discount: 20_000 } });
  });

  it('AMOUNT 50.000đ trên 120.000đ hiện 96.000đ (trần 20%), đánh dấu perOrder', async () => {
    const { svc } = setup({
      orders: true,
      wallet: [coupon({ type: 'AMOUNT', value: 50_000 })],
      products: [{ id: 'p1', basePrice: 120_000, salePrice: null, storefrontId: null }],
    });
    expect(one(await svc.prices('u1', ['p1']))).toMatchObject({ price: 96_000, voucher: { discount: 24_000, perOrder: true } });
  });

  it('mã PERCENT không phải perOrder', async () => {
    const { svc } = setup({ orders: true });
    expect(one(await svc.prices('u1', ['p1']))?.voucher.perOrder).toBe(false);
  });

  it('admin nâng trần gộp lên 100%, mã quá nửa giá: bỏ mã (không hiện số khác số giỏ thu), không bao giờ 0đ', async () => {
    const { svc } = setup({
      orders: true,
      redeemPct: 1,
      wallet: [coupon({ code: 'HUGE', type: 'AMOUNT', value: 50_000 }), coupon({ code: 'OK', type: 'AMOUNT', value: 15_000 })],
      products: [{ id: 'p1', basePrice: 40_000, salePrice: null, storefrontId: null }],
    });
    expect(one(await svc.prices('u1', ['p1']))).toMatchObject({ price: 25_000, voucher: { code: 'OK', discount: 15_000 } });
  });

  it('trần gộp đặt 0%: không có giá thành viên', async () => {
    const { svc } = setup({ orders: true, redeemPct: 0 });
    await expect(svc.prices('u1', ['p1'])).resolves.toMatchObject({ eligible: true, items: [] });
  });

  it('mã hết lượt toàn cục (previewMany từ chối) bị bỏ, mã kế tiếp được dùng', async () => {
    const { svc, coupons } = setup({ orders: true, wallet: [coupon({ code: 'BIG', value: 20 }), coupon({ code: 'SMALL', value: 5 })], rejected: ['BIG'] });
    const r = await svc.prices('u1', ['p1']);
    expect(one(r)).toMatchObject({ price: 95_000, voucher: { code: 'SMALL' } });
    expect(coupons.loadPreviewFacts).toHaveBeenCalledWith(['BIG', 'SMALL'], 'u1');
    expect(coupons.evaluatePreview).toHaveBeenCalledWith({ codes: ['BIG', 'SMALL'] }, 'u1', 100_000, [{ productId: 'p1', total: 100_000 }]);
  });

  it('mọi mã đều bị từ chối: không có giá', async () => {
    const { svc } = setup({ orders: true, rejected: ['MEM10'] });
    await expect(svc.prices('u1', ['p1'])).resolves.toMatchObject({ eligible: true, items: [] });
  });

  it('món đang Giờ vàng không có giá thành viên; món khác vẫn có', async () => {
    const { svc, flashSale } = setup({
      orders: true,
      flash: new Map([['v1', { flashPrice: 70_000 }]]),
      variations: [
        { id: 'v1', sku: 'A', productId: 'p1', retailPrice: 100_000, salePrice: null, stock: 5 },
        { id: 'v2', sku: 'B', productId: 'p2', retailPrice: 200_000, salePrice: 180_000, stock: 5 },
      ],
    });
    const r = await svc.prices('u1', ['p1', 'p2']);
    expect(r.items.map((i) => i.productId)).toEqual(['p2']);
    expect(flashSale.resolveEffective.mock.calls[0]?.[0]).toEqual(['v1', 'v2']);
  });
});

describe('MemberPricingService.prices: nhãn cấu hình được', () => {
  it('mặc định "Giá sau voucher" (AFTER_VOUCHER)', async () => {
    const { svc } = setup({ orders: true });
    expect((await svc.prices('u1', ['p1'])).label).toBe('AFTER_VOUCHER');
  });
  it('MEMBER khi admin chọn; giá trị lạ về mặc định', async () => {
    expect((await setup({ orders: true, label: 'MEMBER' }).svc.prices('u1', ['p1'])).label).toBe('MEMBER');
    expect((await setup({ orders: true, label: 'x' }).svc.prices('u1', ['p1'])).label).toBe('AFTER_VOUCHER');
  });
});

describe('MemberPricingService.prices: perOrder, nửa giá niêm yết, nạp DB một lần (Opus vòng 2)', () => {
  it('PERCENT có maxDiscount (dù chưa chặn ở 1 đơn vị) là perOrder; không có maxDiscount thì không', async () => {
    const capped = setup({ orders: true, wallet: [coupon({ value: 50, maxDiscount: 8_000 })], redeemPct: 0.5 });
    expect((await capped.svc.prices('u1', ['p1'])).items[0]).toMatchObject({ price: 92_000, voucher: { discount: 8_000, perOrder: true } });
    const loose = setup({ orders: true, wallet: [coupon({ value: 10, maxDiscount: 50_000 })] });
    expect((await loose.svc.prices('u1', ['p1'])).items[0]?.voucher.perOrder).toBe(true);
    const none = setup({ orders: true, wallet: [coupon({ value: 10, maxDiscount: null })] });
    expect((await none.svc.prices('u1', ['p1'])).items[0]?.voucher.perOrder).toBe(false);
    const zero = setup({ orders: true, wallet: [coupon({ value: 10, maxDiscount: 0 })] });
    expect((await zero.svc.prices('u1', ['p1'])).items[0]?.voucher.perOrder).toBe(false);
  });

  it('nửa giá tính trên giá niêm yết gạch ngang: mã làm giá xuống dưới nửa niêm yết bị bỏ', async () => {
    const { svc } = setup({
      orders: true,
      redeemPct: 0.5,
      wallet: [coupon({ code: 'P20', value: 20 }), coupon({ code: 'P10', value: 10 })],
      products: [{ id: 'p1', basePrice: 200_000, salePrice: 120_000, storefrontId: null }],
    });
    const it = (await svc.prices('u1', ['p1'])).items[0];
    expect(it).toMatchObject({ retailPrice: 120_000, price: 108_000, voucher: { code: 'P10', discount: 12_000 } });
    expect(it!.price).toBeGreaterThanOrEqual(Math.ceil(200_000 / 2));
  });

  it('niêm yết lẻ: giảm đúng tới ceil(niêm yết / 2) thì nhận, hơn 1đ thì bỏ', async () => {
    const at = (value: number) =>
      setup({ orders: true, redeemPct: 1, wallet: [coupon({ type: 'AMOUNT', value })], products: [{ id: 'p1', basePrice: 200_001, salePrice: 120_000, storefrontId: null }] });
    expect((await at(19_999).svc.prices('u1', ['p1'])).items[0]?.price).toBe(100_001);
    expect((await at(20_000).svc.prices('u1', ['p1'])).items).toEqual([]);
  });

  it('giá bán đã bằng nửa niêm yết: không còn chỗ giảm, không có giá thành viên', async () => {
    const { svc } = setup({ orders: true, products: [{ id: 'p1', basePrice: 200_000, salePrice: 100_000, storefrontId: null }] });
    await expect(svc.prices('u1', ['p1'])).resolves.toMatchObject({ eligible: true, items: [] });
  });

  it('40 sản phẩm: nạp dữ kiện mã đúng một lần, đánh giá từng sản phẩm', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `q${i}`);
    const { svc, coupons } = setup({ orders: true, products: ids.map((id) => ({ id, basePrice: 100_000, salePrice: null, storefrontId: null })) });
    const r = await svc.prices('u1', ids);
    expect(r.items).toHaveLength(40);
    expect(coupons.loadPreviewFacts).toHaveBeenCalledTimes(1);
    expect(coupons.evaluatePreview).toHaveBeenCalledTimes(40);
  });
});

describe('MemberPricingService.prices: hợp đồng phân loại + lọc mã trước khi nạp (Opus vòng 3)', () => {
  it('variationId là phân loại ĐẠI DIỆN (rẻ nhất còn hàng), không phải phần tử đầu mảng; retailPrice là giá của chính nó', async () => {
    const { svc } = setup({
      orders: true,
      products: [{ id: 'p1', basePrice: 300_000, salePrice: null, storefrontId: null }],
      variations: [
        { id: 'vBig', sku: 'B', productId: 'p1', retailPrice: 300_000, salePrice: null, stock: 5 },
        { id: 'vOut', sku: 'O', productId: 'p1', retailPrice: 50_000, salePrice: null, stock: 0 },
        { id: 'vRep', sku: 'A', productId: 'p1', retailPrice: 100_000, salePrice: null, stock: 5 },
      ],
    });
    const it = (await svc.prices('u1', ['p1'])).items[0];
    expect(it).toMatchObject({ productId: 'p1', variationId: 'vRep', retailPrice: 100_000, price: 90_000 });
  });

  it('sản phẩm không có phân loại công khai: không có giá thành viên (giỏ không thêm được món đó)', async () => {
    await expect(setup({ orders: true, variations: [] }).svc.prices('u1', ['p1'])).resolves.toMatchObject({ eligible: true, items: [] });
  });

  it('số giảm gốc lấy từ kết quả kiểm xem trước (CouponResult.discount), không tính lại từ bản mã trong ví', async () => {
    const { svc, coupons } = setup({
      orders: true,
      wallet: [coupon({ value: 10 })],
      products: [{ id: 'p1', basePrice: 100_000, salePrice: null, storefrontId: null }],
      variations: [{ id: 'v1', sku: 'A', productId: 'p1', retailPrice: 100_000, salePrice: null, stock: 5 }],
    });
    coupons.evaluatePreview.mockImplementation(((_f: unknown, _u: string, _s: number) => new Map([['MEM10', { code: 'MEM10', discount: 4_000, productIds: null }]])) as never);
    expect((await svc.prices('u1', ['p1'])).items[0]).toMatchObject({ price: 96_000, voucher: { discount: 4_000 } });
  });

  it('chỉ mã có thể giảm giá cho sản phẩm trong lượt hỏi mới vào loadPreviewFacts (bỏ FREESHIP, mã gắn sản phẩm khác)', async () => {
    const wallet = [
      coupon({ code: 'OPEN' }),
      coupon({ code: 'SHIP', type: 'FREESHIP', value: 0 }),
      coupon({ code: 'FOR-P1', products: [{ id: 'p1', name: 'x' }] }),
      coupon({ code: 'FOR-OTHER', products: [{ id: 'zz', name: 'y' }] }),
    ];
    const { svc, coupons } = setup({ orders: true, wallet });
    await svc.prices('u1', ['p1']);
    expect(coupons.loadPreviewFacts).toHaveBeenCalledTimes(1);
    expect(coupons.loadPreviewFacts.mock.calls[0]![0]).toEqual(['OPEN', 'FOR-P1']);
  });

  it('ví hơn 50 mã: mã gắn sản phẩm mới nhất vẫn được đưa vào nạp, không bị 49 mã vô dụng chen', async () => {
    const junk = Array.from({ length: 55 }, (_, i) => coupon({ code: `J${i}`, type: i % 2 ? 'FREESHIP' : 'PERCENT', value: i % 2 ? 0 : 5, products: i % 2 ? null : [{ id: 'zz', name: 'y' }] }));
    const wallet = [...junk, coupon({ code: 'GROUP-P1', value: 20, products: [{ id: 'p1', name: 'x' }] })];
    const { svc, coupons } = setup({ orders: true, wallet });
    const r = await svc.prices('u1', ['p1']);
    expect(coupons.loadPreviewFacts.mock.calls[0]![0]).toEqual(['GROUP-P1']);
    expect(r.items[0]).toMatchObject({ voucher: { code: 'GROUP-P1' } });
  });

  it('mã bị cắt khỏi trần xem trước (kết quả undefined) hoặc hết lượt toàn cục: không ra giá', async () => {
    const wallet = [coupon({ code: 'CUT', value: 20 }), coupon({ code: 'GONE', value: 15 })];
    const { svc, coupons } = setup({ orders: true, wallet, rejected: ['GONE'] });
    coupons.evaluatePreview.mockImplementation(((facts: { codes: string[] }) => {
      const m = new Map<string, unknown>();
      for (const code of facts.codes) if (code === 'GONE') m.set(code, new BadRequestException('hết lượt'));
      return m;
    }) as never);
    await expect(svc.prices('u1', ['p1'])).resolves.toMatchObject({ eligible: true, items: [] });
  });
});
