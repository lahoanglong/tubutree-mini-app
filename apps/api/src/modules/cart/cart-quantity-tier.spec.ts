import { CartService } from './cart.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CouponsService } from '../coupons/coupons.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { FlashSaleService } from '../flash-sale/flash-sale.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { ComboService } from '../storefront/combo.service';

describe('CartService quantity tier discounts (W85)', () => {
  const makeCartItem = (over: {
    id?: string;
    variationId?: string;
    quantity?: number;
    retailPrice?: number;
    quantityTiers?: unknown;
    fulfilment?: string;
    storefrontId?: string | null;
  }) => ({
    id: over.id ?? 'ci1',
    variationId: over.variationId ?? 'v1',
    quantity: over.quantity ?? 2,
    variation: {
      productId: 'p1',
      name: '500ml',
      isActive: true,
      pancakeId: 'pk-1',
      retailPrice: over.retailPrice ?? 100_000,
      salePrice: null,
      stock: 20,
      weight: 500,
      product: {
        isActive: true,
        approvalStatus: 'APPROVED',
        name: 'Nước rửa chén Bồ Hòn',
        slug: 'nuoc-rua-chen',
        thumbnail: null,
        fulfilment: over.fulfilment ?? 'TUBU',
        storefrontId: over.storefrontId ?? null,
        quantityTiers: over.quantityTiers,
        storefront: null,
      },
    },
  });

  const makeSvc = (items: unknown[], cfgMap: Record<string, unknown> = {}, flashMap = new Map()) => {
    const prisma = {
      cart: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', couponCode: null, user: { tierId: null, phone: null, phoneVerifiedAt: null, zaloId: null, _count: { orders: 1 } } }) },
      cartItem: { findMany: jest.fn().mockResolvedValue(items) },
      membershipTier: { findUnique: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const coupons = { validateAndCompute: jest.fn() } as unknown as CouponsService;
    const config = {
      get: jest.fn(async (key: string, fallback?: unknown) => (key in cfgMap ? cfgMap[key] : fallback)),
    } as unknown as SystemConfigService;
    const flashSale = { resolveEffective: jest.fn().mockResolvedValue(flashMap) } as unknown as FlashSaleService;
    const analytics = { record: jest.fn(), recordMany: jest.fn() } as unknown as AnalyticsEventsService;
    const combo = { computeWithGroups: jest.fn().mockResolvedValue({ total: 0, perLine: {}, groups: [] }) } as unknown as ComboService;
    return new CartService(prisma, coupons, config, flashSale, analytics, combo);
  };

  it('áp đúng bậc mua nhiều, trả quantityTierDiscount trên giỏ và quantityTiers/quantityTierLineDiscount trên dòng', async () => {
    const tiers = [
      { minQty: 2, discountPct: 5 },
      { minQty: 3, discountPct: 10 },
    ];
    const svc = makeSvc([makeCartItem({ quantity: 3, retailPrice: 100_000, quantityTiers: tiers })]);
    const cart = await svc.getCart('u1', null);
    expect(cart.subtotal).toBe(300_000);
    expect(cart.quantityTierDiscount).toBe(30_000);
    expect(cart.comboDiscount).toBe(30_000);
    expect(cart.items[0]).toMatchObject({
      quantityTiers: tiers,
      quantityTierLineDiscount: 30_000,
    });
  });

  it('rơi về pricing.default_quantity_tiers khi product.quantityTiers là null, nhưng bỏ qua khi là [] hoặc hàng đối tác', async () => {
    const def = [{ minQty: 2, discountPct: 5 }];
    const svc = makeSvc(
      [
        makeCartItem({ id: 'ci1', variationId: 'v1', quantity: 2, retailPrice: 100_000, quantityTiers: null }),
        makeCartItem({ id: 'ci2', variationId: 'v2', quantity: 2, retailPrice: 100_000, quantityTiers: [] }),
        makeCartItem({ id: 'ci3', variationId: 'v3', quantity: 2, retailPrice: 100_000, quantityTiers: null, storefrontId: 'sf1' }),
      ],
      { 'pricing.default_quantity_tiers': def },
    );
    const cart = await svc.getCart('u1', null);
    expect(cart.quantityTierDiscount).toBe(10_000);
    expect(cart.items[0]).toMatchObject({ quantityTiers: def, quantityTierLineDiscount: 10_000 });
    expect(cart.items[1]).not.toHaveProperty('quantityTiers');
    expect(cart.items[2]).not.toHaveProperty('quantityTiers');
  });

  it('dòng Giờ vàng không cộng dồn giảm mua nhiều', async () => {
    const tiers = [{ minQty: 2, discountPct: 10 }];
    const flash = new Map([
      ['v1', { itemId: 'fi1', flashPrice: 70_000, quota: 10, soldCount: 2, maxPerUser: 5, remainingForUser: 5, endAt: new Date(Date.now() + 3600_000) }],
    ]);
    const svc = makeSvc([makeCartItem({ quantity: 2, retailPrice: 100_000, quantityTiers: tiers })], {}, flash);
    const cart = await svc.getCart('u1', null);
    expect(cart.quantityTierDiscount).toBe(0);
    expect(cart.items[0]).toMatchObject({ isFlash: true, quantityTierLineDiscount: 0 });
  });
});
