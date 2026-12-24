import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, type TestingModule } from '@nestjs/testing';
import type { ConfigService } from '@nestjs/config';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import type { Env } from '../../src/config/env.validation';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import { guestZaloId } from '../../src/modules/auth/device-id';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import { reviewMediaKey } from '../../src/modules/reviews/review-green-corner';
import { ReviewsService } from '../../src/modules/reviews/reviews.service';
import { GuestCheckoutService } from '../../src/modules/checkout/guest/guest-checkout.service';
import { GuestOrderReviewService } from '../../src/modules/checkout/guest/guest-order-review.service';
import { GUEST_ORDER_REVIEWS_ENABLED_KEY } from '../../src/modules/checkout/guest/guest-order-reviews';
import { barrierOnFirstCalls, createOrder, createRealUser, pinConfig, randCode, warmPool } from './helpers';

/**
 * Khách đặt không đăng nhập đánh giá món của đơn đã giao bằng mã đơn + khoá theo dõi, trên Postgres thật: ai ghi được, ghi mấy lần, có cộng điểm
 * không, tên hiện thế nào, và đánh giá nào được tính vào `appRating` (nguồn duy nhất của điểm sao khai với Google).
 */
describe('Đánh giá đơn khách vãng lai (real Postgres)', () => {
  const PHOTO = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]).toString('base64')}`;
  const GREEN_CORNER = 'reviews.green_corner_enabled';
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let reviews: ReviewsService;
  let guest: GuestCheckoutService;
  let svc: GuestOrderReviewService;
  let config: SystemConfigService;
  const restores: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [SystemConfigService, AnalyticsEventsService, LoyaltyService, ReviewsService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    config = moduleRef.get(SystemConfigService);
    reviews = moduleRef.get(ReviewsService);
    const env = { get: () => 'it-secret-guest-order-reviews' } as unknown as ConfigService<Env, true>;
    const none = {} as never;
    const auth = new AuthService(prisma, new JwtService(), env, none, none);
    guest = new GuestCheckoutService(prisma, none, auth, none, config, moduleRef.get(AnalyticsEventsService), env, none);
    svc = new GuestOrderReviewService(guest, reviews, config);
    restores.push(await pinConfig(prisma, GUEST_ORDER_REVIEWS_ENABLED_KEY, true));
    restores.push(await pinConfig(prisma, GREEN_CORNER, false));
  });

  afterAll(async () => {
    for (const restore of restores.reverse()) await restore();
    await moduleRef?.close();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const setFlag = (key: string, value: boolean) => config.set(key, value as never, 'it-guest-order-reviews');

  async function product() {
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: {
        pancakeId: `it-gr-p-${tag}`,
        brand: 'IT',
        slug: `it-gr-${tag.toLowerCase()}`,
        name: `SP ${tag}`,
        description: 'IT',
        basePrice: 100_000,
        variations: {
          create: ['a', 'b'].map((k) => ({ pancakeId: `it-gr-v${k}-${tag}`, sku: `GR${k}-${tag}`, name: `Chai ${k}`, attributes: {}, retailPrice: 100_000, stock: 9 })),
        },
      },
      include: { variations: { orderBy: { sku: 'asc' } } },
    });
    return { id: p.id, slug: p.slug, va: p.variations[0]!.id, vb: p.variations[1]!.id };
  }

  const line = (variationId: string, over: Record<string, unknown> = {}) => ({
    variationId,
    productName: 'SP IT',
    variationName: 'Chai',
    unitPrice: 100_000,
    quantity: 1,
    total: 100_000,
    ...over,
  });

  async function guestOrder(lines: ReturnType<typeof line>[], over: Record<string, unknown> = {}, recipient = 'Nguyễn Văn An') {
    const key = randomBytes(32).toString('base64url');
    const deviceId = `w_${randomBytes(24).toString('base64url')}`;
    const user = await prisma.user.create({ data: { zaloId: guestZaloId(deviceId), fullName: 'Khách', referralCode: `GR${randCode(10)}` } });
    const order = await createOrder(prisma, {
      userId: user.id,
      status: 'DELIVERED',
      deliveredAt: new Date(),
      guestPhone: '0912345678',
      guestTokenHash: sha(key),
      shippingAddress: { recipient, phone: '0912345678', ward: 'Phuong IT', province: 'Ha Noi', street: '1 Duong IT' },
      items: { create: lines },
      ...over,
    });
    return { user, order, key, deviceId };
  }

  async function approveReturn(order: { id: string; userId: string }, variationId: string) {
    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id, variationId } });
    await prisma.returnRequest.create({
      data: { orderId: order.id, userId: order.userId, reason: 'IT', status: 'APPROVED', items: { create: [{ orderItemId: item.id, quantity: 1 }] } },
    });
  }

  const rowsOf = (orderId: string) => prisma.review.findMany({ where: { orderId } });
  const appRating = async (slug: string) => (await new CatalogService(prisma).getBySlug(slug)).appRating;
  const pointsOf = async (userId: string) => ({
    balance: (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).pointsBalance,
    rows: await prisma.pointsTransaction.count({ where: { userId, refType: 'REVIEW' } }),
  });

  it('đơn đã giao, đúng khoá: một đánh giá hiện ngay, tên rút gọn, không cộng điểm, tính vào appRating', async () => {
    const p = await product();
    const { user, order, key } = await guestOrder([line(p.va)]);
    expect((await guest.track(order.code, key)).reviews).toEqual([{ slug: p.slug, productName: 'SP IT', state: 'OPEN' }]);

    expect(await svc.create(order.code, key, { slug: p.slug, rating: 4, comment: 'Thơm nhẹ' })).toEqual({ slug: p.slug, state: 'DONE', already: false });

    const [row] = await rowsOf(order.id);
    expect(row).toMatchObject({ userId: user.id, rating: 4, comment: 'Thơm nhẹ', source: 'APP', isVisible: true, pointsEarned: 0 });
    const list = await reviews.listByProduct(p.slug);
    expect(list.items[0]).toMatchObject({ author: 'An N.', verifiedPurchase: true });
    expect(JSON.stringify(list)).not.toContain('Nguyễn');
    expect(await pointsOf(user.id)).toEqual({ balance: 0, rows: 0 });
    expect(await appRating(p.slug)).toEqual({ average: 4, count: 1 });
    expect((await guest.track(order.code, key)).reviews).toEqual([{ slug: p.slug, productName: 'SP IT', state: 'DONE' }]);
  });

  it('tên người nhận là số điện thoại: hiện tên chung, không lộ số', async () => {
    const p = await product();
    const { order, key } = await guestOrder([line(p.va)], {}, '0912 345 678');
    await svc.create(order.code, key, { slug: p.slug, rating: 5 });
    expect((await reviews.listByProduct(p.slug)).items[0]!.author).toBe('Khách Tubu');
  });

  it('sai khoá, thiếu khoá, sai mã: cùng một 404, không ghi gì', async () => {
    const p = await product();
    const { order } = await guestOrder([line(p.va)]);
    const wrong = randomBytes(32).toString('base64url');
    const attempts: [string, string | undefined][] = [
      [order.code, wrong],
      [order.code, undefined],
      ['TUBUKHONGCO', wrong],
    ];
    const errors = await Promise.all(attempts.map(([c, k]) => svc.create(c, k, { slug: p.slug, rating: 5 }).catch((e: unknown) => e)));
    for (const e of errors) expect(e).toBeInstanceOf(NotFoundException);
    expect(new Set(errors.map((e) => (e as Error).message)).size).toBe(1);
    expect(await rowsOf(order.id)).toHaveLength(0);
  });

  it.each(['CONFIRMED', 'SHIPPING', 'RETURNED', 'CANCELLED'] as const)('đơn %s: không ghi được, trang theo dõi không mời', async (status) => {
    const p = await product();
    const { order, key } = await guestOrder([line(p.va)], { status });
    await expect(svc.create(order.code, key, { slug: p.slug, rating: 5 })).rejects.toBeInstanceOf(BadRequestException);
    expect(await rowsOf(order.id)).toHaveLength(0);
    expect(await guest.track(order.code, key)).not.toHaveProperty('reviews');
  });

  it('đơn chuyển sang trả hàng ngay sau lần đọc đầu: bị từ chối dưới khoá dòng đơn', async () => {
    const p = await product();
    const { order, key } = await guestOrder([line(p.va)]);
    const real = prisma.review.findFirst.bind(prisma.review);
    jest.spyOn(prisma.review, 'findFirst').mockImplementationOnce((async (args: never) => {
      await prisma.order.update({ where: { id: order.id }, data: { status: 'RETURNED' } });
      return real(args);
    }) as never);
    await expect(svc.create(order.code, key, { slug: p.slug, rating: 5 })).rejects.toBeInstanceOf(BadRequestException);
    expect(await rowsOf(order.id)).toHaveLength(0);
  });

  it('món đã trả hết trong đơn: không ghi; còn một phân loại chưa trả thì vẫn ghi được', async () => {
    const p = await product();
    const all = await guestOrder([line(p.va)]);
    await approveReturn(all.order, p.va);
    expect((await guest.track(all.order.code, all.key)).reviews).toEqual([]);
    await expect(svc.create(all.order.code, all.key, { slug: p.slug, rating: 5 })).rejects.toBeInstanceOf(BadRequestException);
    expect(await rowsOf(all.order.id)).toHaveLength(0);

    const part = await guestOrder([line(p.va), line(p.vb)]);
    await approveReturn(part.order, p.va);
    expect((await guest.track(part.order.code, part.key)).reviews).toEqual([{ slug: p.slug, productName: 'SP IT', state: 'OPEN' }]);
    await expect(svc.create(part.order.code, part.key, { slug: p.slug, rating: 5 })).resolves.toMatchObject({ already: false });
  });

  it('món không thuộc đơn, quà 0đ, món không có thật: không ghi', async () => {
    const [mine, other, gift] = await Promise.all([product(), product(), product()]);
    const { order, key } = await guestOrder([line(mine.va), line(gift.va, { isGift: true, unitPrice: 0, total: 0 })]);
    await expect(svc.create(order.code, key, { slug: other.slug, rating: 5 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create(order.code, key, { slug: gift.slug, rating: 5 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create(order.code, key, { slug: 'khong-co-mon-nay', rating: 5 })).rejects.toBeInstanceOf(NotFoundException);
    expect(await rowsOf(order.id)).toHaveLength(0);
    expect((await guest.track(order.code, key)).reviews!.map((r) => r.slug)).toEqual([mine.slug]);
  });

  it('khoá của đơn này không ghi được cho món chỉ có ở đơn khác của cùng trình duyệt', async () => {
    const [a, b] = await Promise.all([product(), product()]);
    const first = await guestOrder([line(a.va)]);
    await createOrder(prisma, { userId: first.user.id, status: 'DELIVERED', items: { create: [line(b.va)] } });
    await expect(svc.create(first.order.code, first.key, { slug: b.slug, rating: 5 })).rejects.toBeInstanceOf(BadRequestException);
    expect(await prisma.review.count({ where: { productId: b.id } })).toBe(0);
  });

  it('5 lần gửi đồng thời: đúng một đánh giá, các lần khác báo đã có và không đè nội dung', async () => {
    const p = await product();
    const { order, key } = await guestOrder([line(p.va), line(p.vb)]);
    const gate = barrierOnFirstCalls(prisma.review, 'findFirst', 5);
    const res = await Promise.all([1, 2, 3, 4, 5].map((rating) => svc.create(order.code, key, { slug: p.slug, rating, comment: `lần ${rating}` })));
    gate.mockRestore();
    expect(res.filter((r) => !r.already)).toHaveLength(1);
    const winner = res.findIndex((r) => !r.already) + 1;
    const rows = await rowsOf(order.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rating: winner, comment: `lần ${winner}` });
    expect(await svc.create(order.code, key, { slug: p.slug, rating: 1, comment: 'đè' })).toMatchObject({ already: true });
    expect((await rowsOf(order.id))[0]!.comment).toBe(`lần ${winner}`);
    expect(await appRating(p.slug)).toEqual({ average: winner, count: 1 });
  });

  it('có ảnh: luôn chờ duyệt (kể cả khi Góc Sống Xanh tắt), không vào danh sách và appRating; duyệt xong mới hiện và không cộng điểm', async () => {
    const p = await product();
    const { user, order, key } = await guestOrder([line(p.va)]);
    expect(await svc.create(order.code, key, { slug: p.slug, rating: 5, images: [PHOTO] })).toMatchObject({ state: 'PENDING', already: false });
    expect((await guest.track(order.code, key)).reviews![0]!.state).toBe('PENDING');
    expect((await reviews.listByProduct(p.slug)).count).toBe(0);
    expect(await appRating(p.slug)).toEqual({ average: 0, count: 0 });
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).reviewCount).toBe(0);

    const [row] = await rowsOf(order.id);
    await setFlag(GREEN_CORNER, true);
    try {
      expect(await reviews.approve(row!.id, reviewMediaKey(row!.imageVersions, null))).toMatchObject({ rewardPoints: 0, rewardSkipped: 'GUEST' });
    } finally {
      await setFlag(GREEN_CORNER, false);
    }
    expect(await pointsOf(user.id)).toEqual({ balance: 0, rows: 0 });
    expect(await appRating(p.slug)).toEqual({ average: 5, count: 1 });
  });

  it('đơn về tài khoản: đánh giá đi theo, hiện tên tài khoản, lần nhận đơn không cộng điểm; khoá cũ không ghi thêm được', async () => {
    const [a, b] = await Promise.all([product(), product()]);
    const { order, key, deviceId } = await guestOrder([line(a.va), line(b.va)]);
    await svc.create(order.code, key, { slug: a.slug, rating: 5 });
    const account = await createRealUser(prisma, { fullName: 'Trần Thị Bình' });
    expect(await guest.claim(account.id, deviceId)).toEqual({ claimed: 1 });

    const [row] = await rowsOf(order.id);
    expect(row).toMatchObject({ userId: account.id, pointsEarned: 0 });
    expect((await reviews.listByProduct(a.slug)).items[0]!.author).toBe('Bình T.');
    expect((await pointsOf(account.id)).rows).toBe(0);
    await expect(svc.create(order.code, key, { slug: b.slug, rating: 5 })).rejects.toBeInstanceOf(ForbiddenException);
    expect(await guest.track(order.code, key)).not.toHaveProperty('reviews');
    // Chủ tài khoản đánh giá món còn lại theo luật thường, trên chính đơn vừa nhận.
    await expect(reviews.create(account.id, b.slug, { rating: 5, orderId: order.id })).resolves.toMatchObject({ updated: false });
  });

  describe.each([false, true])('đường đánh giá thường (POST /products/:slug/reviews), Góc Sống Xanh %s', (greenCorner) => {
    beforeAll(() => setFlag(GREEN_CORNER, greenCorner));
    afterAll(() => setFlag(GREEN_CORNER, false));

    it('phiên khách gửi chỉ chữ: hiện ngay, không cộng điểm', async () => {
      const p = await product();
      const { user, order } = await guestOrder([line(p.va)]);
      const out = await reviews.create(user.id, p.slug, { rating: 5, comment: 'Thơm', orderId: order.id });
      expect(out).toMatchObject({ pointsEarned: 0, isVisible: true, awaitingApproval: false, updated: false });
      expect(await pointsOf(user.id)).toEqual({ balance: 0, rows: 0 });
    });

    it('can-review của phiên khách không hứa điểm', async () => {
      const p = await product();
      const { user } = await guestOrder([line(p.va)]);
      expect(await reviews.canReview(user.id, p.slug)).toMatchObject({ canReview: true, rewardAvailable: false, rewardUnavailableReason: 'GUEST' });
    });

    it('phiên khách gửi ảnh: chờ duyệt, duyệt xong mới hiện, cả hai lúc không cộng điểm', async () => {
      const p = await product();
      const { user, order } = await guestOrder([line(p.va)]);
      const out = await reviews.create(user.id, p.slug, { rating: 5, images: [PHOTO], orderId: order.id });
      expect(out).toMatchObject({ pointsEarned: 0, isVisible: false, awaitingApproval: true });
      expect((await reviews.listByProduct(p.slug)).count).toBe(0);
      const [row] = await rowsOf(order.id);
      expect(await reviews.approve(row!.id, reviewMediaKey(row!.imageVersions, null))).toMatchObject({ rewardPoints: 0, rewardSkipped: 'GUEST' });
      expect((await reviews.listByProduct(p.slug)).count).toBe(1);
      expect(await pointsOf(user.id)).toEqual({ balance: 0, rows: 0 });
    });

    it.each([true, false])('phiên khách không sửa được đánh giá đã gửi ở trang theo dõi đơn (gửi kèm đơn: %s)', async (withOrderId) => {
      const p = await product();
      const { user, order, key } = await guestOrder([line(p.va)]);
      await svc.create(order.code, key, { slug: p.slug, rating: 5, comment: 'bản đầu' });
      const before = await rowsOf(order.id);
      await expect(
        reviews.create(user.id, p.slug, { rating: 1, comment: 'đè', images: [PHOTO], ...(withOrderId ? { orderId: order.id } : {}) }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(await rowsOf(order.id)).toEqual(before);
    });

    it('phiên khách gửi 5 lần đồng thời: đúng một đánh giá, các lần thua không sửa đè', async () => {
      const p = await product();
      const { user, order } = await guestOrder([line(p.va)]);
      const gate = barrierOnFirstCalls(prisma.review, 'findFirst', 5);
      const res = await Promise.allSettled([1, 2, 3, 4, 5].map((rating) => reviews.create(user.id, p.slug, { rating, orderId: order.id })));
      gate.mockRestore();
      const winner = res.findIndex((r) => r.status === 'fulfilled') + 1;
      expect(res.filter((r) => r.status === 'rejected' && r.reason instanceof ForbiddenException)).toHaveLength(4);
      expect(await rowsOf(order.id)).toEqual([expect.objectContaining({ rating: winner, pointsEarned: 0 })]);
    });

    it.each([
      ['Zalo', () => ({})],
      ['email chưa xác minh SĐT', () => ({ zaloId: `email_${randCode(12)}` })],
    ])('tài khoản %s: điểm, ảnh và sửa như cũ; phản hồi không có guestAuthorName', async (_kind, over) => {
      const p = await product();
      const account = await createRealUser(prisma, over());
      const order = await createOrder(prisma, { userId: account.id, status: 'DELIVERED', deliveredAt: new Date(), items: { create: [line(p.va)] } });
      expect(await reviews.canReview(account.id, p.slug)).toMatchObject({ rewardAvailable: true, rewardUnavailableReason: null });
      const out = await reviews.create(account.id, p.slug, { rating: 5, images: [PHOTO], orderId: order.id });
      expect(out).toMatchObject({ pointsEarned: greenCorner ? 0 : 10_000, isVisible: !greenCorner, awaitingApproval: greenCorner });
      const edited = await reviews.create(account.id, p.slug, { rating: 4, images: [PHOTO], orderId: order.id });
      expect(edited).toMatchObject({ updated: true, rating: 4 });
      if (greenCorner) {
        const [row] = await rowsOf(order.id);
        expect((await reviews.approve(row!.id, reviewMediaKey(row!.imageVersions, null))).rewardPoints).toBeGreaterThan(0);
      }
      expect(out).not.toHaveProperty('guestAuthorName');
      expect(edited).not.toHaveProperty('guestAuthorName');
    });
  });

  it('tên người nhận viết liền một chữ dài: hiện tên chung', async () => {
    const p = await product();
    const { order, key } = await guestOrder([line(p.va)], {}, 'NguyenVanAn');
    await svc.create(order.code, key, { slug: p.slug, rating: 5 });
    expect((await reviews.listByProduct(p.slug)).items[0]!.author).toBe('Khách Tubu');
  });

  it('dòng khách bị khoá: không ghi, không mời', async () => {
    const p = await product();
    const { user, order, key } = await guestOrder([line(p.va)]);
    await prisma.user.update({ where: { id: user.id }, data: { isBlocked: true } });
    await expect(svc.create(order.code, key, { slug: p.slug, rating: 5 })).rejects.toBeInstanceOf(BadRequestException);
    expect(await guest.track(order.code, key)).not.toHaveProperty('reviews');
  });

  it('cờ tắt: đường ghi 404 dù khoá đúng, trang theo dõi không có trường mới', async () => {
    const p = await product();
    const { order, key } = await guestOrder([line(p.va)]);
    await setFlag(GUEST_ORDER_REVIEWS_ENABLED_KEY, false);
    try {
      await expect(svc.create(order.code, key, { slug: p.slug, rating: 5 })).rejects.toBeInstanceOf(NotFoundException);
      expect(await guest.track(order.code, key)).not.toHaveProperty('reviews');
      expect(await rowsOf(order.id)).toHaveLength(0);
    } finally {
      await setFlag(GUEST_ORDER_REVIEWS_ENABLED_KEY, true);
    }
  });
});
