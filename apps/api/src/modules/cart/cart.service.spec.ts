import { BadRequestException } from '@nestjs/common';
import { CartService as RealCartService } from './cart.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { CouponMinOrderError, CouponsService } from '../coupons/coupons.service';
import { COUPON_PRODUCT_FLASH_REASON } from '../coupons/coupon-notice';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { FlashSaleService } from '../flash-sale/flash-sale.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { ComboService } from '../storefront/combo.service';
import { COUPON_CAP_ZERO_REASON } from '../pricing/redeem-cap';

/**
 * Giá giỏ đọc dòng giỏ bằng `cartItem.findMany` song song với `cart.findUnique` (không còn `include: { items }`). Mock trong file này khai
 * dòng giỏ ở `items` của kết quả `cart.findUnique`: khi mock chưa có `cartItem.findMany` thì lần đọc dòng giỏ trả `items` của lượt
 * `cart.findUnique` mới nhất (lượt đó luôn được gọi trước, cùng một Promise.all), kể cả khi test đổi kết quả mock giữa chừng.
 */
function withCartItems<T>(prisma: T): T {
  const p = prisma as unknown as {
    cart?: { findUnique?: jest.Mock };
    cartItem?: Record<string, unknown>;
  };
  const findUnique = p?.cart?.findUnique;
  if (!findUnique?.mock || typeof p.cartItem?.findMany === 'function') return prisma;
  p.cartItem = {
    ...(p.cartItem ?? {}),
    findMany: async () => {
      const results = findUnique.mock.results;
      const row = (await results[results.length - 1]?.value) as
        | { items?: unknown[] }
        | null
        | undefined;
      return row?.items ?? [];
    },
  };
  return prisma;
}
class CartService extends RealCartService {
  constructor(
    prisma: PrismaService,
    ...rest: ConstructorParameters<typeof RealCartService> extends [unknown, ...infer R] ? R : never
  ) {
    super(withCartItems(prisma), ...rest);
  }
}

const coupons = {} as unknown as CouponsService;
// Freeship đơn đầu mặc định bật; các test không xét nó tắt cờ để khỏi phải dựng bảng user/order.
const config = {
  get: async <T>(k: string, fb?: T): Promise<T> =>
    (k === 'shipping.first_order_free_enabled' ? false : fb) as T,
} as unknown as SystemConfigService;
const flash = {
  resolveEffective: jest.fn().mockResolvedValue(new Map()),
} as unknown as FlashSaleService;
// Stub dùng chung cho các test KHÔNG assert analytics (guard tồn kho/coupon/...) — không test nào
// trong nhóm này đi tới nhánh addItem() thành công (đều throw sớm), nên record()/recordBestEffort()
// không bao giờ được gọi ở đây.
const analytics = {
  record: jest.fn(),
  recordBestEffort: jest.fn(),
} as unknown as AnalyticsEventsService;
// Giỏ luôn hỏi combo (bundle áp cả khi không có gian hàng); stub mặc định không giảm. Ca có combo thật ở race spec cart-combo-equals-quote và bundle-price-parity.
const combo = {
  computeForStorefront: jest.fn().mockResolvedValue({ total: 0, perLine: {} }),
  computeWithGroups: jest.fn().mockResolvedValue({ total: 0, perLine: {}, groups: [] }),
} as unknown as ComboService;

describe('CartService guard tồn kho', () => {
  it('addItem: chặn sản phẩm không khả dụng (inactive/không tồn tại)', async () => {
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
      },
      variation: { findUnique: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, config, flash, analytics, combo);
    await expect(svc.addItem('u1', { variationId: 'v1', quantity: 1 })).rejects.toThrow(
      'không khả dụng',
    );
  });

  // P0 A2-03=A5-06=A6-04 (phần còn sót ngoài catalog): SP PENDING_REVIEW/REJECTED không còn
  // tìm thấy qua catalog/search/related/for-you (đã sửa ở CatalogService), nhưng ai đã có sẵn
  // variationId (link cũ, đã lưu trước khi bị từ chối...) vẫn thêm được vào giỏ nếu chỉ kiểm
  // variation.isActive — phải kiểm cả product.approvalStatus.
  it('addItem: chặn SP đối tác CHƯA DUYỆT/BỊ TỪ CHỐI dù đã có sẵn variationId (approvalStatus)', async () => {
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
      },
      variation: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: 'v1',
            isActive: true,
            stock: 3,
            product: { isActive: true, approvalStatus: 'PENDING_REVIEW' },
          }),
      },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, config, flash, analytics, combo);
    await expect(svc.addItem('u1', { variationId: 'v1', quantity: 1 })).rejects.toThrow(
      'không khả dụng',
    );
    const rejected = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
      },
      variation: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: 'v1',
            isActive: true,
            stock: 3,
            product: { isActive: true, approvalStatus: 'REJECTED' },
          }),
      },
    } as unknown as PrismaService;
    await expect(
      new CartService(rejected, coupons, config, flash, analytics, combo).addItem('u1', {
        variationId: 'v1',
        quantity: 1,
      }),
    ).rejects.toThrow('không khả dụng');
  });

  it('addItem: chặn SP cha đã ngừng bán (Product.isActive=false) dù variation còn active (C-007)', async () => {
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
      },
      variation: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: 'v1',
            isActive: true,
            stock: 3,
            product: { isActive: false, approvalStatus: 'APPROVED' },
          }),
      },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, config, flash, analytics, combo);
    await expect(svc.addItem('u1', { variationId: 'v1', quantity: 1 })).rejects.toThrow(
      'không khả dụng',
    );
  });

  describe('addItem: hàng của gian hàng chưa nhận đơn bị chặn ngay lúc thêm vào giỏ (R3-MERCHANT-3)', () => {
    const merchantVariation = (store: Record<string, unknown>) => ({
      id: 'v1',
      isActive: true,
      stock: 3,
      product: {
        isActive: true,
        approvalStatus: 'APPROVED',
        name: 'Xà phòng thủ công',
        fulfilment: 'MERCHANT',
        storefrontId: 'sf-a',
        storefront: {
          title: 'Shop A',
          type: 'MERCHANT',
          ordersPausedAt: null,
          owner: { role: 'DEALER', isBlocked: false },
          ...store,
        },
      },
    });
    const build = (variation: unknown) => {
      const upsert = jest.fn();
      const prisma = {
        cart: {
          update: jest.fn().mockResolvedValue({}),
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        },
        variation: { findUnique: jest.fn().mockResolvedValue(variation) },
        cartItem: { findUnique: jest.fn().mockResolvedValue(null), upsert },
        $transaction: jest.fn(),
      } as unknown as PrismaService;
      return {
        svc: new CartService(prisma, coupons, config, flash, analytics, combo),
        upsert,
        prisma,
      };
    };

    it('gian hàng tạm nghỉ → 400 nói tạm nghỉ, giỏ không thêm gì', async () => {
      const { svc, prisma } = build(merchantVariation({ ordersPausedAt: new Date() }));
      const err = await svc
        .addItem('u1', { variationId: 'v1', quantity: 1 })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as BadRequestException).message).toContain('Shop A đang tạm nghỉ');
      expect(
        (prisma as unknown as { $transaction: jest.Mock }).$transaction,
      ).not.toHaveBeenCalled();
    });

    it.each([
      ['chủ gian hàng bị khoá', { owner: { role: 'DEALER', isBlocked: true } }],
      ['chủ gian hàng không còn quyền đối tác', { owner: { role: 'CUSTOMER', isBlocked: false } }],
    ])('%s → 400 nói đã ngừng bán', async (_label, store) => {
      const { svc } = build(merchantVariation(store));
      await expect(svc.addItem('u1', { variationId: 'v1', quantity: 1 })).rejects.toThrow(
        'Shop A đã ngừng bán',
      );
    });

    it('hàng Tubu giao không bị ảnh hưởng bởi trạng thái gian hàng', async () => {
      const tubu = {
        id: 'v1',
        isActive: true,
        stock: 3,
        product: {
          isActive: true,
          approvalStatus: 'APPROVED',
          name: 'X',
          fulfilment: 'TUBU',
          storefrontId: null,
          storefront: null,
        },
      };
      const { svc } = build(tubu);
      await expect(svc.addItem('u1', { variationId: 'v1', quantity: 5 })).rejects.toThrow(
        'Chỉ còn 3 sản phẩm.',
      );
    });
  });

  it('getCart: dòng SP ngừng bán/chưa duyệt bị tách ra unavailableItems, không tính vào items/subtotal (C-007)', async () => {
    const line = (
      id: string,
      product: { isActive: boolean; approvalStatus: string },
      isActive = true,
    ) => ({
      id: `ci-${id}`,
      variationId: id,
      quantity: 1,
      variation: {
        isActive,
        productId: `p-${id}`,
        salePrice: null,
        retailPrice: 10000,
        stock: 5,
        name: id,
        product: { name: `SP ${id}`, slug: id, thumbnail: null, ...product },
      },
    });
    const prisma = {
      cart: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1',
          couponCode: null,
          items: [
            line('ok', { isActive: true, approvalStatus: 'APPROVED' }),
            line('off', { isActive: false, approvalStatus: 'APPROVED' }),
            line('rej', { isActive: true, approvalStatus: 'REJECTED' }),
            line('pend', { isActive: true, approvalStatus: 'PENDING_REVIEW' }),
            line('vOff', { isActive: true, approvalStatus: 'APPROVED' }, false),
          ],
        }),
      },
    } as unknown as PrismaService;
    const resolveEffective = jest.fn().mockResolvedValue(new Map());
    const svc = new CartService(
      prisma,
      coupons,
      config,
      { resolveEffective } as unknown as FlashSaleService,
      analytics,
      combo,
    );
    const c = await svc.getCart('u1');
    expect(c.items.map((l) => l.variationId)).toEqual(['ok']);
    expect(c.subtotal).toBe(10000);
    expect(c.itemCount).toBe(1);
    expect(c.unavailableItems.map((l) => l.variationId)).toEqual(['off', 'rej', 'pend', 'vOff']);
    expect(c.unavailableItems[0]).toEqual(
      expect.objectContaining({ id: 'ci-off', productName: 'SP off', quantity: 1 }),
    );
    // Giá giờ vàng chỉ tra cho dòng còn bán.
    expect(resolveEffective).toHaveBeenCalledWith(['ok'], expect.any(Date), 'u1', []);
  });

  it('getCartForCheckout (D9-07): cùng dòng, subtotal, mã như getCart nhưng không đọc lại hạng, khách và đơn cũ mà checkout tự đọc', async () => {
    const onConfig = {
      get: async <T>(k: string, fb?: T): Promise<T> =>
        (k === 'shipping.first_order_free_enabled' ? true : fb) as T,
    } as unknown as SystemConfigService;
    const row = {
      id: 'c1',
      couponCode: null,
      user: { tierId: 'LOC_BIEC', phone: '0900000001', zaloId: 'z1' },
      items: [
        {
          id: 'ci-a',
          variationId: 'a',
          quantity: 2,
          variation: {
            isActive: true,
            productId: 'p-a',
            salePrice: null,
            retailPrice: 10000,
            stock: 5,
            name: 'a',
            product: {
              isActive: true,
              approvalStatus: 'APPROVED',
              name: 'SP a',
              slug: 'a',
              thumbnail: null,
            },
          },
        },
      ],
    };
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue(row),
      },
      user: { findUnique: jest.fn().mockResolvedValue({ phone: '0900000001', zaloId: 'z1' }) },
      order: { findFirst: jest.fn().mockResolvedValue(null) },
      membershipTier: { findUnique: jest.fn().mockResolvedValue({ discountPct: 0.05 }) },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, onConfig, flash, analytics, combo);

    const full = await svc.getCart('u1', null);
    // Khách đã nạp cùng giỏ (một lần), không đọc lại riêng để xét freeship đơn đầu.
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.cart.upsert).not.toHaveBeenCalled();
    expect(prisma.order.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.membershipTier.findUnique).toHaveBeenCalledTimes(1);
    jest.clearAllMocks();
    (prisma.cart.upsert as jest.Mock).mockResolvedValue({ id: 'c1' });
    (prisma.cart.findUnique as jest.Mock).mockResolvedValue(row);

    const { tierDiscount: _t, freeshipThreshold: _f, ...fullForCheckout } = full;
    const forCheckout = await svc.getCartForCheckout('u1');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.order.findFirst).not.toHaveBeenCalled();
    expect(prisma.membershipTier.findUnique).not.toHaveBeenCalled();
    expect(forCheckout).toEqual(fullForCheckout);
  });

  describe('getCart: dòng Thực phẩm Chợ Deli (foodLine) cho luật chỉ giao TP.HCM', () => {
    const CHODELI_SF = 'sf-chodeli';
    const line = (id: string, v: { sku: string; brand: string; storefrontId?: string | null }) => ({
      id: `ci-${id}`,
      variationId: id,
      quantity: 1,
      variation: {
        isActive: true,
        productId: `p-${id}`,
        sku: v.sku,
        salePrice: null,
        retailPrice: 10000,
        stock: 5,
        name: id,
        product: {
          isActive: true,
          approvalStatus: 'APPROVED',
          name: `SP ${id}`,
          brand: v.brand,
          slug: id,
          thumbnail: null,
          storefrontId: v.storefrontId ?? null,
        },
      },
    });
    const cartOf = async (items: ReturnType<typeof line>[], chodeliId = CHODELI_SF) => {
      const cfg = {
        get: async <T>(k: string, fb?: T): Promise<T> =>
          (k === 'food.chodeli_storefront_id' ? chodeliId : fb) as T,
      } as unknown as SystemConfigService;
      const row = {
        id: 'c1',
        couponCode: null,
        user: { tierId: null, phone: '0912345678', zaloId: 'z1', _count: { orders: 1 } },
        items,
      };
      const prisma = {
        cart: {
          update: jest.fn().mockResolvedValue({}),
          upsert: jest.fn(),
          findUnique: jest.fn().mockResolvedValue(row),
        },
        membershipTier: { findUnique: jest.fn() },
        user: { findUnique: jest.fn() },
        order: { findFirst: jest.fn() },
      } as unknown as PrismaService;
      const svc = new CartService(prisma, coupons, cfg, flash, analytics, combo);
      return svc.getCart('u1', null);
    };
    const flagsOf = async (items: ReturnType<typeof line>[], chodeliId = CHODELI_SF) => {
      const cart = await cartOf(items, chodeliId);
      return Object.fromEntries(
        cart.items.map((l) => [l.variationId, (l as { foodLine?: boolean }).foodLine === true]),
      );
    };

    it('dòng Mua hộ (CDL-MH-) mang thêm preorderLine; hàng Chợ Deli thường và hàng Tubu không có khoá này', async () => {
      const cart = await cartOf([
        line('mh', { sku: 'CDL-MH-cm1', brand: 'Chợ Deli' }),
        line('tuoi', { sku: 'CDL-cm2', brand: 'Chợ Deli' }),
        line('thuong', { sku: 'TB-1', brand: 'Tubu' }),
      ]);
      const by = Object.fromEntries(cart.items.map((l) => [l.variationId, l]));
      expect(by.mh).toMatchObject({ foodLine: true, preorderLine: true });
      expect(by.tuoi).toMatchObject({ foodLine: true });
      expect(by.tuoi).not.toHaveProperty('preorderLine');
      expect(by.thuong).not.toHaveProperty('preorderLine');
    });

    it('SKU CDL-, thương hiệu Chodeli (hoa thường), gian hàng Chợ Deli → foodLine; hàng thường → không', async () => {
      expect(
        await flagsOf([
          line('sku', { sku: 'CDL-GAO-1', brand: 'Khác' }),
          line('brand', { sku: 'X-1', brand: ' CHODELI ' }),
          line('store', { sku: 'MCH-9', brand: 'Chợ Deli', storefrontId: CHODELI_SF }),
          line('thuong', { sku: 'TB-1', brand: 'Tubu' }),
          line('shop-khac', { sku: 'MCH-10', brand: 'Chợ Deli', storefrontId: 'sf-khac' }),
        ]),
      ).toEqual({ sku: true, brand: true, store: true, thuong: false, 'shop-khac': false });
    });

    it('chưa cấu hình gian hàng Chợ Deli (rỗng): hàng của gian hàng bất kỳ không bị gắn nhầm', async () => {
      expect(
        await flagsOf(
          [line('store', { sku: 'MCH-9', brand: 'Chợ Deli', storefrontId: 'sf-bat-ky' })],
          '',
        ),
      ).toEqual({ store: false });
    });

    it('dòng gian hàng tự giao mang mốc miễn phí giao của gian hàng (zoneFreeShipFrom) khi kiện có mất phí; hàng Tubu và gian hàng phí 0 thì không', async () => {
      const merchant = (
        id: string,
        store: { shippingFee: number | null; freeShipFrom: number | null },
      ) => {
        const l = line(id, { sku: `MCH-${id}`, brand: 'Chợ Deli', storefrontId: CHODELI_SF });
        return {
          ...l,
          variation: {
            ...l.variation,
            product: {
              ...l.variation.product,
              fulfilment: 'MERCHANT',
              storefront: {
                slug: 'cho-deli',
                title: 'Chợ Deli',
                ownerUserId: 'o1',
                type: 'MERCHANT',
                isPartner: true,
                ordersPausedAt: null,
                owner: { role: 'DEALER', isBlocked: false },
                ...store,
              },
            },
          },
        };
      };
      const tubu = line('tubu', { sku: 'TB-1', brand: 'Tubu' });
      const items = [
        merchant('phi', { shippingFee: 25_000, freeShipFrom: 200_000 }),
        merchant('mien', { shippingFee: 0, freeShipFrom: 200_000 }),
        {
          ...tubu,
          variation: {
            ...tubu.variation,
            pancakeId: 'pk-1',
            product: { ...tubu.variation.product, fulfilment: 'TUBU' },
          },
        },
      ];
      const cfg = {
        get: async <T>(k: string, fb?: T): Promise<T> =>
          (k === 'food.chodeli_storefront_id' ? CHODELI_SF : fb) as T,
      } as unknown as SystemConfigService;
      const row = {
        id: 'c1',
        couponCode: null,
        user: { tierId: null, phone: '0912345678', zaloId: 'z1', _count: { orders: 1 } },
        items,
      };
      const prisma = {
        cart: {
          update: jest.fn().mockResolvedValue({}),
          upsert: jest.fn(),
          findUnique: jest.fn().mockResolvedValue(row),
        },
        membershipTier: { findUnique: jest.fn() },
        user: { findUnique: jest.fn() },
        order: { findFirst: jest.fn() },
      } as unknown as PrismaService;
      const cart = await new CartService(prisma, coupons, cfg, flash, analytics, combo).getCart(
        'u1',
        null,
      );
      const marks = Object.fromEntries(
        cart.items.map((l) => [
          l.variationId,
          (l as { zoneFreeShipFrom?: number }).zoneFreeShipFrom ?? null,
        ]),
      );
      expect(marks).toEqual({ phi: 200_000, mien: null, tubu: null });
    });
  });

  it('getCart: số đơn đã mua đọc cùng câu đọc khách (_count), không có câu đọc đơn riêng (R-82)', async () => {
    const cfg = {
      get: async <T>(k: string, fb?: T): Promise<T> =>
        (k === 'shipping.first_order_free_enabled'
          ? true
          : k === 'shipping.first_order_free_min_subtotal'
            ? 99000
            : k === 'shipping.free_threshold'
              ? 200000
              : fb) as T,
    } as unknown as SystemConfigService;
    const cartRow = (orders: number) => ({
      id: 'c1',
      couponCode: null,
      items: [],
      user: { tierId: null, phone: '0912345678', zaloId: 'z1', _count: { orders } },
    });
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(cartRow(0)),
      },
      membershipTier: { findUnique: jest.fn() },
      user: { findUnique: jest.fn() },
      order: { findFirst: jest.fn() },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, cfg, flash, analytics, combo);
    expect((await svc.getCart('u1', null)).freeshipThreshold).toBe(99000);
    (prisma.cart.findUnique as jest.Mock).mockResolvedValue(cartRow(2));
    expect((await svc.getCart('u1', null)).freeshipThreshold).toBe(200000);
    expect(prisma.order.findFirst).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('getCart: khách chưa có giỏ → giỏ rỗng, GET không tạo giỏ (R-82)', async () => {
    const offConfig = {
      get: async <T>(_k: string, fb?: T): Promise<T> => fb as T,
    } as unknown as SystemConfigService;
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn(),
        create: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ tierId: null, phone: null, zaloId: null }),
      },
      membershipTier: { findUnique: jest.fn() },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, offConfig, flash, analytics, combo);
    const c = await svc.getCart('u1', null);
    expect(c).toMatchObject({ items: [], subtotal: 0, itemCount: 0, couponCode: null });
    expect(prisma.cart.upsert).not.toHaveBeenCalled();
    expect(prisma.cart.create).not.toHaveBeenCalled();
  });

  it('getCart: ngưỡng freeship theo hạng của khách, cùng ngưỡng checkout dùng (R2-ENGAGE-16)', async () => {
    const tierConfig = {
      get: async <T>(k: string, fb?: T): Promise<T> =>
        (k === 'shipping.tier_freeship_overrides'
          ? { LOC_BIEC: 99000 }
          : k === 'shipping.free_threshold'
            ? 200000
            : k === 'shipping.first_order_free_enabled'
              ? false
              : fb) as T,
    } as unknown as SystemConfigService;
    const cartRow = (tierId: string | null) => ({
      id: 'c1',
      couponCode: null,
      items: [],
      user: { tierId },
    });
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue(cartRow('LOC_BIEC')),
      },
      membershipTier: { findUnique: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, tierConfig, flash, analytics, combo);
    expect((await svc.getCart('u1')).freeshipThreshold).toBe(99000);
    (prisma.cart.findUnique as jest.Mock).mockResolvedValue(cartRow(null));
    expect((await svc.getCart('u1')).freeshipThreshold).toBe(200000);
  });

  it('getCart: freeship đơn đầu bật → thanh tiến độ freeship theo ngưỡng đơn đầu cho khách thật chưa có đơn (D2-08)', async () => {
    const values: Record<string, unknown> = {
      'shipping.free_threshold': 200000,
      'shipping.first_order_free_enabled': true,
      'shipping.first_order_free_min_subtotal': 99000,
    };
    const cfg = {
      get: async <T>(k: string, fb?: T): Promise<T> => (k in values ? values[k] : fb) as T,
    } as unknown as SystemConfigService;
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: 'c1',
            couponCode: null,
            items: [],
            user: { tierId: null, phone: '0912345678', zaloId: 'z1' },
          }),
      },
      membershipTier: { findUnique: jest.fn().mockResolvedValue(null) },
      user: { findUnique: jest.fn().mockResolvedValue({ phone: '0912345678', zaloId: 'z1' }) },
      order: { findFirst: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, cfg, flash, analytics, combo);
    expect((await svc.getCart('u1')).freeshipThreshold).toBe(99000);
    (prisma.order.findFirst as jest.Mock).mockResolvedValue({ id: 'o0' });
    expect((await svc.getCart('u1')).freeshipThreshold).toBe(200000);
    values['shipping.first_order_free_enabled'] = false;
    (prisma.order.findFirst as jest.Mock).mockResolvedValue(null);
    expect((await svc.getCart('u1')).freeshipThreshold).toBe(200000);
  });

  it('addItem: chặn khi tổng số lượng vượt tồn kho', async () => {
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
      },
      variation: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: 'v1',
            isActive: true,
            stock: 3,
            product: { isActive: true, approvalStatus: 'APPROVED' },
          }),
      },
      cartItem: { findUnique: jest.fn().mockResolvedValue({ quantity: 2 }), upsert: jest.fn() },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, config, flash, analytics, combo);
    // đã có 2, thêm 2 = 4 > 3
    await expect(svc.addItem('u1', { variationId: 'v1', quantity: 2 })).rejects.toThrow(
      'Chỉ còn 3 sản phẩm.',
    );
    expect(prisma.cartItem!.upsert as jest.Mock).not.toHaveBeenCalled();
  });

  // Task 11: cartItem.upsert + ghi add_to_cart giờ nằm TRONG một $transaction riêng (không đụng
  // đến ensureCart/variation lookup/stock-check ở ngoài, và addItem() vẫn phải trả về
  // this.getCart(userId) y hệt trước — KHÔNG được trả thẳng kết quả upsert).
  it('addItem: thành công → cartItem.upsert chạy TRONG transaction + ghi add_to_cart ATOMIC (record(tx,...), không phải recordBestEffort)', async () => {
    const analyticsSpy = {
      record: jest.fn().mockResolvedValue(undefined),
      recordBestEffort: jest.fn(),
    } as unknown as AnalyticsEventsService;
    const txUpsert = jest.fn().mockResolvedValue({});
    // tx là object HOÀN TOÀN RIÊNG BIỆT với `prisma` top-level bên dưới — chứng minh addItem()
    // thật sự dùng transaction client (không lén gọi thẳng this.prisma.cartItem.upsert).
    const tx = {
      cart: { update: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }), fields: {} },
      cartItem: { upsert: txUpsert },
    };
    const transactionSpy = jest.fn().mockImplementation((fn: (tx: unknown) => unknown) => fn(tx));
    const prisma = {
      cart: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue({ id: 'c1', items: [], couponCode: null }),
      },
      variation: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: 'v1',
            isActive: true,
            stock: 10,
            product: { isActive: true, approvalStatus: 'APPROVED' },
          }),
      },
      cartItem: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      $transaction: transactionSpy,
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, config, flash, analyticsSpy, combo);

    const result = await svc.addItem('u1', {
      variationId: 'v1',
      quantity: 2,
      addSource: 'buy_now',
    });

    expect(tx).not.toBe(prisma); // tx độc lập, không phải cùng reference với mock prisma top-level
    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(txUpsert).toHaveBeenCalledWith({
      where: { cartId_variationId: { cartId: 'c1', variationId: 'v1' } },
      update: { quantity: { increment: 2 } },
      create: { cartId: 'c1', variationId: 'v1', quantity: 2 },
    });
    // upsert đi qua tx, KHÔNG gọi thẳng this.prisma.cartItem.upsert (ngoài transaction).
    expect(prisma.cartItem!.upsert as jest.Mock).not.toHaveBeenCalled();
    expect(analyticsSpy.record).toHaveBeenCalledTimes(1);
    expect(analyticsSpy.record).toHaveBeenCalledWith(tx, {
      eventName: 'add_to_cart',
      userId: 'u1',
      platform: 'miniapp',
      props: { variationId: 'v1', quantity: 2, addSource: 'buy_now' },
    });
    expect(analyticsSpy.recordBestEffort).not.toHaveBeenCalled();
    // Hợp đồng API không đổi: addItem() vẫn trả về full cart view của getCart(), KHÔNG PHẢI kết
    // quả thô của upsert.
    expect(result).toEqual({
      items: [],
      couponCode: null,
      couponSource: null,
      couponNotice: null,
      couponRemoved: null,
      subtotal: 0,
      comboDiscount: 0,
      comboGroups: [],
      discount: 0,
      tierDiscount: 0,
      freeship: false,
      freeshipThreshold: 199000,
      itemCount: 0,
      unavailableItems: [],
    });
  });

  it('getCart: giảm theo hạng tính trên phần hàng sau mã, làm tròn xuống; không hạng thì 0', async () => {
    const line = (id: string, price: number) => ({
      id: `ci-${id}`,
      variationId: id,
      quantity: 1,
      variation: {
        id,
        productId: `p-${id}`,
        name: 'M',
        retailPrice: price,
        salePrice: null,
        stock: 9,
        weight: null,
        isActive: true,
        product: {
          name: `SP ${id}`,
          slug: id,
          thumbnail: null,
          isActive: true,
          approvalStatus: 'APPROVED',
          fulfilment: 'TUBU',
          storefront: null,
        },
      },
    });
    const build = (tierId: string | null, discountPct: string | null) => {
      const prisma = {
        cart: {
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
          findUnique: jest
            .fn()
            .mockResolvedValue({
              id: 'c1',
              couponCode: 'SAVE',
              items: [line('a', 33_333)],
              user: { tierId },
            }),
        },
        membershipTier: {
          findUnique: jest.fn().mockResolvedValue(discountPct === null ? null : { discountPct }),
        },
      } as unknown as PrismaService;
      const couponsSvc = {
        validateAndCompute: jest.fn().mockResolvedValue({ discount: 3_333, freeship: false }),
      } as unknown as CouponsService;
      return {
        prisma,
        svc: new CartService(
          prisma,
          couponsSvc,
          config,
          {
            resolveEffective: jest.fn().mockResolvedValue(new Map()),
          } as unknown as FlashSaleService,
          analytics,
          combo,
        ),
      };
    };
    const withTier = build('T1', '0.07');
    const c = await withTier.svc.getCart('u1', null);
    // 33.333 − mã 3.333 = 30.000; 7% = 2.100.
    expect(c).toMatchObject({ subtotal: 33_333, discount: 3_333, tierDiscount: 2_100 });
    expect(withTier.prisma.membershipTier.findUnique).toHaveBeenCalledWith({
      where: { id: 'T1' },
      select: { discountPct: true },
    });
    const none = build(null, null);
    expect((await none.svc.getCart('u1', null)).tierDiscount).toBe(0);
    expect(none.prisma.membershipTier.findUnique).not.toHaveBeenCalled();
  });

  it('addItem: không truyền addSource → mặc định "pdp" trong props sự kiện add_to_cart', async () => {
    const analyticsSpy = {
      record: jest.fn().mockResolvedValue(undefined),
      recordBestEffort: jest.fn(),
    } as unknown as AnalyticsEventsService;
    const tx = {
      cart: { update: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }), fields: {} },
      cartItem: { upsert: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      cart: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue({ id: 'c1', items: [], couponCode: null }),
      },
      variation: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: 'v1',
            isActive: true,
            stock: 10,
            product: { isActive: true, approvalStatus: 'APPROVED' },
          }),
      },
      cartItem: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn().mockImplementation((fn: (tx: unknown) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, config, flash, analyticsSpy, combo);

    await svc.addItem('u1', { variationId: 'v1', quantity: 1 });

    expect(analyticsSpy.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ props: expect.objectContaining({ addSource: 'pdp' }) }),
    );
  });

  it('updateItem: chặn set quantity vượt tồn kho', async () => {
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
      },
      cartItem: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'it1', cartId: 'c1', variation: { stock: 5 } }),
        update: jest.fn(),
      },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, config, flash, analytics, combo);
    await expect(svc.updateItem('u1', 'it1', 10)).rejects.toThrow('Chỉ còn 5 sản phẩm.');
    expect(prisma.cartItem!.update as jest.Mock).not.toHaveBeenCalled();
  });

  it('updateItem: chặn thao tác mục giỏ của cart khác', async () => {
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
      },
      cartItem: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'it1', cartId: 'OTHER', variation: { stock: 5 } }),
      },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, config, flash, analytics, combo);
    await expect(svc.updateItem('u1', 'it1', 1)).rejects.toThrow('Không tìm thấy');
  });

  // FE QuantitySelector cho phép giảm tới 0 → onQty(0) → BE chuyển thành DELETE.
  // Trước đây path này không có test, dễ hỏng âm thầm nếu ai đó đổi if-quantity===0.
  it('updateItem: quantity=0 → xoá CartItem (path delete)', async () => {
    const del = jest.fn().mockResolvedValue({});
    const upd = jest.fn();
    const prisma = {
      $transaction: jest.fn(),
      cart: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        fields: {},
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue({ id: 'c1', items: [], couponCode: null }),
      },
      cartItem: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'it1', cartId: 'c1', variation: { stock: 5 } }),
        delete: del,
        update: upd,
      },
    } as unknown as PrismaService;
    (prisma.$transaction as unknown as jest.Mock).mockImplementation((fn: (t: unknown) => unknown) => fn(prisma));
    const svc = new CartService(prisma, coupons, config, flash, analytics, combo);
    await svc.updateItem('u1', 'it1', 0);
    expect(del).toHaveBeenCalledWith({ where: { id: 'it1' } });
    expect(upd).not.toHaveBeenCalled();
  });

  describe('đổi giỏ đẩy carts.updatedAt (thẻ giỏ đang chờ, nhắc giỏ bỏ quên đếm từ lần đổi cuối)', () => {
    const configWaitingOn = {
      get: async <T>(k: string, fb?: T): Promise<T> =>
        (k === 'cart.waiting_card_enabled'
          ? true
          : k === 'shipping.first_order_free_enabled'
            ? false
            : fb) as T,
    } as unknown as SystemConfigService;
    const touchedAt = (update: jest.Mock) =>
      update.mock.calls[0]![0] as { where: { id: string }; data: { updatedAt: Date } };

    it('cờ cart.waiting_card_enabled tắt (mặc định): vẫn làm mới giờ giỏ, giỏ đã nhắc thì giữ là đã nhắc (không sinh thêm tin)', async () => {
      const updateMany = jest.fn().mockResolvedValue({ count: 1 });
      const svc = new CartService({} as PrismaService, coupons, config, flash, analytics, combo);
      await (svc as unknown as { touchCart: (db: unknown, id: string) => Promise<void> }).touchCart({ cart: { updateMany, fields: {} } }, 'c1');
      expect(updateMany).toHaveBeenCalledTimes(1);
      const { data } = updateMany.mock.calls[0]![0] as { data: { updatedAt: Date; abandonRemindedAt: Date } };
      expect(data.abandonRemindedAt).toBe(data.updatedAt);
    });

    it('addItem: chạm giỏ TRONG transaction và TRƯỚC khi ghi dòng (cùng thứ tự khoá với đặt đơn: giỏ rồi dòng, không vòng chờ nhau)', async () => {
      const order: string[] = [];
      const cartUpdate = jest.fn().mockImplementation(async () => void order.push('touch'));
      const txUpsert = jest.fn().mockImplementation(async () => void order.push('upsert'));
      const tx = { cart: { updateMany: cartUpdate }, cartItem: { upsert: txUpsert } };
      const prisma = {
        cart: {
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
          findUnique: jest.fn().mockResolvedValue({ id: 'c1', items: [], couponCode: null }),
        },
        variation: {
          findUnique: jest
            .fn()
            .mockResolvedValue({
              id: 'v1',
              isActive: true,
              stock: 10,
              product: { isActive: true, approvalStatus: 'APPROVED' },
            }),
        },
        cartItem: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
        $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx)),
      } as unknown as PrismaService;
      const before = Date.now();
      await new CartService(
        prisma,
        coupons,
        configWaitingOn,
        flash,
        { record: jest.fn(), recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService,
        combo,
      ).addItem('u1', { variationId: 'v1', quantity: 1 });
      expect(order).toEqual(['touch', 'upsert']);
      const call = touchedAt(cartUpdate);
      expect(call.where).toEqual({ id: 'c1' });
      expect(call.data.updatedAt.getTime()).toBeGreaterThanOrEqual(before);
    });

    function cartWith(itemQty: number, over: { touch?: jest.Mock } = {}) {
      const order: string[] = [];
      const cartUpdate =
        over.touch ??
        jest.fn().mockImplementation(async () => {
          order.push('touch');
          return { count: 1 };
        });
      const write = (label: string) =>
        jest.fn().mockImplementation(async () => void order.push(label));
      const prisma = {
        $transaction: jest.fn(),
        cart: {
          updateMany: cartUpdate,
          fields: {},
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
          findUnique: jest.fn().mockResolvedValue({ id: 'c1', items: [], couponCode: null }),
        },
        cartItem: {
          findUnique: jest
            .fn()
            .mockResolvedValue({
              id: 'it1',
              cartId: 'c1',
              quantity: itemQty,
              variation: { stock: 5 },
            }),
          delete: write('delete'),
          update: write('update'),
          deleteMany: write('deleteMany'),
        },
      } as unknown as PrismaService;
      (prisma.$transaction as unknown as jest.Mock).mockImplementation((fn: (t: unknown) => unknown) => fn(prisma));
      return {
        svc: new CartService(prisma, coupons, configWaitingOn, flash, analytics, combo),
        order,
        cartUpdate,
      };
    }

    it('updateItem TĂNG số lượng: chạm giỏ rồi ghi dòng (thứ tự khoá giỏ rồi dòng)', async () => {
      const { svc, order, cartUpdate } = cartWith(1);
      await svc.updateItem('u1', 'it1', 3);
      expect(order).toEqual(['touch', 'update']);
      expect(touchedAt(cartUpdate).where).toEqual({ id: 'c1' });
    });

    it.each([
      [
        'updateItem GIẢM số lượng',
        async (svc: CartService) => svc.updateItem('u1', 'it1', 1),
        ['touch', 'update'],
      ],
      [
        'updateItem về số lượng cũ',
        async (svc: CartService) => svc.updateItem('u1', 'it1', 2),
        ['update'],
      ],
      [
        'updateItem về 0 (xoá dòng)',
        async (svc: CartService) => svc.updateItem('u1', 'it1', 0),
        ['touch', 'delete'],
      ],
      ['removeItem', async (svc: CartService) => svc.removeItem('u1', 'it1'), ['touch', 'deleteMany']],
    ])(
      '%s: chỉ làm mới giờ giỏ khi giỏ thật sự đổi',
      async (_name, run, expected) => {
        const { svc, order } = cartWith(2);
        await run(svc);
        expect(order).toEqual(expected);
      },
    );

    it('updateItem vượt tồn → 400, không ghi dòng, không chạm giỏ', async () => {
      const { svc, order } = cartWith(1);
      await expect(svc.updateItem('u1', 'it1', 50)).rejects.toThrow();
      expect(order).toEqual([]);
    });

    it('giỏ vừa bị gộp tài khoản xoá (không dòng nào khớp): không trả 500; lỗi DB vẫn ném', async () => {
      const gone = cartWith(1, { touch: jest.fn().mockResolvedValue({ count: 0 }) });
      await expect(gone.svc.updateItem('u1', 'it1', 3)).resolves.toBeDefined();
      const broken = cartWith(1, { touch: jest.fn().mockRejectedValue(new Error('db down')) });
      await expect(broken.svc.updateItem('u1', 'it1', 3)).rejects.toThrow('db down');
    });

    it('dọn giỏ sau đặt đơn (removeItems) KHÔNG chạm giỏ: giỏ đã được dọn, không có gì để nhắc', async () => {
      const cartUpdate = jest.fn();
      const tx = {
        cart: { findUnique: jest.fn().mockResolvedValue({ id: 'c1' }), update: cartUpdate },
        cartItem: { deleteMany: jest.fn() },
      };
      await new CartService(
        {} as PrismaService,
        coupons,
        configWaitingOn,
        flash,
        analytics,
        combo,
      ).removeItems('u1', ['i1'], tx as never);
      expect(cartUpdate).not.toHaveBeenCalled();
    });
  });

  it('line flash dùng flashPrice + coupon base loại flash item', async () => {
    const validateAndCompute = jest.fn().mockResolvedValue({ discount: 0, freeship: false });
    const prisma = {
      cart: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1',
          couponCode: 'SALE',
          items: [
            {
              id: 'ci1',
              variationId: 'v1',
              quantity: 1,
              variation: {
                isActive: true,
                productId: 'p1',
                salePrice: null,
                retailPrice: 100000,
                stock: 5,
                name: 'A',
                product: {
                  name: 'A',
                  slug: 'a',
                  thumbnail: null,
                  isActive: true,
                  approvalStatus: 'APPROVED',
                },
              },
            },
            {
              id: 'ci2',
              variationId: 'v2',
              quantity: 2,
              variation: {
                isActive: true,
                productId: 'p2',
                salePrice: null,
                retailPrice: 50000,
                stock: 5,
                name: 'B',
                product: {
                  name: 'B',
                  slug: 'b',
                  thumbnail: null,
                  isActive: true,
                  approvalStatus: 'APPROVED',
                },
              },
            },
          ],
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    } as any;
    const flashSvc = {
      resolveEffective: jest
        .fn()
        .mockResolvedValue(
          new Map([
            [
              'v1',
              { flashPrice: 80000, itemId: 'fi1', endAt: new Date(), soldCount: 3, quota: 10 },
            ],
          ]),
        ),
    } as any;
    const couponsSvc = { validateAndCompute } as any;
    const cart = await new CartService(
      prisma,
      couponsSvc,
      config,
      flashSvc,
      analytics,
      combo,
    ).getCart('u1');
    const l1 = cart.items.find((l: any) => l.variationId === 'v1')!;
    const l2 = cart.items.find((l: any) => l.variationId === 'v2')!;
    expect(l1.unitPrice).toBe(80000);
    expect(l1.isFlash).toBe(true);
    expect(l1.flashSaleItemId).toBe('fi1');
    expect(l2.isFlash).toBe(false);
    // coupon base = tổng line KHÔNG flash = v2 (2×50000)=100000, KHÔNG gồm v1
    expect(validateAndCompute).toHaveBeenCalledWith(
      'SALE',
      'u1',
      100000,
      [{ productId: 'p2', total: 100000 }],
      undefined,
    );
  });

  it('R-82: xét mã dùng luôn SĐT, Zalo và số đơn của khách mà giỏ đã đọc (không đọc lại)', async () => {
    const validateAndCompute = jest.fn().mockResolvedValue({ discount: 1000, freeship: false });
    const prisma = {
      cart: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1',
          couponCode: 'SALE',
          user: { tierId: null, phone: '0912345678', zaloId: 'z1', _count: { orders: 2 } },
          items: [
            {
              id: 'ci1',
              variationId: 'v1',
              quantity: 1,
              variation: {
                isActive: true,
                productId: 'p1',
                salePrice: null,
                retailPrice: 100000,
                stock: 5,
                name: 'A',
                product: {
                  name: 'A',
                  slug: 'a',
                  thumbnail: null,
                  isActive: true,
                  approvalStatus: 'APPROVED',
                },
              },
            },
          ],
        }),
      },
    } as any;
    const flashSvc = { resolveEffective: jest.fn().mockResolvedValue(new Map()) } as any;
    await new CartService(
      prisma,
      { validateAndCompute } as any,
      config,
      flashSvc,
      analytics,
      combo,
    ).getCart('u1');
    expect(validateAndCompute).toHaveBeenCalledWith(
      'SALE',
      'u1',
      100000,
      [{ productId: 'p1', total: 100000 }],
      {
        phone: '0912345678',
        zaloId: 'z1',
        hasPriorOrder: true,
      },
    );
  });

  it('flash line: flashPrice > standing → dòng THƯỜNG theo standing (không cao hơn giá bán, không còn là dòng Giờ vàng nên coupon/hạng áp, không tiêu suất)', async () => {
    const prisma = {
      cart: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1',
          couponCode: null,
          items: [
            {
              id: 'ci1',
              variationId: 'v1',
              quantity: 1,
              variation: {
                isActive: true,
                productId: 'p1',
                salePrice: null,
                retailPrice: 60000,
                stock: 5,
                name: 'A',
                product: {
                  name: 'A',
                  slug: 'a',
                  thumbnail: null,
                  isActive: true,
                  approvalStatus: 'APPROVED',
                },
              },
            },
          ],
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    } as any;
    const flashSvc = {
      resolveEffective: jest
        .fn()
        .mockResolvedValue(
          new Map([
            ['v1', { flashPrice: 80000, itemId: 'fi1', endAt: new Date(), soldCount: 0, quota: 0 }],
          ]),
        ),
    } as any;
    const cart = await new CartService(prisma, coupons, config, flashSvc, analytics, combo).getCart(
      'u1',
    );
    const l1 = cart.items[0]!;
    expect(l1.unitPrice).toBe(60000); // không charge cao hơn standing
    expect(l1.total).toBe(60000);
    expect(l1.isFlash).toBe(false); // giá Giờ vàng không rẻ hơn giá đang bán: không phải ưu đãi (khớp isStillDiscounted)
    expect(l1.flashSaleItemId ?? null).toBeNull(); // không có suất để trừ ở bước đặt đơn
  });

  describe('ENGAGE-4: số lượng vượt suất giờ vàng còn lại của khách → cả dòng tính giá thường, kèm lý do', () => {
    const cartWith = (quantity: number, flash: Record<string, unknown>) => {
      const prisma = {
        cart: {
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
          findUnique: jest.fn().mockResolvedValue({
            id: 'c1',
            couponCode: null,
            items: [
              {
                id: 'ci1',
                variationId: 'v1',
                quantity,
                variation: {
                  isActive: true,
                  productId: 'p1',
                  salePrice: null,
                  retailPrice: 260000,
                  stock: 50,
                  name: 'A',
                  product: {
                    name: 'Mật ong',
                    slug: 'a',
                    thumbnail: null,
                    isActive: true,
                    approvalStatus: 'APPROVED',
                  },
                },
              },
            ],
          }),
        },
      } as any;
      const flashSvc = {
        resolveEffective: jest
          .fn()
          .mockResolvedValue(
            new Map([
              [
                'v1',
                {
                  flashPrice: 200000,
                  itemId: 'fi1',
                  endAt: new Date(),
                  soldCount: 1,
                  quota: 2,
                  ...flash,
                },
              ],
            ]),
          ),
      } as any;
      return new CartService(prisma, coupons, config, flashSvc, analytics, combo).getCart('u1');
    };

    it('trong suất (qty 1, còn 1) → giá giờ vàng, không có lý do', async () => {
      const l = (await cartWith(1, { allowance: 1, perUserLeft: 1, quotaLeft: 1 })).items[0]!;
      expect(l).toMatchObject({
        unitPrice: 200000,
        isFlash: true,
        flashSaleItemId: 'fi1',
        flashLimitNotice: null,
      });
    });

    it('khách đã mua hết giới hạn/khách → giá thường, không tiêu suất khi đặt', async () => {
      const c = await cartWith(1, { allowance: 0, perUserLeft: 0, quotaLeft: 1 });
      expect(c.items[0]).toMatchObject({
        unitPrice: 260000,
        total: 260000,
        isFlash: false,
        flashSaleItemId: null,
        flashLimitNotice:
          'Bạn đã dùng hết suất Giờ vàng của sản phẩm này, sản phẩm đang tính giá thường.',
      });
      expect(c.subtotal).toBe(260000);
    });

    it('qty 3 > suất còn 1 (hết suất chung) → giá thường, báo còn bao nhiêu suất', async () => {
      const l = (await cartWith(3, { allowance: 1, perUserLeft: 5, quotaLeft: 1 })).items[0]!;
      expect(l).toMatchObject({ unitPrice: 260000, isFlash: false, flashSaleItemId: null });
      expect(l.flashLimitNotice).toBe(
        'Còn 1 suất Giờ vàng. Giảm số lượng còn 1 để được giá Giờ vàng, hoặc mua 3 sản phẩm với giá thường.',
      );
    });

    it('qty 2 > giới hạn/khách còn 1 → giá thường, báo giới hạn mỗi khách', async () => {
      const l = (await cartWith(2, { allowance: 1, perUserLeft: 1, quotaLeft: 5 })).items[0]!;
      expect(l.isFlash).toBe(false);
      expect(l.flashLimitNotice).toBe(
        'Giá Giờ vàng chỉ áp dụng tối đa 1 sản phẩm cho bạn. Giảm số lượng còn 1 để được giá Giờ vàng, hoặc mua 2 sản phẩm với giá thường.',
      );
    });
  });

  describe('Smart Stock: câu lỗi và payload giỏ không lộ tồn thật', () => {
    const svcWithStock = (stock: number, inCartQty: number) => {
      const prisma = {
        cart: {
          update: jest.fn().mockResolvedValue({}),
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        },
        variation: {
          findUnique: jest
            .fn()
            .mockResolvedValue({
              id: 'v1',
              isActive: true,
              stock,
              product: { isActive: true, approvalStatus: 'APPROVED' },
            }),
        },
        cartItem: {
          findUnique: jest
            .fn()
            .mockResolvedValue({
              id: 'it1',
              cartId: 'c1',
              quantity: inCartQty,
              variation: { stock },
            }),
          upsert: jest.fn(),
          update: jest.fn(),
        },
      } as unknown as PrismaService;
      return new CartService(prisma, coupons, config, flash, analytics, combo);
    };
    const messageOf = (p: Promise<unknown>) =>
      p.then(
        () => 'KHÔNG LỖI',
        (e: { message: string }) => e.message,
      );

    it.each([[21], [40], [500], [998]])(
      'tồn %i (> 20): addItem vượt tồn báo chung chung, không ghi con số tồn',
      async (stock) => {
        const msg = await messageOf(
          svcWithStock(stock, 2).addItem('u1', { variationId: 'v1', quantity: 999 }),
        );
        expect(msg).toBe('Số lượng này vượt số hàng đang có.');
        expect(msg).not.toContain(String(stock));
      },
    );

    it.each([[21], [40], [500], [99_999], [100_000], [99_999_988]])(
      'tồn %i (> 20): updateItem vượt tồn báo chung chung, không ghi con số tồn',
      async (stock) => {
        const msg = await messageOf(svcWithStock(stock, 1).updateItem('u1', 'it1', stock + 1));
        expect(msg).toBe('Số lượng này vượt số hàng đang có.');
        expect(msg).not.toMatch(/\d/);
      },
    );

    it.each([[100_000], [99_999_988]])(
      'tồn ảo %i: addItem vượt tổng 999 báo trần mỗi món, không ghi con số tồn',
      async (stock) => {
        const msg = await messageOf(
          svcWithStock(stock, 900).addItem('u1', { variationId: 'v1', quantity: 100 }),
        );
        expect(msg).toBe('Mỗi món chỉ có tối đa 999 sản phẩm trong giỏ.');
        expect(msg).not.toContain(String(stock));
      },
    );

    it('tồn ảo: cộng dồn đúng tới 999 vẫn được, 1.000 thì chặn (giỏ không vượt trần payload)', async () => {
      const cap = 'Mỗi món chỉ có tối đa 999 sản phẩm trong giỏ.';
      // 998 + 1 = 999 qua cổng kiểm tồn và trần, chỉ rơi ở bước ghi (mock không có $transaction): lỗi đó không phải câu chặn.
      expect(
        await messageOf(
          svcWithStock(99_999_988, 998).addItem('u1', { variationId: 'v1', quantity: 1 }),
        ),
      ).not.toBe(cap);
      expect(
        await messageOf(
          svcWithStock(99_999_988, 999).addItem('u1', { variationId: 'v1', quantity: 1 }),
        ),
      ).toBe(cap);
    });

    it('tồn thấp đúng ngưỡng 20 vẫn ghi số, tồn 21 thì không (ranh giới)', async () => {
      expect(await messageOf(svcWithStock(20, 0).updateItem('u1', 'it1', 21))).toBe(
        'Chỉ còn 20 sản phẩm.',
      );
      expect(await messageOf(svcWithStock(21, 0).updateItem('u1', 'it1', 22))).toBe(
        'Số lượng này vượt số hàng đang có.',
      );
    });

    it('hết hàng (tồn 0) báo đã hết hàng, không có "Còn 0 sản phẩm"', async () => {
      expect(
        await messageOf(svcWithStock(0, 0).addItem('u1', { variationId: 'v1', quantity: 1 })),
      ).toBe('Sản phẩm đã hết hàng.');
    });

    it('payload giỏ không mang tồn thật trên 20: tồn thấp đúng số, dòng vượt tồn là số lượng − 1, còn lại max(99, số lượng) (W31)', async () => {
      const row = (id: string, stock: number, quantity = 1) => ({
        id: `ci-${id}`,
        variationId: id,
        quantity,
        variation: {
          isActive: true,
          productId: `p-${id}`,
          salePrice: null,
          retailPrice: 50000,
          stock,
          name: id,
          product: {
            name: `SP ${id}`,
            slug: id,
            thumbnail: null,
            isActive: true,
            approvalStatus: 'APPROVED',
          },
        },
      });
      const prisma = {
        cart: {
          update: jest.fn().mockResolvedValue({}),
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
          findUnique: jest
            .fn()
            .mockResolvedValue({
              id: 'c1',
              couponCode: null,
              items: [
                row('virtual', 99_999_988),
                row('plenty', 100_000),
                row('normal', 40),
                row('low', 7, 3),
                row('over', 25, 30),
                row('big', 5000, 150),
                row('out', 0, 2),
              ],
            }),
        },
      } as unknown as PrismaService;
      const flashSvc = {
        resolveEffective: jest.fn().mockResolvedValue(new Map()),
      } as unknown as FlashSaleService;
      const cart = await new CartService(
        prisma,
        coupons,
        config,
        flashSvc,
        analytics,
        combo,
      ).getCart('u1');
      expect(cart.items.map((i) => [i.variationId, i.stock])).toEqual([
        ['virtual', 99],
        ['plenty', 99],
        ['normal', 99],
        ['low', 7],
        ['over', 29],
        ['big', 150],
        ['out', 0],
      ]);
      const json = JSON.stringify(cart);
      expect(json).not.toContain('99999988');
      for (const real of [100_000, 40, 25, 5000]) expect(json).not.toContain(`"stock":${real}`);
    });
  });

  describe('listUnitPrice: giá niêm yết để FE gạch giá và tính "Tiết kiệm"', () => {
    const line = (id: string, retailPrice: number, salePrice: number | null) => ({
      id: `ci-${id}`,
      variationId: id,
      quantity: 2,
      variation: {
        isActive: true,
        productId: `p-${id}`,
        salePrice,
        retailPrice,
        stock: 50,
        name: id,
        product: {
          name: `SP ${id}`,
          slug: id,
          thumbnail: null,
          isActive: true,
          approvalStatus: 'APPROVED',
        },
      },
    });
    const cartOf = (items: unknown[], flashMap = new Map()) => {
      const prisma = {
        cart: {
          update: jest.fn().mockResolvedValue({}),
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
          findUnique: jest.fn().mockResolvedValue({ id: 'c1', couponCode: null, items }),
        },
      } as unknown as PrismaService;
      const flashSvc = {
        resolveEffective: jest.fn().mockResolvedValue(flashMap),
      } as unknown as FlashSaleService;
      return new CartService(prisma, coupons, config, flashSvc, analytics, combo).getCart('u1');
    };

    it('không sale, không Giờ vàng → listUnitPrice bằng unitPrice (FE không vẽ giá gạch)', async () => {
      const l = (await cartOf([line('a', 50000, null)])).items[0]!;
      expect(l).toMatchObject({ unitPrice: 50000, listUnitPrice: 50000 });
    });

    it('có salePrice → unitPrice là giá sale, listUnitPrice là retailPrice', async () => {
      const l = (await cartOf([line('b', 50000, 42000)])).items[0]!;
      expect(l).toMatchObject({ unitPrice: 42000, listUnitPrice: 50000 });
    });

    const flashOf = (id: string, flashPrice: number, allowance = 5) =>
      new Map([
        [
          id,
          {
            flashPrice,
            itemId: 'fi1',
            endAt: new Date(),
            soldCount: 1,
            quota: 10,
            allowance,
            perUserLeft: allowance,
            quotaLeft: 9,
          },
        ],
      ]) as never;

    it('đang Giờ vàng thắng giá sale → listUnitPrice là giá đang bán trước Giờ vàng (khớp thẻ và trang Giờ vàng), không phải giá niêm yết', async () => {
      const l = (await cartOf([line('c', 59000, 50000)], flashOf('c', 33000))).items[0]!;
      expect(l).toMatchObject({ unitPrice: 33000, isFlash: true, listUnitPrice: 50000 });
    });

    it('đang Giờ vàng, không có giá sale → gạch giá niêm yết (cũng là giá đang bán)', async () => {
      const l = (await cartOf([line('c2', 59000, null)], flashOf('c2', 33000))).items[0]!;
      expect(l).toMatchObject({ unitPrice: 33000, isFlash: true, listUnitPrice: 59000 });
    });

    it('Giờ vàng không rẻ hơn giá đang bán → không gạch ngược: listUnitPrice là giá niêm yết, giá khách trả vẫn là giá đang bán', async () => {
      const l = (await cartOf([line('d', 59000, 50000)], flashOf('d', 55000))).items[0]!;
      expect(l).toMatchObject({ unitPrice: 50000, listUnitPrice: 59000 });
    });

    it('vượt suất Giờ vàng (giỏ tính giá thường cả dòng) → gạch giá niêm yết như dòng không Giờ vàng', async () => {
      // SL 2 > allowance 1: dòng mua giá thường (50.000), nên gạch 59.000 chứ không gạch 50.000 vì Giờ vàng không áp.
      const l = (await cartOf([line('e', 59000, 50000)], flashOf('e', 33000, 1))).items[0]!;
      expect(l).toMatchObject({ unitPrice: 50000, isFlash: false, listUnitPrice: 59000 });
    });

    it('chỉ đổi số hiển thị: tiền khách trả của dòng Giờ vàng có giá sale giữ nguyên (đơn giá, thành tiền, tạm tính, giảm)', async () => {
      // Số vàng lấy từ hành vi trước khi đổi nguồn giá gạch: 2 × 33.000 = 66.000, không giảm gì.
      const cart = await cartOf([line('c', 59000, 50000)], flashOf('c', 33000));
      expect(cart.items[0]).toMatchObject({ unitPrice: 33000, total: 66000, quantity: 2 });
      expect(cart).toMatchObject({ subtotal: 66000, discount: 0, comboDiscount: 0, itemCount: 2 });
    });
  });

  it('applyCoupon: validate trên base KHÔNG flash (không phải subtotal đầy đủ)', async () => {
    const validateAndCompute = jest.fn().mockResolvedValue({ discount: 0, freeship: false });
    const prisma = {
      cart: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1',
          couponCode: null,
          items: [
            {
              id: 'ci1',
              variationId: 'v1',
              quantity: 1,
              variation: {
                isActive: true,
                productId: 'p1',
                salePrice: null,
                retailPrice: 100000,
                stock: 5,
                name: 'A',
                product: {
                  name: 'A',
                  slug: 'a',
                  thumbnail: null,
                  isActive: true,
                  approvalStatus: 'APPROVED',
                },
              },
            },
            {
              id: 'ci2',
              variationId: 'v2',
              quantity: 2,
              variation: {
                isActive: true,
                productId: 'p2',
                salePrice: null,
                retailPrice: 50000,
                stock: 5,
                name: 'B',
                product: {
                  name: 'B',
                  slug: 'b',
                  thumbnail: null,
                  isActive: true,
                  approvalStatus: 'APPROVED',
                },
              },
            },
          ],
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    } as any;
    const flashSvc = {
      resolveEffective: jest
        .fn()
        .mockResolvedValue(
          new Map([
            [
              'v1',
              { flashPrice: 80000, itemId: 'fi1', endAt: new Date(), soldCount: 1, quota: 10 },
            ],
          ]),
        ),
    } as any;
    const couponsSvc = { validateAndCompute } as any;
    await new CartService(prisma, couponsSvc, config, flashSvc, analytics, combo).applyCoupon(
      'u1',
      ' save ',
    );
    // subtotal đầy đủ = v1(80000)+v2(100000)=180000; base KHÔNG flash = v2 = 100000
    expect(validateAndCompute).toHaveBeenCalledWith('SAVE', 'u1', 100000, [
      { productId: 'p2', total: 100000 },
    ]);
    expect(validateAndCompute).not.toHaveBeenCalledWith('SAVE', 'u1', 180000, expect.anything());
    // Lưu mã đã chuẩn hoá (ADMINOPS-7) — giỏ/đơn luôn mang đúng Coupon.code.
    expect(prisma.cart.upsert).toHaveBeenCalledWith({
      where: { userId: 'u1' },
      update: { couponCode: 'SAVE', couponSource: null },
      create: { userId: 'u1', couponCode: 'SAVE', couponSource: null },
    });
  });

  describe('D2-03: gõ mã thẻ hộp hàng (mã CLAIM) ở giỏ', () => {
    const cartPrisma = () =>
      ({
        cart: {
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
          findUnique: jest.fn().mockResolvedValue({
            id: 'c1',
            couponCode: null,
            items: [
              {
                id: 'ci1',
                variationId: 'v1',
                quantity: 1,
                variation: {
                  isActive: true,
                  productId: 'p1',
                  salePrice: null,
                  retailPrice: 150000,
                  stock: 5,
                  name: 'A',
                  product: {
                    name: 'A',
                    slug: 'a',
                    thumbnail: null,
                    isActive: true,
                    approvalStatus: 'APPROVED',
                  },
                },
              },
            ],
          }),
          update: jest.fn().mockResolvedValue({}),
        },
      }) as any;

    it('nhận mã vào ví TRƯỚC khi xét mã (mã ẩn chưa nhận thì xét sẽ báo "không áp dụng cho tài khoản này")', async () => {
      const order: string[] = [];
      const claimHiddenForCart = jest.fn().mockImplementation(async () => void order.push('claim'));
      const validateAndCompute = jest.fn().mockImplementation(async () => {
        order.push('validate');
        return { discount: 30000, freeship: false };
      });
      const prisma = cartPrisma();
      await new CartService(
        prisma,
        { validateAndCompute } as any,
        config,
        flash,
        analytics,
        combo,
        undefined,
        { claimHiddenForCart } as any,
      ).applyCoupon('u1', ' shopee-ab12 ');
      expect(claimHiddenForCart).toHaveBeenCalledWith('u1', 'SHOPEE-AB12');
      expect(order.slice(0, 2)).toEqual(['claim', 'validate']);
      expect(prisma.cart.upsert).toHaveBeenCalledWith({
        where: { userId: 'u1' },
        update: { couponCode: 'SHOPEE-AB12', couponSource: null },
        create: { userId: 'u1', couponCode: 'SHOPEE-AB12', couponSource: null },
      });
    });

    it('nhận mã bị từ chối (thẻ đã có người nhận, khách cũ...) → báo đúng lý do, không lưu mã vào giỏ', async () => {
      const claimHiddenForCart = jest
        .fn()
        .mockRejectedValue(new BadRequestException('Mã ưu đãi này đã được tài khoản khác nhận.'));
      const prisma = cartPrisma();
      await expect(
        new CartService(
          prisma,
          { validateAndCompute: jest.fn() } as any,
          config,
          flash,
          analytics,
          combo,
          undefined,
          { claimHiddenForCart } as any,
        ).applyCoupon('u1', 'X'),
      ).rejects.toThrow('Mã ưu đãi này đã được tài khoản khác nhận.');
      expect(prisma.cart.update).not.toHaveBeenCalled();
    });
  });

  describe('R2-BUYERMINI-3: nói rõ hàng giờ vàng bị loại khỏi điều kiện/giảm giá của mã', () => {
    const flashCart = (couponCode: string | null) =>
      ({
        cart: {
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
          findUnique: jest.fn().mockResolvedValue({
            id: 'c1',
            couponCode,
            items: [
              {
                id: 'ci1',
                variationId: 'v1',
                quantity: 2,
                variation: {
                  isActive: true,
                  productId: 'p1',
                  salePrice: null,
                  retailPrice: 90000,
                  stock: 5,
                  name: 'A',
                  product: {
                    name: 'A',
                    slug: 'a',
                    thumbnail: null,
                    isActive: true,
                    approvalStatus: 'APPROVED',
                  },
                },
              },
              {
                id: 'ci2',
                variationId: 'v2',
                quantity: 1,
                variation: {
                  isActive: true,
                  productId: 'p2',
                  salePrice: null,
                  retailPrice: 165000,
                  stock: 5,
                  name: 'B',
                  product: {
                    name: 'B',
                    slug: 'b',
                    thumbnail: null,
                    isActive: true,
                    approvalStatus: 'APPROVED',
                  },
                },
              },
            ],
          }),
          update: jest.fn().mockResolvedValue({}),
        },
      }) as any;
    const flashSvc = {
      resolveEffective: jest
        .fn()
        .mockResolvedValue(
          new Map([
            [
              'v1',
              { flashPrice: 69000, itemId: 'fi1', endAt: new Date(), soldCount: 1, quota: 10 },
            ],
          ]),
        ),
    } as any;

    it('applyCoupon bị từ chối vì đơn tối thiểu mà tính cả hàng giờ vàng thì đủ: lỗi nói hàng giờ vàng không được tính và phần được tính là bao nhiêu', async () => {
      const validateAndCompute = jest
        .fn()
        .mockRejectedValueOnce(new CouponMinOrderError(250000, 165000))
        .mockResolvedValueOnce({ discount: 25000, freeship: false });
      const prisma = flashCart(null);
      await expect(
        new CartService(
          prisma,
          { validateAndCompute } as any,
          config,
          flashSvc,
          analytics,
          combo,
        ).applyCoupon('u1', 'XANH10'),
      ).rejects.toThrow(
        'Đơn tối thiểu 250.000đ để dùng mã này. Hàng Giờ vàng không được tính vào điều kiện của mã, phần được tính là 165.000đ.',
      );
      expect(validateAndCompute).toHaveBeenLastCalledWith('XANH10', 'u1', 303000, [
        { productId: 'p1', total: 138000 },
        { productId: 'p2', total: 165000 },
      ]);
      expect(prisma.cart.update).not.toHaveBeenCalled();
    });

    it('applyCoupon: mã không tồn tại / hết hạn / hết lượt khi giỏ có hàng giờ vàng → giữ nguyên lỗi, không nhắc giờ vàng', async () => {
      for (const reason of [
        'Mã giảm giá không tồn tại. Bạn kiểm tra lại mã rồi thử lại nhé.',
        'Mã giảm giá đã hết hạn vào ngày 31/12/2026.',
        'Bạn đã dùng hết lượt cho mã này.',
      ]) {
        const couponsSvc = {
          validateAndCompute: jest.fn().mockRejectedValue(new BadRequestException(reason)),
        } as any;
        const err = await new CartService(
          flashCart(null),
          couponsSvc,
          config,
          flashSvc,
          analytics,
          combo,
        )
          .applyCoupon('u1', 'XANH10')
          .catch((e: Error) => e);
        expect(err).toBeInstanceOf(BadRequestException);
        expect((err as Error).message).toBe(reason);
      }
    });

    it('applyCoupon: chưa đủ đơn tối thiểu cả khi tính hàng giờ vàng → giữ nguyên lỗi, không nhắc giờ vàng', async () => {
      const validateAndCompute = jest
        .fn()
        .mockRejectedValue(new CouponMinOrderError(400000, 165000));
      const err = await new CartService(
        flashCart(null),
        { validateAndCompute } as any,
        config,
        flashSvc,
        analytics,
        combo,
      )
        .applyCoupon('u1', 'XANH10')
        .catch((e: Error) => e);
      expect((err as Error).message).toBe('Đơn tối thiểu 400.000đ để dùng mã này.');
    });

    describe('mã mua chung gắn sản phẩm (GBUY) khi giỏ có hàng giờ vàng', () => {
      const line = (id: string, productId: string, quantity: number, price: number) => ({
        id: `ci-${id}`,
        variationId: id,
        quantity,
        variation: {
          isActive: true,
          productId,
          salePrice: null,
          retailPrice: price,
          stock: 9,
          name: id,
          product: {
            name: id,
            slug: id,
            thumbnail: null,
            isActive: true,
            approvalStatus: 'APPROVED',
          },
        },
      });
      const cartOf = (items: unknown[]) =>
        ({
          cart: {
            upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
            findUnique: jest.fn().mockResolvedValue({ id: 'c1', couponCode: null, items }),
            update: jest.fn().mockResolvedValue({}),
          },
        }) as any;
      const realCoupons = () =>
        new CouponsService({
          coupon: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'cg',
              code: 'GBUY1',
              type: 'AMOUNT',
              value: 30000,
              minOrder: 200000,
              maxDiscount: null,
              isActive: true,
              scope: 'PUBLIC',
              scopeMeta: null,
              applyTo: { productIds: ['pG'] },
              startAt: new Date(Date.now() - 864e5),
              endAt: new Date(Date.now() + 864e5),
              perUserLimit: 1,
              usageLimit: null,
              _count: { redemptions: 0 },
            }),
          },
          couponRedemption: { count: jest.fn().mockResolvedValue(0) },
          user: {
            findUnique: jest
              .fn()
              .mockResolvedValue({ id: 'u1', tierId: null, phone: '0912345678', zaloId: 'z1' }),
          },
        } as unknown as PrismaService);

      it('sản phẩm của mã không có giá giờ vàng, hàng khác đang giờ vàng → lỗi đơn tối thiểu nguyên văn, không nêu số tiền mâu thuẫn', async () => {
        const prisma = cartOf([
          line('vF', 'pF', 2, 90000),
          line('vG', 'pG', 1, 165000),
          line('vX', 'pX', 1, 100000),
        ]);
        const fs = {
          resolveEffective: jest
            .fn()
            .mockResolvedValue(
              new Map([
                [
                  'vF',
                  { flashPrice: 69000, itemId: 'fi1', endAt: new Date(), soldCount: 1, quota: 10 },
                ],
              ]),
            ),
        } as any;
        const err = await new CartService(prisma, realCoupons(), config, fs, analytics, combo)
          .applyCoupon('u1', 'GBUY1')
          .catch((e: Error) => e);
        expect((err as Error).message).toBe('Đơn tối thiểu 200.000đ để dùng mã này.');
        expect(prisma.cart.update).not.toHaveBeenCalled();
      });

      it('R4-CHECKOUT-3: sản phẩm của mã chỉ có trong giỏ ở giá giờ vàng → nói sản phẩm đang giờ vàng, không nói giỏ chưa có sản phẩm đó', async () => {
        const prisma = cartOf([line('vG', 'pG', 1, 140000), line('vX', 'pX', 1, 300000)]);
        const fs = {
          resolveEffective: jest
            .fn()
            .mockResolvedValue(
              new Map([
                [
                  'vG',
                  { flashPrice: 120000, itemId: 'fi1', endAt: new Date(), soldCount: 1, quota: 10 },
                ],
              ]),
            ),
        } as any;
        const err = await new CartService(prisma, realCoupons(), config, fs, analytics, combo)
          .applyCoupon('u1', 'GBUY1')
          .catch((e: Error) => e);
        expect(err).toBeInstanceOf(BadRequestException);
        expect((err as Error).message).toBe(COUPON_PRODUCT_FLASH_REASON);
        expect((err as Error).message).not.toContain('chưa có sản phẩm đó');
        expect(prisma.cart.update).not.toHaveBeenCalled();
      });

      it('R4-CHECKOUT-3: sản phẩm của mã không có trong giỏ (dù giỏ có hàng giờ vàng khác) → giữ câu "Giỏ hàng chưa có sản phẩm đó"', async () => {
        const prisma = cartOf([line('vF', 'pF', 1, 140000), line('vX', 'pX', 1, 300000)]);
        const fs = {
          resolveEffective: jest
            .fn()
            .mockResolvedValue(
              new Map([
                [
                  'vF',
                  { flashPrice: 120000, itemId: 'fi1', endAt: new Date(), soldCount: 1, quota: 10 },
                ],
              ]),
            ),
        } as any;
        const err = await new CartService(prisma, realCoupons(), config, fs, analytics, combo)
          .applyCoupon('u1', 'GBUY1')
          .catch((e: Error) => e);
        expect((err as Error).message).toBe(
          'Mã này chỉ áp dụng khi mua đúng sản phẩm của chương trình. Giỏ hàng chưa có sản phẩm đó.',
        );
      });

      it('chính sản phẩm của mã có dòng giờ vàng → nhắc giờ vàng, phần được tính là dòng sản phẩm đó giá thường', async () => {
        const prisma = cartOf([
          line('vG1', 'pG', 2, 90000),
          line('vG2', 'pG', 1, 100000),
          line('vX', 'pX', 1, 300000),
        ]);
        const fs = {
          resolveEffective: jest
            .fn()
            .mockResolvedValue(
              new Map([
                [
                  'vG1',
                  { flashPrice: 69000, itemId: 'fi1', endAt: new Date(), soldCount: 1, quota: 10 },
                ],
              ]),
            ),
        } as any;
        const err = await new CartService(prisma, realCoupons(), config, fs, analytics, combo)
          .applyCoupon('u1', 'GBUY1')
          .catch((e: Error) => e);
        expect((err as Error).message).toBe(
          'Đơn tối thiểu 200.000đ để dùng mã này. Hàng Giờ vàng không được tính vào điều kiện của mã, phần được tính là 100.000đ.',
        );
      });
    });

    it('applyCoupon bị từ chối khi giỏ không có hàng giờ vàng: giữ nguyên lỗi', async () => {
      const couponsSvc = {
        validateAndCompute: jest
          .fn()
          .mockRejectedValue(new BadRequestException('Đơn tối thiểu 250.000đ để dùng mã này.')),
      } as any;
      const noFlash = { resolveEffective: jest.fn().mockResolvedValue(new Map()) } as any;
      await expect(
        new CartService(flashCart(null), couponsSvc, config, noFlash, analytics, combo).applyCoupon(
          'u1',
          'XANH10',
        ),
      ).rejects.toThrow(/^Đơn tối thiểu 250.000đ để dùng mã này.$/);
    });

    it('getCart: mã đã áp nhưng có hàng giờ vàng → couponNotice nói mã chỉ giảm trên phần hàng còn lại', async () => {
      const couponsSvc = {
        validateAndCompute: jest.fn().mockResolvedValue({ discount: 16500, freeship: false }),
      } as any;
      const c = await new CartService(
        flashCart('XANH10'),
        couponsSvc,
        config,
        flashSvc,
        analytics,
        combo,
      ).getCart('u1');
      expect(c.discount).toBe(16500);
      expect(c.couponNotice).toBe(
        'Hàng Giờ vàng không được giảm thêm theo mã: mã chỉ tính trên 165.000đ hàng còn lại.',
      );
    });
  });

  describe('trần giảm gộp voucher + Điểm Xanh ≤ 20% tạm tính (w5-01)', () => {
    const capCart = (couponCode: string) =>
      ({
        cart: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'c1',
            couponCode,
            items: [
              {
                id: 'ci1',
                variationId: 'v1',
                quantity: 1,
                variation: {
                  isActive: true,
                  productId: 'p1',
                  salePrice: null,
                  retailPrice: 100000,
                  stock: 5,
                  name: 'A',
                  product: {
                    name: 'A',
                    slug: 'a',
                    thumbnail: null,
                    isActive: true,
                    approvalStatus: 'APPROVED',
                  },
                },
              },
              {
                id: 'ci2',
                variationId: 'v2',
                quantity: 1,
                variation: {
                  isActive: true,
                  productId: 'p2',
                  salePrice: null,
                  retailPrice: 30000,
                  stock: 5,
                  name: 'B',
                  product: {
                    name: 'B',
                    slug: 'b',
                    thumbnail: null,
                    isActive: true,
                    approvalStatus: 'APPROVED',
                  },
                },
              },
            ],
          }),
        },
        user: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ tierId: null, phone: null, zaloId: null, _count: { orders: 0 } }),
        },
        membershipTier: { findUnique: jest.fn().mockResolvedValue(null) },
      }) as any;

    it('mã 50.000đ trên giỏ 130.000đ → giỏ ghi giảm 26.000đ (20%) và câu giải thích, cùng số báo giá', async () => {
      const couponsSvc = {
        validateAndCompute: jest.fn().mockResolvedValue({ discount: 50000, freeship: false }),
      } as any;
      const c = await new CartService(
        capCart('GIAM50K'),
        couponsSvc,
        config,
        flash,
        analytics,
        combo,
      ).getCart('u1');
      expect(c.subtotal).toBe(130000);
      expect(c.discount).toBe(26000);
      expect(c.couponCapNote).toBe(
        'Voucher và Điểm Xanh giảm tối đa 20% tạm tính mỗi đơn, nên mã giảm 26.000đ cho đơn này.',
      );
      expect(c.couponNotice).toBeNull();
    });

    it('mã dưới trần → giữ nguyên số mã, không có câu trần gộp', async () => {
      const couponsSvc = {
        validateAndCompute: jest.fn().mockResolvedValue({ discount: 20000, freeship: false }),
      } as any;
      const c = await new CartService(
        capCart('GIAM20K'),
        couponsSvc,
        config,
        flash,
        analytics,
        combo,
      ).getCart('u1');
      expect(c.discount).toBe(20000);
      expect(c).not.toHaveProperty('couponCapNote');
    });

    it('trần 0% → mã giữ trong giỏ, không giảm, câu lý do trần không kèm ngoặc điều kiện mã', async () => {
      const couponsSvc = {
        validateAndCompute: jest.fn().mockResolvedValue({ discount: 20000, freeship: false }),
      } as any;
      const zero = {
        ...config,
        get: (k: string, fb?: unknown) =>
          k === 'loyalty.max_redeem_pct' ? Promise.resolve(0) : config.get(k, fb),
      } as any;
      const c = await new CartService(
        capCart('GIAM20K'),
        couponsSvc,
        zero,
        flash,
        analytics,
        combo,
      ).getCart('u1');
      expect(c.discount).toBe(0);
      expect(c.couponNotice).toBe(`Mã chưa được áp dụng cho đơn này: ${COUPON_CAP_ZERO_REASON}`);
      expect(c).not.toHaveProperty('couponCapNote');
    });
  });

  it('getCart: coupon fail trên base-không-flash NHƯNG hợp lệ trên TOÀN giỏ → GIỮ mã, discount 0, KHÔNG null', async () => {
    const validateAndCompute = jest
      .fn()
      // CouponsService.validateAndCompute LUÔN ném BadRequestException cho lỗi business rule
      // (coupons.service.ts) — mock đúng loại lỗi này để khớp catch mới trong getCart(), vốn chỉ
      // coi BadRequestException là "coupon invalid" và rethrow mọi lỗi khác (hạ tầng).
      .mockRejectedValueOnce(new BadRequestException('minOrder')) // gọi với couponBase (loại flash)
      .mockResolvedValueOnce({ discount: 0, freeship: false }); // gọi lại với subtotal đầy đủ
    const update = jest.fn().mockResolvedValue({});
    const prisma = {
      cart: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1',
          couponCode: 'SALE',
          items: [
            {
              id: 'ci1',
              variationId: 'v1',
              quantity: 1,
              variation: {
                isActive: true,
                productId: 'p1',
                salePrice: null,
                retailPrice: 100000,
                stock: 5,
                name: 'A',
                product: {
                  name: 'A',
                  slug: 'a',
                  thumbnail: null,
                  isActive: true,
                  approvalStatus: 'APPROVED',
                },
              },
            },
            {
              id: 'ci2',
              variationId: 'v2',
              quantity: 1,
              variation: {
                isActive: true,
                productId: 'p2',
                salePrice: null,
                retailPrice: 30000,
                stock: 5,
                name: 'B',
                product: {
                  name: 'B',
                  slug: 'b',
                  thumbnail: null,
                  isActive: true,
                  approvalStatus: 'APPROVED',
                },
              },
            },
          ],
        }),
        update,
      },
    } as any;
    const flashSvc = {
      resolveEffective: jest
        .fn()
        .mockResolvedValue(
          new Map([
            [
              'v1',
              { flashPrice: 80000, itemId: 'fi1', endAt: new Date(), soldCount: 1, quota: 10 },
            ],
          ]),
        ),
    } as any;
    const couponsSvc = { validateAndCompute } as any;
    const cart = await new CartService(
      prisma,
      couponsSvc,
      config,
      flashSvc,
      analytics,
      combo,
    ).getCart('u1');
    expect(cart.couponCode).toBe('SALE'); // GIỮ mã (flash chỉ tạm thời kéo base xuống)
    expect(cart.discount).toBe(0);
    expect(update).not.toHaveBeenCalled(); // KHÔNG null hoá coupon
    // MONEY-3: giỏ nói rõ mã đang giữ nhưng CHƯA áp (vì hàng giờ vàng không được tính).
    expect(cart.couponNotice).toContain('Mã chưa được áp dụng');
    expect(cart.couponNotice).toContain('Giờ vàng');
    expect(cart.couponNotice).toContain('minOrder');
    expect(cart.couponRemoved).toBeNull();
  });

  describe('mã trong giỏ: sản phẩm của mã đang giờ vàng (R4-CHECKOUT-3), mã bị gỡ khỏi giỏ (R4-CHECKOUT-4)', () => {
    const cartWith = (couponCode: string) =>
      ({
        cart: {
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
          findUnique: jest.fn().mockResolvedValue({
            id: 'c1',
            couponCode,
            items: [
              {
                id: 'ci1',
                variationId: 'vG',
                quantity: 1,
                variation: {
                  isActive: true,
                  productId: 'pG',
                  salePrice: null,
                  retailPrice: 140000,
                  stock: 5,
                  name: 'G',
                  product: {
                    name: 'Granola',
                    slug: 'g',
                    thumbnail: null,
                    isActive: true,
                    approvalStatus: 'APPROVED',
                  },
                },
              },
              {
                id: 'ci2',
                variationId: 'vX',
                quantity: 1,
                variation: {
                  isActive: true,
                  productId: 'pX',
                  salePrice: null,
                  retailPrice: 90000,
                  stock: 5,
                  name: 'X',
                  product: {
                    name: 'X',
                    slug: 'x',
                    thumbnail: null,
                    isActive: true,
                    approvalStatus: 'APPROVED',
                  },
                },
              },
            ],
          }),
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      }) as any;
    const flashG = {
      resolveEffective: jest
        .fn()
        .mockResolvedValue(
          new Map([
            [
              'vG',
              { flashPrice: 120000, itemId: 'fi1', endAt: new Date(), soldCount: 1, quota: 10 },
            ],
          ]),
        ),
    } as any;
    const couponsWith = (coupon: Record<string, unknown>) =>
      new CouponsService({
        coupon: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'cp',
            type: 'AMOUNT',
            value: 20000,
            minOrder: null,
            maxDiscount: null,
            isActive: true,
            scope: 'PUBLIC',
            scopeMeta: null,
            startAt: new Date(Date.now() - 864e5),
            endAt: new Date(Date.now() + 864e5),
            perUserLimit: 1,
            usageLimit: null,
            _count: { redemptions: 0 },
            ...coupon,
          }),
        },
        couponRedemption: { count: jest.fn().mockResolvedValue(0) },
        user: {
          findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0912345678', zaloId: 'z1' }),
        },
      } as unknown as PrismaService);

    it('mã gắn sản phẩm đang giờ vàng: giữ mã, lời báo nói sản phẩm đang giờ vàng, không nói giỏ chưa có sản phẩm đó', async () => {
      const prisma = cartWith('PSGRAN');
      const c = await new CartService(
        prisma,
        couponsWith({ code: 'PSGRAN', applyTo: { productIds: ['pG'] } }),
        config,
        flashG,
        analytics,
        combo,
      ).getCart('u1');
      expect(c.couponCode).toBe('PSGRAN');
      expect(c.discount).toBe(0);
      expect(c.couponNotice).toContain(COUPON_PRODUCT_FLASH_REASON);
      expect(c.couponNotice).not.toContain('chưa có sản phẩm đó');
      expect(prisma.cart.update).not.toHaveBeenCalled();
    });

    it('mã bị admin tắt: gỡ khỏi giỏ và cho biết mã nào bị gỡ, vì sao (checkout dùng để giải thích tổng tăng)', async () => {
      const prisma = cartWith('TAT50');
      const c = await new CartService(
        prisma,
        couponsWith({ code: 'TAT50', isActive: false }),
        config,
        flashG,
        analytics,
        combo,
      ).getCart('u1');
      expect(c.couponCode).toBeNull();
      expect(c.couponRemoved).toEqual({ code: 'TAT50', reason: 'Mã giảm giá đã ngừng áp dụng.' });
      expect(prisma.cart.updateMany).toHaveBeenCalledWith({
        where: { id: 'c1', couponCode: 'TAT50' },
        data: { couponCode: null },
      });
      expect(c.couponRemoved).not.toHaveProperty('shortfall');
      expect(c).not.toHaveProperty('couponShortfall');
    });

    // W28: giỏ (210.000đ: Granola giá Giờ vàng 120.000đ + X 90.000đ) rơi dưới đơn tối thiểu của mã.
    it('giỏ rơi dưới đơn tối thiểu cả khi tính hàng Giờ vàng: gỡ mã, số thiếu tính trên phần hàng không Giờ vàng (90.000đ) chứ không trên cả giỏ (210.000đ)', async () => {
      const prisma = cartWith('MIN300');
      const c = await new CartService(
        prisma,
        couponsWith({ code: 'MIN300', minOrder: 300000 }),
        config,
        flashG,
        analytics,
        combo,
      ).getCart('u1');
      expect(c.couponCode).toBeNull();
      expect(c.couponRemoved).toEqual({
        code: 'MIN300',
        reason: 'Đơn tối thiểu 300.000đ để dùng mã này.',
        shortfall: 210000,
      });
      expect(c).not.toHaveProperty('couponShortfall');
    });

    it('chỉ hàng Giờ vàng kéo phần tính mã xuống dưới đơn tối thiểu: giữ mã, couponShortfall là phần thiếu trên hàng không Giờ vàng', async () => {
      const prisma = cartWith('MIN200');
      const c = await new CartService(
        prisma,
        couponsWith({ code: 'MIN200', minOrder: 200000 }),
        config,
        flashG,
        analytics,
        combo,
      ).getCart('u1');
      expect(c.couponCode).toBe('MIN200');
      expect(c.discount).toBe(0);
      expect(c.couponNotice).toContain('Đơn tối thiểu 200.000đ');
      expect(c.couponShortfall).toBe(110000);
      expect(c.couponRemoved).toBeNull();
      expect(prisma.cart.updateMany).not.toHaveBeenCalled();
    });

    it('mã không đạt vì lý do khác đơn tối thiểu (sản phẩm của mã đang giờ vàng): không có couponShortfall', async () => {
      const prisma = cartWith('PSGRAN');
      const c = await new CartService(
        prisma,
        couponsWith({ code: 'PSGRAN', applyTo: { productIds: ['pG'] } }),
        config,
        flashG,
        analytics,
        combo,
      ).getCart('u1');
      expect(c.couponNotice).toContain(COUPON_PRODUCT_FLASH_REASON);
      expect(c).not.toHaveProperty('couponShortfall');
    });
  });

  describe('getCart: số vòng chờ DB', () => {
    it('dòng giỏ đọc song song với dòng carts (không chờ dòng carts về rồi mới đọc qua include lồng)', async () => {
      let releaseCart: () => void = () => undefined;
      const row = {
        id: 'c1',
        couponCode: null,
        user: { tierId: null, phone: null, zaloId: 'z1', _count: { orders: 0 } },
      };
      const findUnique = jest.fn(
        () => new Promise((resolve) => (releaseCart = () => resolve(row))),
      );
      const itemsFindMany = jest.fn().mockResolvedValue([]);
      const prisma = {
        cart: { update: jest.fn().mockResolvedValue({}), findUnique },
        cartItem: { findMany: itemsFindMany },
        membershipTier: { findUnique: jest.fn().mockResolvedValue(null) },
      } as any;
      const pending = new CartService(prisma, coupons, config, flash, analytics, combo).getCart(
        'u1',
        null,
      );
      await new Promise((r) => setImmediate(r));
      expect(itemsFindMany).toHaveBeenCalledTimes(1);
      expect((findUnique.mock.calls[0] as unknown[])[0]).not.toHaveProperty('include.items');
      releaseCart();
      await expect(pending).resolves.toMatchObject({ items: [], subtotal: 0 });
    });
  });

  describe('getCart: thứ tự dòng ổn định (B01)', () => {
    it('đọc dòng giỏ theo id tăng dần để đổi số lượng không làm dòng nhảy xuống cuối', async () => {
      const findUnique = jest.fn().mockResolvedValue({ id: 'c1', couponCode: null });
      const itemsFindMany = jest.fn().mockResolvedValue([]);
      const prisma = {
        cart: { upsert: jest.fn().mockResolvedValue({ id: 'c1' }), findUnique, update: jest.fn() },
        cartItem: { findMany: itemsFindMany },
      } as any;
      await new CartService(
        prisma,
        { validateAndCompute: jest.fn() } as any,
        config,
        { resolveEffective: jest.fn().mockResolvedValue(new Map()) } as any,
        analytics,
        combo,
      ).getCart('u1');
      expect(itemsFindMany.mock.calls[0][0]).toMatchObject({
        where: { cart: { userId: 'u1' } },
        orderBy: { id: 'asc' },
      });
    });
  });

  describe('getCart: mã hợp lệ nhưng giảm 0đ (giỏ toàn hàng giờ vàng, mã không có đơn tối thiểu)', () => {
    const allFlashCart = (validateAndCompute: jest.Mock) => {
      const prisma = {
        cart: {
          upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
          findUnique: jest.fn().mockResolvedValue({
            id: 'c1',
            couponCode: 'BDAY50K',
            items: [
              {
                id: 'ci1',
                variationId: 'v1',
                quantity: 1,
                variation: {
                  isActive: true,
                  productId: 'p1',
                  salePrice: null,
                  retailPrice: 300000,
                  stock: 5,
                  name: 'A',
                  product: {
                    name: 'A',
                    slug: 'a',
                    thumbnail: null,
                    isActive: true,
                    approvalStatus: 'APPROVED',
                  },
                },
              },
            ],
          }),
          update: jest.fn().mockResolvedValue({}),
        },
      } as any;
      const flashSvc = {
        resolveEffective: jest
          .fn()
          .mockResolvedValue(
            new Map([
              [
                'v1',
                { flashPrice: 200000, itemId: 'fi1', endAt: new Date(), soldCount: 1, quota: 10 },
              ],
            ]),
          ),
      } as any;
      return new CartService(
        prisma,
        { validateAndCompute } as any,
        config,
        flashSvc,
        analytics,
        combo,
      ).getCart('u1');
    };

    it('giữ mã, giảm 0đ, kèm couponNotice nói mã chưa được áp', async () => {
      const cart = await allFlashCart(
        jest.fn().mockResolvedValue({ discount: 0, freeship: false }),
      );
      expect(cart.couponCode).toBe('BDAY50K');
      expect(cart.discount).toBe(0);
      expect(cart.couponNotice).toMatch(/^Mã chưa được áp dụng cho đơn này/);
      expect(cart.couponNotice).toContain('Giờ vàng');
    });

    it('mã miễn phí vận chuyển → không có couponNotice', async () => {
      const cart = await allFlashCart(jest.fn().mockResolvedValue({ discount: 0, freeship: true }));
      expect(cart.freeship).toBe(true);
      expect(cart.couponNotice).toBeNull();
    });
  });

  it('getCart: coupon fail cả trên TOÀN giỏ (hết hạn/hết lượt) → GỠ mã (null)', async () => {
    const validateAndCompute = jest.fn().mockRejectedValue(new BadRequestException('expired'));
    const update = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      cart: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1',
          couponCode: 'SALE',
          items: [
            {
              id: 'ci2',
              variationId: 'v2',
              quantity: 1,
              variation: {
                isActive: true,
                productId: 'p2',
                salePrice: null,
                retailPrice: 30000,
                stock: 5,
                name: 'B',
                product: {
                  name: 'B',
                  slug: 'b',
                  thumbnail: null,
                  isActive: true,
                  approvalStatus: 'APPROVED',
                },
              },
            },
          ],
        }),
        updateMany: update,
      },
    } as any;
    const flashSvc = { resolveEffective: jest.fn().mockResolvedValue(new Map()) } as any;
    const couponsSvc = { validateAndCompute } as any;
    const cart = await new CartService(
      prisma,
      couponsSvc,
      config,
      flashSvc,
      analytics,
      combo,
    ).getCart('u1');
    expect(cart.couponCode).toBeNull();
    expect(update).toHaveBeenCalledWith({
      where: { id: 'c1', couponCode: 'SALE' },
      data: { couponCode: null },
    });
  });

  it('getCart: lỗi hạ tầng (không phải BadRequestException) khi validate coupon → KHÔNG bị nuốt, KHÔNG gỡ mã', async () => {
    // Lỗi transient (DB timeout/connection blip) khác hẳn "coupon invalid" — trước đây bị catch{}
    // rỗng nuốt luôn và xoá coupon hợp lệ khỏi giỏ. Giờ phải rethrow, không đụng tới couponCode.
    const infraError = new Error('ECONNRESET');
    const validateAndCompute = jest.fn().mockRejectedValue(infraError);
    const update = jest.fn().mockResolvedValue({});
    const prisma = {
      cart: {
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1',
          couponCode: 'SALE',
          items: [
            {
              id: 'ci2',
              variationId: 'v2',
              quantity: 1,
              variation: {
                isActive: true,
                productId: 'p2',
                salePrice: null,
                retailPrice: 30000,
                stock: 5,
                name: 'B',
                product: {
                  name: 'B',
                  slug: 'b',
                  thumbnail: null,
                  isActive: true,
                  approvalStatus: 'APPROVED',
                },
              },
            },
          ],
        }),
        update,
      },
    } as any;
    const flashSvc = { resolveEffective: jest.fn().mockResolvedValue(new Map()) } as any;
    const couponsSvc = { validateAndCompute } as any;
    await expect(
      new CartService(prisma, couponsSvc, config, flashSvc, analytics, combo).getCart('u1'),
    ).rejects.toBe(infraError);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('CartService.clearOrdered (dọn giỏ sau khi đặt cả giỏ)', () => {
  it('chỉ xoá các dòng đã vào đơn và bỏ mã giảm giá', async () => {
    const tx = {
      cart: { findUnique: jest.fn().mockResolvedValue({ id: 'c1' }), update: jest.fn() },
      cartItem: { deleteMany: jest.fn() },
    };
    await new CartService(
      {} as PrismaService,
      coupons,
      config,
      flash,
      analytics,
      combo,
    ).clearOrdered('u1', ['i1', 'i2'], tx as never);
    expect(tx.cartItem.deleteMany).toHaveBeenCalledWith({
      where: { cartId: 'c1', id: { in: ['i1', 'i2'] } },
    });
    expect(tx.cart.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { couponCode: null, couponSource: null },
    });
  });
});

describe('CartService.addItems (D9-05: mua lại cả đơn một lượt)', () => {
  const sellable = (id: string, stock: number, over: Record<string, unknown> = {}) => ({
    id,
    isActive: true,
    stock,
    product: {
      isActive: true,
      approvalStatus: 'APPROVED',
      fulfilment: 'TUBU',
      storefront: null,
      name: 'SP',
    },
    ...over,
  });

  function setup(
    variations: ReturnType<typeof sellable>[],
    inCart: { variationId: string; quantity: number }[] = [],
  ) {
    const txUpsert = jest.fn().mockResolvedValue({});
    const tx = {
      cart: { update: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }), fields: {} },
      cartItem: { upsert: txUpsert },
    };
    const transaction = jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx));
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
      },
      variation: { findMany: jest.fn().mockResolvedValue(variations) },
      cartItem: { findMany: jest.fn().mockResolvedValue(inCart), upsert: jest.fn() },
      $transaction: transaction,
    } as unknown as PrismaService;
    const analyticsSpy = {
      record: jest.fn(),
      recordMany: jest.fn().mockResolvedValue(undefined),
    } as unknown as AnalyticsEventsService;
    const svc = new CartService(prisma, coupons, config, flash, analyticsSpy, combo);
    const getCart = jest.spyOn(svc, 'getCart');
    return { svc, prisma, tx, txUpsert, transaction, analyticsSpy, getCart };
  }

  it('3 dòng → đọc hàng/giỏ một lần, một transaction, 3 upsert + một lần ghi sự kiện, KHÔNG dựng lại giỏ', async () => {
    const { svc, prisma, tx, txUpsert, transaction, analyticsSpy, getCart } = setup([
      sellable('v1', 5),
      sellable('v2', 5),
      sellable('v3', 5),
    ]);
    const out = await svc.addItems('u1', [
      { variationId: 'v1', quantity: 1, addSource: 'repurchase' },
      { variationId: 'v2', quantity: 2, addSource: 'repurchase' },
      { variationId: 'v3', quantity: 3 },
    ]);
    expect(out).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(getCart).not.toHaveBeenCalled();
    expect(prisma.variation!.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.cartItem!.findMany).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(txUpsert).toHaveBeenCalledTimes(3);
    expect(txUpsert).toHaveBeenCalledWith({
      where: { cartId_variationId: { cartId: 'c1', variationId: 'v2' } },
      update: { quantity: { increment: 2 } },
      create: { cartId: 'c1', variationId: 'v2', quantity: 2 },
    });
    expect(prisma.cartItem!.upsert).not.toHaveBeenCalled();
    expect(analyticsSpy.recordMany).toHaveBeenCalledTimes(1);
    expect(analyticsSpy.recordMany).toHaveBeenCalledWith(tx, [
      {
        eventName: 'add_to_cart',
        userId: 'u1',
        platform: 'miniapp',
        props: { variationId: 'v1', quantity: 1, addSource: 'repurchase' },
      },
      {
        eventName: 'add_to_cart',
        userId: 'u1',
        platform: 'miniapp',
        props: { variationId: 'v2', quantity: 2, addSource: 'repurchase' },
      },
      {
        eventName: 'add_to_cart',
        userId: 'u1',
        platform: 'miniapp',
        props: { variationId: 'v3', quantity: 3, addSource: 'pdp' },
      },
    ]);
  });

  it('cùng kiểm tra như addItem cho từng dòng: không khả dụng / vượt tồn bị báo riêng, dòng đạt vẫn ghi', async () => {
    const { svc, txUpsert } = setup(
      [
        sellable('v1', 5),
        sellable('v2', 5, { isActive: false }),
        sellable('v3', 3),
        sellable('v4', 5, {
          product: {
            isActive: true,
            approvalStatus: 'REJECTED',
            fulfilment: 'TUBU',
            storefront: null,
            name: 'SP',
          },
        }),
      ],
      [{ variationId: 'v3', quantity: 2 }],
    );
    const out = await svc.addItems('u1', [
      { variationId: 'v1', quantity: 1 },
      { variationId: 'v2', quantity: 1 },
      { variationId: 'v3', quantity: 2 },
      { variationId: 'v4', quantity: 1 },
      { variationId: 'gone', quantity: 1 },
    ]);
    expect(out).toEqual([
      { ok: true },
      { ok: false, error: 'UNAVAILABLE' },
      { ok: false, error: 'STOCK' },
      { ok: false, error: 'UNAVAILABLE' },
      { ok: false, error: 'UNAVAILABLE' },
    ]);
    expect(txUpsert).toHaveBeenCalledTimes(1);
  });

  it('hai dòng cùng variation: dòng sau tính cả phần dòng trước, tổng không vượt tồn', async () => {
    const { svc, txUpsert } = setup([sellable('v1', 3)]);
    const out = await svc.addItems('u1', [
      { variationId: 'v1', quantity: 2 },
      { variationId: 'v1', quantity: 2 },
    ]);
    expect(out).toEqual([{ ok: true }, { ok: false, error: 'STOCK' }]);
    expect(txUpsert).toHaveBeenCalledTimes(1);
  });

  it('upsert theo thứ tự variationId (không theo thứ tự dòng đến) để hai lượt mua lại song song khoá hàng cùng thứ tự', async () => {
    const { svc, txUpsert, analyticsSpy } = setup([
      sellable('v1', 9),
      sellable('v2', 9),
      sellable('v3', 9),
    ]);
    const out = await svc.addItems('u1', [
      { variationId: 'v3', quantity: 1 },
      { variationId: 'v1', quantity: 1 },
      { variationId: 'v2', quantity: 1 },
      { variationId: 'v1', quantity: 2 },
    ]);
    expect(out).toEqual([{ ok: true }, { ok: true }, { ok: true }, { ok: true }]);
    expect(
      txUpsert.mock.calls.map((c) => [
        c[0].where.cartId_variationId.variationId,
        c[0].create.quantity,
      ]),
    ).toEqual([
      ['v1', 1],
      ['v1', 2],
      ['v2', 1],
      ['v3', 1],
    ]);
    expect(
      (analyticsSpy.recordMany as jest.Mock).mock.calls[0][1].map(
        (e: { props: { variationId: string } }) => e.props.variationId,
      ),
    ).toEqual(['v3', 'v1', 'v2', 'v1']);
  });

  describe('topUp: bù thêm số lượng cho dòng đã đạt, cùng transaction và cùng một sự kiện add_to_cart', () => {
    it('dòng đạt được cộng thêm: một transaction, upsert theo tổng, MỘT sự kiện với số lượng gộp, outcome ghi toppedUp', async () => {
      const { svc, txUpsert, transaction, analyticsSpy, tx } = setup([sellable('v1', 3)]);
      const seen: unknown[] = [];
      const out = await svc.addItems(
        'u1',
        [{ variationId: 'v1', quantity: 1, addSource: 'repurchase' }],
        {
          topUp: (outcomes) => {
            seen.push(...outcomes);
            return [{ index: 0, quantity: 2 }];
          },
        },
      );
      expect(seen).toEqual([{ ok: true }]);
      expect(out).toEqual([{ ok: true, toppedUp: 2 }]);
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(txUpsert).toHaveBeenCalledTimes(1);
      expect(txUpsert).toHaveBeenCalledWith({
        where: { cartId_variationId: { cartId: 'c1', variationId: 'v1' } },
        update: { quantity: { increment: 3 } },
        create: { cartId: 'c1', variationId: 'v1', quantity: 3 },
      });
      expect(analyticsSpy.recordMany).toHaveBeenCalledWith(tx, [
        {
          eventName: 'add_to_cart',
          userId: 'u1',
          platform: 'miniapp',
          props: { variationId: 'v1', quantity: 3, addSource: 'repurchase' },
        },
      ]);
    });

    it('phần bù vượt tồn thì bỏ phần bù, giữ dòng gốc; dòng gốc đã bị từ chối thì không bù', async () => {
      const over = setup([sellable('v1', 3)]);
      const out = await over.svc.addItems('u1', [{ variationId: 'v1', quantity: 1 }], {
        topUp: () => [{ index: 0, quantity: 3 }],
      });
      expect(out).toEqual([{ ok: true }]);
      expect(over.txUpsert).toHaveBeenCalledWith(
        expect.objectContaining({ create: { cartId: 'c1', variationId: 'v1', quantity: 1 } }),
      );

      const rejected = setup([sellable('v1', 1)], [{ variationId: 'v1', quantity: 1 }]);
      const out2 = await rejected.svc.addItems('u1', [{ variationId: 'v1', quantity: 1 }], {
        topUp: () => [{ index: 0, quantity: 1 }],
      });
      expect(out2).toEqual([{ ok: false, error: 'STOCK' }]);
      expect(rejected.transaction).not.toHaveBeenCalled();
    });

    it('phần bù tính cả các dòng cùng variation đã nhận: tổng không vượt tồn', async () => {
      const { svc, txUpsert } = setup([sellable('v1', 4)]);
      const out = await svc.addItems(
        'u1',
        [
          { variationId: 'v1', quantity: 2 },
          { variationId: 'v1', quantity: 1 },
        ],
        {
          topUp: () => [
            { index: 1, quantity: 5 },
            { index: 0, quantity: 1 },
          ],
        },
      );
      expect(out).toEqual([{ ok: true, toppedUp: 1 }, { ok: true }]);
      expect(txUpsert.mock.calls.map((c) => c[0].create.quantity)).toEqual([3, 1]);
    });

    it('lỗi hạ tầng trong transaction ném ra: không có lần ghi nào lọt riêng', async () => {
      const { svc, transaction } = setup([sellable('v1', 5)]);
      transaction.mockRejectedValue(new Error('connection reset'));
      await expect(
        svc.addItems('u1', [{ variationId: 'v1', quantity: 1 }], {
          topUp: () => [{ index: 0, quantity: 1 }],
        }),
      ).rejects.toThrow('connection reset');
      expect(transaction).toHaveBeenCalledTimes(1);
    });
  });

  it('không dòng nào đạt → không mở transaction; danh sách rỗng → không chạm DB', async () => {
    const a = setup([sellable('v1', 0)]);
    expect(await a.svc.addItems('u1', [{ variationId: 'v1', quantity: 1 }])).toEqual([
      { ok: false, error: 'STOCK' },
    ]);
    expect(a.transaction).not.toHaveBeenCalled();
    const b = setup([]);
    expect(await b.svc.addItems('u1', [])).toEqual([]);
    expect(b.prisma.cart!.upsert).not.toHaveBeenCalled();
  });

  it('lỗi hạ tầng trong transaction ném ra (cả loạt không ghi gì)', async () => {
    const { svc, transaction } = setup([sellable('v1', 5)]);
    transaction.mockRejectedValue(new Error('connection reset'));
    await expect(svc.addItems('u1', [{ variationId: 'v1', quantity: 1 }])).rejects.toThrow(
      'connection reset',
    );
  });
});

describe('CartService.addItemsBatch (thêm nhiều món một transaction: hỏng một món thì không ghi món nào)', () => {
  const sellable = (id: string, stock: number, over: Record<string, unknown> = {}) => ({
    id,
    isActive: true,
    stock,
    product: {
      isActive: true,
      approvalStatus: 'APPROVED',
      fulfilment: 'TUBU',
      storefront: null,
      name: `SP ${id}`,
    },
    ...over,
  });

  function setup(
    variations: ReturnType<typeof sellable>[],
    inCart: { variationId: string; quantity: number }[] = [],
  ) {
    const txUpsert = jest.fn().mockResolvedValue({});
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'c1' }]),
      variation: { findMany: jest.fn().mockResolvedValue(variations) },
      cart: { update: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }), fields: {} },
      cartItem: { findMany: jest.fn().mockResolvedValue(inCart), upsert: txUpsert },
    };
    const transaction = jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx));
    const cartUpsert = jest.fn().mockResolvedValue({ id: 'c1' });
    const prisma = {
      cart: { update: jest.fn().mockResolvedValue({}), upsert: cartUpsert },
      $transaction: transaction,
    } as unknown as PrismaService;
    const analyticsSpy = {
      record: jest.fn(),
      recordMany: jest.fn().mockResolvedValue(undefined),
    } as unknown as AnalyticsEventsService;
    const svc = new CartService(prisma, coupons, config, flash, analyticsSpy, combo);
    const cartView = { items: [], itemCount: 0 };
    const getCart = jest.spyOn(svc, 'getCart').mockResolvedValue(cartView as never);
    return { svc, tx, txUpsert, transaction, cartUpsert, analyticsSpy, getCart, cartView };
  }

  const reject = async (p: Promise<unknown>) => {
    const err = await p.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    return (err as BadRequestException).getResponse() as Record<string, unknown>;
  };

  it('3 dòng đạt → một transaction, khoá carts trước, upsert increment theo thứ tự variationId, một lần ghi sự kiện, rồi dựng giỏ', async () => {
    const { svc, tx, txUpsert, transaction, analyticsSpy, getCart, cartView } = setup([
      sellable('v1', 5),
      sellable('v2', 5),
      sellable('v3', 5),
    ]);
    const out = await svc.addItemsBatch(
      'u1',
      [
        { variationId: 'v3', quantity: 3 },
        { variationId: 'v1', quantity: 1 },
        { variationId: 'v2', quantity: 2 },
      ],
      'ctv_sheet',
      'shop-a',
    );
    expect(out).toBe(cartView);
    expect(getCart).toHaveBeenCalledWith('u1', 'shop-a');
    expect(transaction).toHaveBeenCalledTimes(1);
    // Khoá giỏ phải đứng trước mọi lần đọc tồn và ghi: hai batch của cùng khách xếp hàng sau nhau.
    const lockOrder = tx.$queryRaw.mock.invocationCallOrder[0]!;
    expect(lockOrder).toBeLessThan(tx.variation.findMany.mock.invocationCallOrder[0]!);
    expect(lockOrder).toBeLessThan(txUpsert.mock.invocationCallOrder[0]!);
    expect(
      txUpsert.mock.calls.map((c) => [
        c[0].where.cartId_variationId.variationId,
        c[0].update.quantity,
        c[0].create.quantity,
      ]),
    ).toEqual([
      ['v1', { increment: 1 }, 1],
      ['v2', { increment: 2 }, 2],
      ['v3', { increment: 3 }, 3],
    ]);
    expect(analyticsSpy.recordMany).toHaveBeenCalledTimes(1);
    expect(analyticsSpy.recordMany).toHaveBeenCalledWith(tx, [
      {
        eventName: 'add_to_cart',
        userId: 'u1',
        platform: 'miniapp',
        props: { variationId: 'v3', quantity: 3, addSource: 'ctv_sheet' },
      },
      {
        eventName: 'add_to_cart',
        userId: 'u1',
        platform: 'miniapp',
        props: { variationId: 'v1', quantity: 1, addSource: 'ctv_sheet' },
      },
      {
        eventName: 'add_to_cart',
        userId: 'u1',
        platform: 'miniapp',
        props: { variationId: 'v2', quantity: 2, addSource: 'ctv_sheet' },
      },
    ]);
  });

  it('một món hết hàng → lỗi code CART_BATCH_REJECTED/STOCK nêu variationId và tên món; KHÔNG ghi món nào, KHÔNG ghi sự kiện, KHÔNG dựng giỏ', async () => {
    const { svc, txUpsert, analyticsSpy, getCart } = setup([
      sellable('v1', 5),
      sellable('v2', 0),
      sellable('v3', 5),
    ]);
    const body = await reject(
      svc.addItemsBatch(
        'u1',
        [
          { variationId: 'v1', quantity: 1 },
          { variationId: 'v2', quantity: 1 },
          { variationId: 'v3', quantity: 1 },
        ],
        undefined,
      ),
    );
    expect(body).toMatchObject({
      statusCode: 400,
      code: 'CART_BATCH_REJECTED',
      reason: 'STOCK',
      variationId: 'v2',
      productName: 'SP v2',
      message: 'SP v2 đã hết hàng. Chưa có món nào được thêm vào giỏ.',
    });
    expect(txUpsert).not.toHaveBeenCalled();
    expect(analyticsSpy.recordMany).not.toHaveBeenCalled();
    expect(getCart).not.toHaveBeenCalled();
  });

  it('vượt tồn thấp (≤ 20) → câu nêu số còn lại', async () => {
    const { svc } = setup([sellable('v1', 3)]);
    const body = await reject(
      svc.addItemsBatch('u1', [{ variationId: 'v1', quantity: 4 }], undefined),
    );
    expect(body).toMatchObject({
      reason: 'STOCK',
      variationId: 'v1',
      message: 'SP v1 chỉ còn 3 sản phẩm. Chưa có món nào được thêm vào giỏ.',
    });
  });

  it('vượt tồn cao (> 20) → câu KHÔNG nêu số tồn thật', async () => {
    const { svc } = setup([sellable('v1', 40)]);
    const body = await reject(
      svc.addItemsBatch('u1', [{ variationId: 'v1', quantity: 41 }], undefined),
    );
    expect(body).toMatchObject({
      reason: 'STOCK',
      variationId: 'v1',
      message: 'SP v1: số lượng này vượt số hàng đang có. Chưa có món nào được thêm vào giỏ.',
    });
    expect((body as { message: string }).message).not.toContain('40');
  });

  it('món không bán được (ngừng bán, chưa duyệt) hoặc không tồn tại → reason UNAVAILABLE, dòng đầu tiên hỏng theo thứ tự đến', async () => {
    const off = setup([sellable('v1', 5), sellable('v2', 5, { isActive: false })]);
    expect(
      await reject(
        off.svc.addItemsBatch(
          'u1',
          [
            { variationId: 'v1', quantity: 1 },
            { variationId: 'v2', quantity: 1 },
          ],
          undefined,
        ),
      ),
    ).toMatchObject({
      code: 'CART_BATCH_REJECTED',
      reason: 'UNAVAILABLE',
      variationId: 'v2',
      productName: 'SP v2',
      message: 'SP v2 đã ngừng bán. Chưa có món nào được thêm vào giỏ.',
    });
    const inactiveProduct = setup([
      sellable('v1', 5, {
        product: {
          isActive: false,
          approvalStatus: 'APPROVED',
          fulfilment: 'TUBU',
          storefront: null,
          name: 'SP v1',
        },
      }),
    ]);
    expect(
      await reject(
        inactiveProduct.svc.addItemsBatch('u1', [{ variationId: 'v1', quantity: 1 }], undefined),
      ),
    ).toMatchObject({
      reason: 'UNAVAILABLE',
      variationId: 'v1',
      message: 'SP v1 đã ngừng bán. Chưa có món nào được thêm vào giỏ.',
    });
    const rejected = setup([
      sellable('v1', 5, {
        product: {
          isActive: true,
          approvalStatus: 'REJECTED',
          fulfilment: 'TUBU',
          storefront: null,
          name: 'SP v1',
        },
      }),
    ]);
    expect(
      await reject(
        rejected.svc.addItemsBatch('u1', [{ variationId: 'v1', quantity: 1 }], undefined),
      ),
    ).toMatchObject({
      reason: 'UNAVAILABLE',
      variationId: 'v1',
      message: 'SP v1 đã ngừng bán. Chưa có món nào được thêm vào giỏ.',
    });
    const gone = setup([sellable('v1', 5)]);
    const body = await reject(
      gone.svc.addItemsBatch(
        'u1',
        [
          { variationId: 'ghost', quantity: 1 },
          { variationId: 'v1', quantity: 1 },
        ],
        undefined,
      ),
    );
    expect(body).toMatchObject({ reason: 'UNAVAILABLE', variationId: 'ghost', productName: null });
    expect(body.message).toBe('Sản phẩm không khả dụng. Chưa có món nào được thêm vào giỏ.');
    expect(gone.txUpsert).not.toHaveBeenCalled();
  });

  it('gian hàng đối tác tạm nghỉ → UNAVAILABLE kèm lời nêu tên gian hàng', async () => {
    const store = {
      title: 'Shop A',
      type: 'MERCHANT',
      ordersPausedAt: new Date(),
      owner: { role: 'DEALER', isBlocked: false },
    };
    const { svc } = setup([
      sellable('v1', 5, {
        product: {
          isActive: true,
          approvalStatus: 'APPROVED',
          fulfilment: 'MERCHANT',
          storefrontId: 'sf-a',
          storefront: store,
          name: 'Xà phòng',
        },
      }),
    ]);
    const body = await reject(
      svc.addItemsBatch('u1', [{ variationId: 'v1', quantity: 1 }], undefined),
    );
    expect(body).toMatchObject({ reason: 'UNAVAILABLE', variationId: 'v1' });
    expect(body.message).toContain('Shop A đang tạm nghỉ');
    expect(body.message).toContain('Chưa có món nào được thêm vào giỏ.');
  });

  it('gộp dòng trùng variationId: [v1×2, v1×2] với tồn 3 → STOCK (tính trên tổng 4); đạt thì một upsert với tổng', async () => {
    const over = setup([sellable('v1', 3)]);
    expect(
      await reject(
        over.svc.addItemsBatch(
          'u1',
          [
            { variationId: 'v1', quantity: 2 },
            { variationId: 'v1', quantity: 2 },
          ],
          undefined,
        ),
      ),
    ).toMatchObject({
      reason: 'STOCK',
      variationId: 'v1',
    });
    const ok = setup([sellable('v1', 5)]);
    await ok.svc.addItemsBatch(
      'u1',
      [
        { variationId: 'v1', quantity: 2 },
        { variationId: 'v1', quantity: 2 },
      ],
      undefined,
    );
    expect(ok.txUpsert).toHaveBeenCalledTimes(1);
    expect(ok.txUpsert).toHaveBeenCalledWith({
      where: { cartId_variationId: { cartId: 'c1', variationId: 'v1' } },
      update: { quantity: { increment: 4 } },
      create: { cartId: 'c1', variationId: 'v1', quantity: 4 },
    });
  });

  it('trần 999 tính trên tổng sau khi gộp dòng trùng: 20 dòng × 999 → 400, không khoá giỏ, không ghi gì; đúng 999 vẫn qua', async () => {
    const big = setup([sellable('v1', 50_000)]);
    const dup = Array.from({ length: 20 }, () => ({ variationId: 'v1', quantity: 999 }));
    const err = await big.svc.addItemsBatch('u1', dup, undefined).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toBe(
      'Mỗi món chỉ thêm tối đa 999 sản phẩm một lần.',
    );
    expect(big.transaction).not.toHaveBeenCalled();
    expect(big.cartUpsert).not.toHaveBeenCalled();
    expect(big.txUpsert).not.toHaveBeenCalled();

    const edge = setup([sellable('v1', 50_000)]);
    await edge.svc.addItemsBatch(
      'u1',
      [
        { variationId: 'v1', quantity: 500 },
        { variationId: 'v1', quantity: 499 },
      ],
      undefined,
    );
    expect(edge.txUpsert).toHaveBeenCalledWith({
      where: { cartId_variationId: { cartId: 'c1', variationId: 'v1' } },
      update: { quantity: { increment: 999 } },
      create: { cartId: 'c1', variationId: 'v1', quantity: 999 },
    });
    const over = setup([sellable('v1', 50_000)]);
    await expect(
      over.svc.addItemsBatch(
        'u1',
        [
          { variationId: 'v1', quantity: 500 },
          { variationId: 'v1', quantity: 500 },
        ],
        undefined,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('tính cả số đang có trong giỏ: giỏ có v1×2, tồn 3, thêm 2 → STOCK, không ghi gì', async () => {
    const { svc, txUpsert } = setup(
      [sellable('v1', 3), sellable('v2', 5)],
      [{ variationId: 'v1', quantity: 2 }],
    );
    const body = await reject(
      svc.addItemsBatch(
        'u1',
        [
          { variationId: 'v2', quantity: 1 },
          { variationId: 'v1', quantity: 2 },
        ],
        undefined,
      ),
    );
    expect(body).toMatchObject({ reason: 'STOCK', variationId: 'v1' });
    expect(txUpsert).not.toHaveBeenCalled();
  });

  it('giỏ chưa tồn tại: tạo giỏ (cart.upsert) trước transaction rồi mới thêm', async () => {
    const { svc, cartUpsert, transaction, txUpsert } = setup([sellable('v1', 5)]);
    await svc.addItemsBatch('u-new', [{ variationId: 'v1', quantity: 1 }], undefined);
    expect(cartUpsert).toHaveBeenCalledWith({
      where: { userId: 'u-new' },
      update: {},
      create: { userId: 'u-new' },
    });
    expect(cartUpsert.mock.invocationCallOrder[0]).toBeLessThan(
      transaction.mock.invocationCallOrder[0]!,
    );
    expect(txUpsert).toHaveBeenCalledTimes(1);
  });

  it('hai lượt tạo giỏ đầu tiên của cùng khách song song (nhấn đúp "Thêm cả combo"): upsert thua tranh P2002 thì đọc giỏ đã có, không 500', async () => {
    const { svc, cartUpsert, txUpsert } = setup([sellable('v1', 5)]);
    cartUpsert.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed on the fields: (`userId`)'), {
        code: 'P2002',
      }),
    );
    const findUniqueOrThrow = jest.fn().mockResolvedValue({ id: 'c1' });
    (
      svc as unknown as { prisma: { cart: { findUniqueOrThrow: jest.Mock } } }
    ).prisma.cart.findUniqueOrThrow = findUniqueOrThrow;
    await svc.addItemsBatch('u-new', [{ variationId: 'v1', quantity: 1 }], undefined);
    expect(findUniqueOrThrow).toHaveBeenCalledWith({ where: { userId: 'u-new' } });
    expect(txUpsert).toHaveBeenCalledTimes(1);
  });

  it('upsert giỏ lỗi khác P2002 (hạ tầng) vẫn ném ra, không nuốt', async () => {
    const { svc, cartUpsert } = setup([sellable('v1', 5)]);
    cartUpsert.mockRejectedValue(Object.assign(new Error('connection reset'), { code: 'P1001' }));
    await expect(
      svc.addItemsBatch('u1', [{ variationId: 'v1', quantity: 1 }], undefined),
    ).rejects.toThrow('connection reset');
  });

  it('không gửi addSource → sự kiện ghi addSource pdp', async () => {
    const { svc, analyticsSpy } = setup([sellable('v1', 5)]);
    await svc.addItemsBatch('u1', [{ variationId: 'v1', quantity: 1 }], undefined);
    const events = (analyticsSpy.recordMany as jest.Mock).mock.calls[0][1] as {
      props: { addSource: string };
    }[];
    expect(events[0]!.props.addSource).toBe('pdp');
  });
});

describe('CartService.getCart: combo toàn sàn (bundle)', () => {
  const row = {
    id: 'c1',
    couponCode: null,
    user: { tierId: null, phone: '0900000001', zaloId: 'z1' },
    items: [
      {
        id: 'ci-a',
        variationId: 'a',
        quantity: 2,
        variation: {
          isActive: true,
          productId: 'p-a',
          salePrice: null,
          retailPrice: 10000,
          stock: 5,
          name: 'a',
          product: {
            isActive: true,
            approvalStatus: 'APPROVED',
            name: 'SP a',
            slug: 'a',
            thumbnail: null,
          },
        },
      },
    ],
  };
  const build = (result: { total: number; perLine: Record<string, number> }) => {
    const computeWithGroups = jest.fn().mockResolvedValue({ groups: [], ...result });
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue(row),
      },
      order: { findFirst: jest.fn().mockResolvedValue(null) },
      membershipTier: { findUnique: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, config, flash, analytics, {
      computeWithGroups,
    } as unknown as ComboService);
    return { svc, computeWithGroups };
  };

  it('không có gian hàng ghi công vẫn hỏi combo (bundle áp cho mọi giỏ), kèm số lượng từng dòng', async () => {
    const { svc, computeWithGroups } = build({ total: 2000, perLine: { a: 2000 } });
    const cart = await svc.getCart('u1');
    expect(computeWithGroups).toHaveBeenCalledWith(
      null,
      [{ variationId: 'a', productId: 'p-a', total: 20000, quantity: 2 }],
      'u1',
    );
    expect(cart.comboDiscount).toBe(2000);
  });
});

describe('CartService: comboGroups, các combo đã khớp của giỏ (K5)', () => {
  const dbLine = (n: number) => ({
    id: `i${n}`,
    variationId: `v${n}`,
    quantity: 1,
    variation: {
      isActive: true,
      productId: `p${n}`,
      salePrice: null,
      retailPrice: 100_000,
      stock: 50,
      name: `PL ${n}`,
      product: {
        name: `SP ${n}`,
        slug: `sp-${n}`,
        thumbnail: null,
        isActive: true,
        approvalStatus: 'APPROVED',
      },
    },
  });
  const comboWith = (match: unknown) =>
    ({
      computeWithGroups: jest.fn().mockResolvedValue(match),
      computeForStorefront: jest.fn(),
    }) as unknown as ComboService;
  const cartOf = (comboSvc: ComboService, ids = [1, 2, 3], selection?: string[]) => {
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'c1', couponCode: null, items: ids.map(dbLine) }),
      },
    } as unknown as PrismaService;
    const svc = new CartService(prisma, coupons, config, flash, analytics, comboSvc);
    return selection ? svc.getCartSelection('u1', undefined, selection) : svc.getCart('u1');
  };
  const fuwa = {
    id: 'bundle:b1',
    kind: 'BUNDLE_PCT',
    title: 'Bộ giặt sạch Fuwa3e',
    discount: 65_250,
    variationIds: ['v1', 'v2'],
    keyVariationIds: ['v1', 'v2'],
  };

  it('trả nhóm với id dòng giỏ theo thứ tự giỏ; tổng nhóm bằng comboDiscount; dòng lẻ không thuộc nhóm nào', async () => {
    const cart = await cartOf(
      comboWith({ total: 65_250, perLine: { v1: 30_000, v2: 35_250 }, groups: [fuwa] }),
    );
    expect(cart.comboDiscount).toBe(65_250);
    expect(cart.comboGroups).toEqual([
      {
        id: 'bundle:b1',
        kind: 'BUNDLE_PCT',
        title: 'Bộ giặt sạch Fuwa3e',
        discount: 65_250,
        lineIds: ['i1', 'i2'],
        keyLineIds: ['i1', 'i2'],
      },
    ]);
    expect(cart.comboGroups.reduce((s, g) => s + g.discount, 0)).toBe(cart.comboDiscount);
    expect(cart.comboGroups.flatMap((g) => g.lineIds)).not.toContain('i3');
  });

  it('dòng khoá không nằm trong lineIds (sản phẩm chính của mua kèm) vẫn có trong keyLineIds', async () => {
    const addon = {
      id: 'bundle:a1',
      kind: 'ADDON',
      title: 'Mua kèm',
      discount: 11_000,
      variationIds: ['v2'],
      keyVariationIds: ['v1'],
    };
    const cart = await cartOf(
      comboWith({ total: 11_000, perLine: { v2: 11_000 }, groups: [addon] }),
    );
    expect(cart.comboGroups[0]).toMatchObject({ lineIds: ['i2'], keyLineIds: ['i1'] });
  });

  it('chọn một phần giỏ: máy chủ hỏi combo trên đúng các dòng đã chọn, nhóm chỉ nói về phần đó', async () => {
    const svc = comboWith({ total: 0, perLine: {}, groups: [] });
    const cart = await cartOf(svc, [1, 2, 3], ['i1', 'i3']);
    expect(cart).toMatchObject({ comboDiscount: 0, comboGroups: [] });
    const asked = (svc.computeWithGroups as jest.Mock).mock.calls[0]![1] as {
      variationId: string;
    }[];
    expect(asked.map((l) => l.variationId).sort()).toEqual(['v1', 'v3']);
  });

  it('nhóm tham chiếu dòng không còn trong giỏ bị bỏ, không làm giỏ lỗi', async () => {
    const stale = { ...fuwa, variationIds: ['vX'], keyVariationIds: ['vX'] };
    expect(
      (await cartOf(comboWith({ total: 0, perLine: {}, groups: [stale] }))).comboGroups,
    ).toEqual([]);
  });

  it('ComboService cũ không trả groups: giỏ vẫn chạy với comboGroups rỗng', async () => {
    const cart = await cartOf(comboWith({ total: 5_000, perLine: { v1: 5_000 } }));
    expect(cart).toMatchObject({ comboDiscount: 5_000, comboGroups: [] });
  });

  it('chỉ thêm số hiển thị: tạm tính và giảm không đổi so với trước khi có comboGroups', async () => {
    const cart = await cartOf(
      comboWith({ total: 65_250, perLine: { v1: 30_000, v2: 35_250 }, groups: [fuwa] }),
    );
    expect(cart).toMatchObject({
      subtotal: 300_000,
      comboDiscount: 65_250,
      discount: 0,
      itemCount: 3,
    });
  });
});

describe('CartService: Hộp Xanh (commerce.green_box_enabled)', () => {
  const dbLine = (
    n: number,
    o: {
      productId?: string;
      stock?: number;
      quantity?: number;
      storefrontId?: string | null;
      fulfilment?: string;
    } = {},
  ) => ({
    id: `i${n}`,
    variationId: `v${n}`,
    quantity: o.quantity ?? 1,
    variation: {
      isActive: true,
      productId: o.productId ?? `p${n}`,
      salePrice: null,
      retailPrice: 100_000,
      stock: o.stock ?? 50,
      name: `PL ${n}`,
      pancakeId: `pk-${n}`,
      product: {
        name: `SP ${n}`,
        slug: `sp-${n}`,
        thumbnail: null,
        isActive: true,
        approvalStatus: 'APPROVED',
        fulfilment: o.fulfilment ?? 'TUBU',
        storefrontId: o.storefrontId ?? null,
        storefront: o.storefrontId
          ? {
              title: 'Shop',
              ownerUserId: 'owner',
              type: 'PARTNER',
              ordersPausedAt: null,
              isPartner: true,
              owner: { role: 'MERCHANT', isBlocked: false },
            }
          : null,
      },
    },
  });
  const cfg = (on: boolean) =>
    ({
      get: async <T>(k: string, fb?: T): Promise<T> =>
        (k === 'shipping.first_order_free_enabled'
          ? false
          : k === 'commerce.green_box_enabled'
            ? on
            : fb) as T,
    }) as unknown as SystemConfigService;
  const build = (
    on: boolean,
    items: ReturnType<typeof dbLine>[],
    match: unknown = { total: 0, perLine: {}, groups: [] },
  ) => {
    const prisma = {
      cart: {
        update: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({ id: 'c1' }),
        findUnique: jest.fn().mockResolvedValue({ id: 'c1', couponCode: null, items }),
      },
    } as unknown as PrismaService;
    const comboSvc = {
      computeWithGroups: jest.fn().mockResolvedValue(match),
      computeForStorefront: jest.fn(),
    } as unknown as ComboService;
    return new CartService(prisma, coupons, cfg(on), flash, analytics, comboSvc);
  };

  it('cờ tắt: giỏ không có trường Hộp Xanh và tổng giảm như cũ, dù có 5 món đủ điều kiện', async () => {
    const cart = await build(
      false,
      [1, 2, 3, 4, 5].map((n) => dbLine(n)),
    ).getCart('u1');
    expect(cart).not.toHaveProperty('greenBox');
    expect(cart).not.toHaveProperty('greenBoxDiscount');
    expect(cart.comboDiscount).toBe(0);
  });

  it('cờ bật, 3 sản phẩm khác nhau: giảm 3% gộp vào comboDiscount, nhóm combo không đổi', async () => {
    const cart = await build(
      true,
      [1, 2, 3].map((n) => dbLine(n)),
    ).getCart('u1');
    expect(cart.greenBoxDiscount).toBe(9_000);
    expect(cart.comboDiscount).toBe(9_000);
    expect(cart.comboGroups).toEqual([]);
    expect(cart.greenBox).toEqual({
      items: 3,
      tier: { minItems: 3, pct: 3 },
      next: { minItems: 5, pct: 5 },
      tiers: [
        { minItems: 3, pct: 3 },
        { minItems: 5, pct: 5 },
        { minItems: 7, pct: 7 },
      ],
      discount: 9_000,
    });
  });

  it('cờ bật, chưa đủ bậc: có tiến độ, không giảm', async () => {
    const cart = await build(
      true,
      [1, 2].map((n) => dbLine(n)),
    ).getCart('u1');
    expect(cart.greenBoxDiscount).toBe(0);
    expect(cart.greenBox).toMatchObject({ items: 2, tier: null, next: { minItems: 3, pct: 3 } });
  });

  it('không đếm hàng đối tác, hàng gian hàng tự giao, dòng thiếu tồn và dòng đang có combo', async () => {
    const items = [
      dbLine(1),
      dbLine(2),
      dbLine(3, { storefrontId: 'sf' }),
      dbLine(4, { fulfilment: 'MERCHANT', storefrontId: 'sf' }),
      dbLine(5, { stock: 1, quantity: 2 }),
      dbLine(6),
    ];
    const match = {
      total: 5_000,
      perLine: { v6: 5_000 },
      groups: [
        {
          id: 'bundle:b',
          kind: 'BUNDLE_PCT',
          title: 'B',
          discount: 5_000,
          variationIds: ['v6'],
          keyVariationIds: ['v6'],
        },
      ],
    };
    const cart = await build(true, items, match).getCart('u1');
    expect(cart.greenBox?.items).toBe(2);
    expect(cart.greenBoxDiscount).toBe(0);
    expect(cart.comboDiscount).toBe(5_000);
  });

  it('phần chọn của giỏ tính Hộp Xanh trên đúng các dòng đã chọn', async () => {
    const svc = build(
      true,
      [1, 2, 3].map((n) => dbLine(n)),
    );
    const part = await svc.getCartSelection('u1', undefined, ['i1', 'i2']);
    expect(part.greenBox?.items).toBe(2);
    expect(part.greenBoxDiscount).toBe(0);
  });
});
