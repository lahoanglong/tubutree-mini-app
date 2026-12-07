import { BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { prepareCommentBody } from './article-comment-text';
import { ArticleCommentsService } from './article-comments.service';
import { COMMENT_BODY_MAX_INPUT, COMMENT_REPORT_REASONS } from './article-comments.constants';
import { CreateArticleCommentDto } from './dto/article-comment.dto';

/**
 * Ca bổ sung sau đột biến tay (P-T-TG-ARTICLE-COMMENTS-MUT): chữ lý do giữ khi vừa dính từ cấm vừa bật duyệt trước, mốc 24 giờ của kiểm trùng,
 * trần 500 dòng của /mine, và khoá tư vấn mang đúng tên khoá theo khách / theo bài.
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
    articleCommentLike: { findUnique: jest.fn(async () => null), create: jest.fn(async () => ({})), delete: jest.fn(async () => ({})), count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
    adminAuditLog: { create: jest.fn(async () => ({ id: 'au1' })) },
    articleCommentReport: { findUnique: jest.fn(async () => null), create: jest.fn(async () => ({})), count: jest.fn(async () => 1), findMany: jest.fn(async () => []), deleteMany: jest.fn(async () => ({ count: 0 })) },
    $queryRaw: jest.fn(async () => [{ id: 'c1', userId: 'u2', status: 'PUBLISHED', likeCount: 0, isPinned: false, role: 'CUSTOMER', parentStatus: null, articleStatus: 'PUBLISHED' }]),
    $executeRaw: jest.fn(async () => 1),
    $transaction: jest.fn(async (fn: (t: unknown) => unknown): Promise<unknown> => fn(prisma)),
  };
  const config = { get: jest.fn(async (k: string, fb: unknown) => (k in flags ? flags[k] : fb)) };
  const svc = new ArticleCommentsService(prisma as never, config as never);
  return { svc, prisma, config };
}
const createData = (p: ReturnType<typeof setup>['prisma']) => (p.articleComment.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;


const lockKeys = (t: ReturnType<typeof setup>) => t.prisma.$executeRaw.mock.calls.map((c: unknown[]) => String(c[1]));

describe('lý do giữ khi nhiều nguyên nhân cùng lúc', () => {
  it('từ cấm hoặc link ngoài thắng cờ duyệt trước: heldReason là banned/link, không phải premoderate', async () => {
    const a = setup({ flags: { 'articles.comments_premoderate': true } });
    await a.svc.create('u1', 'bai-hay', { body: 'cho vay nong lãi thấp' });
    expect(createData(a.prisma)).toMatchObject({ status: 'PENDING', heldReason: 'banned' });
    const b = setup({ flags: { 'articles.comments_premoderate': true } });
    await b.svc.create('u1', 'bai-hay', { body: 'xem https://spam.example/x' });
    expect(createData(b.prisma)).toMatchObject({ status: 'PENDING', heldReason: 'link' });
  });
});

describe('create: mốc thời gian kiểm trùng', () => {
  it('cửa sổ trùng đúng 24 giờ tính từ lúc gửi (không dài hơn)', async () => {
    const t = setup();
    const before = Date.now();
    await t.svc.create('u1', 'bai-hay', { body: 'Cảm ơn bài viết!' });
    const where = (t.prisma.articleComment.findFirst.mock.calls[0]![0] as { where: { createdAt: { gte: Date } } }).where;
    const age = before - where.createdAt.gte.getTime();
    expect(age).toBeGreaterThanOrEqual(24 * 3_600_000 - 50);
    expect(age).toBeLessThan(24 * 3_600_000 + 5000);
  });
});

describe('mine: trần dòng', () => {
  it('đọc tối đa 500 lượt thích của bài', async () => {
    const t = setup();
    await t.svc.mine('u1', 'bai-hay');
    expect(t.prisma.articleCommentLike.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 500 }));
  });
});

describe('khoá tư vấn mang đúng tên khoá', () => {
  it('gửi bình luận: khoá theo khách `article-comment:<userId>` (hai khách khác nhau không chặn nhau, một khách thì chung một khoá)', async () => {
    const t = setup();
    await t.svc.create('u1', 'bai-hay', { body: 'Cảm ơn bài viết!' });
    expect(lockKeys(t)).toEqual(['article-comment:u1']);
  });

  it('ghim: khoá theo bài `article-pin:<articleId>`', async () => {
    const t = setup();
    t.prisma.articleComment.findUnique.mockResolvedValue({ id: 'c1', articleId: 'art1', parentId: null, status: 'PUBLISHED', isPinned: false });
    await t.svc.moderate('admin1', 'c1', 'pin');
    expect(lockKeys(t)).toEqual(['article-pin:art1']);
  });
});

describe('prepareCommentBody: link và email', () => {
  it('link http tới máy nội bộ (không có tên miền công khai) vẫn bị giữ lại: lớp bắt http độc lập với lớp bắt tên miền trần', () => {
    expect(prepareCommentBody('xem http://localhost:3000/x').hold).toBe('link');
  });

  it('tên miền trần thuộc danh sách tin cậy (kể cả tên miền con) không bị giữ lại', () => {
    expect(prepareCommentBody('xem oa.zalo.me/abc').hold).toBeNull();
    expect(prepareCommentBody('xem www.tubutree.com/gioi-thieu').hold).toBeNull();
    expect(prepareCommentBody('xem evil-zalo.me/abc').hold).toBe('link');
  });

  it('địa chỉ email có đoạn giống tên miền ở phần tên ("a.vn@...") không làm bình luận bị giữ, nhưng vẫn bị che', () => {
    const r = prepareCommentBody('liên hệ a.vn@gmail.com nhé');
    expect(r.hold).toBeNull();
    expect(r.body).toContain('[email đã ẩn]');
    expect(r.body).not.toContain('gmail.com');
  });
});

describe('báo vi phạm: đủ năm lý do', () => {
  it.each([...COMMENT_REPORT_REASONS])('lý do %s được nhận', async (reason) => {
    const t = setup();
    t.prisma.articleCommentReport.count.mockResolvedValue(1);
    await expect(t.svc.report('u1', 'c1', reason)).resolves.toEqual({ ok: true });
    expect(t.prisma.articleCommentReport.create).toHaveBeenCalledWith({ data: { commentId: 'c1', userId: 'u1', reason } });
  });

  it('danh sách lý do đúng năm mục cố định', () => {
    expect([...COMMENT_REPORT_REASONS]).toEqual(['spam', 'lua_dao', 'tho_tuc', 'sai_su_that', 'khac']);
  });
});

describe('CreateArticleCommentDto: trần thô của thân request', () => {
  const errs = (body: string) => validateSync(plainToInstance(CreateArticleCommentDto, { body }));
  it('5000 ký tự qua, 5001 bị chặn (thẻ HTML dài vẫn gỡ được rồi mới kiểm 1000)', () => {
    expect(COMMENT_BODY_MAX_INPUT).toBe(5000);
    expect(errs('a'.repeat(5000))).toHaveLength(0);
    expect(errs('a'.repeat(5001)).length).toBeGreaterThan(0);
  });
});
