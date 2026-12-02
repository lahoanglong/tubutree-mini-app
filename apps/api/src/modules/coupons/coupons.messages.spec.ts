import { BadRequestException } from '@nestjs/common';
import { CouponMinOrderError, CouponsService, NEW_CUSTOMER_ONLY_MSG } from './coupons.service';
import { couponMissingSentence, couponMissingSentenceOf } from './coupon-notice';
import { DEMO_COUPONS } from '../../config/demo-data/demo-catalog';
import { REAL_USER_REQUIRED_MSG } from '../../common/real-user';
import type { PrismaService } from '../../prisma/prisma.service';

// Mốc cố định (giờ VN) để câu có ngày so được từng chữ, không phụ thuộc đồng hồ máy chạy test.
const NOW = new Date('2026-12-02T10:00:00+07:00');
const REAL_USER = { id: 'u1', tierId: null, phone: '0912345678', zaloId: 'z1' };
const GUEST = { id: 'u1', tierId: null, phone: null, zaloId: 'guest_dev1' };

function coupon(over: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    code: 'SALE',
    type: 'AMOUNT',
    value: 30000,
    minOrder: null,
    maxDiscount: null,
    scope: 'PUBLIC',
    isActive: true,
    startAt: new Date('2026-12-01T00:00:00+07:00'),
    endAt: new Date('2026-12-31T23:59:59+07:00'),
    perUserLimit: 1,
    usageLimit: null,
    newCustomerOnly: false,
    ...over,
  };
}

/** `used` = lượt khách này đã dùng mã, `total` = tổng lượt cả hệ thống, `priorOrder` = khách đã có đơn. */
function svcFor(c: unknown, o: { used?: number; total?: number; user?: unknown; priorOrder?: boolean } = {}) {
  const prisma = {
    coupon: { findUnique: jest.fn().mockResolvedValue(c ? { ...(c as object), _count: { redemptions: o.used ?? 0 } } : null) },
    couponRedemption: { count: jest.fn().mockResolvedValue(o.total ?? 0) },
    user: { findUnique: jest.fn().mockResolvedValue(o.user ?? REAL_USER) },
    order: { findFirst: jest.fn().mockResolvedValue(o.priorOrder ? { id: 'o0' } : null) },
  } as unknown as PrismaService;
  return new CouponsService(prisma);
}

const messageOf = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
});
afterEach(() => jest.useRealTimers());

describe('CouponsService.validateAndCompute: câu báo lỗi cho khách', () => {
  it('mã hợp lệ → không lỗi, trả mức giảm', async () => {
    await expect(svcFor(coupon({ minOrder: 100000 })).validateAndCompute('SALE', 'u1', 100000)).resolves.toMatchObject({ code: 'SALE', discount: 30000, freeship: false });
  });

  it('mã không tồn tại → nói rõ và bảo kiểm tra lại mã', async () => {
    expect(await messageOf(svcFor(null).validateAndCompute('SAI', 'u1', 100000))).toBe('Mã giảm giá không tồn tại. Bạn kiểm tra lại mã rồi thử lại nhé.');
  });

  it('mã bị tắt → báo ngừng áp dụng', async () => {
    expect(await messageOf(svcFor(coupon({ isActive: false })).validateAndCompute('SALE', 'u1', 100000))).toBe('Mã giảm giá đã ngừng áp dụng.');
  });

  it('chưa đến ngày bắt đầu → nêu ngày bắt đầu (giờ VN), không nói "hết hạn"', async () => {
    const svc = svcFor(coupon({ startAt: new Date('2026-12-05T00:00:00+07:00') }));
    expect(await messageOf(svc.validateAndCompute('SALE', 'u1', 100000))).toBe('Mã giảm giá chưa dùng được, bắt đầu từ ngày 05/12/2026.');
  });

  it('mở trong ngày hôm nay → nêu cả giờ bắt đầu, không chỉ ngày', async () => {
    const svc = svcFor(coupon({ startAt: new Date('2026-12-02T20:00:00+07:00') }));
    expect(await messageOf(svc.validateAndCompute('SALE', 'u1', 100000))).toBe('Mã giảm giá chưa dùng được, bắt đầu lúc 20:00 02/12/2026.');
  });

  it('đã hết hạn → nêu ngày hết hạn (giờ VN)', async () => {
    const svc = svcFor(coupon({ startAt: new Date('2026-11-01T00:00:00+07:00'), endAt: new Date('2026-11-30T23:59:59+07:00') }));
    expect(await messageOf(svc.validateAndCompute('SALE', 'u1', 100000))).toBe('Mã giảm giá đã hết hạn vào ngày 30/11/2026.');
  });

  it('ngày hết hạn tính theo giờ VN: 23:59 ngày 30/11 giờ VN vẫn in 30/11 dù UTC còn 16:59', async () => {
    const svc = svcFor(coupon({ startAt: new Date('2026-11-01T00:00:00Z'), endAt: new Date('2026-11-30T16:59:59Z') }));
    expect(await messageOf(svc.validateAndCompute('SALE', 'u1', 100000))).toBe('Mã giảm giá đã hết hạn vào ngày 30/11/2026.');
  });

  it('đúng lúc còn hạn (cuối ngày hết hạn) → vẫn dùng được', async () => {
    jest.setSystemTime(new Date('2026-12-31T23:59:00+07:00'));
    await expect(svcFor(coupon()).validateAndCompute('SALE', 'u1', 100000)).resolves.toMatchObject({ discount: 30000 });
  });

  it('chưa đủ đơn tối thiểu → câu đơn tối thiểu, kèm mức tối thiểu và phần hàng đã xét để tính số còn thiếu', async () => {
    const err = await svcFor(coupon({ minOrder: 200000 })).validateAndCompute('SALE', 'u1', 148000).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CouponMinOrderError);
    expect((err as Error).message).toBe('Đơn tối thiểu 200.000đ để dùng mã này.');
    expect(err).toMatchObject({ minOrder: 200000, base: 148000, scoped: false });
    expect(couponMissingSentenceOf(err as CouponMinOrderError)).toBe('Bạn mua thêm 52.000đ nữa là dùng được.');
  });

  it('đúng bằng đơn tối thiểu → dùng được (không báo thiếu 0đ)', async () => {
    await expect(svcFor(coupon({ minOrder: 200000 })).validateAndCompute('SALE', 'u1', 200000)).resolves.toMatchObject({ discount: 30000 });
  });

  it('hết tổng lượt → báo hết lượt sử dụng', async () => {
    const svc = svcFor(coupon({ usageLimit: 50 }), { total: 50 });
    expect(await messageOf(svc.validateAndCompute('SALE', 'u1', 100000))).toBe('Mã giảm giá đã hết lượt sử dụng.');
  });

  it('khách đã dùng hết lượt của mình → câu riêng cho khách', async () => {
    const svc = svcFor(coupon({ perUserLimit: 2 }), { used: 2 });
    expect(await messageOf(svc.validateAndCompute('SALE', 'u1', 100000))).toBe('Bạn đã dùng hết lượt cho mã này.');
  });

  it('mã chỉ cho khách mới + khách đã có đơn → câu riêng', async () => {
    const svc = svcFor(coupon({ newCustomerOnly: true }), { priorOrder: true });
    expect(await messageOf(svc.validateAndCompute('SALE', 'u1', 100000))).toBe(NEW_CUSTOMER_ONLY_MSG);
  });

  it('mã riêng của người khác / hạng khác → câu theo phạm vi', async () => {
    const other = svcFor(coupon({ scope: 'USER_GROUP', scopeMeta: { userId: 'u9' } }));
    expect(await messageOf(other.validateAndCompute('SALE', 'u1', 100000))).toBe('Mã không áp dụng cho tài khoản này.');
    const tier = svcFor(coupon({ scope: 'TIER', scopeMeta: { tierId: 't9' } }));
    expect(await messageOf(tier.validateAndCompute('SALE', 'u1', 100000))).toBe('Mã chỉ áp dụng cho hạng thành viên khác.');
  });

  it('mã gắn sản phẩm: thiếu sản phẩm thì báo sản phẩm; đủ sản phẩm nhưng thiếu tiền thì số thiếu tính riêng trên các sản phẩm đó', async () => {
    const svc = svcFor(coupon({ minOrder: 300000, applyTo: { productIds: ['pG'] } }));
    expect(await messageOf(svc.validateAndCompute('SALE', 'u1', 500000, [{ productId: 'pX', total: 500000 }]))).toBe(
      'Mã này chỉ áp dụng khi mua đúng sản phẩm của chương trình. Giỏ hàng chưa có sản phẩm đó.',
    );
    const err = await svc
      .validateAndCompute('SALE', 'u1', 500000, [{ productId: 'pX', total: 300000 }, { productId: 'pG', total: 210000 }])
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ minOrder: 300000, base: 210000, scoped: true });
    expect(couponMissingSentenceOf(err as CouponMinOrderError)).toBe('Bạn mua thêm 90.000đ sản phẩm của mã này nữa là dùng được.');
  });
});

describe('couponMissingSentence: số tiền còn thiếu', () => {
  it('câu ngắn, có số tiền đúng định dạng đ', () => {
    expect(couponMissingSentence(52000)).toBe('Bạn mua thêm 52.000đ nữa là dùng được.');
    expect(couponMissingSentence(1000)).toBe('Bạn mua thêm 1.000đ nữa là dùng được.');
  });

  it('không có câu khi lỗi không phải đơn tối thiểu hoặc đã đủ mức', () => {
    expect(couponMissingSentenceOf(new CouponMinOrderError(100000, 100000))).toBeUndefined();
    expect(couponMissingSentenceOf(new CouponMinOrderError(100000, 130000))).toBeUndefined();
    expect(couponMissingSentenceOf(new BadRequestException('Mã giảm giá đã hết hạn.'))).toBeUndefined();
  });
});

describe('ba mã demo FREESHIP, WELCOME30, XANH10 giữ đúng điều kiện (lấy từ DEMO_COUPONS)', () => {
  const demo = (code: string, over: Record<string, unknown> = {}) => {
    const d = DEMO_COUPONS.find((c) => c.code === code)!;
    // WELCOME30 là mã chỉ khách mới (migration 20261028110000_welcome30_new_customer_only).
    return coupon({ id: d.id, code, ...d.terms, newCustomerOnly: code === 'WELCOME30', ...over });
  };

  it('điều kiện nguồn không đổi: WELCOME30 30.000đ / 199.000đ, FREESHIP 99.000đ / 3 lượt, XANH10 10% tối đa 50.000đ / 250.000đ / 2 lượt', () => {
    const terms = Object.fromEntries(DEMO_COUPONS.map((c) => [c.code, c.terms]));
    expect(terms.WELCOME30).toMatchObject({ type: 'AMOUNT', value: 30000, minOrder: 199000, perUserLimit: 1 });
    expect(terms.FREESHIP).toMatchObject({ type: 'FREESHIP', minOrder: 99000, perUserLimit: 3 });
    expect(terms.XANH10).toMatchObject({ type: 'PERCENT', value: 10, maxDiscount: 50000, minOrder: 250000, perUserLimit: 2 });
  });

  it('WELCOME30: khách mới, đơn từ 199.000đ → giảm 30.000đ', async () => {
    await expect(svcFor(demo('WELCOME30')).validateAndCompute('WELCOME30', 'u1', 199000)).resolves.toMatchObject({ discount: 30000, freeship: false });
  });

  it('WELCOME30: thiếu 1.000đ → báo thiếu đúng số; khách đã có đơn → câu khách mới', async () => {
    const err = await svcFor(demo('WELCOME30')).validateAndCompute('WELCOME30', 'u1', 198000).catch((e: unknown) => e);
    expect((err as Error).message).toBe('Đơn tối thiểu 199.000đ để dùng mã này.');
    expect(couponMissingSentenceOf(err as CouponMinOrderError)).toBe('Bạn mua thêm 1.000đ nữa là dùng được.');
    expect(await messageOf(svcFor(demo('WELCOME30'), { priorOrder: true }).validateAndCompute('WELCOME30', 'u1', 300000))).toBe(NEW_CUSTOMER_ONLY_MSG);
  });

  it('FREESHIP: đơn từ 99.000đ → miễn phí giao, không giảm tiền hàng; dưới mức thì báo thiếu', async () => {
    await expect(svcFor(demo('FREESHIP')).validateAndCompute('FREESHIP', 'u1', 99000)).resolves.toMatchObject({ discount: 0, freeship: true });
    const err = await svcFor(demo('FREESHIP')).validateAndCompute('FREESHIP', 'u1', 60000).catch((e: unknown) => e);
    expect((err as Error).message).toBe('Đơn tối thiểu 99.000đ để dùng mã này.');
    expect(couponMissingSentenceOf(err as CouponMinOrderError)).toBe('Bạn mua thêm 39.000đ nữa là dùng được.');
  });

  it('FREESHIP: 3 lượt/người, đã dùng 2 thì còn dùng được, đã dùng 3 thì báo hết lượt', async () => {
    await expect(svcFor(demo('FREESHIP'), { used: 2 }).validateAndCompute('FREESHIP', 'u1', 120000)).resolves.toMatchObject({ freeship: true });
    expect(await messageOf(svcFor(demo('FREESHIP'), { used: 3 }).validateAndCompute('FREESHIP', 'u1', 120000))).toBe('Bạn đã dùng hết lượt cho mã này.');
  });

  it('XANH10: 10% của 250.000đ = 25.000đ; đơn lớn bị kẹp ở 50.000đ; thiếu thì báo đúng số', async () => {
    await expect(svcFor(demo('XANH10')).validateAndCompute('XANH10', 'u1', 250000)).resolves.toMatchObject({ discount: 25000 });
    await expect(svcFor(demo('XANH10')).validateAndCompute('XANH10', 'u1', 900000)).resolves.toMatchObject({ discount: 50000 });
    const err = await svcFor(demo('XANH10')).validateAndCompute('XANH10', 'u1', 198000).catch((e: unknown) => e);
    expect(couponMissingSentenceOf(err as CouponMinOrderError)).toBe('Bạn mua thêm 52.000đ nữa là dùng được.');
  });

  it('khách vãng lai (web.guest_checkout_enabled) vẫn bị đòi đăng nhập Zalo như trước với cả ba mã', async () => {
    for (const code of ['WELCOME30', 'FREESHIP', 'XANH10']) {
      expect(await messageOf(svcFor(demo(code), { user: GUEST }).validateAndCompute(code, 'u1', 500000))).toBe(REAL_USER_REQUIRED_MSG);
    }
  });
});
