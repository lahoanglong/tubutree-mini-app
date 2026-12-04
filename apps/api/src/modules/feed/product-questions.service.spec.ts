import { NotFoundException } from '@nestjs/common';
import { DEFAULT_ANSWER_POLICY, ProductQuestionsService, QA_CUSTOMER_ANSWERS_KEY, QA_ENABLED_KEY, QA_EXPERT_GROUPS_KEY, QA_MAX_ITEMS, isQaExpert, pickAnswer } from './product-questions.service';

interface Cmt {
  id: string;
  userId: string;
  body: string;
  createdAt: Date;
  user: { role: string; staffPermissions?: string[] };
}
const at = (m: number) => new Date(Date.UTC(2026, 11, 4, 3, m));
const c = (id: string, role: string, m: number, body = `trả lời ${id}`, userId = `u-${id}`): Cmt => ({ id, userId, body, createdAt: at(m), user: { role, ...(role === 'STAFF' ? { staffPermissions: ['CSKH'] } : {}) } });
const post = (id: string, comments: Cmt[], over: Record<string, unknown> = {}) => ({
  id,
  userId: 'asker',
  title: `Câu hỏi ${id}`,
  body: 'Nội dung câu hỏi',
  createdAt: at(0),
  bestCommentId: null,
  comments,
  _count: { comments: comments.length },
  ...over,
});

function setup(opts: { enabled?: boolean; publicPreview?: boolean; product?: unknown; posts?: unknown[]; total?: number } = {}) {
  const findMany = jest.fn(async () => opts.posts ?? []);
  const product = 'product' in opts ? opts.product : { id: 'p1' };
  const findFirst = jest.fn(async () => product);
  const prisma = { product: { findFirst }, feedPost: { findMany } };
  const values: Record<string, unknown> = { [QA_ENABLED_KEY]: opts.enabled ?? false, 'community.public_preview': opts.publicPreview ?? true };
  const config = { get: jest.fn(async (k: string, d: unknown) => (k in values ? values[k] : d)) };
  return { svc: new ProductQuestionsService(prisma as never, config as never), findMany, findFirst, config };
}
const firstCall = <T,>(m: jest.Mock): T => (m.mock.calls[0] as unknown as [T])[0];

describe('pickAnswer (câu trả lời được lên trang bán hàng)', () => {
  it('mặc định câu "hay nhất" của KHÁCH không lên trang (chưa có cơ chế duyệt): lấy câu chuyên gia, hoặc null', () => {
    expect(pickAnswer(post('q', [c('1', 'STAFF', 1), c('2', 'USER', 2)], { bestCommentId: '2' }))).toMatchObject({ body: 'trả lời 1', badge: 'EXPERT' });
    expect(pickAnswer(post('q', [c('2', 'USER', 2)], { bestCommentId: '2' }))).toBeNull();
  });

  it('cờ khách bật (catalog.qa_customer_answers_enabled): câu "hay nhất" của khách lên như trước, không nhãn', () => {
    const on = { ...DEFAULT_ANSWER_POLICY, customerAnswers: true };
    expect(pickAnswer(post('q', [c('1', 'STAFF', 1), c('2', 'USER', 2)], { bestCommentId: '2' }), undefined, on)).toMatchObject({ body: 'trả lời 2', badge: null });
  });

  it('chỉ ADMIN hoặc STAFF có nhóm trong cấu hình là chuyên gia; STAFF không nhóm (thu ngân) hoặc nhóm khác thì không', () => {
    const groups = ['CSKH', 'MARKETING'];
    expect(isQaExpert({ role: 'ADMIN' }, groups)).toBe(true);
    expect(isQaExpert({ role: 'STAFF', staffPermissions: ['MARKETING'] }, groups)).toBe(true);
    expect(isQaExpert({ role: 'STAFF', staffPermissions: [] }, groups)).toBe(false);
    expect(isQaExpert({ role: 'STAFF' }, groups)).toBe(false);
    expect(isQaExpert({ role: 'STAFF', staffPermissions: ['KHO'] }, groups)).toBe(false);
    expect(isQaExpert({ role: 'USER', staffPermissions: ['CSKH'] }, groups)).toBe(false);
    const cashier = { ...c('1', 'STAFF', 1), user: { role: 'STAFF', staffPermissions: [] } };
    expect(pickAnswer(post('q', [cashier]))).toBeNull();
  });

  it('không có câu hay nhất: lấy câu đầu tiên của nhân viên (nhãn Chuyên gia)', () => {
    const a = pickAnswer(post('q', [c('1', 'USER', 1), c('2', 'STAFF', 2), c('3', 'ADMIN', 3)]));
    expect(a).toMatchObject({ body: 'trả lời 2', badge: 'EXPERT' });
  });

  it('bình luận của người lạ KHÔNG tự thành câu trả lời (bình luận không qua duyệt): null', () => {
    expect(pickAnswer(post('q', [c('1', 'USER', 1), c('2', 'USER', 2)]))).toBeNull();
  });

  it('không có bình luận: null', () => {
    expect(pickAnswer(post('q', []))).toBeNull();
  });

  it('câu do chính người hỏi viết không tính, kể cả khi họ tự chọn làm "hay nhất"', () => {
    const own = c('1', 'USER', 1, 'tự trả lời', 'asker');
    expect(pickAnswer(post('q', [own], { bestCommentId: '1' }))).toBeNull();
    const staffOwn = c('2', 'STAFF', 2, 'nhân viên hỏi rồi tự đáp', 'asker');
    expect(pickAnswer(post('q', [staffOwn]))).toBeNull();
  });

  it('câu hay nhất đã bị gỡ khỏi danh sách (ẩn mềm): quay về câu nhân viên hoặc null, không ném lỗi', () => {
    expect(pickAnswer(post('q', [c('1', 'USER', 1)], { bestCommentId: 'da-go' }))).toBeNull();
    expect(pickAnswer(post('q', [c('1', 'STAFF', 1)], { bestCommentId: 'da-go' }))).toMatchObject({ body: 'trả lời 1' });
  });

  it('câu dính từ cấm hay link lạ bị bỏ; còn câu nhân viên khác sạch thì lấy câu đó', () => {
    const dirty = c('1', 'STAFF', 1, 'Mua rẻ hơn tại http://xyz.vn, gọi ngay');
    const clean = c('2', 'STAFF', 2, 'Dùng được cho bình sữa ạ.');
    expect(pickAnswer(post('q', [dirty]))).toBeNull();
    expect(pickAnswer(post('q', [dirty, clean]))).toMatchObject({ body: 'Dùng được cho bình sữa ạ.' });
  });

  it('câu hỏi sửa SAU khi câu trả lời được viết: không ghép lên trang (trả lời cho câu hỏi khác); sửa TRƯỚC thì vẫn lên', () => {
    const answer = c('1', 'STAFF', 10, 'Được, an toàn ạ.');
    expect(pickAnswer(post('q', [answer], { editedAt: at(20) }))).toBeNull();
    expect(pickAnswer(post('q', [answer], { editedAt: at(5) }))).toMatchObject({ body: 'Được, an toàn ạ.' });
    expect(pickAnswer(post('q', [answer], { editedAt: null }))).toMatchObject({ badge: 'EXPERT' });
    const best = c('2', 'USER', 10, 'Dùng tốt.');
    expect(pickAnswer(post('q', [best], { bestCommentId: '2', editedAt: at(20) }))).toBeNull();
  });

  it('câu "hay nhất" của khách mang tên miền trần hoặc link nhóm Zalo bị loại; câu nhân viên vẫn lên', () => {
    const on = { ...DEFAULT_ANSWER_POLICY, customerAnswers: true };
    for (const body of ['Rẻ hơn 30% ở shopabc.vn', 'Vào nhóm zalo.me/g/abcd nhé', 'xem shop-xyz.com']) {
      expect({ body, answer: pickAnswer(post('q', [c('1', 'USER', 1, body)], { bestCommentId: '1' }), undefined, on) }).toEqual({ body, answer: null });
    }
    expect(pickAnswer(post('q', [c('1', 'USER', 1, 'Dùng tốt, mình dùng 2 tháng.')], { bestCommentId: '1' }), undefined, on)).toMatchObject({ badge: null });
    expect(pickAnswer(post('q', [c('1', 'STAFF', 1, 'Xem thêm ở tubutree.com ạ.')]))).toMatchObject({ badge: 'EXPERT' });
  });

  it('che số điện thoại và email trong câu trả lời, cắt dài 400 ký tự, không lộ tác giả', () => {
    const a = pickAnswer(post('q', [c('1', 'STAFF', 1, 'Gọi 0987 654 321 hoặc mail lan@tubu.vn nhé')]))!;
    expect(a.body).not.toMatch(/0987|lan@tubu/);
    const long = pickAnswer(post('q', [c('2', 'STAFF', 1, 'x'.repeat(900))]))!;
    expect(long.body.length).toBeLessThanOrEqual(401);
    expect(Object.keys(a).sort()).toEqual(['badge', 'body', 'createdAt']);
  });
});

describe('ProductQuestionsService.forProduct', () => {
  it('cờ tắt (mặc định): trả rỗng, không đụng sản phẩm hay bài viết', async () => {
    const { svc, findMany, findFirst, config } = setup({ enabled: false });
    expect(await svc.forProduct('nuoc-rua-chen', 3)).toEqual({ enabled: false, total: 0, items: [] });
    expect(config.get).toHaveBeenCalledWith(QA_ENABLED_KEY, false);
    expect(findFirst).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('mặc định tắt khi chưa đặt cờ', async () => {
    const { svc } = setup();
    expect((await svc.forProduct('x', 3)).enabled).toBe(false);
  });

  it('cộng đồng tắt xem trước công khai (community.public_preview): khối cũng tắt', async () => {
    const { svc, findMany } = setup({ enabled: true, publicPreview: false, posts: [post('q', [c('1', 'STAFF', 1)])] });
    expect(await svc.forProduct('x', 3)).toEqual({ enabled: false, total: 0, items: [] });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('sản phẩm không công khai hay không có: 404, và điều kiện tìm sản phẩm thật sự chứa slug + isActive + APPROVED (kể cả nhánh kênh Mini)', async () => {
    const { svc, findFirst } = setup({ enabled: true, product: null });
    await expect(svc.forProduct('khong-co', 3)).rejects.toBeInstanceOf(NotFoundException);
    const where = JSON.stringify(firstCall<{ where: unknown }>(findFirst).where);
    expect(where).toContain('"slug":"khong-co"');
    expect(where).toContain('"isActive":true');
    expect(where).toContain('"approvalStatus":"APPROVED"');
  });

  it('điều kiện bài: đã đăng, loại QUESTION, gắn đúng món, và có câu hay nhất hoặc câu của nhân viên chưa bị khoá/gỡ', async () => {
    const { svc, findMany } = setup({ enabled: true, posts: [] });
    await svc.forProduct('nuoc-rua-chen', 3);
    const where = firstCall<{ where: Record<string, unknown> }>(findMany).where;
    expect(where).toMatchObject({ kind: 'QUESTION', status: 'PUBLISHED', productTags: { some: { productId: 'p1' } } });
    // Mặc định: chỉ bài có câu của chuyên gia (ADMIN, hoặc STAFF nhóm CSKH/MARKETING); câu "hay nhất" của khách không đủ.
    expect(where.OR).toEqual([
      { comments: { some: { isRemoved: false, user: { isBlocked: false, OR: [{ role: 'ADMIN' }, { role: 'STAFF', staffPermissions: { hasSome: ['CSKH', 'MARKETING'] } }] } } } },
    ]);
  });

  it('cờ khách bật và nhóm chuyên gia cấu hình lại: điều kiện bài có thêm nhánh câu hay nhất và dùng nhóm mới', async () => {
    const { svc, findMany, config } = setup({ enabled: true, posts: [] });
    const base = config.get.getMockImplementation()!;
    config.get.mockImplementation(async (k: string, d: unknown) => (k === QA_CUSTOMER_ANSWERS_KEY ? true : k === QA_EXPERT_GROUPS_KEY ? ['CSKH'] : base(k, d)));
    await svc.forProduct('x', 3);
    const where = firstCall<{ where: { OR: unknown[] } }>(findMany).where;
    expect(where.OR).toHaveLength(2);
    expect(where.OR[0]).toEqual({ bestCommentId: { not: null } });
    expect(JSON.stringify(where.OR[1])).toContain('"hasSome":["CSKH"]');
  });

  it('người hỏi bị khoá thì câu hỏi không lên trang', async () => {
    const { svc, findMany } = setup({ enabled: true, posts: [] });
    await svc.forProduct('x', 3);
    const where = firstCall<{ where: Record<string, unknown> }>(findMany).where;
    expect(where.user).toEqual({ isBlocked: false });
  });

  it('bình luận đọc ra đã loại bình luận bị gỡ và của tài khoản bị khoá; đếm số trả lời theo bình luận chưa gỡ', async () => {
    const { svc, findMany } = setup({ enabled: true, posts: [] });
    await svc.forProduct('x', 3);
    const select = firstCall<{ select: { comments: { where: unknown }; _count: unknown } }>(findMany).select;
    expect(select.comments.where).toEqual({ isRemoved: false, user: { isBlocked: false } });
    expect(select._count).toEqual({ select: { comments: { where: { isRemoved: false } } } });
  });

  it('trả đúng hình dạng, che SĐT/email ở tiêu đề và nội dung, không có tên hay id người dùng', async () => {
    const { svc } = setup({
      enabled: true,
      posts: [
        post('q1', [c('1', 'STAFF', 1), c('2', 'USER', 2)], { title: 'Ship Q7 được không? sđt 0912 345 678', body: 'Mail em: an@gmail.com', _count: { comments: 35 } }),
        post('q2', [c('3', 'ADMIN', 3)]),
      ],
    });
    const r = await svc.forProduct('nuoc-rua-chen', 3);
    expect(r.enabled).toBe(true);
    expect(r.total).toBe(2); // = số câu đang hiện, không phải số bài đếm ở DB
    expect(r.items.map((i) => [i.id, i.answerCount, i.answer.badge])).toEqual([['q1', 35, 'EXPERT'], ['q2', 1, 'EXPERT']]);
    const json = JSON.stringify(r);
    expect(json).not.toMatch(/0912|an@gmail|fullName|phone|asker|u-1/);
  });

  it('bỏ câu hỏi không còn câu trả lời đủ điều kiện (người lạ bình luận, câu tự trả lời)', async () => {
    const { svc } = setup({ enabled: true, posts: [post('q1', [c('1', 'USER', 1)]), post('q2', [c('2', 'STAFF', 2, 'tự đáp', 'asker')])] });
    expect((await svc.forProduct('x', 3)).items).toEqual([]);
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

  it('chỉ đọc: không ghi gì vào DB', async () => {
    const { svc } = setup({ enabled: true, posts: [post('q1', [c('1', 'STAFF', 1)])] });
    const prismaKeys = (svc as unknown as { prisma: { feedPost: object } }).prisma.feedPost;
    await svc.forProduct('x', 3);
    expect(Object.keys(prismaKeys).sort()).toEqual(['findMany']);
  });
});
