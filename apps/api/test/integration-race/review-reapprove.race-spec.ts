import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { ReviewsService } from '../../src/modules/reviews/reviews.service';
import { reviewMediaKey } from '../../src/modules/reviews/review-green-corner';
import { barrierOnFirstCalls, createOrder, createRealUser, randCode, summarize, warmPool } from './helpers';

/**
 * Góc Sống Xanh: admin ẩn đánh giá ảnh ngay trong hàng chờ (photoQueuedAt có, approvedAt null) rồi "Hiện lại" phải đi qua approve:
 * ghi approvedAt và thưởng Điểm Xanh đúng một lần dù bấm song song hay ẩn/hiện nhiều lần.
 */
describe('Review: hiện lại đánh giá ảnh chưa duyệt đi qua approve, thưởng đúng một lần (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let reviews: ReviewsService;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [SystemConfigService, AnalyticsEventsService, LoyaltyService, ReviewsService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    reviews = moduleRef.get(ReviewsService);
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Mặc định cấu hình thưởng (không ghi system_config): 50 Điểm Xanh/đánh giá ảnh (chủ chốt C5 20/12), trần 3 đánh giá/ngày.
  const REWARD = 50;

  async function hiddenInQueue(over: { approvedAt?: Date | null } = {}) {
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: { pancakeId: `it-rap-p-${tag}`, brand: 'IT', slug: `it-rap-${tag.toLowerCase()}`, name: `SP duyệt lại ${tag}`, description: 'IT', basePrice: 100_000 },
    });
    const v = await prisma.variation.create({
      data: { pancakeId: `it-rap-v-${tag}`, productId: p.id, sku: `RAP-${tag}`, name: 'Chai', attributes: {}, retailPrice: 100_000, salePrice: 100_000, stock: 9 },
    });
    const u = await createRealUser(prisma);
    const o = await createOrder(prisma, {
      userId: u.id,
      status: 'DELIVERED',
      items: { create: [{ variationId: v.id, productName: 'SP IT', variationName: 'Chai', unitPrice: 100_000, quantity: 1, total: 100_000 }] },
    });
    const review = await prisma.review.create({
      data: {
        userId: u.id,
        productId: p.id,
        orderId: o.id,
        rating: 5,
        comment: 'Đẹp',
        images: [`https://res.cloudinary.com/x/image/upload/v1/${tag}.jpg`],
        isVisible: false,
        awaitingApproval: false,
        photoQueuedAt: new Date('2026-12-01T02:00:00Z'),
        approvedAt: over.approvedAt ?? null,
        pointsEarned: over.approvedAt ? REWARD : 0,
        photoRewardPoints: over.approvedAt ? REWARD : 0,
      },
    });
    const key = reviewMediaKey(review.imageVersions, review.videoUrl);
    return { u, p, review, key };
  }

  const state = async (userId: string, reviewId: string) => {
    const [user, txs, row] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { pointsBalance: true } }),
      prisma.pointsTransaction.findMany({ where: { userId, refType: 'REVIEW', reason: { startsWith: 'REVIEW_PHOTO:' } } }),
      prisma.review.findUniqueOrThrow({ where: { id: reviewId } }),
    ]);
    return { balance: user.pointsBalance, txs, row };
  };

  it('(a) hiện lại đánh giá ảnh đã qua hàng chờ mà chưa duyệt → ghi approvedAt, thưởng một lần', async () => {
    const { u, review, key } = await hiddenInQueue();

    await expect(reviews.setVisibility(review.id, true, key)).resolves.toEqual({ ok: true, isVisible: true, alreadyApproved: false, rewardPoints: REWARD, rewardSkipped: null });

    const { balance, txs, row } = await state(u.id, review.id);
    expect(row.isVisible).toBe(true);
    expect(row.awaitingApproval).toBe(false);
    expect(row.approvedAt).not.toBeNull();
    expect(row.photoRewardPoints).toBe(REWARD);
    expect(row.pointsEarned).toBe(REWARD);
    expect(txs).toHaveLength(1);
    expect(txs[0]!.delta).toBe(REWARD);
    expect(txs[0]!.refId).toBe(review.id);
    expect(balance).toBe(REWARD);
  });

  it('(e) hai lần hiện lại song song cùng đọc dòng chưa duyệt → đúng 1 dòng sổ REVIEW_PHOTO, số dư +thưởng một lần, approvedAt có', async () => {
    const { u, review, key } = await hiddenInQueue();
    const gate = barrierOnFirstCalls(prisma.review, 'findUnique', 2);

    const res = summarize(await Promise.allSettled([reviews.setVisibility(review.id, true, key), reviews.setVisibility(review.id, true, key)]));
    gate.mockRestore();

    expect(res.errors).toEqual([]);
    const { balance, txs, row } = await state(u.id, review.id);
    expect(row.approvedAt).not.toBeNull();
    expect(row.isVisible).toBe(true);
    expect(txs).toHaveLength(1);
    expect(row.pointsEarned).toBe(REWARD);
    expect(balance).toBe(REWARD);
  });

  it('(f) đã duyệt rồi ẩn và hiện lại nhiều lần → không thưởng đôi, approvedAt giữ nguyên', async () => {
    const { u, review, key } = await hiddenInQueue();
    await reviews.setVisibility(review.id, true, key);
    const approvedAt = (await state(u.id, review.id)).row.approvedAt;

    for (let i = 0; i < 3; i++) {
      await reviews.setVisibility(review.id, false);
      await reviews.setVisibility(review.id, true, key);
    }

    const { balance, txs, row } = await state(u.id, review.id);
    expect(row.isVisible).toBe(true);
    expect(row.approvedAt).toEqual(approvedAt);
    expect(txs).toHaveLength(1);
    expect(balance).toBe(REWARD);
  });

  it('(b) đã có approvedAt từ trước (đã thưởng) → chỉ đặt isVisible, không thêm dòng sổ', async () => {
    const { u, review, key } = await hiddenInQueue({ approvedAt: new Date('2026-12-02T00:00:00Z') });

    await reviews.setVisibility(review.id, true, key);

    const { balance, txs, row } = await state(u.id, review.id);
    expect(row.isVisible).toBe(true);
    expect(row.approvedAt).toEqual(new Date('2026-12-02T00:00:00Z'));
    expect(txs).toHaveLength(0);
    expect(balance).toBe(0);
  });
});
