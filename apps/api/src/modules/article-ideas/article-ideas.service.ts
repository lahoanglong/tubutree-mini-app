import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type ArticleIdea, type ArticleIdeaStatus } from '@prisma/client';
import { ARTICLE_PRODUCTS_MAX, ARTICLE_SLUG_MAX, LEGACY_BLOG_KEYWORDS, articleSlugFromTitle, legacyKeywordOverlap } from '@tubutree/shared-types';
import { paginated } from '../../common/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { RESERVED_SLUGS } from '../articles/articles.service';
import { ARTICLE_BYLINE_DEFAULT } from '../articles/dto/article.dto';
import { isPublicArticle, publicArticleWhere } from '../articles/public-article';
import { isPublicProduct } from '../catalog/public-product';
import { popularSql } from '../catalog/search-popular.service';
import { SearchZeroResultsService } from '../catalog/search-synonyms-zero-results.service';
import {
  ARTICLE_IDEAS_LOCK_KEY,
  ARTICLE_IDEA_CLUSTERS,
  IdeaIndex,
  articleCovering,
  cleanTerm,
  guessCluster,
  ideaDedupeKey,
  ideaScore,
  ideaTokens,
  isSafeIdeaTerm,
  planIdeaSync,
  type CoveringArticle,
  type IdeaCandidate,
} from './article-idea.rules';
import { ARTICLE_IDEA_SEEDS } from './article-idea.seeds';
import type { ArticleIdeaListQuery, ArticleIdeaViewStatus, CreateArticleIdeaDto, UpdateArticleIdeaDto } from './dto/article-idea.dto';

/** Khung ngày đọc lượt tìm cho cả hai nguồn tìm kiếm. */
export const IDEA_SEARCH_DAYS = 30;
const POPULAR_LIMIT = 40;
/** Cụm chỉ một, hai người gõ có thể là chuyện riêng (tên, địa chỉ) và chưa nói lên nhu cầu: không lưu. Cùng ngưỡng với cụm phổ biến (`POPULAR_MIN_PEOPLE`). */
export const ZERO_RESULT_MIN_PEOPLE = 3;
/** Điểm tính lúc đọc (tồn kho, mùa vụ, bài mới đổi hằng ngày) nên phải đọc hết một trạng thái rồi mới xếp; trần giữ một lượt đọc có giới hạn. */
const LIST_SCAN_MAX = 1000;
const ARTICLES_SCAN_MAX = 2000;
const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 };

const ARTICLE_SELECT = { id: true, slug: true, title: true, focusKeyword: true, status: true, scheduledAt: true } as const;

/** Trạng thái đích đi từ đâu tới được. Rời `WRITING` chỉ bằng `unlink`: bấm Duyệt trên màn hình cũ không được làm rời bài người khác đang viết. */
const ALLOWED_FROM: Record<'IDEA' | 'APPROVED' | 'DROPPED', ArticleIdeaStatus[]> = {
  IDEA: ['APPROVED', 'DROPPED'],
  APPROVED: ['IDEA'],
  DROPPED: ['IDEA', 'APPROVED'],
};

const STALE = 'Ý tưởng vừa đổi trạng thái. Tải lại danh sách rồi thử lại.';

const isP2002 = (e: unknown): boolean => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

interface IdeaProduct {
  id: string;
  name: string;
  inStock: boolean;
}

export interface ArticleIdeaView {
  id: string;
  keyword: string;
  aliases: string[];
  cluster: string;
  sources: string[];
  status: ArticleIdeaViewStatus;
  pinned: boolean;
  searchCount: number;
  searchedAt: string | null;
  products: IdeaProduct[];
  article: CoveringArticle | null;
  /** Bài đã nói đúng chủ đề này mà chưa gắn vào ý tưởng. */
  covering: CoveringArticle | null;
  legacyOverlap: string[];
  score: number;
}

export interface ArticleIdeaSyncResult {
  created: number;
  updated: number;
  /** Số cụm bị bộ lọc số điện thoại, email, link bỏ; không kèm chữ. */
  skipped: number;
}

/**
 * Hàng đợi chủ đề bài viết. Nạp gợi ý từ cụm tìm ra trống, cụm tìm phổ biến, từ khoá blog cũ, 10 bài nháp và danh sách biên tập; người duyệt chọn rồi
 * chuyển thành bài nháp trống.
 */
@Injectable()
export class ArticleIdeasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly zeroResults: SearchZeroResultsService,
  ) {}

  async list(q: ArticleIdeaListQuery, now = new Date()) {
    const inCluster: Prisma.ArticleIdeaWhereInput = q.cluster ? { cluster: q.cluster } : {};
    const [rows, grouped, published, articles] = await Promise.all([
      this.prisma.articleIdea.findMany({
        where: { ...inCluster, ...statusWhere(q.status, now) },
        include: { article: { select: ARTICLE_SELECT } },
        orderBy: [{ pinned: 'desc' }, { searchCount: 'desc' }, { id: 'desc' }],
        take: LIST_SCAN_MAX,
      }),
      this.prisma.articleIdea.groupBy({ by: ['status'], where: inCluster, _count: { _all: true } }),
      this.prisma.articleIdea.count({ where: { ...inCluster, ...statusWhere('PUBLISHED', now) } }),
      this.prisma.article.findMany({ select: ARTICLE_SELECT, orderBy: { updatedAt: 'desc' }, take: ARTICLES_SCAN_MAX }),
    ]);
    const products = await this.productMap(rows.flatMap((r) => r.productIds));
    const views = rows
      .map((r) => toView(r, products, articles, now))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.score - a.score || a.keyword.localeCompare(b.keyword, 'vi'));
    const start = (q.page - 1) * q.limit;

    const counts: Record<ArticleIdeaViewStatus, number> = { IDEA: 0, APPROVED: 0, WRITING: 0, PUBLISHED: published, DROPPED: 0 };
    for (const g of grouped) counts[g.status] = g._count._all;
    counts.WRITING = Math.max(0, counts.WRITING - published);
    return { ...paginated(views.slice(start, start + q.limit), q.page, q.limit, views.length), counts, clusters: ARTICLE_IDEA_CLUSTERS };
  }

  /** Nạp gợi ý. Chạy lại không sinh dòng trùng: gộp theo cụm gần giống dưới một khoá tư vấn, và `dedupeKey` là duy nhất ở DB. Ý tưởng đã bỏ vẫn ở trạng thái bỏ. */
  async sync(now = new Date()): Promise<ArticleIdeaSyncResult> {
    const candidates = await this.candidates(now);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ARTICLE_IDEAS_LOCK_KEY}))`;
      const existing = await tx.articleIdea.findMany({
        select: { id: true, keyword: true, dedupeKey: true, aliases: true, sources: true, searchCount: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const plan = planIdeaSync(existing, candidates);

      const bySlug = await this.idsBySlug(tx, plan.create.flatMap((c) => c.productSlugs));
      const byQuery = await this.matchProducts(tx, plan.create.map((c) => c.productQuery));
      const created = await tx.articleIdea.createMany({
        data: plan.create.map((c, i) => {
          const picked = c.productSlugs.flatMap((s) => bySlug.get(s) ?? []);
          return {
            keyword: c.keyword,
            dedupeKey: c.dedupeKey,
            aliases: c.aliases,
            sources: c.sources,
            cluster: c.cluster,
            searchCount: c.searchCount,
            searchedAt: c.counted ? now : null,
            productIds: (picked.length > 0 ? picked : (byQuery.get(i) ?? [])).slice(0, ARTICLE_PRODUCTS_MAX),
          };
        }),
        skipDuplicates: true,
      });
      for (const u of plan.update) {
        await tx.articleIdea.update({
          where: { id: u.id },
          data: { aliases: u.aliases, sources: u.sources, ...(u.searchCount !== null ? { searchCount: u.searchCount } : {}) },
        });
      }
      if (plan.countedIds.length > 0) await tx.articleIdea.updateMany({ where: { id: { in: plan.countedIds } }, data: { searchedAt: now } });
      return { created: created.count, updated: plan.update.length, skipped: plan.skipped };
    }, TX_OPTIONS);
  }

  async create(dto: CreateArticleIdeaDto, userId: string): Promise<{ id: string }> {
    const keyword = cleanTerm(dto.keyword);
    if (!isSafeIdeaTerm(keyword) || ideaTokens(keyword).length === 0)
      throw new BadRequestException('Từ khoá cần có chữ và không chứa số điện thoại, email hay đường dẫn.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ARTICLE_IDEAS_LOCK_KEY}))`;
      const rows = await tx.articleIdea.findMany({ select: { keyword: true, aliases: true, dedupeKey: true, status: true } });
      const index = new IdeaIndex<(typeof rows)[number]>();
      for (const r of rows) [r.keyword, ...r.aliases].forEach((p) => index.add(p, r));
      const same = index.find(keyword);
      if (same) throw new ConflictException(`Đã có ý tưởng gần giống: "${same.keyword}"${same.status === 'DROPPED' ? ', đang ở mục Đã bỏ' : ''}.`);
      const products = await this.matchProducts(tx, [keyword]);
      return tx.articleIdea.create({
        data: {
          keyword,
          dedupeKey: ideaDedupeKey(keyword, new Set(rows.map((r) => r.dedupeKey))),
          cluster: dto.cluster ?? guessCluster(keyword),
          sources: ['MANUAL'],
          productIds: products.get(0) ?? [],
          createdById: userId,
        },
        select: { id: true },
      });
    }, TX_OPTIONS);
  }

  async update(id: string, dto: UpdateArticleIdeaDto): Promise<{ id: string }> {
    const productIds = dto.productIds && [...new Set(dto.productIds)];
    if (productIds && productIds.length > 0) {
      const found = await this.prisma.product.count({ where: { id: { in: productIds } } });
      if (found !== productIds.length) throw new BadRequestException('Không tìm thấy sản phẩm.');
    }
    const { count } = await this.prisma.articleIdea.updateMany({ where: { id }, data: { cluster: dto.cluster, pinned: dto.pinned, productIds } });
    if (count === 0) throw new NotFoundException('Không tìm thấy ý tưởng.');
    return { id };
  }

  async setStatus(id: string, status: 'IDEA' | 'APPROVED' | 'DROPPED', adminId: string): Promise<{ id: string }> {
    const { count } = await this.prisma.articleIdea.updateMany({
      where: { id, status: { in: ALLOWED_FROM[status] } },
      data: { status, decidedById: adminId, decidedAt: new Date() },
    });
    if (count === 0) {
      const cur = await this.mustFind(this.prisma, id);
      if (cur.status !== status) throw new ConflictException(STALE);
    }
    return { id };
  }

  /** Gỡ bài gắn nhầm, ý tưởng về "đã duyệt"; bài vẫn còn trong danh sách bài. Phải nêu đúng bài đang gỡ. */
  async unlink(id: string, articleId: string, adminId: string): Promise<{ id: string }> {
    const { count } = await this.prisma.articleIdea.updateMany({
      where: { id, status: 'WRITING', articleId },
      data: { status: 'APPROVED', articleId: null, decidedById: adminId, decidedAt: new Date() },
    });
    if (count === 0) {
      await this.mustFind(this.prisma, id);
      throw new ConflictException(STALE);
    }
    return { id };
  }

  /** Xoá hẳn một ý tưởng đã bỏ, để cụm lỡ chứa chuyện riêng của khách không nằm lại trong bảng. */
  async remove(id: string): Promise<{ id: string }> {
    const { count } = await this.prisma.articleIdea.deleteMany({ where: { id, status: 'DROPPED' } });
    if (count === 0) {
      await this.mustFind(this.prisma, id);
      throw new ConflictException(STALE);
    }
    return { id };
  }

  /** Gắn một bài đã có vào ý tưởng, để không viết thêm bài trùng. */
  async link(id: string, articleId: string, adminId: string): Promise<{ id: string }> {
    const article = await this.prisma.article.findUnique({ where: { id: articleId }, select: { id: true } });
    if (!article) throw new BadRequestException('Không tìm thấy bài viết.');
    const { count } = await this.prisma.articleIdea.updateMany({
      where: { id, status: { in: ['IDEA', 'APPROVED'] } },
      data: { status: 'WRITING', articleId, decidedById: adminId, decidedAt: new Date() },
    });
    if (count === 0) {
      const cur = await this.mustFind(this.prisma, id);
      if (cur.articleId !== articleId) throw new ConflictException('Ý tưởng này đã gắn bài khác hoặc đã bỏ. Tải lại danh sách rồi thử lại.');
    }
    return { id };
  }

  /** Tạo bài nháp trống cho ý tưởng đã duyệt. Bấm hai lần (hay hai người cùng bấm) chỉ ra một bài: dòng ý tưởng bị khoá, lần sau nhận lại bài đã tạo. */
  async startDraft(id: string, userId: string): Promise<{ articleId: string; created: boolean }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "article_ideas" WHERE "id" = ${id} FOR UPDATE`;
        const idea = await this.mustFind(tx, id);
        if (idea.articleId) return { articleId: idea.articleId, created: false };
        if (idea.status !== 'APPROVED' && idea.status !== 'WRITING') throw new ConflictException('Ý tưởng chưa được duyệt nên chưa viết được.');
        const products = await tx.product.findMany({ where: { id: { in: idea.productIds } }, select: { id: true } });
        const alive = new Set(products.map((p) => p.id));
        const article = await tx.article.create({
          data: {
            slug: await freeSlug(tx, idea.keyword),
            title: idea.keyword.charAt(0).toLocaleUpperCase('vi') + idea.keyword.slice(1),
            description: '',
            bodyHtml: '',
            focusKeyword: idea.keyword,
            productIds: idea.productIds.filter((p) => alive.has(p)).slice(0, ARTICLE_PRODUCTS_MAX),
            bylineName: ARTICLE_BYLINE_DEFAULT,
            status: 'DRAFT',
            createdById: userId,
            updatedById: userId,
          },
          select: { id: true },
        });
        await tx.articleIdea.update({ where: { id }, data: { status: 'WRITING', articleId: article.id } });
        return { articleId: article.id, created: true };
      }, TX_OPTIONS);
    } catch (e) {
      throw isP2002(e) ? new ConflictException('Đường dẫn bài vừa có người dùng. Bấm lại để thử đường dẫn khác.') : e;
    }
  }

  private async mustFind(db: Prisma.TransactionClient, id: string): Promise<ArticleIdea> {
    const row = await db.articleIdea.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy ý tưởng.');
    return row;
  }

  /** Danh sách soạn sẵn đứng trước để chữ có dấu, cụm chủ đề và sản phẩm của nó thắng cụm khách gõ khi gộp. */
  private async candidates(now: Date): Promise<IdeaCandidate[]> {
    const since = new Date(now.getTime() - IDEA_SEARCH_DAYS * 86_400_000);
    const [zero, popular] = await Promise.all([
      this.zeroResults.report(IDEA_SEARCH_DAYS, now, ZERO_RESULT_MIN_PEOPLE),
      this.prisma.$queryRaw<{ display: string; hits: number }[]>(popularSql(since, POPULAR_LIMIT)),
    ]);
    return [
      ...ARTICLE_IDEA_SEEDS.map((s) => ({ ...s, count: null })),
      ...LEGACY_BLOG_KEYWORDS.map((term) => ({ term, source: 'LEGACY_BLOG' as const, count: null })),
      ...popular.map((p) => ({ term: p.display.normalize('NFC').toLocaleLowerCase('vi'), source: 'POPULAR_SEARCH' as const, count: Number(p.hits) })),
      // Cụm này vốn không khớp tên món nào: dò sản phẩm theo từ đồng nghĩa hoặc cụm gợi ý của thẻ "Từ khoá tìm chưa ra".
      ...zero.items.map((z) => ({ term: z.term, source: 'ZERO_RESULT' as const, count: z.count, productQuery: z.synonym?.canonical ?? z.suggestions[0] })),
    ];
  }

  private async idsBySlug(tx: Prisma.TransactionClient, slugs: readonly string[]): Promise<Map<string, string>> {
    if (slugs.length === 0) return new Map();
    const rows = await tx.product.findMany({ where: { slug: { in: [...slugs] } }, select: { id: true, slug: true } });
    return new Map(rows.map((r) => [r.slug, r.id]));
  }

  /** Sản phẩm đang bán có đủ các chữ của từng cụm trong tên (so cả chữ), còn hàng trước. Một câu SQL cho mọi cụm; khoá của kết quả là vị trí cụm. */
  private async matchProducts(tx: Prisma.TransactionClient, queries: readonly string[]): Promise<Map<number, string[]>> {
    const words = queries.map((q) => ideaTokens(q).join(' '));
    const out = new Map<number, string[]>();
    if (words.every((w) => w === '')) return out;
    const rows = await tx.$queryRaw<{ i: number; id: string }[]>(Prisma.sql`
      SELECT (q.ord - 1)::int AS i, m.id
      FROM unnest(${words}::text[]) WITH ORDINALITY AS q(words, ord)
      CROSS JOIN LATERAL (
        SELECT p.id, p."soldApp30d" AS sold,
          EXISTS (SELECT 1 FROM variations v WHERE v."productId" = p.id AND v."isActive" = true AND v.stock > 0) AS in_stock
        FROM products p
        WHERE q.words <> ''
          AND p."isActive" = true
          AND p."approvalStatus" = 'APPROVED'
          AND NOT EXISTS (
            SELECT 1 FROM unnest(string_to_array(q.words, ' ')) AS w(t)
            -- Từ khoá đã đổi "rửa bát" thành "rửa chén" (ideaTokens): tên món đổi theo cho khớp.
            WHERE strpos(replace(' ' || regexp_replace(p."nameSearch", '[^a-z0-9]+', ' ', 'g') || ' ', ' rua bat ', ' rua chen '), ' ' || w.t || ' ') = 0
          )
        ORDER BY in_stock DESC, sold DESC, p.id ASC
        LIMIT ${ARTICLE_PRODUCTS_MAX}
      ) m
      ORDER BY q.ord, m.in_stock DESC, m.sold DESC, m.id ASC`);
    for (const r of rows) out.set(r.i, [...(out.get(r.i) ?? []), r.id]);
    return out;
  }

  private async productMap(ids: readonly string[]): Promise<Map<string, IdeaProduct>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.prisma.product.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true, isActive: true, approvalStatus: true, variations: { where: { isActive: true, stock: { gt: 0 } }, select: { id: true }, take: 1 } },
    });
    return new Map(rows.map((p) => [p.id, { id: p.id, name: p.name, inStock: isPublicProduct(p) && p.variations.length > 0 }]));
  }
}

/** "Đã đăng" là khách đọc được bài; bài hẹn giờ chưa tới vẫn nằm ở "đang viết". */
function statusWhere(status: ArticleIdeaViewStatus | undefined, now: Date): Prisma.ArticleIdeaWhereInput {
  if (!status) return {};
  if (status === 'PUBLISHED') return { status: 'WRITING', article: publicArticleWhere(now) };
  if (status === 'WRITING') return { status: 'WRITING', OR: [{ articleId: null }, { article: { NOT: publicArticleWhere(now) } }] };
  return { status };
}

function toView(r: ArticleIdea & { article: CoveringArticle | null }, products: ReadonlyMap<string, IdeaProduct>, articles: readonly CoveringArticle[], now: Date): ArticleIdeaView {
  const linked = r.productIds.flatMap((id) => products.get(id) ?? []);
  const covering = r.article ? null : articleCovering(r.keyword, articles);
  const legacyOverlap = legacyKeywordOverlap(r.keyword);
  const score = ideaScore(
    {
      keyword: r.keyword,
      searchCount: r.searchCount,
      searchedAt: r.searchedAt,
      inStock: linked.some((p) => p.inStock),
      hasArticle: r.article !== null || covering !== null,
      legacyOverlap: legacyOverlap.length > 0,
    },
    now,
  );
  return {
    id: r.id,
    keyword: r.keyword,
    aliases: r.aliases,
    cluster: r.cluster,
    sources: r.sources,
    status: r.status === 'WRITING' && r.article && isPublicArticle(r.article, now) ? 'PUBLISHED' : r.status,
    pinned: r.pinned,
    searchCount: r.searchCount,
    searchedAt: r.searchedAt?.toISOString() ?? null,
    products: linked,
    article: r.article,
    covering,
    legacyOverlap,
    score: score.total,
  };
}

export async function freeSlug(tx: Prisma.TransactionClient, keyword: string): Promise<string> {
  const base = articleSlugFromTitle(keyword).slice(0, ARTICLE_SLUG_MAX - 4).replace(/-+$/, '') || 'bai-moi';
  const taken = new Set((await tx.article.findMany({ where: { slug: { startsWith: base } }, select: { slug: true } })).map((a) => a.slug));
  // Slug cũ đang dẫn sang bài khác: bài mới lấy lại slug này sẽ cắt mất link cũ ngay khi đăng.
  (await tx.articleRedirect.findMany({ where: { fromSlug: { startsWith: base } }, select: { fromSlug: true } })).forEach((r) => taken.add(r.fromSlug));
  RESERVED_SLUGS.forEach((s) => taken.add(s));
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
  return slug;
}
