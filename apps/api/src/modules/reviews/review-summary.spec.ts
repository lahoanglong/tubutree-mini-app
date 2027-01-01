import { findTopReviews } from './review-sort';
import { publicReviewSummary } from './review-summary.public';
import { forbiddenPoint, needsSummary, parseSummary, pickForSummary, READ_MAX, type ReadableReview } from './review-summary.rules';
import { ReviewSummaryService } from './review-summary.service';

const review = (id: string, rating = 5, comment = `nhận xét ${id}`): ReadableReview => ({ id, rating, comment });
const READ = [review('a', 2), review('b', 3), review('c'), review('d')];
const reply = (praise: [string, number[]][], complaint: [string, number[]][]) =>
  JSON.stringify({ praise: praise.map(([text, reviews]) => ({ text, reviews })), complaint: complaint.map(([text, reviews]) => ({ text, reviews })) });

describe('tóm tắt đánh giá: luật', () => {
  it('đọc đánh giá thấp sao trước, bỏ câu chép giống hệt, có trần', () => {
    const many = Array.from({ length: 100 }, (_, i) => review(`r${i}`));
    expect(pickForSummary(many)).toHaveLength(READ_MAX);
    expect(pickForSummary([review('x'), review('low', 1), review('dup', 5, 'Nhận xét x')]).map((r) => r.id)).toEqual(['low', 'x']);
  });

  it('ý phải trỏ về ít nhất 2 đánh giá thật', () => {
    const points = parseSummary(reply([['Thơm nhẹ', [3, 4]], ['Giao nhanh', [3, 3, 99]]], [['Giá hơi cao', [1, 2]]]), READ);
    expect(points.map((p) => p.text)).toEqual(['Thơm nhẹ', 'Giá hơi cao']);
    expect(points[1]!.reviewIds).toEqual(['a', 'b']);
  });

  it('có đánh giá thấp sao mà mất ý chê thì bỏ cả bản', () => {
    expect(parseSummary(reply([['Thơm', [3, 4]], ['Giao nhanh', [3, 4]]], []), READ)).toEqual([]);
    expect(parseSummary('không phải json', READ)).toEqual([]);
    expect(parseSummary('null', READ)).toEqual([]);
  });

  it('lời chê bị lọc thì bỏ cả bản; lời khen đảo chữ kiểu chữa bệnh không đăng', () => {
    const read = [1, 2, 3, 4].map((n) => ({ id: `r${n}`, rating: n > 2 ? 4 : 5, comment: 'x' }));
    const praise = [
      { text: 'Giao nhanh', reviews: [1, 2] },
      { text: 'Đóng gói kỹ', reviews: [1, 2] },
    ];
    const lost = JSON.stringify({ praise, complaint: [{ text: 'Gây dị ứng', reviews: [3, 4] }] });
    expect(parseSummary(lost, read)).toEqual([]);
    for (const text of ['Mụn giảm rõ sau một tuần', 'Da bé sạch mụn', 'Gàu biến mất sau vài lần gội', 'Bé hết mẩn đỏ', 'Tóc bớt rụng, mọc tóc con']) {
      const out = parseSummary(JSON.stringify({ praise: [...praise.slice(0, 1), { text, reviews: [1, 2] }, praise[1]], complaint: [] }), read);
      expect([text, out.map((p) => p.text)]).toEqual([text, ['Giao nhanh', 'Đóng gói kỹ']]);
    }
  });

  it('cấm lời chữa bệnh, đường dẫn, số điện thoại', () => {
    for (const text of ['Trị mụn tốt', 'Diệt khuẩn sạch', 'Đỡ viêm da', 'Gọi 0912345678', 'Xem www.abc.vn']) expect(forbiddenPoint(text)).toBe(true);
    expect(forbiddenPoint('Giao hàng nhanh')).toBe(false);
    for (const text of ['Dùng vài lần là hết mụn', 'Bé hết rôm sảy sau vài ngày', 'Hết hăm tã', 'Nhắn 0912 345 678', 'Gọi 0912.345.678', 'Mua ở abc.vn rẻ hơn']) {
      expect([text, forbiddenPoint(text)]).toEqual([text, true]);
    }
  });

  it('tính lại khi thêm 5 đánh giá hoặc một đánh giá đã đọc bị ẩn', () => {
    const ids = (n: number) => new Set(Array.from({ length: n }, (_, i) => `r${i}`));
    expect(needsSummary(null, ids(9))).toBe(false);
    expect(needsSummary(null, ids(10))).toBe(true);
    expect(needsSummary({ textCount: 10, readIds: ['r0'] }, ids(14))).toBe(false);
    expect(needsSummary({ textCount: 10, readIds: ['r0'] }, ids(15))).toBe(true);
    expect(needsSummary({ textCount: 10, readIds: ['gone'] }, ids(12))).toBe(true);
  });
});

describe('tóm tắt đánh giá: đọc công khai', () => {
  const points = [
    { kind: 'praise', text: 'Thơm', reviewIds: ['c', 'd'] },
    { kind: 'complaint', text: 'Giá cao', reviewIds: ['a', 'b'] },
  ];
  const prisma = (visible: string[]) =>
    ({
      reviewSummary: { findUnique: async () => ({ points, readIds: ['a', 'b', 'c', 'd'] }) },
      review: { count: async () => 12, findMany: async () => visible.map((id) => ({ id })) },
    }) as never;
  const on = { get: async () => true } as never;

  it('số "từ N đánh giá" chỉ đếm đánh giá đã đọc còn hiện ở đúng món, không lớn hơn số đang hiện', async () => {
    const readIds = Array.from({ length: 30 }, (_, i) => `r${i}`);
    const rows = readIds.map((id, i) => ({ id, productId: i < 12 ? 'p' : 'khac', isVisible: i !== 11, comment: 'x' }));
    const match = (where: { productId: string; isVisible: boolean; id?: { in: string[] } }) =>
      rows.filter((r) => r.productId === where.productId && r.isVisible === where.isVisible && (!where.id || where.id.in.includes(r.id)));
    const db = {
      reviewSummary: { findUnique: async () => ({ points: [{ kind: 'praise', text: 'Thơm', reviewIds: ['r0', 'r1'] }], readIds }) },
      review: { count: async ({ where }: any) => match(where).length, findMany: async ({ where }: any) => match(where) },
    };
    const out = await publicReviewSummary(db as never, { get: async () => true } as never, 'p');
    expect(out?.basedOn).toBe(11);
  });

  it('cờ tắt thì không đọc gì', async () => {
    await expect(publicReviewSummary({} as never, { get: async () => false } as never, 'p')).resolves.toBeNull();
  });

  it('đủ hỗ trợ thì trả, ẩn đánh giá của ý chê thì bỏ cả khối', async () => {
    await expect(publicReviewSummary(prisma(['a', 'b', 'c', 'd']), on, 'p')).resolves.toEqual({ basedOn: 4, praise: ['Thơm'], complaint: ['Giá cao'] });
    await expect(publicReviewSummary(prisma(['b', 'c', 'd']), on, 'p')).resolves.toBeNull();
  });
});

describe('tóm tắt đánh giá: trần tiền', () => {
  it('hết trần ngày thì không gọi AI', async () => {
    const complete = jest.fn();
    const rows = Array.from({ length: 12 }, (_, i) => review(`r${i}`));
    const prisma = {
      review: { groupBy: async () => [{ productId: 'p' }], findMany: async () => rows },
      reviewSummary: { findUnique: async () => null },
      reviewSummaryRun: { count: async () => 0, aggregate: async () => ({ _sum: { costMicroUsd: 999_999 } }), create: jest.fn() },
      product: { findUnique: async () => ({ name: 'Nước rửa' }) },
    };
    const config = { get: async (key: string) => (key.endsWith('enabled') ? true : 1) };
    const service = new ReviewSummaryService(prisma as never, config as never, { modelId: () => 'claude-sonnet-5-5', complete } as never);
    await expect(service.run()).resolves.toEqual({ written: 0, stop: 'budget' });
    expect(complete).not.toHaveBeenCalled();
    expect(prisma.reviewSummaryRun.create).not.toHaveBeenCalled();
  });
});

describe('sắp xếp top: có ảnh trước, con trỏ qua hai nhóm', () => {
  const row = (id: string) => ({ id, helpfulCount: 0, createdAt: new Date('2026-12-01T00:00:00Z') });

  it('nhóm có ảnh chưa đủ trang thì nối nhóm không ảnh; con trỏ ghi đúng nhóm', async () => {
    const find = jest.fn().mockResolvedValueOnce([row('p1')]).mockResolvedValueOnce([row('n1'), row('n2')]);
    const out = await findTopReviews(find, {}, { id: 'photo' }, { id: 'nophoto' }, undefined, 3);
    expect(out.rows.map((r) => r.id)).toEqual(['p1', 'n1', 'n2']);
    expect(find.mock.calls[1]![2]).toBe(2);
    const next = jest.fn().mockResolvedValue([]);
    await findTopReviews(next, {}, { id: 'photo' }, { id: 'nophoto' }, out.cursorOf(out.rows[2]!), 3);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0]![0]).toMatchObject({ AND: [{}, { id: 'nophoto' }, expect.anything()] });
  });

  it('con trỏ sai khuôn thì 400', async () => {
    await expect(findTopReviews(jest.fn(), {}, {}, {}, 'xyz', 3)).rejects.toThrow('Con trỏ');
  });
});
