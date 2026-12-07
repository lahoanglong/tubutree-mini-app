import { COUPON_PREVIEW_LIMIT, CouponsService } from '../coupons/coupons.service';
import type { FlashSaleService } from '../flash-sale/flash-sale.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { MEMBER_PRICE_FLAG, MemberPricingService, type WalletCoupon } from './member-pricing.service';

/**
 * CouponsService THẬT (capPreviewCodes + loadPreviewFacts + evaluatePreview), chỉ DB giả: ghi nhận hành vi cắt trần xem trước khi sau bước lọc
 * vẫn còn hơn COUPON_PREVIEW_LIMIT mã. Hướng an toàn: mã bị cắt không ra giá, giá hiện không bao giờ thấp hơn giá giỏ thu.
 */
const FUTURE = new Date('2027-12-31T00:00:00.000Z');
const PAST = new Date('2026-01-01T00:00:00.000Z');

function build(wallet: WalletCoupon[]) {
  const rows = wallet.map((c, i) => ({
    id: `id-${c.code}`,
    code: c.code,
    type: c.type,
    value: c.value,
    minOrder: null,
    maxDiscount: null,
    usageLimit: null,
    perUserLimit: 0,
    applyTo: null,
    title: c.code,
    isActive: true,
    startAt: PAST,
    endAt: FUTURE,
    scope: 'PUBLIC',
    scopeMeta: null,
    newCustomerOnly: false,
    _i: i,
  }));
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000001', zaloId: 'z1', phoneVerifiedAt: null, isBlocked: false, mergedIntoId: null, tierId: null, role: 'CUSTOMER' }) },
    order: { findFirst: jest.fn().mockResolvedValue({ id: 'o1' }) },
    posPointCredit: { findFirst: jest.fn().mockResolvedValue(null) },
    cart: { findUnique: jest.fn().mockResolvedValue(null) },
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', basePrice: 100_000, salePrice: null, storefrontId: null }]) },
    variation: { findMany: jest.fn().mockResolvedValue([{ id: 'v1', sku: 'A', productId: 'p1', retailPrice: 100_000, salePrice: null, stock: 9 }]) },
    coupon: {
      findMany: jest.fn(async ({ where }: { where: { code: { in: string[] }; scope?: string } }) => {
        if (where.scope === 'USER_GROUP') return [];
        return where.code.in.map((k) => byCode.get(k)).filter((r): r is NonNullable<typeof r> => !!r);
      }),
    },
    couponRedemption: { groupBy: jest.fn().mockResolvedValue([]) },
    couponClaim: { findMany: jest.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
  const config = {
    get: jest.fn(async (k: string, fb: unknown) => (k === MEMBER_PRICE_FLAG ? true : k === 'loyalty.max_redeem_pct' ? 0.5 : fb)),
  } as unknown as SystemConfigService;
  const flash = { resolveEffective: jest.fn().mockResolvedValue(new Map()) } as unknown as FlashSaleService;
  const loyalty = { getAvailableCoupons: jest.fn().mockResolvedValue(wallet) } as unknown as LoyaltyService;
  return { svc: new MemberPricingService(prisma, config, loyalty, new CouponsService(prisma), flash), prisma };
}

const pct = (code: string, value: number): WalletCoupon => ({ code, type: 'PERCENT', value, minOrder: null, maxDiscount: null, endAt: FUTURE, title: code, products: null });

describe('giá thành viên qua capPreviewCodes thật', () => {
  it('đúng trần: 50 mã vào hết, mã tốt nhất ở cuối vẫn được tính', async () => {
    const wallet = [...Array.from({ length: COUPON_PREVIEW_LIMIT - 1 }, (_, i) => pct(`L${i}`, 5)), pct('BEST', 20)];
    const { svc } = build(wallet);
    expect((await svc.prices('u1', ['p1'])).items[0]).toMatchObject({ price: 80_000, voucher: { code: 'BEST' } });
  });

  it('hơn trần: mã công khai xếp sau 50 mã đầu bị cắt, giá chỉ tính trên 50 mã đầu (ghi nhận hành vi, hướng an toàn)', async () => {
    const wallet = [...Array.from({ length: COUPON_PREVIEW_LIMIT }, (_, i) => pct(`L${i}`, 5)), ...Array.from({ length: 10 }, (_, i) => pct(`LATE${i}`, 20))];
    const { svc, prisma } = build(wallet);
    const it = (await svc.prices('u1', ['p1'])).items[0];
    expect(it).toMatchObject({ price: 95_000, voucher: { discount: 5_000 } });
    expect(it!.voucher.code).toMatch(/^L\d+$/);
    expect(it!.price).toBeGreaterThanOrEqual(80_000);
    // Truy vấn mã chính (rows) chỉ nhận đúng COUPON_PREVIEW_LIMIT mã.
    const rowCalls = (prisma.coupon.findMany as jest.Mock).mock.calls.filter((c) => c[0].where.scope === undefined);
    expect(rowCalls).toHaveLength(1);
    expect(rowCalls[0]![0].where.code.in).toHaveLength(COUPON_PREVIEW_LIMIT);
  });
});
