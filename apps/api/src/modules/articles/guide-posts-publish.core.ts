import type { Prisma, PrismaClient } from '@prisma/client';
import { articleClaimReport, articleQualityReport, articleShingles, sanitizeArticleHtml, type ArticleClaimFaq } from '@tubutree/shared-types';
import type { ArticlesService } from './articles.service';
import { markdownToArticleHtml, productProblems, type HealthSource } from './health-import.core';
import { approvedArticleWhere, publicArticleWhere } from './public-article';

/**
 * Lõi của `scripts/publish-guide-posts.ts`: thêm rồi đăng TỪNG bài Cẩm nang chủ đã duyệt (docs/2026-12-26-dang-cam-nang-va-seo/bai).
 * Việc ghi đi qua `ArticlesService` (create, publish, unpublish) nên mọi cổng chặn lúc đăng giống nút Đăng trên trang quản trị.
 */

/** Ghi vào `createdById`/`updatedById`/`reviewedById` (cột chữ, không khoá ngoại): phân biệt bài lệnh này thêm với bài người soạn. */
export const GUIDE_POST_BATCH = 'script:cam-nang-6-bai-26-12';
const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 };
const LINK = /\[([^\]]+)\]\(([^)\s]*)\)/g;
/** Phần dưới dòng này là ghi chú nội bộ cho chủ, không bao giờ được lên trang. */
const NOTES_LINE = '\n---\n';

export class GuidePostError extends Error {}

export interface GuidePost {
  slug: string;
  title: string;
  description: string;
  bodyHtml: string;
  coverImage: string;
  coverAlt: string;
  focusKeyword: string;
  topicSlug: string;
  productSlugs: string[];
  faq: ArticleClaimFaq[];
  sources: HealthSource[];
  /** Chữ mức cảnh báo đã được đọc trong ngữ cảnh lúc duyệt; bài có chữ cảnh báo ngoài danh sách này thì không đăng. */
  warnAck: string[];
}

type Item = string | Record<string, string>;

const text = (raw: string): string => (raw.startsWith('"') ? (JSON.parse(raw) as string) : raw).trim();

/** Phần đầu tệp chỉ dùng ba dạng: `khoá: giá trị`, danh sách chữ, danh sách hai khoá (`- q:` rồi `a:`). */
function parseHead(head: string): { one: Map<string, string>; many: Map<string, Item[]> } {
  const one = new Map<string, string>();
  const many = new Map<string, Item[]>();
  let list: Item[] = [];
  for (const line of head.split('\n').filter((l) => l.trim() !== '')) {
    const top = /^([A-Za-z]+):\s*(.*)$/.exec(line);
    const pair = /^\s+(?:- )?([a-z]+): (".*")$/.exec(line);
    const item = /^\s+- (.*)$/.exec(line);
    if (top) {
      if (top[2]) one.set(top[1]!, text(top[2]));
      else many.set(top[1]!, (list = []));
    } else if (pair) {
      if (item) list.push({});
      (list[list.length - 1] as Record<string, string>)[pair[1]!] = text(pair[2]!);
    } else if (item) list.push(text(item[1]!));
    else throw new GuidePostError(`Không đọc được dòng đầu tệp: ${line}`);
  }
  return { one, many };
}

const cells = (row: string): string[] =>
  row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => markdownToArticleHtml(c.trim()).replace(/^<p>|<\/p>$/g, ''));

function tableHtml(rows: string[]): string {
  const [head = '', , ...body] = rows;
  const tr = (row: string, tag: 'th' | 'td') => `<tr>${cells(row).map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
  return `<table><thead>${tr(head, 'th')}</thead><tbody>${body.map((r) => tr(r, 'td')).join('')}</tbody></table>`;
}

function bodyToHtml(md: string): string {
  const parts = md.split(/((?:^\|.*\|[ \t]*(?:\n|$))+)/m);
  const html = parts
    .map((p) => (p.startsWith('|') ? tableHtml(p.trim().split('\n')) : markdownToArticleHtml(p)))
    .filter(Boolean)
    .join('\n');
  return html.replace(LINK, (_, label: string, href: string) => {
    if (!/^\/[a-z0-9/-]+$/.test(href)) throw new GuidePostError(`Link không phải trang của Tubu Tree: ${href}`);
    return `<a href="${href}">${label}</a>`;
  });
}

export function parseGuidePost(raw: string): GuidePost {
  const src = raw.replace(/\r\n?/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(src);
  if (!m) throw new GuidePostError('Thiếu phần đầu tệp');
  const { one, many } = parseHead(m[1]!);
  const cut = m[2]!.indexOf(NOTES_LINE);
  if (cut < 0) throw new GuidePostError('Không thấy vạch "---" ngăn phần ghi chú nội bộ, không dám đoán chỗ cắt');
  const get = (k: string): string => one.get(k) ?? '';
  const pairs = (k: string) => (many.get(k) ?? []) as Record<string, string>[];
  return {
    slug: get('slug'),
    title: get('title'),
    description: get('description'),
    bodyHtml: sanitizeArticleHtml(bodyToHtml(m[2]!.slice(0, cut).trim())),
    coverImage: get('coverImage'),
    coverAlt: get('coverAlt'),
    focusKeyword: get('focusKeyword'),
    topicSlug: get('topic'),
    productSlugs: (many.get('products') ?? []) as string[],
    faq: pairs('faq').map((f) => ({ q: f.q ?? '', a: f.a ?? '' })),
    sources: pairs('sources').map((s) => ({ label: s.label ?? '', url: s.url ?? '' })),
    warnAck: (many.get('warnAck') ?? []) as string[],
  };
}

export interface GuidePostPlan {
  action: 'create' | 'publish-draft' | 'none';
  existingId: string | null;
  topicId: string;
  productIds: string[];
  /** Có một dòng là không ghi gì. */
  problems: string[];
  /** Mục không chặn, in ra cho người chạy đọc. */
  notes: string[];
}

export const guideLinkTargets = (html: string, kind: 'cam-nang' | 'san-pham'): string[] => [...new Set([...html.matchAll(new RegExp(`href="/${kind}/([a-z0-9-]+)"`, 'g'))].map((x) => x[1]!))];

/** Món gắn vào bài và món có link trong thân bài đều phải đang bán, đã duyệt, còn hàng. */
export async function guideProductCheck(db: Pick<Prisma.TransactionClient, 'product'>, post: Pick<GuidePost, 'productSlugs' | 'bodyHtml'>): Promise<{ productIds: string[]; problems: string[] }> {
  const slugs = [...new Set([...post.productSlugs, ...guideLinkTargets(post.bodyHtml, 'san-pham')])];
  const rows = await db.product.findMany({
    where: { slug: { in: slugs } },
    select: { id: true, slug: true, isActive: true, approvalStatus: true, variations: { where: { isActive: true, stock: { gt: 0 } }, select: { id: true }, take: 1 } },
  });
  const bySlug = new Map(rows.map((p) => [p.slug, p]));
  const problems = slugs.flatMap((slug) => {
    const p = bySlug.get(slug);
    if (!p) return [`không có món ${slug}`];
    return [...productProblems([p.id], new Map([[p.id, p]])).map((x) => `${slug}: ${x}`), ...(p.variations.length === 0 ? [`món ${slug} đang hết hàng`] : [])];
  });
  return { productIds: post.productSlugs.flatMap((s) => bySlug.get(s)?.id ?? []), problems };
}

/** Đọc DB và nêu mọi lý do chưa đăng được. Chạy trong giao dịch chỉ đọc. */
export function planGuidePost(db: PrismaClient, post: GuidePost): Promise<GuidePostPlan> {
  return db.$transaction(async (tx: Prisma.TransactionClient): Promise<GuidePostPlan> => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const plan: GuidePostPlan = { action: 'create', existingId: null, topicId: '', productIds: [], problems: [], notes: [] };
    const existing = await tx.article.findUnique({ where: { slug: post.slug } });
    if (existing?.status === 'PUBLISHED') {
      if (existing.createdById !== GUIDE_POST_BATCH) plan.problems.push('slug đang là bài đã đăng do người khác soạn: xem trên trang quản trị');
      else if (existing.scheduledAt && existing.scheduledAt > new Date()) plan.problems.push('bài đang hẹn giờ, chưa hiện với khách: xem trên trang quản trị');
      return { ...plan, action: 'none', existingId: existing.id };
    }
    if (existing) {
      plan.action = 'publish-draft';
      plan.existingId = existing.id;
      const ours = existing.createdById === GUIDE_POST_BATCH && existing.updatedById === GUIDE_POST_BATCH;
      if (!ours) plan.problems.push(`slug đã có bài (${existing.status}) do người khác soạn hoặc sửa: đăng bài đó trên trang quản trị`);
      else if (existing.bodyHtml !== post.bodyHtml || existing.title !== post.title || existing.description !== post.description) {
        plan.problems.push('bản nháp lệnh này đã thêm khác nội dung tệp: xem lại trên trang quản trị');
      }
    }
    if (await tx.articleRedirect.findUnique({ where: { fromSlug: post.slug } })) plan.problems.push('slug đang chuyển hướng sang bài khác');
    const topic = await tx.articleTopic.findFirst({ where: { slug: post.topicSlug, isActive: true } });
    if (topic) plan.topicId = topic.id;
    else plan.problems.push(`không có chủ đề "${post.topicSlug}" đang bật`);
    if (!post.coverImage.startsWith('https://') || !post.coverAlt) plan.problems.push('chưa có ảnh bìa (link https) hoặc chữ mô tả ảnh');

    const goods = await guideProductCheck(tx, post);
    plan.problems.push(...goods.problems);
    plan.productIds = goods.productIds;

    const live = new Set((await tx.article.findMany({ where: publicArticleWhere(new Date()), select: { slug: true } })).map((a) => a.slug));
    for (const s of guideLinkTargets(post.bodyHtml, 'cam-nang')) if (!live.has(s)) plan.problems.push(`link tới bài chưa đăng /cam-nang/${s}`);
    const peers = await tx.article.findMany({ where: approvedArticleWhere, select: { slug: true, title: true, focusKeyword: true, bodyHtml: true, coverImage: true } });
    const same = peers.find((a) => post.coverImage && a.coverImage === post.coverImage);
    if (same) plan.notes.push(`ảnh bìa đang dùng chung với bài ${same.slug}`);

    const claims = articleClaimReport(post);
    plan.problems.push(...claims.block.map((b) => `câu bị chặn (${b.field}): ${b.sentence}`), ...claims.warn.filter((w) => !post.warnAck.includes(w)).map((w) => `chữ cần người duyệt xác nhận: ${w}`));
    const quality = articleQualityReport(
      post,
      peers.map((a) => ({ slug: a.slug, title: a.title, focusKeyword: a.focusKeyword, shingles: articleShingles(a.bodyHtml) })),
    );
    plan.problems.push(...quality.block.map((b) => b.message));
    plan.notes.push(...quality.warn.map((w) => w.message));
    return plan;
  }, TX_OPTIONS);
}

/** Thêm (nếu chưa có) rồi đăng ngay. Đứt giữa hai bước thì còn lại bản nháp; chạy lại sẽ đăng tiếp đúng bản đó. */
export async function publishGuidePost(db: PrismaClient, articles: ArticlesService, post: GuidePost): Promise<GuidePostPlan> {
  const plan = await planGuidePost(db, post);
  if (plan.problems.length > 0) throw new GuidePostError(`Chưa ghi gì. ${plan.problems.join(' | ')}`);
  if (plan.action === 'none') return plan;
  const { topicSlug: _topicSlug, productSlugs: _productSlugs, warnAck, ...dto } = post;
  let id = plan.existingId;
  if (id) await articles.update(id, { coverImage: post.coverImage, coverAlt: post.coverAlt }, GUIDE_POST_BATCH, 'ADMIN');
  else id = (await articles.create({ ...dto, topicId: plan.topicId, productIds: plan.productIds }, GUIDE_POST_BATCH)).id;
  await articles.publish(id, GUIDE_POST_BATCH, warnAck);
  return plan;
}

/** Gỡ bài về nháp: khách không thấy nữa, nội dung còn nguyên. Chỉ nhận bài lệnh này đã thêm. */
export async function unpublishGuidePost(db: PrismaClient, articles: ArticlesService, slug: string, apply: boolean): Promise<string> {
  const a = await db.article.findUnique({ where: { slug } });
  if (!a) throw new GuidePostError(`Không có bài ${slug}`);
  if (a.createdById !== GUIDE_POST_BATCH) throw new GuidePostError(`Bài ${slug} không do lệnh này thêm: gỡ trên trang quản trị`);
  if (a.status !== 'PUBLISHED') return `Bài ${slug} đang là ${a.status}, không cần gỡ.`;
  if (!apply) return `CHẠY THỬ, chưa ghi gì. Sẽ gỡ ${slug} về nháp.`;
  // Bài đã có người sửa thì lần gỡ không được ký tên lệnh này: nếu ký, lượt đăng lại tưởng còn nguyên bản gốc và ghi đè ảnh, chữ của họ.
  const edited = a.updatedById !== GUIDE_POST_BATCH;
  await articles.unpublish(a.id, edited ? `${GUIDE_POST_BATCH}:go` : GUIDE_POST_BATCH);
  return `ĐÃ GỠ ${slug} về nháp.${edited ? ' Bài đã có người sửa sau khi đăng: muốn đăng lại thì dùng trang quản trị.' : ''}`;
}
