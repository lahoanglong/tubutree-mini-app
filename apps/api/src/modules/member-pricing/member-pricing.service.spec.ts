import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import { MEMBER_PRICE_FLAG, MemberPricingService, pickBestVoucher, type WalletCoupon } from './member-pricing.service';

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
    expect(r).toEqual({ price: 85_000, voucher: { code: 'B', title: 'Thành viên 10%', endAt: END(10), discount: 15_000 } });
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
    expect(pickBestVoucher('p1', 5_000, [coupon({ type: 'AMOUNT', value: 20_000 })])?.price).toBe(0);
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

function setup(over: { flag?: boolean; user?: Record<string, unknown> | null; orders?: boolean; pos?: boolean; wallet?: WalletCoupon[]; products?: Record<string, unknown>[]; variations?: Record<string, unknown>[] } = {}) {
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(over.user === undefined ? { id: 'u1', phone: '0900000001', zaloId: 'z1', phoneVerifiedAt: null, isBlocked: false, mergedIntoId: null, tierId: null } : over.user) },
    order: { findFirst: jest.fn().mockResolvedValue(over.orders ? { id: 'o1' } : null) },
    posPointCredit: { findFirst: jest.fn().mockResolvedValue(over.pos ? { id: 'c1' } : null) },
    product: {
      findMany: jest.fn().mockResolvedValue(
        over.products ?? [
          { id: 'p1', basePrice: 100_000, salePrice: null, storefrontId: null },
          { id: 'p2', basePrice: 200_000, salePrice: 180_000, storefrontId: null },
        ],
      ),
    },
    variation: { findMany: jest.fn().mockResolvedValue(over.variations ?? []) },
  };
  const config = { get: jest.fn(async (k: string, fb: unknown) => (k === MEMBER_PRICE_FLAG ? (over.flag ?? true) : fb)) };
  const loyalty = { getAvailableCoupons: jest.fn().mockResolvedValue(over.wallet ?? [coupon()]) };
  const svc = new MemberPricingService(prisma as unknown as PrismaService, config as unknown as SystemConfigService, loyalty as unknown as LoyaltyService);
  return { svc, prisma, config, loyalty };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
});
afterEach(() => jest.useRealTimers());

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
    expect(prisma.order.findFirst.mock.calls[0]?.[0]).toMatchObject({ where: { userId: 'u1', status: { not: 'CANCELLED' } } });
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
    await expect(svc.prices('u1', ['p1'])).resolves.toEqual({ eligible: true, items: [] });
  });

  it('ví rỗng: eligible=true, không có dòng', async () => {
    const { svc } = setup({ orders: true, wallet: [] });
    await expect(svc.prices('u1', ['p1'])).resolves.toEqual({ eligible: true, items: [] });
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

describe('MemberPricingService: nhớ "khách cũ" 10 phút (chỉ kết quả dương)', () => {
  it('lần hai trong 10 phút không hỏi đơn nữa; sau 10 phút hỏi lại', async () => {
    const { svc, prisma } = setup({ orders: true });
    await svc.prices('u1', ['p1']);
    await svc.prices('u1', ['p1']);
    expect(prisma.order.findFirst).toHaveBeenCalledTimes(1);
    jest.setSystemTime(new Date(NOW.getTime() + 10 * 60_000 - 1));
    await svc.prices('u1', ['p1']);
    expect(prisma.order.findFirst).toHaveBeenCalledTimes(1);
    jest.setSystemTime(new Date(NOW.getTime() + 10 * 60_000));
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
