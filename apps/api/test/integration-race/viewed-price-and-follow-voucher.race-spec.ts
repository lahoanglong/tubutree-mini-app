import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { ViewedPriceNoticeService, VIEWED_PRICE_NOTICE_TEMPLATE } from '../../src/modules/lifecycle/viewed-price-notice.service';
import { BrandFollowDigestService, BRAND_FOLLOW_VOUCHER_CODES_KEY } from '../../src/modules/lifecycle/brand-follow-digest.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createRealUser, createUser, pinConfig, randCode, warmPool } from './helpers';

/**
 * W193 trên Postgres THẬT: câu SQL thô của báo giá món chỉ xem (sự kiện `product_viewed` nối sản phẩm bằng slug, loại yêu thích và món đã mua) và đường
 * đọc mã cho người theo dõi nhãn (mã, ví `coupon_claims`, lượt dùng `coupon_redemptions`). Mock Prisma không bắt được lỗi tên cột/kiểu của câu thô.
 */
const DAY = 86_400_000;

describe('W193 trên Postgres thật', () => {
  let prisma: PrismaService;
  const tag = randCode(8);
  const brandIds: string[] = [];
  const productIds: string[] = [];
  const userIds: string[] = [];
  const couponIds: string[] = [];
  const restore: (() => Promise<void>)[] = [];
  let n = 0;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    // Cờ ẩn hàng hạn chế tắt: tên nhãn thử không liên quan nhóm hạn chế, và test tách riêng ca đó ở spec đơn vị.
    restore.push(await pinConfig(prisma, 'miniapp.hide_restricted_products', false));
  });

  afterAll(async () => {
    await prisma.analyticsEvent.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
    await prisma.notificationLog.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
    await prisma.couponRedemption.deleteMany({ where: { couponId: { in: couponIds } } }).catch(() => undefined);
    await prisma.couponClaim.deleteMany({ where: { couponId: { in: couponIds } } }).catch(() => undefined);
    await prisma.coupon.deleteMany({ where: { id: { in: couponIds } } }).catch(() => undefined);
    await prisma.wishlist.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
    await prisma.orderItem.deleteMany({ where: { order: { userId: { in: userIds } } } }).catch(() => undefined);
    await prisma.order.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
    await prisma.brandFollow.deleteMany({ where: { brandId: { in: brandIds } } }).catch(() => undefined);
    await prisma.variation.deleteMany({ where: { productId: { in: productIds } } }).catch(() => undefined);
    await prisma.product.deleteMany({ where: { id: { in: productIds } } }).catch(() => undefined);
    await prisma.brand.deleteMany({ where: { id: { in: brandIds } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
    for (const r of restore.reverse()) await r().catch(() => undefined);
    await prisma?.$disconnect();
  });

  async function brand() {
    const k = `${tag}-${++n}`;
    const b = await prisma.brand.create({ data: { slug: `w193-${k.toLowerCase()}`, name: `W193 ${k}`, isPublished: true } });
    brandIds.push(b.id);
    return b;
  }
  async function product(brandId: string | null, v: { retail: number; sale?: number | null; stock?: number } = { retail: 100_000, sale: 70_000 }) {
    const k = `${tag}-${++n}`;
    const p = await prisma.product.create({
      data: { pancakeId: `w193-p-${k}`, brand: 'IT', brandId, slug: `w193-sp-${k.toLowerCase()}`, name: `SP ${k}`, description: 'IT', basePrice: 100_000, isActive: true, approvalStatus: 'APPROVED', thumbnail: 'https://img.test/x.jpg' },
    });
    productIds.push(p.id);
    const variation = await prisma.variation.create({
      data: { pancakeId: `w193-v-${k}`, productId: p.id, sku: `W193-${k}`, name: 'Mặc định', attributes: {}, retailPrice: v.retail, salePrice: v.sale ?? null, stock: v.stock ?? 10, isActive: true },
    });
    return { p, variation };
  }
  async function user(real = true) {
    const u = real ? await createRealUser(prisma) : await createUser(prisma, { zaloId: `guest_${randCode(10)}` });
    userIds.push(u.id);
    return u;
  }
  async function viewed(userId: string, slug: string, daysAgo = 0, withUser = true) {
    await prisma.analyticsEvent.create({
      data: { eventId: `w193-${randCode(14)}`, eventName: 'product_viewed', occurredAt: new Date(Date.now() - daysAgo * DAY), userId: withUser ? userId : null, anonymousId: withUser ? null : `a-${randCode(6)}`, platform: 'web', props: { productSlug: slug } },
    });
  }

  describe('báo giá món chỉ xem', () => {
    let notify: jest.Mock;
    let svc: ViewedPriceNoticeService;
    beforeEach(() => {
      notify = jest.fn().mockResolvedValue(undefined);
      svc = new ViewedPriceNoticeService(prisma, new SystemConfigService(prisma), { notify } as unknown as NotificationsService);
    });
    const sentTo = (ids: string[]) => notify.mock.calls.filter((c) => ids.includes(c[0] as string));

    it('khách thật đã xem món đang giảm 30% nhận một tin nêu món đó; guest, sự kiện ẩn danh, xem quá 3 ngày, món không giảm đủ 10% thì không', async () => {
      const { p } = await product(null);
      const { p: low } = await product(null, { retail: 100_000, sale: 95_000 });
      const u = await user();
      const old = await user();
      const guest = await user(false);
      const anon = await user();
      await viewed(u.id, p.slug);
      await viewed(u.id, low.slug);
      await viewed(old.id, p.slug, 4);
      await viewed(guest.id, p.slug);
      await viewed(anon.id, p.slug, 0, false);
      await svc.processAll(new Date());
      const calls = sentTo([u.id, old.id, guest.id, anon.id]);
      expect(calls.map((c) => c[0])).toEqual([u.id]);
      expect(calls[0]![1]).toBe(VIEWED_PRICE_NOTICE_TEMPLATE);
      expect(calls[0]![2]).toMatchObject({ product: p.name, percent: '30', product_slug: p.slug, product_id: p.id });
      expect(calls[0]![3]).toMatchObject({ inAppOnly: true });
    });

    it('không báo món đã để vào yêu thích hoặc đã mua (đơn huỷ không tính là đã mua)', async () => {
      const { p: wished } = await product(null);
      const { p: bought, variation: bv } = await product(null);
      const { p: cancelled, variation: cv } = await product(null);
      const u = await user();
      await prisma.wishlist.create({ data: { userId: u.id, productId: wished.id } });
      const mkOrder = async (variationId: string, status: 'DELIVERED' | 'CANCELLED') => {
        const o = await prisma.order.create({
          data: { code: `W193${randCode(8)}`, userId: u.id, status, type: 'RETAIL', paymentMethod: 'COD', paymentStatus: 'PAID', subtotal: 70_000, total: 70_000, shippingAddress: {}, items: { create: [{ variationId, productName: 'IT', variationName: 'IT', unitPrice: 70_000, quantity: 1, total: 70_000 }] } },
        });
        return o;
      };
      await mkOrder(bv.id, 'DELIVERED');
      await mkOrder(cv.id, 'CANCELLED');
      for (const x of [wished, bought, cancelled]) await viewed(u.id, x.slug);
      await svc.processAll(new Date());
      expect(sentTo([u.id]).map((c) => (c[2] as Record<string, string>).product_id)).toEqual([cancelled.id]);
    });

    it('món hết hàng hoặc giá bất thường không báo; món đã báo trong 14 ngày (nhật ký thật) không báo lại', async () => {
      const { p: oos } = await product(null, { retail: 100_000, sale: 50_000, stock: 0 });
      const { p: weird } = await product(null, { retail: 880, sale: 100 });
      const { p: ok } = await product(null);
      const u = await user();
      for (const x of [oos, weird, ok]) await viewed(u.id, x.slug);
      await svc.processAll(new Date());
      expect(sentTo([u.id]).map((c) => (c[2] as Record<string, string>).product_id)).toEqual([ok.id]);
      await prisma.notificationLog.create({ data: { userId: u.id, channel: 'INAPP', templateCode: VIEWED_PRICE_NOTICE_TEMPLATE, status: 'SENT', payload: { body: 'x', data: { product_id: ok.id } }, sentAt: new Date() } });
      notify.mockClear();
      await svc.processAll(new Date());
      expect(sentTo([u.id])).toEqual([]);
      // Món đã báo bị loại ngay trong SQL (không chiếm trần dòng): quá 14 ngày thì được báo lại.
      await prisma.notificationLog.updateMany({ where: { userId: u.id, templateCode: VIEWED_PRICE_NOTICE_TEMPLATE }, data: { sentAt: new Date(Date.now() - 15 * DAY) } });
      await svc.processAll(new Date());
      expect(sentTo([u.id]).map((c) => (c[2] as Record<string, string>).product_id)).toEqual([ok.id]);
    });
  });

  describe('mã cho người theo dõi nhãn', () => {
    let notify: jest.Mock;
    let svc: BrandFollowDigestService;
    beforeEach(async () => {
      notify = jest.fn().mockResolvedValue(undefined);
      svc = new BrandFollowDigestService(prisma, new SystemConfigService(prisma), { notify } as unknown as NotificationsService);
    });
    async function coupon(over: Record<string, unknown> = {}) {
      const c = await prisma.coupon.create({
        data: { code: `W193${randCode(8)}`, type: 'PERCENT', value: 10, startAt: new Date(Date.now() - DAY), endAt: new Date(Date.now() + 5 * DAY), scope: 'CLAIM', usageLimit: 100, perUserLimit: 1, ...over } as never,
      });
      couponIds.push(c.id);
      return c;
    }
    async function follower(brandId: string) {
      const u = await user();
      await prisma.brandFollow.create({ data: { userId: u.id, brandId } });
      return u;
    }
    async function withVoucher<T>(slug: string, code: string, fn: () => Promise<T>) {
      const undo = await pinConfig(prisma, BRAND_FOLLOW_VOUCHER_CODES_KEY, { [slug]: code });
      try {
        return await fn();
      } finally {
        await undo();
      }
    }

    it('người theo dõi nhận một tin nêu mã; đã nhận vào ví, đã dùng hết lượt hoặc đã được nêu một lần thì không nhận lại', async () => {
      const b = await brand();
      const c = await coupon();
      const fresh = await follower(b.id);
      const claimed = await follower(b.id);
      const used = await follower(b.id);
      await prisma.couponClaim.create({ data: { couponId: c.id, userId: claimed.id } });
      await prisma.couponRedemption.create({ data: { couponId: c.id, userId: used.id } });
      await withVoucher(b.slug, c.code, async () => {
        await svc.processAll(new Date());
        const calls = notify.mock.calls.filter((x) => [fresh.id, claimed.id, used.id].includes(x[0] as string));
        expect(calls.map((x) => x[0])).toEqual([fresh.id]);
        expect(calls[0]![2]).toMatchObject({ coupon_ids: c.id, brand_slug: b.slug });
        expect((calls[0]![2] as Record<string, string>).summary).toContain(`mã ${c.code} giảm 10%`);
        // Nhật ký thật của lần này: lần chạy sau không nêu lại, kể cả sau hơn 7 ngày.
        await prisma.notificationLog.create({ data: { userId: fresh.id, channel: 'INAPP', templateCode: 'BRAND_FOLLOW_DIGEST', status: 'SENT', payload: { body: 'x', data: { coupon_ids: c.id, product_ids: '' } }, sentAt: new Date(Date.now() - 30 * DAY) } });
        notify.mockClear();
        await svc.processAll(new Date());
        expect(notify.mock.calls.filter((x) => x[0] === fresh.id)).toEqual([]);
      });
    });

    it('mã hết hạn, đã tắt, hết lượt dùng chung, scope không phù hợp hoặc chỉ cho khách mới thì không nêu', async () => {
      const b = await brand();
      const u = await follower(b.id);
      const bads = [
        { endAt: new Date(Date.now() - 1000) },
        { startAt: new Date(Date.now() + DAY) },
        { isActive: false },
        { usageLimit: 3, usedCount: 3 },
        { scope: 'TIER' },
        { scope: 'PUBLIC' },
        { newCustomerOnly: true },
        { batch: `w193-${tag}` },
        { applyTo: { productIds: ['x'] } },
        { usageLimit: null },
      ];
      for (const over of bads) {
        const c = await coupon(over);
        await withVoucher(b.slug, c.code, async () => {
          notify.mockClear();
          await svc.processAll(new Date());
          expect(notify.mock.calls.filter((x) => x[0] === u.id)).toEqual([]);
        });
      }
    });

    it('mã CLAIM đã đủ người nhận (dù mới dùng ít) không được nêu: ai gõ ở giỏ cũng bị từ chối; còn một chỗ thì vẫn nêu', async () => {
      const b = await brand();
      const u = await follower(b.id);
      const c = await coupon({ usageLimit: 2 });
      const others = [await user(), await user()];
      await withVoucher(b.slug, c.code, async () => {
        await prisma.couponClaim.create({ data: { couponId: c.id, userId: others[0]!.id } });
        notify.mockClear();
        await svc.processAll(new Date());
        expect(notify.mock.calls.filter((x) => x[0] === u.id).length).toBe(1);
        await prisma.couponClaim.create({ data: { couponId: c.id, userId: others[1]!.id } });
        notify.mockClear();
        await svc.processAll(new Date());
        expect(notify.mock.calls.filter((x) => x[0] === u.id)).toEqual([]);
      });
    });

    it('cấu hình viết thường vẫn khớp mã lưu in hoa', async () => {
      const b = await brand();
      const u = await follower(b.id);
      const c = await coupon();
      await withVoucher(b.slug, c.code.toLowerCase(), async () => {
        await svc.processAll(new Date());
        expect(notify.mock.calls.filter((x) => x[0] === u.id).length).toBe(1);
      });
    });
  });
});
