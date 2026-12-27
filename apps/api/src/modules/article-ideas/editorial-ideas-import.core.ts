import type { ArticleIdeaStatus, Prisma, PrismaClient } from '@prisma/client';
import { ARTICLE_PRODUCTS_MAX } from '@tubutree/shared-types';
import { isPublicProduct } from '../catalog/public-product';
import { ARTICLE_IDEAS_LOCK_KEY, IdeaIndex, articleCovering, ideaDedupeKey, type ArticleIdeaCluster, type CoveringArticle } from './article-idea.rules';
import { ARTICLE_IDEA_SEEDS } from './article-idea.seeds';

/** Lõi của `scripts/import-editorial-ideas.ts`: chỉ nạp 30 ý tưởng biên tập, có chạy thử và hoàn tác. Nút "Nạp gợi ý" ở trang quản trị nạp cả năm nguồn và không hoàn tác được. */

/** Ghi vào `createdById` (cột chữ, không khoá ngoại) để lệnh hoàn tác nhận ra đúng dòng của lượt nạp này. */
export const EDITORIAL_BATCH = 'script:nap-30-y-tuong-25-12';
const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 };
const EDITORIAL = ARTICLE_IDEA_SEEDS.filter((s) => s.source === 'EDITORIAL');

export interface ImportProduct {
  id: string;
  slug: string;
  isActive: boolean;
  approvalStatus: string;
  inStock: boolean;
}
export interface EditorialImportState {
  ideas: { keyword: string; aliases: string[]; dedupeKey: string; status: string }[];
  articles: CoveringArticle[];
  products: ImportProduct[];
}
export interface EditorialImportPlan {
  create: { keyword: string; dedupeKey: string; cluster: ArticleIdeaCluster; products: { id: string; slug: string }[] }[];
  skipped: { keyword: string; reason: 'IN_QUEUE' | 'HAS_ARTICLE'; detail: string }[];
  missingProducts: { keyword: string; slug: string; why: string }[];
}
export interface EditorialUndoResult {
  removed: { id: string; keyword: string }[];
  kept: { id: string; keyword: string; status: ArticleIdeaStatus; pinned: boolean }[];
}

function whyNotSold(p: ImportProduct | undefined): string | null {
  if (!p) return 'không có món này';
  if (!isPublicProduct(p)) return 'món đang ẩn hoặc chưa duyệt';
  return p.inStock ? null : 'hết hàng';
}

export function planEditorialImport(state: EditorialImportState): EditorialImportPlan {
  const queue = new IdeaIndex<EditorialImportState['ideas'][number]>();
  for (const i of state.ideas) [i.keyword, ...i.aliases].forEach((p) => queue.add(p, i));
  const taken = new Set(state.ideas.map((i) => i.dedupeKey));
  const bySlug = new Map(state.products.map((p) => [p.slug, p]));

  const plan: EditorialImportPlan = { create: [], skipped: [], missingProducts: [] };
  for (const { term: keyword, cluster, productSlugs = [] } of EDITORIAL) {
    const queued = queue.find(keyword);
    if (queued) {
      plan.skipped.push({ keyword, reason: 'IN_QUEUE', detail: `"${queued.keyword}" (${queued.status})` });
      continue;
    }
    const article = articleCovering(keyword, state.articles);
    if (article) {
      plan.skipped.push({ keyword, reason: 'HAS_ARTICLE', detail: `${article.slug} (${article.status})` });
      continue;
    }
    const products: { id: string; slug: string }[] = [];
    for (const slug of productSlugs) {
      const p = bySlug.get(slug);
      const why = whyNotSold(p);
      if (p && !why) products.push({ id: p.id, slug });
      else plan.missingProducts.push({ keyword, slug, why: why ?? '' });
    }
    const dedupeKey = ideaDedupeKey(keyword, taken);
    taken.add(dedupeKey);
    plan.create.push({ keyword, dedupeKey, cluster, products: products.slice(0, ARTICLE_PRODUCTS_MAX) });
  }
  return plan;
}

async function readPlan(tx: Prisma.TransactionClient): Promise<EditorialImportPlan> {
  const slugs = [...new Set(EDITORIAL.flatMap((s) => s.productSlugs ?? []))];
  const ideas = await tx.articleIdea.findMany({ select: { keyword: true, aliases: true, dedupeKey: true, status: true } });
  const articles = await tx.article.findMany({ select: { id: true, slug: true, title: true, focusKeyword: true, status: true } });
  const products = await tx.product.findMany({
    where: { slug: { in: slugs } },
    select: { id: true, slug: true, isActive: true, approvalStatus: true, variations: { where: { isActive: true, stock: { gt: 0 } }, select: { id: true }, take: 1 } },
  });
  return planEditorialImport({ ideas, articles, products: products.map(({ variations, ...p }) => ({ ...p, inStock: variations.length > 0 })) });
}

/** Chung khoá với nút "Nạp gợi ý" và "Thêm ý tưởng", để hai bên không cùng thêm một ý. */
const lock = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ARTICLE_IDEAS_LOCK_KEY}))`;
/** Chạy thử: Postgres tự từ chối mọi lệnh ghi trong giao dịch. */
const readOnly = (tx: Prisma.TransactionClient) => tx.$executeRaw`SET TRANSACTION READ ONLY`;

export function previewEditorialImport(db: PrismaClient): Promise<EditorialImportPlan> {
  return db.$transaction(async (tx) => {
    await readOnly(tx);
    return readPlan(tx);
  }, TX_OPTIONS);
}

/** Lập lại kế hoạch dưới khoá rồi mới thêm, nên chạy lại hay chạy đôi không sinh trùng. Trùng `dedupeKey` ngoài dự kiến thì cả lượt bị huỷ. */
export function applyEditorialImport(db: PrismaClient): Promise<EditorialImportPlan> {
  return db.$transaction(async (tx) => {
    await lock(tx);
    const plan = await readPlan(tx);
    await tx.articleIdea.createMany({
      data: plan.create.map(({ products, ...c }) => ({ ...c, sources: ['EDITORIAL' as const], status: 'IDEA' as const, productIds: products.map((p) => p.id), createdById: EDITORIAL_BATCH })),
    });
    return plan;
  }, TX_OPTIONS);
}

export function undoEditorialImport(db: PrismaClient, { apply }: { apply: boolean }): Promise<EditorialUndoResult> {
  return db.$transaction(async (tx) => {
    if (apply) await lock(tx);
    else await readOnly(tx);
    const untouched = { createdById: EDITORIAL_BATCH, status: 'IDEA', pinned: false, articleId: null } satisfies Prisma.ArticleIdeaWhereInput;
    const removed = await tx.articleIdea.findMany({ where: untouched, select: { id: true, keyword: true }, orderBy: { keyword: 'asc' } });
    if (apply) {
      const { count } = await tx.articleIdea.deleteMany({ where: { ...untouched, id: { in: removed.map((r) => r.id) } } });
      if (count !== removed.length) throw new Error('Có dòng vừa được sửa trên trang quản trị. Chưa xoá gì, chạy lại lệnh.');
    }
    const kept = await tx.articleIdea.findMany({
      where: { createdById: EDITORIAL_BATCH, id: { notIn: removed.map((r) => r.id) } },
      select: { id: true, keyword: true, status: true, pinned: true },
      orderBy: { keyword: 'asc' },
    });
    return { removed, kept };
  }, TX_OPTIONS);
}
