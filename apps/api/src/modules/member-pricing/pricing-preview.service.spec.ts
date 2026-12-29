import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { FlashSaleService } from '../flash-sale/flash-sale.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { MemberPricingService } from './member-pricing.service';
import { PRICING_PREVIEW_CHANGES_MAX, PricingPreviewService } from './pricing-preview.service';

const PRODUCT = { id: 'prod_0001', name: 'Nước rửa chén 500ml', fulfilment: 'TUBU', storefrontId: null, quantityTiers: null as unknown };
const VARS = [
  { id: 'var_0001', sku: 'RC500', name: '500ml', retailPrice: 68000, salePrice: null, stock: 10 },
  { id: 'var_0002', sku: 'RC38', name: '3,8L', retailPrice: 385000, salePrice: 350000, stock: 0 },
];

function setup(over: { product?: unknown; flash?: Map<string, unknown>; member?: unknown; memberErr?: Error; config?: Record<string, unknown>; history?: unknown[] } = {}) {
  const prisma = {
    product: { findUnique: jest.fn().mockResolvedValue(over.product === undefined ? PRODUCT : over.product) },
    variation: { findMany: jest.fn().mockResolvedValue(VARS) },
    systemConfigHistory: { findMany: jest.fn().mockResolvedValue(over.history ?? []) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1', fullName: 'Quản trị A' }]) },
  };
  const flash = { resolveEffective: jest.fn().mockResolvedValue(over.flash ?? new Map()) };
  const config = { get: jest.fn(async (k: string, d: unknown) => (over.config && k in over.config ? over.config[k] : d)) };
  const member = {
    prices: over.memberErr ? jest.fn().mockRejectedValue(over.memberErr) : jest.fn().mockResolvedValue(over.member ?? { eligible: false, items: [] }),
  };
  const svc = new PricingPreviewService(prisma as unknown as PrismaService, flash as unknown as FlashSaleService, config as unknown as SystemConfigService, member as unknown as MemberPricingService);
  return { prisma, flash, config, member, svc };
}

describe('PricingPreviewService.preview (xem trước giá theo trạng thái khách)', () => {
  it('khách chưa đăng nhập: một giá bán lẻ (salePrice ?? retailPrice), kèm giá gạch khi có giá khuyến mãi; không gọi giá thành viên khi không chọn khách', async () => {
    const { svc, member } = setup();
    const r = await svc.preview('prod_0001');
    expect(r.variations.map((v) => [v.sku, v.guest.price, v.guest.strike])).toEqual([
      ['RC500', 68000, null],
      ['RC38', 350000, 385000],
    ]);
    expect(member.prices).not.toHaveBeenCalled();
    expect(r.member).toBeNull();
  });

  it('thành viên đăng nhập: giá gạch của giá bán thường trực hiện đúng khi có salePrice', async () => {
    const { svc } = setup();
    const r = await svc.preview('prod_0001');
    expect(r.variations[1]!.loggedIn).toEqual({ price: 350000, strike: 385000 });
    expect(r.variations[0]!.loggedIn).toEqual({ price: 68000, strike: null });
  });

  it('Giờ vàng đang chạy: hiện giá flash, hạn và số suất; biến thể không có flash thì null', async () => {
    const endAt = new Date('2026-12-09T05:00:00Z');
    const { svc, flash } = setup({ flash: new Map([['var_0001', { flashPrice: 49000, itemId: 'i1', endAt, soldCount: 3, quota: 20 }]]) });
    const r = await svc.preview('prod_0001');
    expect(flash.resolveEffective).toHaveBeenCalledWith(['var_0001', 'var_0002'], expect.any(Date));
    expect(r.variations[0]!.flash).toEqual({ price: 49000, endAt: endAt.toISOString(), left: 17 });
    expect(r.variations[1]!.flash).toBeNull();
  });

  it('bậc số lượng: riêng của sản phẩm thắng mặc định; null rơi về mặc định cấu hình; hàng đối tác không có bậc', async () => {
    const def = [{ minQty: 2, discountPct: 5 }];
    const a = await setup({ config: { 'pricing.default_quantity_tiers': def } }).svc.preview('prod_0001');
    expect(a.tiers).toEqual(def);
    const b = await setup({ product: { ...PRODUCT, quantityTiers: [{ minQty: 3, discountPct: 10 }] }, config: { 'pricing.default_quantity_tiers': def } }).svc.preview('prod_0001');
    expect(b.tiers).toEqual([{ minQty: 3, discountPct: 10 }]);
    const c = await setup({ product: { ...PRODUCT, storefrontId: 'sf1' }, config: { 'pricing.default_quantity_tiers': def } }).svc.preview('prod_0001');
    expect(c.tiers).toEqual([]);
  });

  it('chọn khách: gọi đúng hàm giá thành viên thật và trả giá, mã giảm; cờ tắt thì nói rõ cờ tắt chứ không lỗi', async () => {
    const item = { productId: 'prod_0001', variationId: 'var_0001', price: 61000, retailPrice: 68000, voucher: { code: 'TV10' } };
    const on = setup({ member: { eligible: true, label: 'MEMBER', items: [item] } });
    const r = await on.svc.preview('prod_0001', 'user_0001');
    expect(on.member.prices).toHaveBeenCalledWith('user_0001', ['prod_0001']);
    expect(r.member).toEqual({ state: 'eligible', variationId: 'var_0001', price: 61000, retailPrice: 68000, voucherCode: 'TV10' });
    const off = await setup({ memberErr: new NotFoundException() }).svc.preview('prod_0001', 'user_0001');
    expect(off.member).toEqual({ state: 'flag_off' });
    const no = await setup({ member: { eligible: false, items: [] } }).svc.preview('prod_0001', 'user_0001');
    expect(no.member).toEqual({ state: 'not_eligible' });
  });

  it('sản phẩm không có: 404; mã sản phẩm hay mã khách có ký tự lạ: 404 chứ không truy vấn', async () => {
    const { svc, prisma } = setup({ product: null });
    await expect(svc.preview('prod_0001')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.preview("x'; drop")).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.product.findUnique).toHaveBeenCalledTimes(1);
  });
});

describe('PricingPreviewService.recentChanges (nhật ký đổi luật giá)', () => {
  it('chỉ khoá pricing.* và flash, mới nhất trước, trần số dòng, kèm tên người đổi; giá trị dài bị cắt', async () => {
    const rows = [
      { id: 'h1', key: 'pricing.member_price_enabled', oldValue: false, newValue: true, changedBy: 'u1', changedAt: new Date('2026-12-08T10:00:00Z') },
      { id: 'h2', key: 'pricing.default_quantity_tiers', oldValue: [], newValue: [{ minQty: 2, discountPct: 5 }], changedBy: 'ghost', changedAt: new Date('2026-12-07T10:00:00Z') },
      { id: 'h3', key: 'pricing.member_price_label', oldValue: 'x', newValue: 'y'.repeat(900), changedBy: 'u1', changedAt: new Date('2026-12-06T10:00:00Z') },
    ];
    const { svc, prisma } = setup({ history: rows });
    const r = await svc.recentChanges();
    const arg = prisma.systemConfigHistory.findMany.mock.calls[0]![0] as { where: unknown; orderBy: unknown; take: number };
    expect(arg.take).toBe(PRICING_PREVIEW_CHANGES_MAX);
    expect(JSON.stringify(arg.where)).toContain('pricing.');
    expect(arg.orderBy).toEqual({ changedAt: 'desc' });
    expect(r[0]).toEqual({ id: 'h1', key: 'pricing.member_price_enabled', oldValue: 'false', newValue: 'true', changedBy: 'Quản trị A', changedAt: '2026-12-08T10:00:00.000Z' });
    expect(r[1]!.changedBy).toBe('(không rõ)');
    expect(r[2]!.newValue.length).toBeLessThanOrEqual(301);
    expect(r[2]!.newValue.endsWith('…')).toBe(true);
  });
});
