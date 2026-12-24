import { ReviewsService } from './reviews.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';

const analytics = { record: jest.fn().mockResolvedValue(undefined), recordBestEffort: jest.fn().mockResolvedValue(undefined) } as unknown as AnalyticsEventsService;
const loyalty = {} as LoyaltyService;
const existing = { id: 'old', userId: 'u1', productId: 'p1', orderId: 'o1', rating: 5, isVisible: true };

function setup(current: { rating: number; comment: string | null }) {
  const review = {
    findFirst: jest.fn().mockResolvedValue(existing),
    findMany: jest.fn().mockResolvedValue([{ orderId: 'o1' }]),
    update: jest.fn().mockResolvedValue({ ...existing, images: [], imageVersions: [] }),
    aggregate: jest.fn().mockResolvedValue({ _avg: { rating: 4 }, _count: 1 }),
  };
  const reviewHelpful = { deleteMany: jest.fn().mockResolvedValue({ count: 3 }) };
  const base = {
    product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', slug: 'tinh-dau' }), update: jest.fn() },
    variation: { findMany: jest.fn().mockResolvedValue([{ id: 'v1' }]) },
    order: { findMany: jest.fn().mockResolvedValue([{ id: 'o1', code: 'TB-1', deliveredAt: new Date() }]) },
    review,
    reviewHelpful,
    user: { findUnique: jest.fn().mockResolvedValue({ zaloId: '123456789', phone: null }) },
    pointsTransaction: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    returnRequestItem: { findMany: jest.fn().mockResolvedValue([]) },
    orderItem: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([{ imageVersions: [], videoUrl: null, isVisible: true, awaitingApproval: false, approvedAt: null, ...current }]),
    $transaction: jest.fn(),
  };
  const prisma = base as unknown as PrismaService;
  base.$transaction = jest.fn().mockImplementation(async (cb: (tx: unknown) => unknown) => cb(prisma));
  return { svc: new ReviewsService(prisma, analytics, loyalty), review, reviewHelpful };
}
const edit = (s: ReturnType<typeof setup>, dto: Record<string, unknown>) => s.svc.create('u1', 'tinh-dau', { orderId: 'o1', ...dto } as never);
const dataOf = (s: ReturnType<typeof setup>) => (s.review.update.mock.calls[0]![0] as { data: Record<string, unknown> }).data;

describe('sửa đánh giá: trả lời của shop và lượt Hữu ích (W208)', () => {
  it('đổi số sao: gỡ câu trả lời (về hàng chờ "Chưa trả lời"), xoá lượt Hữu ích, số đếm về 0', async () => {
    const s = setup({ rating: 1, comment: 'tệ' });
    await edit(s, { rating: 5, comment: 'tệ' });
    expect(dataOf(s)).toMatchObject({ rating: 5, shopReplyText: null, shopReplyAt: null, shopReplyById: null, helpfulCount: 0 });
    expect(s.reviewHelpful.deleteMany).toHaveBeenCalledWith({ where: { reviewId: 'old' } });
  });

  it('đổi chữ nhận xét: cũng gỡ trả lời và lượt Hữu ích (đánh giá nhiều lượt không thành quảng cáo mà vẫn đứng đầu)', async () => {
    const s = setup({ rating: 5, comment: 'rất tốt' });
    await edit(s, { rating: 5, comment: 'liên hệ mua rẻ' });
    expect(dataOf(s)).toMatchObject({ shopReplyText: null, helpfulCount: 0 });
    expect(s.reviewHelpful.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('chỉ đổi khoảng trắng đầu/cuối hoặc chỉ ảnh/thẻ: giữ nguyên trả lời và lượt', async () => {
    const s = setup({ rating: 5, comment: 'rất tốt' });
    await edit(s, { rating: 5, comment: '  rất tốt  ', images: ['x.jpg'] });
    expect(dataOf(s)).not.toHaveProperty('shopReplyText');
    expect(dataOf(s)).not.toHaveProperty('helpfulCount');
    expect(s.reviewHelpful.deleteMany).not.toHaveBeenCalled();
  });

  it('chữ cũ rỗng (null) và chữ mới rỗng: không đổi', async () => {
    const s = setup({ rating: 4, comment: null });
    await edit(s, { rating: 4 });
    expect(s.reviewHelpful.deleteMany).not.toHaveBeenCalled();
  });
});
