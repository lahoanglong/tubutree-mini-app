import { AdminService } from './admin.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ReviewImageAssessmentService } from '../reviews/review-image-assessment.service';

const tx = jest.fn((arr: Promise<unknown>[]) => Promise.all(arr));
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, rating: 5, comment: 'ok', imageVersions: ['https://img/a.jpg', 'k2'], videoUrl: null, isVisible: true, isVerified: true,
  createdAt: new Date('2026-10-01T00:00:00Z'), user: null, source: 'SHOPEE', externalAuthorName: 'a', sourceShopName: 'Tubu', variantLabel: null,
  product: { id: 'p1', name: 'Nước giặt Bạc hà 100ml', slug: 'giat', variations: [{ name: '100ml' }] }, ...over,
});

function mk(opts: { enabled?: boolean; aiIds?: string[]; labels?: Map<string, unknown[]>; inject?: boolean } = {}) {
  const suspectRows = [
    { id: 'r1', source: 'SHOPEE', variantLabel: 'Vệ sinh bồn cầu', product: { name: 'Nước giặt Bạc hà 100ml', variations: [] } },
    { id: 'r2', source: 'SHOPEE', variantLabel: 'Vệ sinh bồn cầu', product: { name: 'Nước giặt Bạc hà 100ml', variations: [] } },
  ];
  const pageFind = jest.fn().mockResolvedValue([row('r2')]);
  const review = {
    findMany: async (a: { select?: { imageVersions?: boolean } }) => (a.select?.imageVersions ? pageFind(a) : suspectRows),
    count: jest.fn().mockResolvedValue(1),
  };
  const prisma = { review, $queryRaw: jest.fn().mockResolvedValue([]), $transaction: tx } as unknown as PrismaService;
  const assess = {
    isEnabled: jest.fn(async () => opts.enabled ?? true),
    reviewIdsByLabel: jest.fn(async () => opts.aiIds ?? []),
    labelsForReviews: jest.fn(async () => opts.labels ?? new Map()),
  };
  const args: unknown[] = [prisma, {}, {}, {}, {}, {}, {}, {}, {}, {}, undefined, undefined];
  if (opts.inject !== false) args.push(assess as unknown as ReviewImageAssessmentService);
  const svc = new (AdminService as unknown as new (...a: unknown[]) => AdminService)(...args);
  return { svc, pageFind, assess };
}
const whereOf = (m: { pageFind: jest.Mock }) => m.pageFind.mock.calls[0]![0].where as { id?: { in: string[] } };

describe('AdminService.listReviews: hàng chờ nhãn AI (TB-79)', () => {
  it('cờ tắt: bộ lọc ai bị bỏ qua, không có khoá aiImages, không hỏi nhãn', async () => {
    const m = mk({ enabled: false, aiIds: ['r9'] });
    const out = await m.svc.listReviews(1, 20, undefined, undefined, undefined, false, false, 'any');
    expect(whereOf(m).id).toBeUndefined();
    expect(m.assess.reviewIdsByLabel).not.toHaveBeenCalled();
    expect(m.assess.labelsForReviews).not.toHaveBeenCalled();
    expect('aiImages' in (out.data[0] as object)).toBe(false);
  });
  it('không được tiêm dịch vụ: giống cờ tắt', async () => {
    const m = mk({ inject: false });
    const out = await m.svc.listReviews(1, 20, undefined, undefined, undefined, false, false, 'any');
    expect(whereOf(m).id).toBeUndefined();
    expect('aiImages' in (out.data[0] as object)).toBe(false);
  });
  it('chỉ lọc ai: where id IN các đánh giá có nhãn', async () => {
    const m = mk({ aiIds: ['r2', 'r9'] });
    await m.svc.listReviews(1, 20, undefined, undefined, undefined, false, false, 'unsuitable');
    expect(m.assess.reviewIdsByLabel).toHaveBeenCalledWith('unsuitable');
    expect(whereOf(m).id).toEqual({ in: ['r2', 'r9'] });
  });
  it('suspect + ai: gộp một danh sách, không trùng dòng', async () => {
    const m = mk({ aiIds: ['r2', 'r9'] });
    await m.svc.listReviews(1, 20, undefined, undefined, 'suspect', false, false, 'any');
    const ids = whereOf(m).id!.in;
    expect([...ids].sort()).toEqual(['r1', 'r2', 'r9']);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('ai + removed: giao nhau (lọc thu hẹp)', async () => {
    const m = mk({ aiIds: ['r2', 'r9'] });
    (m.svc as unknown as { prisma: { $queryRaw: jest.Mock } }).prisma.$queryRaw.mockResolvedValueOnce([{ reviewId: 'r9' }]);
    await m.svc.listReviews(1, 20, undefined, undefined, undefined, true, false, 'any');
    expect(whereOf(m).id).toEqual({ in: ['r9'] });
  });
  it('cờ bật: mỗi đánh giá có aiImages theo vị trí ảnh, chỉ kèm lý do và quyết định', async () => {
    const labels = new Map([['r2', [{ index: 1, aiVerdict: 'UNSUITABLE', aiReason: 'không phải sản phẩm', decision: null }]]]);
    const m = mk({ labels });
    const out = await m.svc.listReviews(1, 20);
    expect((out.data[0] as unknown as { aiImages: unknown[] }).aiImages).toEqual(labels.get('r2'));
    expect(m.assess.labelsForReviews).toHaveBeenCalledWith([{ id: 'r2', imageVersions: ['https://img/a.jpg', 'k2'] }]);
  });
  it('cờ bật nhưng đánh giá không có nhãn: aiImages là mảng rỗng', async () => {
    const out = await mk().svc.listReviews(1, 20);
    expect((out.data[0] as unknown as { aiImages: unknown[] }).aiImages).toEqual([]);
  });
});
