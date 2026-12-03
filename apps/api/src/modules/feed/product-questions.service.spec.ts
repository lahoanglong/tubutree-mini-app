import { NotFoundException } from '@nestjs/common';
import { ProductQuestionsService, QA_ENABLED_KEY, QA_MAX_ITEMS, pickAnswer, questionSnippet } from './product-questions.service';

type Cmt = { id: string; body: string; createdAt: Date; user: { role: string } };
const at = (m: number) => new Date(Date.UTC(2026, 11, 4, 3, m));
const c = (id: string, role: string, m: number, body = `trả lời ${id}`): Cmt => ({ id, body, createdAt: at(m), user: { role } });

function setup(opts: { enabled?: boolean; product?: unknown; posts?: unknown[]; total?: number } = {}) {
  const findMany = jest.fn(async () => opts.posts ?? []);
  const count = jest.fn(async () => opts.total ?? (opts.posts ?? []).length);
  const product = 'product' in opts ? opts.product : { id: 'p1', isActive: true, approvalStatus: 'APPROVED', storefrontId: null, categoryIds: [], name: 'Nước rửa chén' };
  const prisma = { product: { findFirst: jest.fn(async () => product) }, feedPost: { findMany, count } };
  const config = { get: jest.fn(async (_k: string, d: unknown) => (opts.enabled === undefined ? d : opts.enabled)) };
  return { svc: new ProductQuestionsService(prisma as never, config as never), prisma, findMany, count, config };
}
const post = (id: string, comments: Cmt[], over: Record<string, unknown> = {}) => ({
  id,
  title: `Câu hỏi ${id}`,
  body: 'Nội dung câu hỏi',
  createdAt: at(0),
  bestCommentId: null,
  comments,
  ...over,
});

describe('pickAnswer (câu trả lời hiển thị cho một câu hỏi)', () => {
  it('ưu tiên câu trả lời hay nhất người hỏi đã chọn', () => {
    const a = pickAnswer(post('q', [c('1', 'STAFF', 1), c('2', 'USER', 2)], { bestCommentId: '2' }));
    expect(a).toMatchObject({ body: 'trả lời 2', badge: null });
  });
  it('không có câu hay nhất: lấy câu trả lời đầu tiên của nhân viên (nhãn Chuyên gia)', () => {
    const a = pickAnswer(post('q', [c('1', 'USER', 1), c('2', 'STAFF', 2), c('3', 'ADMIN', 3)]));
    expect(a).toMatchObject({ body: 'trả lời 2', badge: 'EXPERT' });
  });
  it('không có nhân viên trả lời: lấy câu đầu tiên', () => {
    expect(pickAnswer(post('q', [c('1', 'USER', 1), c('2', 'USER', 2)]))).toMatchObject({ body: 'trả lời 1', badge: null });
  });
  it('không có bình luận: null', () => {
    expect(pickAnswer(post('q', []))).toBeNull();
  });
  it('câu hay nhất đã bị gỡ khỏi danh sách (ẩn mềm): quay về luật nhân viên/đầu tiên, không ném lỗi', () => {
    expect(pickAnswer(post('q', [c('1', 'USER', 1)], { bestCommentId: 'da-go' }))).toMatchObject({ body: 'trả lời 1' });
  });
  it('cắt câu trả lời dài ở 400 ký tự, không để lộ thông tin tác giả', () => {
    const a = pickAnswer(post('q', [c('1', 'STAFF', 1, 'x'.repeat(900))]))!;
    expect(a.body.length).toBeLessThanOrEqual(401);
    expect(Object.keys(a).sort()).toEqual(['badge', 'body', 'createdAt']);
  });
});

describe('questionSnippet', () => {
  it('cắt nội dung dài, gọn khoảng trắng', () => {
    expect(questionSnippet('  a   b\n c ')).toBe('a b c');
    expect(questionSnippet('y'.repeat(500)).length).toBeLessThanOrEqual(241);
  });
});

describe('ProductQuestionsService.forProduct', () => {
  it('cờ tắt (mặc định): trả rỗng, không đụng bảng bài viết', async () => {
    const { svc, findMany, count, config } = setup({ enabled: false });
    expect(await svc.forProduct('nuoc-rua-chen', 3)).toEqual({ enabled: false, total: 0, items: [] });
    expect(config.get).toHaveBeenCalledWith(QA_ENABLED_KEY, false);
    expect(findMany).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
  });

  it('mặc định tắt khi chưa đặt cờ', async () => {
    const { svc } = setup();
    expect((await svc.forProduct('x', 3)).enabled).toBe(false);
  });

  it('sản phẩm không công khai hay không có: 404 (kể cả khi cờ bật)', async () => {
    const { svc } = setup({ enabled: true, product: null });
    await expect(svc.forProduct('khong-co', 3)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('chỉ lấy câu hỏi đã đăng, gắn đúng món, còn ít nhất một câu trả lời chưa bị gỡ; không kèm tên người hỏi', async () => {
    const { svc, findMany, count } = setup({
      enabled: true,
      posts: [post('q1', [c('1', 'STAFF', 1), c('2', 'USER', 2)]), post('q2', [c('3', 'USER', 3)])],
      total: 7,
    });
    const r = await svc.forProduct('nuoc-rua-chen', 3);
    const where = (findMany.mock.calls[0] as unknown as [{ where: Record<string, unknown>; take: number }])[0].where;
    expect(where).toMatchObject({ kind: 'QUESTION', status: 'PUBLISHED', productTags: { some: { productId: 'p1' } }, comments: { some: { isRemoved: false } } });
    expect(count).toHaveBeenCalledWith({ where });
    expect(r.enabled).toBe(true);
    expect(r.total).toBe(7);
    expect(r.items.map((i) => [i.id, i.answerCount, i.answer.badge])).toEqual([['q1', 2, 'EXPERT'], ['q2', 1, null]]);
    expect(JSON.stringify(r)).not.toMatch(/userId|fullName|phone/);
  });

  it('bình luận đã gỡ không lọt vào kết quả: truy vấn bình luận lọc isRemoved=false', async () => {
    const { svc, findMany } = setup({ enabled: true, posts: [] });
    await svc.forProduct('x', 3);
    const select = (findMany.mock.calls[0] as unknown as [{ select: { comments: { where: unknown } } }])[0].select;
    expect(select.comments.where).toEqual({ isRemoved: false });
  });

  it(`giới hạn số câu: mặc định 3, tối đa ${QA_MAX_ITEMS}, tối thiểu 1, giá trị lạ về mặc định`, async () => {
    const { svc, findMany } = setup({ enabled: true });
    const takes: number[] = [];
    for (const n of [undefined, 99, 0, 2, Number.NaN]) {
      await svc.forProduct('x', n);
      takes.push((findMany.mock.calls.at(-1) as unknown as [{ take: number }])[0].take);
    }
    expect(takes).toEqual([3, QA_MAX_ITEMS, 1, 2, 3]);
  });

  it('bỏ câu hỏi mất hết bình luận giữa hai truy vấn (không trả câu thiếu trả lời)', async () => {
    const { svc } = setup({ enabled: true, posts: [post('q1', [])] });
    expect((await svc.forProduct('x', 3)).items).toEqual([]);
  });

  it('chỉ đọc: không ghi gì vào DB', async () => {
    const { svc, prisma } = setup({ enabled: true, posts: [post('q1', [c('1', 'USER', 1)])] });
    await svc.forProduct('x', 3);
    expect(Object.keys(prisma.feedPost).sort()).toEqual(['count', 'findMany']);
  });
});
