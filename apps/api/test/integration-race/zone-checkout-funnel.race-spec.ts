import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  buildZoneMaps,
  countZoneCheckoutFunnel,
} from '../../src/modules/analytics/zone-checkout-funnel';
import { createOrder, createUser, randCode } from './helpers';

/**
 * Phễu thanh toán theo khu trên Postgres THẬT: câu SQL (gom phiên một lượt, ghép `add_to_cart`/`order_placed` máy chủ theo tài khoản, khu của đơn
 * theo dòng hàng, phễu đóng) cho đúng số với bảy phiên dựng tay. Cửa sổ đặt ở năm 2031 để dữ liệu của spec khác (DB giữ giữa các lần chạy) không lọt vào.
 */
describe('countZoneCheckoutFunnel (real Postgres)', () => {
  const RUN = randCode(6).toLowerCase();
  const since = new Date('2031-03-01T00:00:00.000Z');
  const until = new Date('2031-03-02T00:00:00.000Z');
  const at = (min: number) => new Date(since.getTime() + min * 60_000);
  let prisma: PrismaService;
  const eventIds: string[] = [];
  const orderIds: string[] = [];
  const productIds: string[] = [];
  const userIds: string[] = [];

  const ev = (e: {
    name: string;
    sid?: string | null;
    platform?: string;
    userId?: string | null;
    min: number;
    props?: Record<string, unknown>;
  }): Prisma.AnalyticsEventCreateManyInput => {
    const eventId = `itzf-${RUN}-${randomUUID()}`;
    eventIds.push(eventId);
    return {
      eventId,
      eventName: e.name,
      occurredAt: at(e.min),
      receivedAt: at(e.min),
      sessionId: e.sid === undefined ? null : e.sid,
      userId: e.userId ?? null,
      platform: e.platform ?? 'web',
      props: (e.props ?? {}) as Prisma.InputJsonValue,
    };
  };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.analyticsEvent.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.variation.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it('đếm đúng số phiên tới từng bước của ba khu', async () => {
    const mk = (slug: string, sku: string) =>
      prisma.product.create({
        data: {
          brand: 'IT',
          slug,
          name: slug,
          description: 'IT',
          basePrice: 50_000,
          variations: {
            create: [{ sku, name: 'Mặc định', attributes: {}, retailPrice: 50_000, stock: 10 }],
          },
        },
        include: { variations: true },
      });
    const house = await mk(`itzf-binh-${RUN}`, `ITZF-H-${RUN}`);
    const food = await mk(`itzf-rau-${RUN}`, `CDL-ITZF${RUN}`);
    const flower = await mk(`itzf-hoa-${RUN}`, `ITZF-L-${RUN}`);
    const gift = await mk(`itzf-qua-${RUN}`, `ITZF-G-${RUN}`);
    productIds.push(house.id, food.id, flower.id, gift.id);
    const [hv, fv, lv, gv] = [house, food, flower, gift].map((p) => p.variations[0]!.id) as [
      string,
      string,
      string,
      string,
    ];

    // Khu Hoa theo gian hàng thật; dựng bảng tra từ đúng hình dữ liệu dịch vụ đọc (gian hàng hoa giả lập bằng trường storefront).
    const row = (p: typeof house, storefront: { slug: string } | null) => ({
      slug: p.slug,
      brand: p.brand,
      storefrontId: null,
      storefront,
      variations: p.variations.map((v) => ({ id: v.id, sku: v.sku })),
    });
    const maps = buildZoneMaps(
      [
        row(house, null),
        row(food, null),
        row(flower, { slug: 'la-vie-est-belle' }),
        row(gift, null),
      ],
      '',
    );
    expect([...maps.slugs].sort()).toEqual([food.slug, flower.slug].sort());

    const users = await Promise.all(Array.from({ length: 5 }, () => createUser(prisma)));
    userIds.push(...users.map((u) => u.id));
    const [u1, u2, u3, u4, u5] = users.map((u) => u.id) as [string, string, string, string, string];

    const order = async (userId: string, items: { variationId: string; isGift?: boolean }[]) => {
      const o = await createOrder(prisma, { userId });
      orderIds.push(o.id);
      await prisma.orderItem.createMany({
        data: items.map((it) => ({
          orderId: o.id,
          variationId: it.variationId,
          productName: 'IT',
          variationName: 'IT',
          unitPrice: 50_000,
          quantity: 1,
          total: 50_000,
          isGift: it.isGift ?? false,
        })),
      });
      return o.id;
    };
    const o1 = await order(u1, [{ variationId: fv }]);
    const o2 = await order(u4, [{ variationId: fv }, { variationId: gv, isGift: true }]);
    const o5 = await order(u5, [{ variationId: hv }]);

    const [A, B, C, D, E, F, G] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(
      (k) => `itzf-${k}-${RUN}`,
    ) as [string, string, string, string, string, string, string];
    await prisma.analyticsEvent.createMany({
      data: [
        // A (web, U1): xem Gia dụng + Thực phẩm, thêm giỏ Thực phẩm, báo giá food, bấm đặt, có đơn food → food 4, household 1.
        ev({
          name: 'product_viewed',
          sid: A,
          userId: u1,
          min: 10,
          props: { productSlug: house.slug },
        }),
        ev({
          name: 'product_viewed',
          sid: A,
          userId: u1,
          min: 11,
          props: { productSlug: food.slug },
        }),
        ev({
          name: 'pdp_action',
          sid: A,
          userId: u1,
          min: 12,
          props: { action: 'add_to_cart', productSlug: food.slug },
        }),
        ev({
          name: 'checkout_started',
          sid: A,
          userId: u1,
          min: 13,
          props: { entry: 'cart', itemCount: 1, zones: 'food' },
        }),
        ev({
          name: 'checkout_step',
          sid: A,
          userId: u1,
          min: 14,
          props: { step: 'place_order_click' },
        }),
        ev({ name: 'order_placed', userId: u1, platform: 'web', min: 14, props: { orderId: o1 } }),
        // B (Mini, U2): xem Gia dụng và Hoa, thêm Hoa từ thẻ sản phẩm (chỉ máy chủ ghi add_to_cart, không mã phiên) → flower 2, household 1.
        ev({
          name: 'product_viewed',
          sid: B,
          platform: 'miniapp',
          userId: u2,
          min: 20,
          props: { productSlug: house.slug },
        }),
        ev({
          name: 'product_viewed',
          sid: B,
          platform: 'miniapp',
          userId: u2,
          min: 21,
          props: { productSlug: flower.slug },
        }),
        ev({
          name: 'add_to_cart',
          userId: u2,
          platform: 'miniapp',
          min: 22,
          props: { variationId: lv, quantity: 1, addSource: 'card' },
        }),
        // C (web, khách vãng lai): mua ngay Thực phẩm, báo giá có cả hàng Gia dụng cũ trong giỏ → household 3, food 3; `zones` lạ bị bỏ.
        ev({ name: 'product_viewed', sid: C, min: 30, props: { productSlug: food.slug } }),
        ev({
          name: 'pdp_action',
          sid: C,
          min: 31,
          props: { action: 'buy_now', productSlug: food.slug },
        }),
        ev({
          name: 'checkout_started',
          sid: C,
          min: 32,
          props: { entry: 'buy_now', itemCount: 2, zones: 'household+food' },
        }),
        ev({
          name: 'checkout_started',
          sid: C,
          min: 33,
          props: { entry: 'buy_now', itemCount: 2, zones: 'bogus' },
        }),
        // D (web, U3): bắt đầu trước cửa sổ → không thuộc cửa sổ này.
        ev({ name: 'screen_viewed', sid: D, userId: u3, min: -60, props: { route: '/' } }),
        ev({
          name: 'product_viewed',
          sid: D,
          userId: u3,
          min: 5,
          props: { productSlug: food.slug },
        }),
        // E: chỉ có số đo tốc độ → không phải phiên mua.
        ev({
          name: 'web_vital',
          sid: E,
          min: 40,
          props: { name: 'LCP', value: 1200, route: '/', vp: 'm' },
        }),
        // F (Mini, U4): đơn có Thực phẩm + một dòng quà Gia dụng → food 4, quà không làm Gia dụng có đơn.
        ev({
          name: 'product_viewed',
          sid: F,
          platform: 'miniapp',
          userId: u4,
          min: 50,
          props: { productSlug: food.slug },
        }),
        ev({
          name: 'checkout_started',
          sid: F,
          platform: 'miniapp',
          userId: u4,
          min: 51,
          props: { entry: 'cart', itemCount: 1, zones: 'food' },
        }),
        ev({
          name: 'checkout_step',
          sid: F,
          platform: 'miniapp',
          userId: u4,
          min: 52,
          props: { step: 'place_order_click' },
        }),
        ev({
          name: 'order_placed',
          userId: u4,
          platform: 'miniapp',
          min: 52,
          props: { orderId: o2 },
        }),
        // G (web, U5): báo giá Hoa, có đơn Gia dụng nhưng không bấm Đặt hàng trong phiên (vd CTV đặt hộ) → flower 3, đơn không tính.
        ev({
          name: 'checkout_started',
          sid: G,
          userId: u5,
          min: 60,
          props: { entry: 'cart', itemCount: 1, zones: 'flower' },
        }),
        ev({ name: 'order_placed', userId: u5, platform: 'web', min: 61, props: { orderId: o5 } }),
      ],
    });

    const rows = await countZoneCheckoutFunnel(prisma, since, until, maps);
    expect(rows).toEqual([
      { zone: 'household', steps: { pdp_view: 3, add_to_cart: 1, address_ok: 1, order_placed: 0 } },
      { zone: 'food', steps: { pdp_view: 3, add_to_cart: 3, address_ok: 3, order_placed: 2 } },
      { zone: 'flower', steps: { pdp_view: 2, add_to_cart: 2, address_ok: 1, order_placed: 0 } },
    ]);

    // Môi trường chưa có hàng Thực phẩm, Hoa: tham số mảng rỗng vẫn chạy; trang SP, thêm giỏ, đơn đều về Gia dụng, chỉ bước báo giá còn theo `zones`.
    const bare = await countZoneCheckoutFunnel(prisma, since, until, {
      slugs: [],
      slugZones: [],
      variationIds: [],
      variationZones: [],
    });
    expect(bare.map((r) => r.zone)).toEqual(['household', 'food', 'flower']);
    expect(bare[0]!.steps.order_placed).toBe(2);
    expect(bare[1]!.steps.pdp_view).toBe(bare[1]!.steps.address_ok);
  });
});
