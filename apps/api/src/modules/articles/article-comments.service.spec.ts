import { BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { ArticleCommentsService } from './article-comments.service';

/**
 * Bình luận bài Cẩm nang (spec /tmp/waves/tubu/article-comments-spec.md). Prisma giả; giao dịch chạy chính đối tượng giả. Số điện thoại trong test là số bịa.
 */
const NOW = new Date('2026-12-07T05:00:00.000Z');
const REAL = { phone: '0900000001', zaloId: '123456789012', phoneVerifiedAt: null, isBlocked: false };
const ART = { id: 'art1', slug: 'bai-hay' };
const row = (over: Record<string, unknown> = {}) => ({
  id: 'c1', articleId: 'art1', userId: 'u2', parentId: null, body: 'Bài hay quá', status: 'PUBLISHED', isPinned: false, likeCount: 0, reportCount: 0, createdAt: NOW,
  user: { fullName: 'Nguyễn Văn Lan' }, replies: [], ...over,
});

function setup(over: { flags?: Record<string, unknown>; user?: Record<string, unknown> | null; article?: unknown } = {}) {
  const flags: Record<string, unknown> = { 'articles.comments_enabled': true, 'articles.comments_premoderate': false, ...over.flags };
  const prisma: any = {
    user: { findUnique: jest.fn(async () => (over.user === undefined ? REAL : over.user)) },
    article: { findFirst: jest.fn(async () => (over.article === undefined ? ART : over.article)), findMany: jest.fn(async () => [ART]) },
    articleComment: {
      findMany: jest.fn(async () => []),
      findFirst: jest.fn(async () => null),
      findUnique: jest.fn(async () => null),
      count: jest.fn(async () => 0),
      groupBy: jest.fn(async () => []),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => row({ id: 'new1', ...data })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => row(data)),
    },
    articleCommentLike: { groupBy: jest.fn(async () => []), update: jest.fn(async () => ({})), findUnique: jest.fn(async () => null), create: jest.fn(async () => ({})), delete: jest.fn(async () => ({})), count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
    order: { groupBy: jest.fn(async () => []) },
    adminAuditLog: { create: jest.fn(async () => ({ id: 'au1' })) },
    articleCommentReport: { findUnique: jest.fn(async () => null), create: jest.fn(async () => ({})), count: jest.fn(async () => 1), findMany: jest.fn(async () => []), deleteMany: jest.fn(async () => ({ count: 0 })) },
    $queryRaw: jest.fn(async () => [{ id: 'c1', userId: 'u2', status: 'PUBLISHED', likeCount: 0, isPinned: false, role: 'CUSTOMER', parentStatus: null, articleStatus: 'PUBLISHED' }]),
    $executeRaw: jest.fn(async () => 1),
    $transaction: jest.fn(async (fn: (t: unknown) => unknown): Promise<unknown> => fn(prisma)),
  };
  // Như SystemConfigService thật: khoá chưa có và KHÔNG có giá trị dự phòng thì ném NotFound (lỗi này từng làm bình luận 404 khi chưa đặt community.banned_keywords).
  const config = {
    get: jest.fn(async (k: string, fb?: unknown) => {
      if (k in flags) return flags[k];
      if (fb === undefined) throw new NotFoundException(`SystemConfig "${k}" chưa được cấu hình.`);
      return fb;
    }),
  };
  const svc = new ArticleCommentsService(prisma as never, config as never);
  return { svc, prisma, config };
}
const createData = (p: ReturnType<typeof setup>['prisma']) => (p.articleComment.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;

describe('cờ tắt: mọi route 404, không đụng DB', () => {
  it('mặc định tắt (khoá chưa có) và giá trị không phải boolean true', async () => {
    for (const flags of [{ 'articles.comments_enabled': undefined }, { 'articles.comments_enabled': 'true' }, { 'articles.comments_enabled': 1 }, { 'articles.comments_enabled': false }]) {
      const t = setup({ flags });
      await expect(t.svc.list('bai-hay', {})).rejects.toBeInstanceOf(NotFoundException);
      await expect(t.svc.counts(['bai-hay'])).rejects.toBeInstanceOf(NotFoundException);
      await expect(t.svc.create('u1', 'bai-hay', { body: 'xin chào' })).rejects.toBeInstanceOf(NotFoundException);
      await expect(t.svc.setLike('u1', 'c1', true)).rejects.toBeInstanceOf(NotFoundException);
      await expect(t.svc.report('u1', 'c1', 'spam')).rejects.toBeInstanceOf(NotFoundException);
      await expect(t.svc.mine('u1', 'bai-hay')).rejects.toBeInstanceOf(NotFoundException);
      expect(t.prisma.article.findFirst).not.toHaveBeenCalled();
      expect(t.prisma.articleComment.create).not.toHaveBeenCalled();
    }
  });
});

describe('list', () => {
  it('bài không có hoặc chưa đăng: 404', async () => {
    const t = setup({ article: null });
    await expect(t.svc.list('x', {})).rejects.toBeInstanceOf(NotFoundException);
    expect(t.prisma.article.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: 'x', status: 'PUBLISHED', AND: [{ OR: [{ scheduledAt: null }, { scheduledAt: { lte: expect.any(Date) } }] }] } }));
  });

  it('chỉ bình luận gốc đang hiện của bài; thứ tự "mới": ghim, mới → cũ; trang mặc định 20', async () => {
    const t = setup();
    await t.svc.list('bai-hay', {});
    const arg = t.prisma.articleComment.findMany.mock.calls[0]![0] as { where: unknown; orderBy: unknown; take: number; skip: number };
    expect(arg.where).toEqual({ articleId: 'art1', parentId: null, status: 'PUBLISHED' });
    expect(arg.orderBy).toEqual([{ isPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]);
    expect([arg.take, arg.skip]).toEqual([20, 0]);
  });

  it('thứ tự "top": ghim, nhiều thích, mới hơn', async () => {
    const t = setup();
    await t.svc.list('bai-hay', { sort: 'top' });
    expect((t.prisma.articleComment.findMany.mock.calls[0]![0] as { orderBy: unknown }).orderBy).toEqual([{ isPinned: 'desc' }, { likeCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]);
  });

  it('sort lạ rơi về "mới"; page/limit kẹp: limit 1..50, page >= 1, tính skip', async () => {
    const t = setup();
    await t.svc.list('bai-hay', { sort: 'xxx' as never, page: 3, limit: 10 });
    const a = t.prisma.articleComment.findMany.mock.calls[0]![0] as { orderBy: unknown; take: number; skip: number };
    expect(a.orderBy).toEqual([{ isPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]);
    expect([a.take, a.skip]).toEqual([10, 20]);
    await t.svc.list('bai-hay', { page: 0, limit: 9999 });
    const b = t.prisma.articleComment.findMany.mock.calls[1]![0] as { take: number; skip: number };
    expect([b.take, b.skip]).toEqual([50, 0]);
    await t.svc.list('bai-hay', { page: -4, limit: 0 });
    const c = t.prisma.articleComment.findMany.mock.calls[2]![0] as { take: number; skip: number };
    expect([c.take, c.skip]).toEqual([1, 0]);
  });

  it('trả lời: chỉ đang hiện, thời gian tăng dần, tối đa 20 mỗi bình luận gốc', async () => {
    const t = setup();
    await t.svc.list('bai-hay', {});
    const include = (t.prisma.articleComment.findMany.mock.calls[0]![0] as { include: { replies: { where: unknown; orderBy: unknown; take: number } } }).include;
    expect(include.replies.where).toEqual({ status: 'PUBLISHED' });
    expect(include.replies.orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
    expect(include.replies.take).toBe(20);
  });

  it('không lộ userId, SĐT hay họ tên đầy đủ: tên rút gọn, tên là SĐT thành "Bạn Tubu"', async () => {
    const t = setup();
    t.prisma.articleComment.findMany.mockResolvedValueOnce([
      row({ id: 'a', user: { fullName: 'Nguyễn Văn Lan' }, replies: [row({ id: 'r', user: { fullName: '0900000001' }, parentId: 'a' })] }),
    ]);
    const out = await t.svc.list('bai-hay', {});
    const json = JSON.stringify(out);
    expect(out.items[0]).toMatchObject({ id: 'a', author: 'Lan N.', body: 'Bài hay quá', likeCount: 0, isPinned: false });
    expect(out.items[0]!.replies[0]).toMatchObject({ id: 'r', author: 'Bạn Tubu' });
    for (const leak of ['userId', 'u2', '0900000001', 'Nguyễn Văn Lan', 'status', 'reportCount', 'heldReason']) expect(json).not.toContain(leak);
  });

  it('total đếm bình luận đang hiện (gốc + trả lời của gốc đang hiện); topTotal chỉ gốc', async () => {
    const t = setup();
    t.prisma.articleComment.count.mockResolvedValueOnce(7).mockResolvedValueOnce(3);
    const out = await t.svc.list('bai-hay', {});
    expect(out.total).toBe(7);
    expect(out.topTotal).toBe(3);
    const calls = t.prisma.articleComment.count.mock.calls.map((c: unknown[]) => (c[0] as { where: unknown }).where);
    expect(calls).toContainEqual({ articleId: 'art1', status: 'PUBLISHED', OR: [{ parentId: null }, { parent: { status: 'PUBLISHED' } }] });
    expect(calls).toContainEqual({ articleId: 'art1', parentId: null, status: 'PUBLISHED' });
  });
});

describe('counts — số bình luận trên thẻ bài', () => {
  it('một truy vấn gộp cho cả trang; bài đã đăng không có bình luận là 0; slug lạ hoặc chưa đăng bị bỏ', async () => {
    const t = setup();
    t.prisma.article.findMany.mockResolvedValueOnce([{ id: 'a1', slug: 's1' }, { id: 'a2', slug: 's2' }]);
    t.prisma.articleComment.groupBy.mockResolvedValueOnce([{ articleId: 'a1', _count: { _all: 4 } }]);
    const out = await t.svc.counts(['s1', 's2', 'khong-co']);
    expect(out).toEqual({ counts: { s1: 4, s2: 0 } });
    expect(t.prisma.articleComment.groupBy).toHaveBeenCalledTimes(1);
    expect(t.prisma.article.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: { in: ['s1', 's2', 'khong-co'] }, status: 'PUBLISHED', AND: [{ OR: [{ scheduledAt: null }, { scheduledAt: { lte: expect.any(Date) } }] }] } }));
    expect(t.prisma.articleComment.groupBy).toHaveBeenCalledWith(expect.objectContaining({ by: ['articleId'], where: { articleId: { in: ['a1', 'a2'] }, status: 'PUBLISHED', OR: [{ parentId: null }, { parent: { status: 'PUBLISHED' } }] } }));
  });

  it('bỏ trùng và rỗng; không có slug nào thì không truy vấn; quá 30 slug: 400', async () => {
    const t = setup();
    expect(await t.svc.counts(['', ' '])).toEqual({ counts: {} });
    expect(t.prisma.article.findMany).not.toHaveBeenCalled();
    await expect(t.svc.counts(Array.from({ length: 31 }, (_, i) => `s${i}`))).rejects.toBeInstanceOf(BadRequestException);
    await expect(t.svc.counts(Array.from({ length: 30 }, (_, i) => `s${i}`))).resolves.toBeDefined();
    const u = setup();
    await u.svc.counts(['a', 'a', 'b']);
    expect((u.prisma.article.findMany.mock.calls[0]![0] as { where: { slug: { in: string[] } } }).where.slug.in).toEqual(['a', 'b']);
  });
});

describe('create — khoá community.banned_keywords chưa đặt (DB mới)', () => {
  it('vẫn tạo được bình luận (dùng danh sách từ cấm mặc định), không 404', async () => {
    const t = setup();
    await expect(t.svc.create('u1', 'bai-hay', { body: 'Bài viết hữu ích, cảm ơn.' })).resolves.toBeDefined();
    expect(t.prisma.articleComment.create).toHaveBeenCalled();
  });
  it('từ cấm MẶC ĐỊNH vẫn có tác dụng khi khoá chưa đặt (vào chờ duyệt)', async () => {
    const t = setup();
    await t.svc.create('u1', 'bai-hay', { body: 'Cho vay nóng lãi thấp liên hệ ngay' });
    expect(createData(t.prisma)).toMatchObject({ status: 'PENDING', heldReason: 'banned' });
  });
});

describe('create — ai được bình luận', () => {
  it('khách vãng lai (guest_) và không có tài khoản: 403; tài khoản bị khoá: 403; không ghi gì', async () => {
    for (const user of [{ phone: null, zaloId: 'guest_abc', phoneVerifiedAt: null, isBlocked: false }, null, { ...REAL, isBlocked: true }]) {
      const t = setup({ user });
      await expect(t.svc.create('u1', 'bai-hay', { body: 'xin chào' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(t.prisma.articleComment.create).not.toHaveBeenCalled();
    }
  });

  it('bài không có hoặc chưa đăng: 404', async () => {
    const t = setup({ article: null });
    await expect(t.svc.create('u1', 'x', { body: 'xin chào' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('bình luận thường: hiện ngay (PUBLISHED), ghi đúng khách và bài, không lý do giữ', async () => {
    const t = setup();
    const out = await t.svc.create('u1', 'bai-hay', { body: 'Cảm ơn bài viết!' });
    expect(out).toEqual({ id: 'new1', status: 'PUBLISHED' });
    expect(createData(t.prisma)).toMatchObject({ articleId: 'art1', userId: 'u1', parentId: null, body: 'Cảm ơn bài viết!', status: 'PUBLISHED', heldReason: null });
  });

  it('SĐT và email bị che TRƯỚC khi lưu: chữ thô không có trong dữ liệu ghi', async () => {
    const t = setup();
    await t.svc.create('u1', 'bai-hay', { body: 'gọi mình 0912345678 hoặc mail lan@gmail.com nhé' });
    const body = String(createData(t.prisma).body);
    expect(body.replace(/\D/g, '')).not.toContain('912345678');
    expect(body).not.toContain('lan@gmail.com');
  });

  it('từ cấm hoặc link ngoài: vào chờ duyệt (PENDING) kèm lý do, không bị từ chối; cờ duyệt trước bật: mọi bình luận chờ', async () => {
    const a = setup();
    expect(await a.svc.create('u1', 'bai-hay', { body: 'cho vay nong lãi thấp' })).toMatchObject({ status: 'PENDING' });
    expect(createData(a.prisma)).toMatchObject({ status: 'PENDING', heldReason: 'banned' });
    const b = setup();
    await b.svc.create('u1', 'bai-hay', { body: 'xem https://spam.example/x' });
    expect(createData(b.prisma)).toMatchObject({ status: 'PENDING', heldReason: 'link' });
    const c = setup({ flags: { 'articles.comments_premoderate': true } });
    await c.svc.create('u1', 'bai-hay', { body: 'Cảm ơn bài viết!' });
    expect(createData(c.prisma)).toMatchObject({ status: 'PENDING', heldReason: 'premoderate' });
  });

  it('từ cấm cấu hình riêng (community.banned_keywords) được dùng; cấu hình hỏng rơi về mặc định', async () => {
    const a = setup({ flags: { 'community.banned_keywords': ['khuyến mãi khủng'] } });
    await a.svc.create('u1', 'bai-hay', { body: 'khuyến mãi khủng đây' });
    expect(createData(a.prisma).status).toBe('PENDING');
    const b = setup({ flags: { 'community.banned_keywords': 'không phải mảng' } });
    await b.svc.create('u1', 'bai-hay', { body: 'casino online' });
    expect(createData(b.prisma).status).toBe('PENDING');
  });

  it('chữ rỗng, 1 ký tự, hoặc dài hơn 1000: 400, không ghi', async () => {
    const t = setup();
    for (const body of ['', ' ', 'a', 'x'.repeat(1001), 5 as never]) await expect(t.svc.create('u1', 'bai-hay', { body })).rejects.toBeInstanceOf(BadRequestException);
    expect(t.prisma.articleComment.create).not.toHaveBeenCalled();
  });
});

describe('create — trả lời lồng 1 cấp', () => {
  const parent = (over: Record<string, unknown> = {}) => ({ id: 'p1', articleId: 'art1', parentId: null, status: 'PUBLISHED', ...over });

  it('trả lời bình luận gốc đang hiện của cùng bài: ghi parentId', async () => {
    const t = setup();
    t.prisma.articleComment.findUnique.mockResolvedValue(parent());
    await t.svc.create('u1', 'bai-hay', { body: 'Đồng ý với bạn', parentId: 'p1' });
    expect(createData(t.prisma)).toMatchObject({ parentId: 'p1' });
  });

  it('gốc không có, của bài khác, đang chờ duyệt/ẩn/xoá: 404; gốc là một trả lời (lồng 2 cấp): 400', async () => {
    for (const p of [null, parent({ articleId: 'other' }), parent({ status: 'PENDING' }), parent({ status: 'HIDDEN' }), parent({ status: 'REMOVED' })]) {
      const t = setup();
      t.prisma.articleComment.findUnique.mockResolvedValue(p);
      await expect(t.svc.create('u1', 'bai-hay', { body: 'Đồng ý với bạn', parentId: 'p1' })).rejects.toBeInstanceOf(NotFoundException);
      expect(t.prisma.articleComment.create).not.toHaveBeenCalled();
    }
    const t = setup();
    t.prisma.articleComment.findUnique.mockResolvedValue(parent({ parentId: 'root' }));
    await expect(t.svc.create('u1', 'bai-hay', { body: 'Đồng ý với bạn', parentId: 'p1' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('create — chống spam', () => {
  it('khoá tư vấn theo khách trước khi đếm (hai lần gửi song song không cùng qua trần)', async () => {
    const t = setup();
    await t.svc.create('u1', 'bai-hay', { body: 'Cảm ơn bài viết!' });
    expect(t.prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(t.prisma.$executeRaw.mock.invocationCallOrder[0]!).toBeLessThan(t.prisma.articleComment.count.mock.invocationCallOrder[0]!);
  });

  it('5 bình luận trong 10 phút: lần thứ 6 là 429; 30 trong ngày: 429; thấp hơn thì qua', async () => {
    const a = setup();
    a.prisma.articleComment.count.mockResolvedValueOnce(5).mockResolvedValue(5);
    const err = await a.svc.create('u1', 'bai-hay', { body: 'Cảm ơn bài viết!' }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(429);
    const b = setup();
    b.prisma.articleComment.count.mockResolvedValueOnce(4).mockResolvedValueOnce(30);
    expect(((await b.svc.create('u1', 'bai-hay', { body: 'Cảm ơn bài viết!' }).catch((e) => e)) as HttpException).getStatus()).toBe(429);
    const c = setup();
    c.prisma.articleComment.count.mockResolvedValueOnce(4).mockResolvedValueOnce(29);
    await expect(c.svc.create('u1', 'bai-hay', { body: 'Cảm ơn bài viết!' })).resolves.toMatchObject({ status: 'PUBLISHED' });
  });

  it('đếm theo đúng khách và cửa sổ 10 phút / 24 giờ', async () => {
    const t = setup();
    const before = Date.now();
    await t.svc.create('u1', 'bai-hay', { body: 'Cảm ơn bài viết!' });
    const [burst, day] = t.prisma.articleComment.count.mock.calls.map((c: unknown[]) => (c[0] as { where: { userId: string; createdAt: { gte: Date } } }).where);
    expect([burst!.userId, day!.userId]).toEqual(['u1', 'u1']);
    expect(before - burst!.createdAt.gte.getTime()).toBeGreaterThanOrEqual(10 * 60_000 - 50);
    expect(before - burst!.createdAt.gte.getTime()).toBeLessThan(10 * 60_000 + 5000);
    expect(before - day!.createdAt.gte.getTime()).toBeGreaterThanOrEqual(24 * 3_600_000 - 50);
  });

  it('cùng chữ, cùng bài, cùng khách trong 24 giờ: 409 và không ghi; so trên chữ đã che', async () => {
    const t = setup();
    t.prisma.articleComment.findFirst.mockResolvedValueOnce({ id: 'old' });
    await expect(t.svc.create('u1', 'bai-hay', { body: 'Cảm ơn bài viết!' })).rejects.toBeInstanceOf(ConflictException);
    expect(t.prisma.articleComment.create).not.toHaveBeenCalled();
    expect(t.prisma.articleComment.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'u1', articleId: 'art1', body: 'Cảm ơn bài viết!' }) }));
    const m = setup();
    await m.svc.create('u1', 'bai-hay', { body: 'gọi 0912345678' });
    const where = (m.prisma.articleComment.findFirst.mock.calls[0]![0] as { where: { body: string } }).where;
    expect(where.body.replace(/\D/g, '')).not.toContain('912345678');
  });
});

describe('setLike', () => {
  it('bật: ghi một dòng thích, tăng đếm đúng một, trả số mới', async () => {
    const t = setup();
    t.prisma.articleComment.update.mockResolvedValueOnce({ likeCount: 1 } as never);
    expect(await t.svc.setLike('u1', 'c1', true)).toEqual({ liked: true, count: 1, kind: 'like' });
    expect(t.prisma.articleCommentLike.create).toHaveBeenCalledWith({ data: { commentId: 'c1', userId: 'u1', kind: 'like' } });
    expect(t.prisma.articleComment.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'c1' }, data: { likeCount: 1 } }));
  });

  it('bấm đúp (đã thích rồi bật lại, hoặc chưa thích mà bỏ): giữ nguyên, không ghi thêm', async () => {
    const a = setup();
    a.prisma.articleCommentLike.findUnique.mockResolvedValueOnce({ id: 'l1' });
    a.prisma.$queryRaw.mockResolvedValueOnce([{ id: 'c1', userId: 'u2', status: 'PUBLISHED', likeCount: 5, isPinned: false, role: 'CUSTOMER', parentStatus: null, articleStatus: 'PUBLISHED' }]);
    expect(await a.svc.setLike('u1', 'c1', true)).toEqual({ liked: true, count: 5, kind: 'like' });
    expect(a.prisma.articleCommentLike.create).not.toHaveBeenCalled();
    const b = setup();
    b.prisma.$queryRaw.mockResolvedValueOnce([{ id: 'c1', userId: 'u2', status: 'PUBLISHED', likeCount: 5, isPinned: false, role: 'CUSTOMER', parentStatus: null, articleStatus: 'PUBLISHED' }]);
    expect(await b.svc.setLike('u1', 'c1', false)).toEqual({ liked: false, count: 5, kind: null });
    expect(b.prisma.articleCommentLike.delete).not.toHaveBeenCalled();
  });

  it('bỏ thích: xoá dòng, giảm đếm nhưng không âm', async () => {
    const t = setup();
    t.prisma.articleCommentLike.findUnique.mockResolvedValueOnce({ id: 'l1' });
    t.prisma.$queryRaw.mockResolvedValueOnce([{ id: 'c1', userId: 'u2', status: 'PUBLISHED', likeCount: 0, isPinned: false, role: 'CUSTOMER', parentStatus: null, articleStatus: 'PUBLISHED' }]);
    t.prisma.articleComment.update.mockResolvedValueOnce({ likeCount: 0 } as never);
    await t.svc.setLike('u1', 'c1', false);
    expect(t.prisma.articleCommentLike.delete).toHaveBeenCalledWith({ where: { id: 'l1' } });
    expect(t.prisma.articleComment.update).toHaveBeenCalledWith(expect.objectContaining({ data: { likeCount: 0 } }));
  });

  it('khoá dòng bình luận trước khi đọc đếm; bình luận không hiện (chờ duyệt, ẩn, xoá) hoặc không có: 404', async () => {
    const a = setup();
    await a.svc.setLike('u1', 'c1', true);
    expect(a.prisma.$queryRaw).toHaveBeenCalledTimes(1);
    for (const rows of [[], [{ id: 'c1', userId: 'u2', status: 'PENDING', likeCount: 0 }], [{ id: 'c1', userId: 'u2', status: 'HIDDEN', likeCount: 0 }], [{ id: 'c1', userId: 'u2', status: 'REMOVED', likeCount: 0 }]]) {
      const t = setup();
      t.prisma.$queryRaw.mockResolvedValueOnce(rows);
      await expect(t.svc.setLike('u1', 'c1', true)).rejects.toBeInstanceOf(NotFoundException);
      expect(t.prisma.articleCommentLike.create).not.toHaveBeenCalled();
    }
  });

  it('không tự thích bình luận của mình (403); khách vãng lai không thích được (403)', async () => {
    const a = setup();
    a.prisma.$queryRaw.mockResolvedValueOnce([{ id: 'c1', userId: 'u1', status: 'PUBLISHED', likeCount: 0, isPinned: false, role: 'CUSTOMER', parentStatus: null, articleStatus: 'PUBLISHED' }]);
    await expect(a.svc.setLike('u1', 'c1', true)).rejects.toBeInstanceOf(ForbiddenException);
    const b = setup({ user: { phone: null, zaloId: 'guest_abc', phoneVerifiedAt: null, isBlocked: false } });
    await expect(b.svc.setLike('u1', 'c1', true)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('300 lượt thích mới trong 24 giờ: 429 ở lượt kế', async () => {
    const t = setup();
    t.prisma.articleCommentLike.count.mockResolvedValueOnce(300);
    const err = await t.svc.setLike('u1', 'c1', true).catch((e) => e);
    expect((err as HttpException).getStatus()).toBe(429);
    expect(t.prisma.articleCommentLike.create).not.toHaveBeenCalled();
    const ok = setup();
    ok.prisma.articleCommentLike.count.mockResolvedValueOnce(299);
    await expect(ok.svc.setLike('u1', 'c1', true)).resolves.toMatchObject({ liked: true });
  });
});

describe('report', () => {
  it('lý do ngoài danh sách: 400', async () => {
    const t = setup();
    for (const reason of ['', 'xau', 'SPAM', undefined as never]) await expect(t.svc.report('u1', 'c1', reason)).rejects.toBeInstanceOf(BadRequestException);
    expect(t.prisma.articleCommentReport.create).not.toHaveBeenCalled();
  });

  it('báo lần đầu: ghi báo cáo, cập nhật số người báo; chưa đủ 3 thì bình luận vẫn hiện', async () => {
    const t = setup();
    t.prisma.articleCommentReport.count.mockResolvedValueOnce(2);
    expect(await t.svc.report('u1', 'c1', 'spam')).toEqual({ ok: true });
    expect(t.prisma.articleCommentReport.create).toHaveBeenCalledWith({ data: { commentId: 'c1', userId: 'u1', reason: 'spam' } });
    const data = (t.prisma.articleComment.update.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
    expect(data).toEqual({ reportCount: 2 });
  });

  it('đủ 3 người khác nhau báo: tự chuyển chờ duyệt với lý do "reports"', async () => {
    const t = setup();
    t.prisma.articleCommentReport.count.mockResolvedValueOnce(3);
    await t.svc.report('u1', 'c1', 'lua_dao');
    expect((t.prisma.articleComment.update.mock.calls[0]![0] as { data: Record<string, unknown> }).data).toEqual({ reportCount: 3, status: 'PENDING', heldReason: 'reports' });
  });

  it('một người báo hai lần: lần hai im lặng (không ghi, không cộng); không báo bình luận của mình (403)', async () => {
    const a = setup();
    a.prisma.articleCommentReport.findUnique.mockResolvedValueOnce({ id: 'r1' });
    expect(await a.svc.report('u1', 'c1', 'spam')).toEqual({ ok: true });
    expect(a.prisma.articleCommentReport.create).not.toHaveBeenCalled();
    expect(a.prisma.articleComment.update).not.toHaveBeenCalled();
    const b = setup();
    b.prisma.$queryRaw.mockResolvedValueOnce([{ id: 'c1', userId: 'u1', status: 'PUBLISHED', likeCount: 0, isPinned: false, role: 'CUSTOMER', parentStatus: null, articleStatus: 'PUBLISHED' }]);
    await expect(b.svc.report('u1', 'c1', 'spam')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('bình luận không hiện hoặc không có: 404; khách vãng lai: 403', async () => {
    const a = setup();
    a.prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(a.svc.report('u1', 'c1', 'spam')).rejects.toBeInstanceOf(NotFoundException);
    const b = setup({ user: { phone: null, zaloId: 'guest_abc', phoneVerifiedAt: null, isBlocked: false } });
    await expect(b.svc.report('u1', 'c1', 'spam')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('cảm xúc', () => {
  const LOCK = [{ id: 'c1', userId: 'u2', status: 'PUBLISHED', likeCount: 4, isPinned: false, role: 'CUSTOMER', parentStatus: null, articleStatus: 'PUBLISHED' }];
  it('chọn cảm xúc mới: ghi kind, tăng tổng một', async () => {
    const t = setup();
    t.prisma.$queryRaw.mockResolvedValueOnce(LOCK);
    t.prisma.articleComment.update.mockResolvedValueOnce({ likeCount: 5 } as never);
    expect(await t.svc.setLike('u1', 'c1', true, 'love')).toEqual({ liked: true, count: 5, kind: 'love' });
    expect(t.prisma.articleCommentLike.create).toHaveBeenCalledWith({ data: { commentId: 'c1', userId: 'u1', kind: 'love' } });
  });
  it('đổi cảm xúc: sửa kind, tổng giữ nguyên, không tạo dòng mới', async () => {
    const t = setup();
    t.prisma.$queryRaw.mockResolvedValueOnce(LOCK);
    t.prisma.articleCommentLike.findUnique.mockResolvedValueOnce({ id: 'l1', kind: 'like' });
    expect(await t.svc.setLike('u1', 'c1', true, 'thanks')).toEqual({ liked: true, count: 4, kind: 'thanks' });
    expect(t.prisma.articleCommentLike.update).toHaveBeenCalledWith({ where: { id: 'l1' }, data: { kind: 'thanks' } });
    expect(t.prisma.articleCommentLike.create).not.toHaveBeenCalled();
    expect(t.prisma.articleComment.update).not.toHaveBeenCalled();
  });
  it('cảm xúc lạ: 400, không đụng DB', async () => {
    const t = setup();
    await expect(t.svc.setLike('u1', 'c1', true, 'angry' as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
  });
  it('danh sách trả số cảm xúc theo loại cho cả bình luận gốc lẫn trả lời', async () => {
    const t = setup();
    t.prisma.articleComment.findMany.mockResolvedValueOnce([row({ id: 'a', replies: [row({ id: 'r', parentId: 'a' })] })] as never);
    t.prisma.articleCommentLike.groupBy.mockResolvedValueOnce([
      { commentId: 'a', kind: 'like', _count: { _all: 2 } },
      { commentId: 'a', kind: 'love', _count: { _all: 1 } },
      { commentId: 'r', kind: 'thanks', _count: { _all: 3 } },
    ] as never);
    const out = await t.svc.list('bai-hay', {});
    expect(out.items[0]!.reactions).toEqual({ like: 2, love: 1 });
    expect(out.items[0]!.replies[0]!.reactions).toEqual({ thanks: 3 });
  });
});

describe('mine', () => {
  it('những bình luận của bài mà khách đã thích; chỉ của chính khách', async () => {
    const t = setup();
    t.prisma.articleCommentLike.findMany.mockResolvedValueOnce([{ commentId: 'c1' }, { commentId: 'c2' }]);
    t.prisma.articleComment.findMany.mockResolvedValueOnce([{ id: 'm1' }]);
    expect(await t.svc.mine('u1', 'bai-hay')).toEqual({ liked: ['c1', 'c2'], reactions: { c1: 'like', c2: 'like' }, own: ['m1'] });
    // own: chỉ bình luận ĐANG HIỆN của chính khách trong bài này (để web hiện nút Xoá), không lộ của người khác.
    expect(t.prisma.articleComment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1', article: { slug: 'bai-hay' }, status: 'PUBLISHED' } }));
    expect(t.prisma.articleCommentLike.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1', comment: { article: { slug: 'bai-hay' } } } }));
  });
});

describe('admin', () => {
  const found = (over: Record<string, unknown> = {}) => ({ id: 'c1', articleId: 'art1', parentId: null, status: 'PUBLISHED', isPinned: false, ...over });

  it('danh sách mặc định là chờ duyệt, cũ nhất trước (duyệt theo hàng đợi), 50 mỗi trang, kèm bài và số báo cáo; không có SĐT', async () => {
    const t = setup();
    t.prisma.articleComment.findMany.mockResolvedValueOnce([row({ status: 'PENDING', heldReason: 'banned', reportCount: 2, article: { slug: 'bai-hay', title: 'Bài hay' }, user: { fullName: 'Lan', phone: '0900000001' } })]);
    const out = await t.svc.adminList({});
    const arg = t.prisma.articleComment.findMany.mock.calls[0]![0] as { where: Record<string, unknown>; orderBy: unknown; take: number; select?: Record<string, unknown> };
    expect(arg.where).toEqual({ status: 'PENDING' });
    expect(arg.orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
    expect(arg.take).toBe(50);
    expect(JSON.stringify(out)).not.toContain('0900000001');
  });

  it('lọc theo trạng thái và bài; trạng thái lạ rơi về chờ duyệt', async () => {
    const t = setup();
    await t.svc.adminList({ status: 'HIDDEN', articleId: 'art9', page: 2 });
    const arg = t.prisma.articleComment.findMany.mock.calls[0]![0] as { where: unknown; skip: number };
    expect(arg.where).toEqual({ status: 'HIDDEN', articleId: 'art9' });
    expect(arg.skip).toBe(50);
    await t.svc.adminList({ status: 'XXX' as never });
    expect((t.prisma.articleComment.findMany.mock.calls[1]![0] as { where: unknown }).where).toEqual({ status: 'PENDING' });
  });

  it('hide/show/remove ghi trạng thái, người duyệt và giờ duyệt; xoá bỏ luôn ghim', async () => {
    for (const [action, data] of [['hide', { status: 'HIDDEN' }], ['show', { status: 'PUBLISHED' }], ['remove', { status: 'REMOVED', isPinned: false }]] as const) {
      const t = setup();
      t.prisma.articleComment.findUnique.mockResolvedValue(found({ status: action === 'show' ? 'PENDING' : 'PUBLISHED' }));
      await t.svc.moderate('admin1', 'c1', action);
      const written = (t.prisma.articleComment.update.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
      expect(written).toMatchObject({ ...data, moderatedById: 'admin1' });
      expect(written.moderatedAt).toBeInstanceOf(Date);
    }
  });

  it('hiện lại bình luận đã xoá: 409; không có bình luận: 404; hành động lạ: 400', async () => {
    const a = setup();
    a.prisma.articleComment.findUnique.mockResolvedValue(found({ status: 'REMOVED' }));
    await expect(a.svc.moderate('admin1', 'c1', 'show')).rejects.toBeInstanceOf(ConflictException);
    const b = setup();
    await expect(b.svc.moderate('admin1', 'c1', 'hide')).rejects.toBeInstanceOf(NotFoundException);
    const c = setup();
    c.prisma.articleComment.findUnique.mockResolvedValue(found());
    await expect(c.svc.moderate('admin1', 'c1', 'xoa-het' as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('hiện lại xoá luôn lý do giữ; ẩn hay xoá gốc không đổi trả lời (trả lời tự biến mất theo gốc)', async () => {
    const t = setup();
    t.prisma.articleComment.findUnique.mockResolvedValue(found({ status: 'PENDING' }));
    await t.svc.moderate('admin1', 'c1', 'show');
    expect((t.prisma.articleComment.update.mock.calls[0]![0] as { data: Record<string, unknown> }).data).toMatchObject({ heldReason: null });
  });

  it('ghim: chỉ bình luận gốc đang hiện; tối đa 3 ghim mỗi bài; bỏ ghim luôn được', async () => {
    const ok = setup();
    ok.prisma.articleComment.findUnique.mockResolvedValue(found());
    ok.prisma.articleComment.count.mockResolvedValueOnce(2);
    await ok.svc.moderate('admin1', 'c1', 'pin');
    expect((ok.prisma.articleComment.update.mock.calls[0]![0] as { data: Record<string, unknown> }).data).toMatchObject({ isPinned: true });
    expect(ok.prisma.articleComment.count).toHaveBeenCalledWith({ where: { articleId: 'art1', isPinned: true, status: 'PUBLISHED' } });
    const full = setup();
    full.prisma.articleComment.findUnique.mockResolvedValue(found());
    full.prisma.articleComment.count.mockResolvedValueOnce(3);
    await expect(full.svc.moderate('admin1', 'c1', 'pin')).rejects.toBeInstanceOf(ConflictException);
    const reply = setup();
    reply.prisma.articleComment.findUnique.mockResolvedValue(found({ parentId: 'root' }));
    await expect(reply.svc.moderate('admin1', 'c1', 'pin')).rejects.toBeInstanceOf(BadRequestException);
    const hidden = setup();
    hidden.prisma.articleComment.findUnique.mockResolvedValue(found({ status: 'HIDDEN' }));
    await expect(hidden.svc.moderate('admin1', 'c1', 'pin')).rejects.toBeInstanceOf(BadRequestException);
    const un = setup();
    un.prisma.articleComment.findUnique.mockResolvedValue(found({ isPinned: true, status: 'HIDDEN' }));
    await un.svc.moderate('admin1', 'c1', 'unpin');
    expect((un.prisma.articleComment.update.mock.calls[0]![0] as { data: Record<string, unknown> }).data).toMatchObject({ isPinned: false });
  });

  it('quản trị không phụ thuộc cờ bình luận (cờ tắt vẫn dọn được bình luận cũ)', async () => {
    const t = setup({ flags: { 'articles.comments_enabled': false } });
    t.prisma.articleComment.findUnique.mockResolvedValue(found());
    await expect(t.svc.moderate('admin1', 'c1', 'hide')).resolves.toBeDefined();
    await expect(t.svc.adminList({})).resolves.toBeDefined();
  });
});

const FULL = { id: 'c1', userId: 'u2', status: 'PUBLISHED', likeCount: 0, isPinned: false, role: 'CUSTOMER', parentStatus: null, articleStatus: 'PUBLISHED' };

describe('Opus MED 3: báo vi phạm không tự ẩn ghim/nhân viên; duyệt "hiện" xoá báo cáo', () => {
  it('đủ 3 người báo nhưng bình luận đang ghim: vẫn hiện, vào hàng duyệt (heldReason reports), không đổi status', async () => {
    const t = setup();
    t.prisma.$queryRaw.mockResolvedValueOnce([{ ...FULL, isPinned: true }]);
    t.prisma.articleCommentReport.count.mockResolvedValueOnce(3);
    await t.svc.report('u1', 'c1', 'spam');
    expect((t.prisma.articleComment.update.mock.calls[0]![0] as { data: unknown }).data).toEqual({ reportCount: 3, heldReason: 'reports' });
  });

  it('đủ 3 người báo nhưng tác giả là nhân viên hay quản trị: vẫn hiện, vào hàng duyệt', async () => {
    for (const role of ['STAFF', 'ADMIN']) {
      const t = setup();
      t.prisma.$queryRaw.mockResolvedValueOnce([{ ...FULL, role }]);
      t.prisma.articleCommentReport.count.mockResolvedValueOnce(3);
      await t.svc.report('u1', 'c1', 'spam');
      expect([role, (t.prisma.articleComment.update.mock.calls[0]![0] as { data: unknown }).data]).toEqual([role, { reportCount: 3, heldReason: 'reports' }]);
    }
  });

  it('khách thường chưa ghim: vẫn tự chuyển chờ duyệt như cũ', async () => {
    const t = setup();
    t.prisma.articleCommentReport.count.mockResolvedValueOnce(3);
    await t.svc.report('u1', 'c1', 'spam');
    expect((t.prisma.articleComment.update.mock.calls[0]![0] as { data: unknown }).data).toEqual({ reportCount: 3, status: 'PENDING', heldReason: 'reports' });
  });

  it('"hiện" xoá hết báo cáo cũ và đặt lại số báo: báo thứ 4 không đẩy về chờ duyệt ngay', async () => {
    const t = setup();
    t.prisma.articleComment.findUnique.mockResolvedValue({ id: 'c1', articleId: 'art1', parentId: null, status: 'PENDING', isPinned: false });
    await t.svc.moderate('admin1', 'c1', 'show');
    expect(t.prisma.articleCommentReport.deleteMany).toHaveBeenCalledWith({ where: { commentId: 'c1' } });
    expect((t.prisma.articleComment.update.mock.calls[0]![0] as { data: Record<string, unknown> }).data).toMatchObject({ status: 'PUBLISHED', heldReason: null, reportCount: 0 });
  });

  it('"hiện" trên bình luận đang hiện mà bị báo (bỏ qua báo cáo) cũng xoá báo cáo; ẩn/xoá thì không đụng báo cáo', async () => {
    const a = setup();
    a.prisma.articleComment.findUnique.mockResolvedValue({ id: 'c1', articleId: 'art1', parentId: null, status: 'PUBLISHED', isPinned: true });
    await a.svc.moderate('admin1', 'c1', 'show');
    expect(a.prisma.articleCommentReport.deleteMany).toHaveBeenCalledTimes(1);
    for (const action of ['hide', 'remove'] as const) {
      const b = setup();
      b.prisma.articleComment.findUnique.mockResolvedValue({ id: 'c1', articleId: 'art1', parentId: null, status: 'PUBLISHED', isPinned: false });
      await b.svc.moderate('admin1', 'c1', action);
      expect(b.prisma.articleCommentReport.deleteMany).not.toHaveBeenCalled();
    }
  });

  it('admin lọc "REPORTED": bình luận đang hiện nhưng nằm trong hàng duyệt vì bị báo', async () => {
    const t = setup();
    await t.svc.adminList({ status: 'REPORTED' });
    expect((t.prisma.articleComment.findMany.mock.calls[0]![0] as { where: unknown }).where).toEqual({ status: 'PUBLISHED', heldReason: 'reports' });
  });
});

describe('Opus nit: thích/báo chỉ khi cả chuỗi đang hiện; ghim an toàn', () => {
  it('bình luận trả lời dưới gốc chờ duyệt/ẩn, hoặc bài đã gỡ: 404 cho thích và báo', async () => {
    for (const over of [{ parentStatus: 'PENDING' }, { parentStatus: 'HIDDEN' }, { parentStatus: 'REMOVED' }, { articleStatus: 'DRAFT' }]) {
      const a = setup();
      a.prisma.$queryRaw.mockResolvedValueOnce([{ ...FULL, ...over }]);
      await expect(a.svc.setLike('u1', 'c1', true)).rejects.toBeInstanceOf(NotFoundException);
      const b = setup();
      b.prisma.$queryRaw.mockResolvedValueOnce([{ ...FULL, ...over }]);
      await expect(b.svc.report('u1', 'c1', 'spam')).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  it('trả lời dưới gốc đang hiện thì thích được', async () => {
    const t = setup();
    t.prisma.$queryRaw.mockResolvedValueOnce([{ ...FULL, parentStatus: 'PUBLISHED' }]);
    await expect(t.svc.setLike('u1', 'c1', true)).resolves.toBeDefined();
  });

  it('ghim chạy trong giao dịch có khoá tư vấn theo bài; ẩn bình luận bỏ luôn ghim', async () => {
    const t = setup();
    t.prisma.articleComment.findUnique.mockResolvedValue({ id: 'c1', articleId: 'art1', parentId: null, status: 'PUBLISHED', isPinned: false });
    await t.svc.moderate('admin1', 'c1', 'pin');
    expect(t.prisma.$transaction).toHaveBeenCalled();
    expect(t.prisma.$executeRaw).toHaveBeenCalled();
    const h = setup();
    h.prisma.articleComment.findUnique.mockResolvedValue({ id: 'c1', articleId: 'art1', parentId: null, status: 'PUBLISHED', isPinned: true });
    await h.svc.moderate('admin1', 'c1', 'hide');
    expect((h.prisma.articleComment.update.mock.calls[0]![0] as { data: Record<string, unknown> }).data).toMatchObject({ status: 'HIDDEN', isPinned: false });
  });
});

describe('tên hiển thị người đã xoá tài khoản (Opus MED 5)', () => {
  it('"Người dùng đã xoá" không ra "xoá N.": hiện "Bạn Tubu" ở danh sách công khai và trả lời', async () => {
    const t = setup();
    t.prisma.articleComment.findMany.mockResolvedValueOnce([row({ user: { fullName: 'Người dùng đã xoá' }, replies: [row({ id: 'r1', user: { fullName: 'Người dùng đã xoá' } })] })]);
    const out = await t.svc.list('bai-hay', {});
    expect(out.items[0]!.author).toBe('Bạn Tubu');
    expect(out.items[0]!.replies[0]!.author).toBe('Bạn Tubu');
  });
});

describe('vòng 2 (Opus nit): thứ tự khoá', () => {
  it('moderate khoá dòng bình luận (FOR UPDATE) trước khi đọc và xoá báo cáo', async () => {
    const t = setup();
    t.prisma.articleComment.findUnique.mockResolvedValue({ id: 'c1', articleId: 'art1', parentId: null, status: 'PENDING', isPinned: false });
    await t.svc.moderate('admin1', 'c1', 'show');
    const lockSql = (t.prisma.$queryRaw.mock.calls[0]![0] as readonly string[]).join('?');
    expect(lockSql).toMatch(/FROM article_comments WHERE id = \? FOR UPDATE/);
    expect(t.prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(t.prisma.articleComment.findUnique.mock.invocationCallOrder[0]!);
    expect(t.prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(t.prisma.articleCommentReport.deleteMany.mock.invocationCallOrder[0]!);
  });

  it('thích và báo cáo khoá dòng người thao tác (FOR KEY SHARE) TRƯỚC khoá bình luận: cùng thứ tự với xoá tài khoản, không deadlock', async () => {
    for (const run of [(t: ReturnType<typeof setup>) => t.svc.setLike('u1', 'c1', true), (t: ReturnType<typeof setup>) => t.svc.report('u1', 'c1', 'spam')]) {
      const t = setup();
      await run(t);
      const userLock = t.prisma.$executeRaw.mock.calls.findIndex((c: unknown[]) => (c[0] as readonly string[]).join('?').includes('FROM users WHERE id = ? FOR KEY SHARE'));
      expect(userLock).toBeGreaterThanOrEqual(0);
      expect(t.prisma.$executeRaw.mock.invocationCallOrder[userLock]).toBeLessThan(t.prisma.$queryRaw.mock.invocationCallOrder[0]!);
    }
  });
});

describe('vòng 3 (Opus): sổ kiểm toán duyệt bình luận', () => {
  const cur = { id: 'c1', articleId: 'art1', parentId: null, status: 'PENDING', isPinned: false, heldReason: 'banned', reportCount: 3 };
  it('mỗi thao tác ghi một dòng adminAuditLog cùng giao dịch: người làm, hành động, trạng thái cũ, lý do giữ, số báo', async () => {
    const t = setup();
    t.prisma.articleComment.findUnique.mockResolvedValue(cur);
    await t.svc.moderate('staff1', 'c1', 'hide');
    expect(t.prisma.adminAuditLog.create).toHaveBeenCalledTimes(1);
    const data = (t.prisma.adminAuditLog.create.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({ actorId: 'staff1', action: 'article_comment.hide', targetType: 'ARTICLE_COMMENT', targetIds: ['c1'] });
    expect(data.payload).toMatchObject({ articleId: 'art1', before: { status: 'PENDING', heldReason: 'banned', reportCount: 3, isPinned: false } });
  });

  it('"hiện" lưu lý do và số người báo của các báo cáo bị xoá (không lưu id người báo)', async () => {
    const t = setup();
    t.prisma.articleComment.findUnique.mockResolvedValue(cur);
    t.prisma.articleCommentReport.findMany.mockResolvedValueOnce([{ reason: 'spam' }, { reason: 'spam' }, { reason: 'tho_tuc' }]);
    await t.svc.moderate('staff1', 'c1', 'show');
    const payload = (t.prisma.adminAuditLog.create.mock.calls[0]![0] as { data: { payload: Record<string, unknown> } }).data.payload;
    expect(payload.clearedReports).toEqual({ spam: 2, tho_tuc: 1 });
    expect(JSON.stringify(payload)).not.toMatch(/userId/);
    expect(t.prisma.articleCommentReport.findMany.mock.invocationCallOrder[0]).toBeLessThan(t.prisma.articleCommentReport.deleteMany.mock.invocationCallOrder[0]!);
  });

  it('hành động lỗi (409 ghim quá 3) không ghi sổ', async () => {
    const t = setup();
    t.prisma.articleComment.findUnique.mockResolvedValue({ ...cur, status: 'PUBLISHED' });
    t.prisma.articleComment.count.mockResolvedValueOnce(3);
    await expect(t.svc.moderate('a', 'c1', 'pin')).rejects.toBeDefined();
    expect(t.prisma.adminAuditLog.create).not.toHaveBeenCalled();
  });
});

describe('huy hiệu (COMMENTS-PRO)', () => {
  const withRows = (t: ReturnType<typeof setup>) =>
    t.prisma.articleComment.findMany.mockResolvedValueOnce([
      row({ id: 'a', userId: 'u2', user: { fullName: 'Nguyễn Văn Lan', role: 'CUSTOMER' }, replies: [row({ id: 'r', userId: 'u3', parentId: 'a', user: { fullName: 'Trần Mai', role: 'STAFF' } })] }),
      row({ id: 'b', userId: 'u4', user: { fullName: 'Lê Hoa', role: 'CUSTOMER' } }),
    ]);

  it('luôn có badges; STAFF/ADMIN có "team"; cờ mua tắt thì không truy vấn đơn', async () => {
    const t = setup();
    withRows(t);
    const out = await t.svc.list('bai-hay', {});
    expect(out.items[0]!.badges).toEqual([]);
    expect(out.items[0]!.replies[0]!.badges).toEqual(['team']);
    expect(t.prisma.order.groupBy).not.toHaveBeenCalled();
  });

  it('cờ mua bật: đúng 1 truy vấn gộp cho cả trang, chỉ đơn DELIVERED, mọi userId của trang kể cả trả lời', async () => {
    const t = setup({ flags: { 'articles.comments_purchase_badge': true } });
    withRows(t);
    t.prisma.order.groupBy.mockResolvedValueOnce([{ userId: 'u2' }, { userId: 'u3' }]);
    const out = await t.svc.list('bai-hay', {});
    expect(t.prisma.order.groupBy).toHaveBeenCalledTimes(1);
    const arg = t.prisma.order.groupBy.mock.calls[0][0];
    expect(arg.by).toEqual(['userId']);
    expect(arg.where.status).toEqual({ in: ['DELIVERED'] });
    expect(arg.where.placedForCustomer).toBe(false);
    expect(arg.distinct).toBeUndefined();
    expect([...arg.where.userId.in].sort()).toEqual(['u2', 'u3', 'u4']);
    expect(out.items[0]!.badges).toEqual(['purchased']);
    expect(out.items[0]!.replies[0]!.badges).toEqual(['team', 'purchased']);
    expect(out.items[1]!.badges).toEqual([]);
  });

  it('trang rỗng: không truy vấn đơn; huy hiệu không lộ userId/đơn', async () => {
    const t = setup({ flags: { 'articles.comments_purchase_badge': true } });
    expect((await t.svc.list('bai-hay', {})).items).toEqual([]);
    expect(t.prisma.order.groupBy).not.toHaveBeenCalled();
    const t2 = setup({ flags: { 'articles.comments_purchase_badge': true } });
    withRows(t2);
    t2.prisma.order.groupBy.mockResolvedValueOnce([{ userId: 'u2' }]);
    const json = JSON.stringify(await t2.svc.list('bai-hay', {}));
    for (const leak of ['userId', 'u2', 'DELIVERED', 'orderId']) expect(json).not.toContain(leak);
  });

  it('chỉ ADMIN và STAFF được "team"; DEALER, AFFILIATE, CUSTOMER không', async () => {
    const t = setup();
    t.prisma.articleComment.findMany.mockResolvedValueOnce(
      ['ADMIN', 'STAFF', 'DEALER', 'AFFILIATE', 'CUSTOMER'].map((role, i) => row({ id: `r${i}`, userId: `x${i}`, user: { fullName: 'Lê Hoa', role } })),
    );
    const out = await t.svc.list('bai-hay', {});
    expect(out.items.map((i) => i.badges)).toEqual([['team'], ['team'], [], [], []]);
  });

  it('tài khoản đã ẩn danh (xoá tài khoản) không mang huy hiệu nào', async () => {
    const t = setup({ flags: { 'articles.comments_purchase_badge': true } });
    t.prisma.articleComment.findMany.mockResolvedValueOnce([row({ id: 'a', userId: 'u2', user: { fullName: 'Người dùng đã xoá', role: 'STAFF' } })]);
    t.prisma.order.groupBy.mockResolvedValueOnce([{ userId: 'u2' }]);
    const out = await t.svc.list('bai-hay', {});
    expect(out.items[0]!.badges).toEqual([]);
  });

  it('cờ mua không phải boolean true thì coi là tắt', async () => {
    const t = setup({ flags: { 'articles.comments_purchase_badge': 'true' } });
    withRows(t);
    await t.svc.list('bai-hay', {});
    expect(t.prisma.order.groupBy).not.toHaveBeenCalled();
  });
});

describe('removeOwn — tác giả tự xoá', () => {
  const lockedRow = (over: Record<string, unknown> = {}) => [{ id: 'c1', userId: 'u1', status: 'PUBLISHED', likeCount: 0, isPinned: true, role: 'CUSTOMER', parentStatus: null, articleStatus: 'PUBLISHED', ...over }];

  it('chủ bình luận: REMOVED, bỏ ghim, ghi người thao tác', async () => {
    const t = setup();
    t.prisma.$queryRaw.mockResolvedValueOnce(lockedRow());
    await expect(t.svc.removeOwn('u1', 'c1')).resolves.toEqual({ ok: true });
    const arg = t.prisma.articleComment.update.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 'c1' });
    expect(arg.data).toMatchObject({ status: 'REMOVED', isPinned: false, moderatedById: 'u1' });
  });

  it('người khác: 404 như không có bình luận (không lộ id), không ghi gì', async () => {
    const t = setup();
    t.prisma.$queryRaw.mockResolvedValueOnce(lockedRow({ userId: 'u9' }));
    await expect(t.svc.removeOwn('u1', 'c1')).rejects.toBeInstanceOf(NotFoundException);
    expect(t.prisma.articleComment.update).not.toHaveBeenCalled();
  });

  it('bình luận đang CHỜ DUYỆT: tác giả rút lại được; người bị khoá vẫn xoá được bình luận của mình', async () => {
    const t = setup({ user: { phone: '0900000001', zaloId: '123456789012', phoneVerifiedAt: null, isBlocked: true } });
    t.prisma.$queryRaw.mockResolvedValueOnce(lockedRow({ status: 'PENDING', isPinned: false }));
    await expect(t.svc.removeOwn('u1', 'c1')).resolves.toEqual({ ok: true });
    expect(t.prisma.articleComment.update.mock.calls[0][0].data).toMatchObject({ status: 'REMOVED' });
  });

  it('đã xoá/ẩn hoặc không có: 404; cờ tắt: 404', async () => {
    const t = setup();
    t.prisma.$queryRaw.mockResolvedValueOnce(lockedRow({ status: 'REMOVED' }));
    await expect(t.svc.removeOwn('u1', 'c1')).rejects.toBeInstanceOf(NotFoundException);
    const t2 = setup({ flags: { 'articles.comments_enabled': false } });
    await expect(t2.svc.removeOwn('u1', 'c1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
