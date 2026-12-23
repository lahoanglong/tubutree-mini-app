import { ANONYMIZED_NAME } from '../users/account-deletion.service';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { publicDisplayName } from '../../common/mask-name';
import { isRealUser } from '../../common/real-user';
import { PrismaService } from '../../prisma/prisma.service';
import { DEFAULT_BANNED_KEYWORDS, parseBannedKeywords } from '../feed/content-filter';
import { SystemConfigService } from '../system-config/system-config.service';
import { prepareCommentBody } from './article-comment-text';
import { isPublicArticle, publicArticleWhere } from './public-article';
import {
  ARTICLE_COMMENTS_ENABLED_KEY,
  ARTICLE_COMMENTS_PREMODERATE_KEY,
  ARTICLE_COMMENTS_PURCHASE_BADGE_KEY,
  COMMENT_PURCHASE_ORDER_STATUSES,
  BANNED_KEYWORDS_KEY,
  COMMENT_ADMIN_ACTIONS,
  COMMENT_ADMIN_PAGE,
  COMMENT_BURST_MAX,
  COMMENT_BURST_WINDOW_MS,
  COMMENT_COUNTS_MAX_SLUGS,
  COMMENT_DAILY_MAX,
  COMMENT_DUPLICATE_WINDOW_MS,
  COMMENT_LIKE_DAILY_MAX,
  COMMENT_PAGE_DEFAULT,
  COMMENT_PAGE_MAX,
  COMMENT_PINNED_MAX,
  COMMENT_REACTIONS,
  COMMENT_REPLIES_MAX,
  COMMENT_REPORT_AUTO_HOLD,
  COMMENT_REPORT_REASONS,
  type CommentAdminAction,
  type CommentReaction,
  type CommentSort,
} from './article-comments.constants';

type Status = 'PUBLISHED' | 'PENDING' | 'HIDDEN' | 'REMOVED';
const STATUSES: readonly Status[] = ['PUBLISHED', 'PENDING', 'HIDDEN', 'REMOVED'];
/** Hàng duyệt "bị báo": đang hiện nhưng đủ báo cáo (ghim/nhân viên không tự ẩn). */
const REPORTED = 'REPORTED';
/** Bình luận khách thấy: đang hiện, và nếu là trả lời thì gốc cũng đang hiện (ẩn gốc là ẩn cả nhánh). */
const visible = (): Prisma.ArticleCommentWhereInput => ({ status: 'PUBLISHED', OR: [{ parentId: null }, { parent: { status: 'PUBLISHED' } }] });

export interface PublicComment {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  likeCount: number;
  isPinned: boolean;
  /** Chỉ hai giá trị cố định, do máy chủ tính: 'team' (nhân viên/quản trị) và 'purchased' (có đơn đã giao, khi cờ bật). */
  badges: CommentBadge[];
  /** Số cảm xúc theo loại (chỉ loại có người chọn). `likeCount` là tổng. */
  reactions: Record<string, number>;
  replies: PublicComment[];
}

type CommentBadge = 'team' | 'purchased';

interface LockedComment {
  id: string;
  userId: string;
  status: string;
  likeCount: number;
  isPinned: boolean;
  role: string;
  parentStatus: string | null;
  articleStatus: string;
  articleScheduledAt: Date | null;
}

interface CommentRow {
  id: string;
  body: string;
  createdAt: Date;
  likeCount: number;
  isPinned: boolean;
  userId: string;
  user: { fullName: string | null; role?: string };
  replies?: CommentRow[];
}

const toPublic = (r: CommentRow, buyers: ReadonlySet<string>, reactions: ReadonlyMap<string, Record<string, number>> = new Map()): PublicComment => {
  const anonymized = r.user.fullName === ANONYMIZED_NAME;
  return {
  id: r.id,
  author: publicDisplayName(anonymized ? null : r.user.fullName),
  body: r.body,
  createdAt: r.createdAt.toISOString(),
  likeCount: r.likeCount,
  isPinned: r.isPinned,
  badges: anonymized ? [] : [...(r.user.role === 'STAFF' || r.user.role === 'ADMIN' ? (['team'] as const) : []), ...(buyers.has(r.userId) ? (['purchased'] as const) : [])],
  reactions: reactions.get(r.id) ?? {},
  replies: (r.replies ?? []).map((x) => toPublic(x, buyers, reactions)),
  };
};

const clamp = (n: unknown, min: number, max: number, fallback: number): number => {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.trunc(n) : fallback;
  return Math.min(max, Math.max(min, v));
};

/**
 * Bình luận bài Cẩm nang (cờ `articles.comments_enabled`, mặc định TẮT: mọi route khách trả 404). Chỉ tài khoản đăng nhập thật bình luận; chữ đã bỏ HTML và
 * che SĐT/email TRƯỚC khi lưu; từ cấm/link ngoài/đủ báo/duyệt trước đều đưa vào CHỜ DUYỆT chứ không từ chối. Số đếm thích cộng/trừ cùng giao dịch với dòng thích
 * sau khi khoá dòng bình luận. Công khai không bao giờ trả userId, SĐT hay họ tên đầy đủ. Quản trị (ẩn/hiện/xoá/ghim) không phụ thuộc cờ để dọn được khi đã tắt.
 */
@Injectable()
export class ArticleCommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  private async assertEnabled(): Promise<void> {
    if ((await this.config.get<boolean>(ARTICLE_COMMENTS_ENABLED_KEY, false)) !== true) throw new NotFoundException();
  }

  private async publishedArticle(slug: string): Promise<{ id: string }> {
    const article = await this.prisma.article.findFirst({ where: { slug, ...publicArticleWhere(new Date()) }, select: { id: true } });
    if (!article) throw new NotFoundException('Không tìm thấy bài viết');
    return article;
  }

  /** Chỉ tài khoản đăng nhập thật và chưa bị khoá. Phiên khách vãng lai (`guest_`) tạo hàng loạt nên không được ghi gì. */
  private async assertCanWrite(db: Pick<Prisma.TransactionClient, 'user'>, userId: string): Promise<void> {
    const u = await db.user.findUnique({ where: { id: userId }, select: { phone: true, zaloId: true, phoneVerifiedAt: true, isBlocked: true } });
    if (!u || !isRealUser(u) || u.isBlocked) throw new ForbiddenException('Đăng nhập tài khoản của bạn để bình luận.');
  }

  async list(slug: string, q: { sort?: CommentSort; page?: number; limit?: number }) {
    await this.assertEnabled();
    const article = await this.publishedArticle(slug);
    const limit = clamp(q.limit, 1, COMMENT_PAGE_MAX, COMMENT_PAGE_DEFAULT);
    const page = clamp(q.page, 1, 10_000, 1);
    const orderBy: Prisma.ArticleCommentOrderByWithRelationInput[] =
      q.sort === 'top'
        ? [{ isPinned: 'desc' }, { likeCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
        : [{ isPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }];
    const topWhere = { articleId: article.id, parentId: null, status: 'PUBLISHED' } as const;
    const [rows, total, topTotal] = await Promise.all([
      this.prisma.articleComment.findMany({
        where: topWhere,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        include: {
          user: { select: { fullName: true, role: true } },
          replies: {
            where: { status: 'PUBLISHED' },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            take: COMMENT_REPLIES_MAX,
            include: { user: { select: { fullName: true, role: true } } },
          },
        },
      }),
      this.prisma.articleComment.count({ where: { articleId: article.id, ...visible() } }),
      this.prisma.articleComment.count({ where: topWhere }),
    ]);
    const typed = rows as unknown as CommentRow[];
    const buyers = await this.buyersAmong(typed.flatMap((r) => [r.userId, ...(r.replies ?? []).map((x) => x.userId)]));
    const ids = typed.flatMap((c) => [c.id, ...(c.replies ?? []).map((x) => x.id)]);
    const grouped = ids.length
      ? await this.prisma.articleCommentLike.groupBy({ by: ['commentId', 'kind'], where: { commentId: { in: ids } }, _count: { _all: true }, orderBy: [{ commentId: 'asc' }, { kind: 'asc' }] })
      : [];
    const reactions = new Map<string, Record<string, number>>();
    for (const g of grouped) reactions.set(g.commentId, { ...(reactions.get(g.commentId) ?? {}), [g.kind]: (g._count as { _all: number })._all });
    return { total, topTotal, page, limit, items: typed.map((r) => toPublic(r, buyers, reactions)) };
  }

  /** Khách có ít nhất một đơn đã giao, trong MỘT truy vấn cho cả trang. Cờ tắt hoặc trang rỗng: không đụng bảng đơn. */
  private async buyersAmong(userIds: readonly string[]): Promise<Set<string>> {
    const ids = [...new Set(userIds)];
    if (ids.length === 0 || (await this.config.get<boolean>(ARTICLE_COMMENTS_PURCHASE_BADGE_KEY, false)) !== true) return new Set();
    // Chỉ đơn của chính người bình luận: đơn CTV lên hộ khách (placedForCustomer) mang userId của CTV nên không được tính.
    const rows = await this.prisma.order.groupBy({ by: ['userId'], where: { userId: { in: ids }, placedForCustomer: false, status: { in: [...COMMENT_PURCHASE_ORDER_STATUSES] } }, orderBy: { userId: 'asc' } });
    return new Set(rows.map((r) => r.userId));
  }

  /** Số bình luận đang hiện của từng bài đã đăng (gốc + trả lời); một truy vấn gộp cho cả trang danh sách. Slug lạ hoặc chưa đăng bị bỏ. */
  async counts(slugs: readonly string[]): Promise<{ counts: Record<string, number> }> {
    await this.assertEnabled();
    const unique = [...new Set(slugs.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean))];
    if (unique.length > COMMENT_COUNTS_MAX_SLUGS) throw new BadRequestException(`Tối đa ${COMMENT_COUNTS_MAX_SLUGS} bài mỗi lần.`);
    if (unique.length === 0) return { counts: {} };
    const articles = await this.prisma.article.findMany({ where: { slug: { in: unique }, ...publicArticleWhere(new Date()) }, select: { id: true, slug: true } });
    if (articles.length === 0) return { counts: {} };
    const grouped = await this.prisma.articleComment.groupBy({ by: ['articleId'], where: { articleId: { in: articles.map((a) => a.id) }, ...visible() }, _count: { _all: true }, orderBy: { articleId: 'asc' } });
    const byId = new Map(grouped.map((g) => [g.articleId, (g._count as { _all: number })._all]));
    return { counts: Object.fromEntries(articles.map((a) => [a.slug, byId.get(a.id) ?? 0])) };
  }

  async create(userId: string, slug: string, dto: { body: unknown; parentId?: string | null }): Promise<{ id: string; status: Status }> {
    await this.assertEnabled();
    await this.assertCanWrite(this.prisma, userId);
    const article = await this.publishedArticle(slug);
    const keywords = parseBannedKeywords(await this.config.get<unknown>(BANNED_KEYWORDS_KEY, DEFAULT_BANNED_KEYWORDS));
    const premoderate = (await this.config.get<boolean>(ARTICLE_COMMENTS_PREMODERATE_KEY, false)) === true;
    const { body, hold } = prepareCommentBody(dto.body, keywords);
    return this.prisma.$transaction(async (tx) => {
      // Khoá tư vấn theo khách: hai lần gửi song song không cùng đếm "dưới trần" rồi cùng ghi.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`article-comment:${userId}`}))`;
      let parentId: string | null = null;
      if (dto.parentId) {
        const parent = await tx.articleComment.findUnique({ where: { id: dto.parentId }, select: { id: true, articleId: true, parentId: true, status: true } });
        if (!parent || parent.articleId !== article.id || parent.status !== 'PUBLISHED') throw new NotFoundException('Không trả lời được bình luận này.');
        if (parent.parentId !== null) throw new BadRequestException('Chỉ trả lời được bình luận gốc, không trả lời một trả lời.');
        parentId = parent.id;
      }
      const now = Date.now();
      const burst = await tx.articleComment.count({ where: { userId, createdAt: { gte: new Date(now - COMMENT_BURST_WINDOW_MS) } } });
      const day = await tx.articleComment.count({ where: { userId, createdAt: { gte: new Date(now - 24 * 3_600_000) } } });
      if (burst >= COMMENT_BURST_MAX || day >= COMMENT_DAILY_MAX) throw new HttpException('Bạn bình luận nhanh quá, đợi một chút nhé.', HttpStatus.TOO_MANY_REQUESTS);
      const dup = await tx.articleComment.findFirst({ where: { userId, articleId: article.id, body, createdAt: { gte: new Date(now - COMMENT_DUPLICATE_WINDOW_MS) } }, select: { id: true } });
      if (dup) throw new ConflictException('Bạn đã gửi đúng nội dung này rồi.');
      const heldReason = hold ?? (premoderate ? 'premoderate' : null);
      const created = await tx.articleComment.create({
        data: { articleId: article.id, userId, parentId, body, status: heldReason ? 'PENDING' : 'PUBLISHED', heldReason },
        select: { id: true, status: true },
      });
      return { id: created.id, status: created.status as Status };
    });
  }

  /**
   * Khoá dòng người thao tác (FOR KEY SHARE) TRƯỚC khoá bình luận: xoá tài khoản giữ khoá users rồi mới sửa bình luận của họ; nếu lượt thích/báo giữ bình luận
   * rồi mới chờ users (khoá khoá ngoại) thì hai bên chờ nhau (40P01). Cùng thứ tự users → bình luận thì chỉ xếp hàng.
   */
  private async lockActor(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    await tx.$executeRaw`SELECT 1 FROM users WHERE id = ${userId} FOR KEY SHARE`;
  }

  /**
   * Khoá dòng bình luận (FOR UPDATE) và chỉ nhận bình luận đang hiện THẬT: chính nó, gốc của nó (nếu là trả lời) và bài đều phải đang đăng.
   * Trả thêm ghim và vai trò tác giả để quyết định có tự ẩn khi bị báo không.
   */
  private async lockVisible(tx: Prisma.TransactionClient, commentId: string): Promise<LockedComment> {
    const rows = await tx.$queryRaw<LockedComment[]>`
      SELECT c.id, c."userId", c.status::text AS status, c."likeCount", c."isPinned", u.role::text AS role,
             p.status::text AS "parentStatus", a.status::text AS "articleStatus", a."scheduledAt" AS "articleScheduledAt"
      FROM article_comments c
      JOIN users u ON u.id = c."userId"
      JOIN articles a ON a.id = c."articleId"
      LEFT JOIN article_comments p ON p.id = c."parentId"
      WHERE c.id = ${commentId}
      FOR UPDATE OF c`;
    const c = rows[0];
    const articleShown = !!c && isPublicArticle({ status: c.articleStatus, scheduledAt: c.articleScheduledAt }, new Date());
    if (!c || c.status !== 'PUBLISHED' || !articleShown || (c.parentStatus !== null && c.parentStatus !== 'PUBLISHED')) throw new NotFoundException('Không tìm thấy bình luận.');
    return c;
  }

  async setLike(userId: string, commentId: string, on: boolean, kind: CommentReaction = 'like'): Promise<{ liked: boolean; count: number; kind: CommentReaction | null }> {
    if (!(COMMENT_REACTIONS as readonly string[]).includes(kind)) throw new BadRequestException('Cảm xúc không hợp lệ.');
    await this.assertEnabled();
    return this.prisma.$transaction(async (tx) => {
      await this.assertCanWrite(tx, userId);
      await this.lockActor(tx, userId);
      const c = await this.lockVisible(tx, commentId);
      if (c.userId === userId) throw new ForbiddenException('Bạn không thích bình luận của chính mình được.');
      const existing = await tx.articleCommentLike.findUnique({ where: { commentId_userId: { commentId, userId } }, select: { id: true, kind: true } });
      if (on && !existing) {
        const since = new Date(Date.now() - 24 * 3_600_000);
        if ((await tx.articleCommentLike.count({ where: { userId, createdAt: { gte: since } } })) >= COMMENT_LIKE_DAILY_MAX) {
          throw new HttpException('Bạn bấm nhanh quá, đợi một chút nhé.', HttpStatus.TOO_MANY_REQUESTS);
        }
        await tx.articleCommentLike.create({ data: { commentId, userId, kind } });
        const updated = await tx.articleComment.update({ where: { id: commentId }, data: { likeCount: c.likeCount + 1 }, select: { likeCount: true } });
        return { liked: true, count: updated.likeCount, kind };
      }
      if (on && existing && (existing.kind ?? 'like') !== kind) {
        // Đổi cảm xúc: tổng không đổi (vẫn một người một lượt).
        await tx.articleCommentLike.update({ where: { id: existing.id }, data: { kind } });
        return { liked: true, count: c.likeCount, kind };
      }
      if (!on && existing) {
        await tx.articleCommentLike.delete({ where: { id: existing.id } });
        const updated = await tx.articleComment.update({ where: { id: commentId }, data: { likeCount: Math.max(0, c.likeCount - 1) }, select: { likeCount: true } });
        return { liked: false, count: updated.likeCount, kind: null };
      }
      return { liked: on, count: c.likeCount, kind: on ? kind : null };
    });
  }

  async report(userId: string, commentId: string, reason: string): Promise<{ ok: true }> {
    await this.assertEnabled();
    if (typeof reason !== 'string' || !(COMMENT_REPORT_REASONS as readonly string[]).includes(reason)) throw new BadRequestException('Chọn lý do báo vi phạm.');
    return this.prisma.$transaction(async (tx) => {
      await this.assertCanWrite(tx, userId);
      await this.lockActor(tx, userId);
      const c = await this.lockVisible(tx, commentId);
      if (c.userId === userId) throw new ForbiddenException('Bạn không báo bình luận của chính mình được.');
      const existing = await tx.articleCommentReport.findUnique({ where: { commentId_userId: { commentId, userId } }, select: { id: true } });
      if (existing) return { ok: true as const };
      await tx.articleCommentReport.create({ data: { commentId, userId, reason } });
      const reporters = await tx.articleCommentReport.count({ where: { commentId } });
      // Bình luận đang ghim hay của nhân viên/quản trị không tự ẩn vì ba tài khoản báo: vào hàng duyệt (heldReason) nhưng vẫn hiện.
      const protectedComment = c.isPinned || c.role === 'STAFF' || c.role === 'ADMIN';
      await tx.articleComment.update({
        where: { id: commentId },
        data:
          reporters < COMMENT_REPORT_AUTO_HOLD
            ? { reportCount: reporters }
            : protectedComment
              ? { reportCount: reporters, heldReason: 'reports' }
              : { reportCount: reporters, status: 'PENDING', heldReason: 'reports' },
      });
      return { ok: true as const };
    });
  }

  /**
   * Tác giả tự xoá bình luận của mình (mềm: REMOVED, bỏ ghim). Hạn mức bình luận đếm theo createdAt nên xoá không hoàn lại lượt. Trả lời của nó ẩn theo
   * vì list chỉ lấy trả lời của gốc đang hiện.
   */
  async removeOwn(userId: string, commentId: string): Promise<{ ok: true }> {
    await this.assertEnabled();
    return this.prisma.$transaction(async (tx) => {
      // Không dùng assertCanWrite/lockVisible: người bị khoá vẫn rút lại được bình luận của mình, và bình luận CHỜ DUYỆT cũng rút được.
      await this.lockActor(tx, userId);
      const rows = await tx.$queryRaw<{ userId: string; status: string }[]>`SELECT "userId", status::text AS status FROM article_comments WHERE id = ${commentId} FOR UPDATE`;
      const c = rows[0];
      if (!c || c.userId !== userId || (c.status !== 'PUBLISHED' && c.status !== 'PENDING')) throw new NotFoundException('Không tìm thấy bình luận.');
      await tx.articleComment.update({ where: { id: commentId }, data: { status: 'REMOVED', isPinned: false, moderatedById: userId, moderatedAt: new Date() } });
      return { ok: true as const };
    });
  }

  /** Những bình luận của bài mà khách đã thích (kèm loại cảm xúc), và bình luận đang hiện của chính khách (web hiện nút Xoá). Riêng cho từng khách nên KHÔNG nằm trong danh sách công khai dùng chung. */
  async mine(userId: string, slug: string): Promise<{ liked: string[]; reactions: Record<string, string>; own: string[] }> {
    await this.assertEnabled();
    const [rows, own] = await Promise.all([
      this.prisma.articleCommentLike.findMany({ where: { userId, comment: { article: { slug } } }, select: { commentId: true, kind: true }, take: 500 }),
      this.prisma.articleComment.findMany({ where: { userId, article: { slug }, status: 'PUBLISHED' }, select: { id: true }, take: 500 }),
    ]);
    return { liked: rows.map((r) => r.commentId), reactions: Object.fromEntries(rows.map((r) => [r.commentId, r.kind ?? 'like'])), own: own.map((r) => r.id) };
  }

  // ----- Quản trị (không phụ thuộc cờ) -----

  async adminList(q: { status?: string; articleId?: string; page?: number }) {
    const status: Status = STATUSES.includes(q.status as Status) ? (q.status as Status) : 'PENDING';
    const page = clamp(q.page, 1, 10_000, 1);
    const base = q.status === REPORTED ? { status: 'PUBLISHED' as const, heldReason: 'reports' } : { status };
    const where = { ...base, ...(q.articleId ? { articleId: q.articleId } : {}) };
    const rows = await this.prisma.articleComment.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * COMMENT_ADMIN_PAGE,
      take: COMMENT_ADMIN_PAGE,
      select: {
        id: true,
        articleId: true,
        parentId: true,
        userId: true,
        body: true,
        status: true,
        isPinned: true,
        likeCount: true,
        reportCount: true,
        heldReason: true,
        createdAt: true,
        article: { select: { slug: true, title: true } },
        user: { select: { fullName: true } },
      },
    });
    return {
      page,
      items: rows.map((r) => ({
        id: r.id,
        articleId: r.articleId,
        articleSlug: r.article.slug,
        articleTitle: r.article.title,
        parentId: r.parentId,
        userId: r.userId,
        author: publicDisplayName(r.user.fullName === ANONYMIZED_NAME ? null : r.user.fullName),
        body: r.body,
        status: r.status,
        isPinned: r.isPinned,
        likeCount: r.likeCount,
        reportCount: r.reportCount,
        heldReason: r.heldReason,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async moderate(adminId: string, id: string, action: CommentAdminAction) {
    if (!(COMMENT_ADMIN_ACTIONS as readonly string[]).includes(action)) throw new BadRequestException('Thao tác không hợp lệ.');
    return this.prisma.$transaction(async (tx) => {
      // Khoá dòng trước khi đọc: một báo cáo vừa ghi xong không lọt qua deleteMany mà reportCount vẫn về 0.
      await tx.$queryRaw`SELECT id FROM article_comments WHERE id = ${id} FOR UPDATE`;
      const c = await tx.articleComment.findUnique({ where: { id }, select: { id: true, articleId: true, parentId: true, status: true, isPinned: true, heldReason: true, reportCount: true } });
      if (!c) throw new NotFoundException('Không tìm thấy bình luận.');
      let clearedReports: Record<string, number> | undefined;
      const stamp = { moderatedById: adminId, moderatedAt: new Date() };
      let data: Prisma.ArticleCommentUpdateInput;
      switch (action) {
        case 'hide':
          // Ẩn bỏ luôn ghim: hiện lại sau này không làm số ghim vượt trần.
          data = { status: 'HIDDEN', isPinned: false };
          break;
        case 'show': {
          if (c.status === 'REMOVED') throw new ConflictException('Bình luận đã xoá, không hiện lại được.');
          // Quản trị đã xem xong: báo cáo cũ không được cộng dồn với báo cáo sau (nếu không, một báo cáo nữa là bị ẩn lại ngay).
          // Giữ lại thống kê lý do (không giữ id người báo) trong sổ kiểm toán trước khi xoá báo cáo.
          const reports = await tx.articleCommentReport.findMany({ where: { commentId: id }, select: { reason: true } });
          clearedReports = {};
          for (const r of reports) clearedReports[r.reason] = (clearedReports[r.reason] ?? 0) + 1;
          await tx.articleCommentReport.deleteMany({ where: { commentId: id } });
          data = { status: 'PUBLISHED', heldReason: null, reportCount: 0 };
          break;
        }
        case 'remove':
          data = { status: 'REMOVED', isPinned: false };
          break;
        case 'pin': {
          if (c.parentId !== null) throw new BadRequestException('Chỉ ghim được bình luận gốc.');
          if (c.status !== 'PUBLISHED') throw new BadRequestException('Chỉ ghim được bình luận đang hiện.');
          // Khoá theo bài: hai quản trị ghim cùng lúc không cùng qua trần.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`article-pin:${c.articleId}`}))`;
          const pinned = await tx.articleComment.count({ where: { articleId: c.articleId, isPinned: true, status: 'PUBLISHED' } });
          if (pinned >= COMMENT_PINNED_MAX) throw new ConflictException(`Mỗi bài ghim tối đa ${COMMENT_PINNED_MAX} bình luận.`);
          data = { isPinned: true };
          break;
        }
        default:
          data = { isPinned: false };
      }
      const updated = await tx.articleComment.update({ where: { id }, data: { ...data, ...stamp }, select: { id: true, status: true, isPinned: true } });
      // Sổ kiểm toán lâu dài (cột moderatedById/At chỉ giữ lần sau cùng): ai làm gì, từ trạng thái nào. Cùng giao dịch nên thao tác lỗi không để lại dòng.
      await tx.adminAuditLog.create({
        data: {
          actorId: adminId,
          action: `article_comment.${action}`,
          targetType: 'ARTICLE_COMMENT',
          targetIds: [id],
          payload: { articleId: c.articleId, before: { status: c.status, heldReason: c.heldReason ?? null, reportCount: c.reportCount ?? 0, isPinned: c.isPinned }, ...(clearedReports ? { clearedReports } : {}) },
        },
      });
      return updated;
    });
  }
}
