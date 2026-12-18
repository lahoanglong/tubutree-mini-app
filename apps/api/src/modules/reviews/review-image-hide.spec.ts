import { ReviewsService } from './reviews.service';
import { hiddenReviewImages } from './review-image-hide';
import { REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY } from './review-image-assessment.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const cfg = (on: boolean) => ({ get: jest.fn(async (k: string, fb?: unknown) => (k === REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY ? on : fb)) }) as unknown as SystemConfigService;

describe('hiddenReviewImages', () => {
  it('cờ tắt: không truy vấn, không ẩn gì', async () => {
    const findMany = jest.fn();
    const out = await hiddenReviewImages({ reviewImageAssessment: { findMany } } as never, cfg(false), ['r1']);
    expect(out.size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('cờ bật: chỉ hỏi ảnh bị người loại hoặc AI chê mà chưa người quyết, gom theo đánh giá', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { reviewId: 'r1', imageKey: 'k1' },
      { reviewId: 'r1', imageKey: 'k3' },
    ]);
    const out = await hiddenReviewImages({ reviewImageAssessment: { findMany } } as never, cfg(true), ['r1', 'r1', 'r2']);
    expect(findMany).toHaveBeenCalledWith({
      where: { reviewId: { in: ['r1', 'r2'] }, OR: [{ decision: 'REJECTED' }, { decision: null, aiVerdict: 'UNSUITABLE' }] },
      select: { reviewId: true, imageKey: true },
    });
    expect([...out.get('r1')!]).toEqual(['k1', 'k3']);
    expect(out.has('r2')).toBe(false);
  });
});

describe('ReviewsService.listByProduct: ẩn ảnh sai sản phẩm', () => {
  const T = new Date('2026-12-01T00:00:00.000Z');
  const row = { id: 'r1', rating: 5, comment: 'ok', videoUrl: null, createdAt: T, ecoTags: [], imageVersions: ['https://a/1.jpg', 'https://a/2.jpg', 'https://a/3.jpg'], source: 'SHOPEE', sourceShopName: 'Shop', variantLabel: null, externalReviewedAt: null, externalAuthorName: null, user: null, isVerified: false };
  function setup(on: boolean, hiddenKeys: string[]) {
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
      review: { findMany: jest.fn().mockResolvedValue([row]), groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(1) },
      reviewImageAssessment: { findMany: jest.fn().mockResolvedValue(hiddenKeys.map((imageKey) => ({ reviewId: 'r1', imageKey }))) },
    } as unknown as PrismaService;
    return new ReviewsService(prisma, { record: jest.fn(), recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService, {} as LoyaltyService, cfg(on));
  }

  it('ảnh bị loại biến mất khỏi dải ảnh và khỏi đánh giá, ảnh còn lại giữ nguyên thứ tự', async () => {
    const r = await setup(true, ['https://a/2.jpg']).listByProduct('x');
    expect(r.items[0]!.images).toEqual(['https://a/1.jpg', 'https://a/3.jpg']);
    expect(r.mediaGallery).toHaveLength(2);
  });

  it('cờ tắt: đủ 3 ảnh như trước', async () => {
    const r = await setup(false, ['https://a/2.jpg']).listByProduct('x');
    expect(r.items[0]!.images).toHaveLength(3);
    expect(r.mediaGallery).toHaveLength(3);
  });
});

describe('ReviewsService.importExternal: ngưỡng "có tâm"', () => {
  const item = (id: string, comment: string) => ({ productSlug: 'p', source: 'SHOPEE', sourceShopName: 'S', externalReviewId: id, externalAuthorName: '', rating: 5, comment }) as never;
  function setup() {
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', slug: 'p', name: 'P', variations: [] }]) },
      variation: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    return new ReviewsService(prisma, {} as AnalyticsEventsService, {} as LoyaltyService, cfg(false));
  }

  it('bình luận ngắn hơn ngưỡng (39 so với 40) bị bỏ qua kèm lý do, không ghi gì', async () => {
    const short = 'Tốt lắm shop ơi';
    const long = 'Mùi thơm dịu, giặt sạch, áo mềm hơn hẳn sau ba lần dùng, sẽ mua lại.';
    expect(long.length).toBeGreaterThanOrEqual(40);
    const r = await setup().importExternal([item('a', short), item('b', long.slice(0, 39))], new Date(), 40);
    expect(r.created).toBe(0);
    expect(r.skipped.map((s) => s.index)).toEqual([0, 1]);
    expect(r.skipped[0]!.reason).toContain('ngắn hơn 40 ký tự');
  });
});
