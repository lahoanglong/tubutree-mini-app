import { ReviewsService } from './reviews.service';
import { REVIEW_HELPFUL_ENABLED_KEY, REVIEW_SHOP_REPLY_ENABLED_KEY } from './review-feedback';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const T = new Date('2026-12-01T00:00:00.000Z');
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, rating: 5, comment: 'tốt', videoUrl: null, createdAt: T, ecoTags: [], imageVersions: [], source: 'APP', sourceShopName: null, variantLabel: null, externalReviewedAt: null,
  externalAuthorName: null, helpfulCount: 0, shopReplyText: null, shopReplyAt: null, user: { fullName: 'Nguyen Van A' }, ...over,
});
function setup(flags: Record<string, boolean>, rows = [row('r1', { helpfulCount: 7, shopReplyText: 'Cảm ơn bạn', shopReplyAt: T }), row('r2')]) {
  const findMany = jest.fn().mockResolvedValueOnce(rows).mockResolvedValue([]);
  const prisma = {
    product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
    review: { findMany, groupBy: jest.fn().mockResolvedValue([{ rating: 5, source: 'APP', _count: { _all: 2 } }]), count: jest.fn().mockResolvedValue(0) },
  } as unknown as PrismaService;
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k in flags ? flags[k] : fb)) } as unknown as SystemConfigService;
  const svc = new ReviewsService(prisma, { record: jest.fn(), recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService, {} as LoyaltyService, config);
  return { svc, findMany };
}

describe('ReviewsService.listByProduct: Hữu ích và trả lời của shop (W208)', () => {
  it('cả hai cờ tắt (mặc định): bản công khai y như trước, không có helpfulCount/shopReply/helpfulEnabled', async () => {
    const r = await setup({}).svc.listByProduct('tinh-dau');
    for (const it of r.items) {
      expect(it).not.toHaveProperty('helpfulCount');
      expect(it).not.toHaveProperty('shopReply');
    }
    expect(r).not.toHaveProperty('helpfulEnabled');
  });

  it('thứ tự helpful khi cờ tắt: quay về newest (không 400, con trỏ cũng là con trỏ newest)', async () => {
    const { svc, findMany } = setup({});
    await svc.listByProduct('tinh-dau', { sort: 'helpful' });
    expect((findMany.mock.calls[0]![0] as { orderBy: unknown }).orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });

  it('cờ Hữu ích bật: có số lượt ở từng dòng, helpfulEnabled, và nhận thứ tự helpful theo số lượt', async () => {
    const { svc, findMany } = setup({ [REVIEW_HELPFUL_ENABLED_KEY]: true });
    const r = await svc.listByProduct('tinh-dau', { sort: 'helpful' });
    expect((findMany.mock.calls[0]![0] as { orderBy: unknown }).orderBy).toEqual([{ helpfulCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]);
    expect(r.items.map((i) => (i as { helpfulCount?: number }).helpfulCount)).toEqual([7, 0]);
    expect(r).toMatchObject({ helpfulEnabled: true });
    expect(r.items[0]).not.toHaveProperty('shopReply');
  });

  it('cờ trả lời bật: câu trả lời hiện kèm tên "Tubu Tree" và mốc, chỉ ở dòng có trả lời; không có số lượt khi cờ Hữu ích tắt', async () => {
    const r = await setup({ [REVIEW_SHOP_REPLY_ENABLED_KEY]: true }).svc.listByProduct('tinh-dau');
    expect(r.items[0]).toMatchObject({ shopReply: { text: 'Cảm ơn bạn', at: T, author: 'Tubu Tree' } });
    expect(r.items[1]).not.toHaveProperty('shopReply');
    expect(r.items[0]).not.toHaveProperty('helpfulCount');
  });

  it('bản công khai không chứa trường cá nhân ("tôi đã bấm"): không có khoá liked/mine/helpedByMe ở bất kỳ dòng nào', async () => {
    const r = await setup({ [REVIEW_HELPFUL_ENABLED_KEY]: true, [REVIEW_SHOP_REPLY_ENABLED_KEY]: true }).svc.listByProduct('tinh-dau');
    for (const it of r.items) expect(Object.keys(it).filter((k) => /^(mine|liked|helped|helpedByMe|markedHelpful|isHelpful|helpful|viewerHelpful|myVote)$/i.test(k))).toEqual([]);
  });

  it('con trỏ trang kế của thứ tự helpful mang số lượt của dòng cuối', async () => {
    const many = Array.from({ length: 101 }, (_, i) => row(`r${i}`, { helpfulCount: 101 - i }));
    const { svc } = setup({ [REVIEW_HELPFUL_ENABLED_KEY]: true }, many);
    const r = await svc.listByProduct('tinh-dau', { sort: 'helpful' });
    expect(r.nextCursor).not.toBeNull();
    expect(Buffer.from(r.nextCursor!, 'base64url').toString()).toBe(`s:helpful|2|${T.getTime()}|r99`);
  });
});
