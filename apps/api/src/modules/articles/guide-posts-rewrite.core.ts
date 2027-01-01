import type { Article, Prisma, PrismaClient } from '@prisma/client';
import { articleClaimReport, articleQualityReport, articleShingles, sanitizeArticleHtml, type ArticleClaimFaq } from '@tubutree/shared-types';
import { safeErrorText } from '../../common/prisma-log-safe';
import type { ArticlesService } from './articles.service';
import { GUIDE_POST_BATCH, GuidePostError, guideLinkTargets, guideProductCheck, type GuidePost } from './guide-posts-publish.core';
import type { HealthSource } from './health-import.core';
import { publicArticleWhere } from './public-article';

/**
 * Lõi của `scripts/rewrite-guide-posts.ts`: sửa bài đang đăng (giữ slug), thêm bài mới, gộp bài ẩn sang bài khác, và lùi cả lượt theo bản sao lưu.
 * Mọi việc ghi đi qua `ArticlesService` nên cổng chữ, chuyển hướng và khoá phiên bản giống trang quản trị.
 */

/** Ghi vào `createdById`/`updatedById`: chỉ dòng còn mang chữ này mới được lệnh lùi đụng tới. */
export const GUIDE_REWRITE_BATCH = 'script:cam-nang-nhan-minh-ban-28-12';
const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 };

export interface GuidePatch {
  slug: string;
  /** Đoạn HTML phải xuất hiện đúng một lần. */
  find: string;
  replace: string;
  warnAck: string[];
}

export interface GuideRewriteBundle {
  posts: GuidePost[];
  /** Nội dung bài đang đăng lúc chủ duyệt bảng. Bài khác một ô là đã có người sửa: không đè. */
  base: Record<string, GuideContent>;
  patches: GuidePatch[];
  merges: { from: string; to: string }[];
}

export type GuideStepAction = 'create' | 'publish-draft' | 'update' | 'patch' | 'merge' | 'restore' | 'unpublish' | 'none';

export interface GuideStep {
  slug: string;
  action: GuideStepAction;
  id: string | null;
  /** Phiên bản đã đọc lúc lập kế hoạch: người khác sửa xen giữa thì lần ghi thua. */
  updatedAt: string | null;
  to?: string;
}

export interface GuideRewritePlan {
  steps: GuideStep[];
  /** Có một dòng là lượt nạp không ghi gì. Khi lùi: bài có tên ở đây được giữ nguyên, bài khác vẫn lùi. */
  problems: string[];
  notes: string[];
}

/** Dòng `articles` đã qua JSON, nên cột ngày giờ là chữ. */
type SnapshotRow = Omit<Article, 'updatedAt' | 'createdAt' | 'publishedAt' | 'contentUpdatedAt' | 'reviewedAt' | 'scheduledAt'>;
export interface GuideSnapshot {
  takenAt: string;
  rows: SnapshotRow[];
}

const slugsOf = (b: GuideRewriteBundle): string[] => [...b.posts.map((p) => p.slug), ...b.patches.map((p) => p.slug), ...b.merges.map((m) => m.from)];

/** Chủ có thể chỉ duyệt một phần bảng: giữ đúng các slug đó. Link sang bài bị bỏ ra sẽ bị `planRewrite` báo. */
export function pickBundle(b: GuideRewriteBundle, only: readonly string[]): GuideRewriteBundle {
  const all = slugsOf(b);
  const unknown = only.filter((s) => !all.includes(s));
  if (unknown.length > 0) throw new GuidePostError(`Không có trong đợt này: ${unknown.join(', ')}`);
  return { ...b, posts: b.posts.filter((p) => only.includes(p.slug)), patches: b.patches.filter((p) => only.includes(p.slug)), merges: b.merges.filter((m) => only.includes(m.from)) };
}

/** Postgres jsonb xếp lại thứ tự khoá, nên so sánh theo cặp giá trị. */
const pairs = (list: unknown, k1: string, k2: string): string => JSON.stringify(Array.isArray(list) ? (list as Record<string, string>[]).map((x) => [x[k1] ?? '', x[k2] ?? '']) : []);

const FIELDS = ['title', 'description', 'bodyHtml', 'coverImage', 'coverAlt', 'topicId', 'focusKeyword'] as const;
export type GuideContent = { [K in (typeof FIELDS)[number]]: string | null } & { productIds: string[]; faq: unknown; sources: unknown };

const sameContent = (a: GuideContent, b: GuideContent): boolean =>
  FIELDS.every((k) => a[k] === b[k]) && a.productIds.join() === b.productIds.join() && pairs(a.faq, 'q', 'a') === pairs(b.faq, 'q', 'a') && pairs(a.sources, 'label', 'url') === pairs(b.sources, 'label', 'url');

function patchedHtml(html: string, p: GuidePatch): string | null {
  const parts = html.split(p.find);
  return p.find !== '' && parts.length === 2 ? parts.join(p.replace) : null;
}

const claimInput = (a: SnapshotRow) => ({ ...a, faq: a.faq as unknown as ArticleClaimFaq[], sources: a.sources as unknown as HealthSource[] });

/** Đọc DB và nêu mọi lý do chưa nạp được. Chạy trong giao dịch chỉ đọc. */
export function planRewrite(db: PrismaClient, bundle: GuideRewriteBundle): Promise<GuideRewritePlan> {
  return db.$transaction(async (tx: Prisma.TransactionClient): Promise<GuideRewritePlan> => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const plan: GuideRewritePlan = { steps: [], problems: [], notes: [] };
    const bad = (slug: string, why: string) => plan.problems.push(`${slug}: ${why}`);
    const all = slugsOf(bundle);
    for (const s of new Set(all.filter((x, i) => all.indexOf(x) !== i))) bad(s, 'có mặt hai lần trong đợt');

    const [rows, publicRows, redirects] = await Promise.all([
      tx.article.findMany({ where: { slug: { in: all } } }),
      tx.article.findMany({ where: publicArticleWhere(new Date()), select: { slug: true, title: true, focusKeyword: true, bodyHtml: true } }),
      tx.articleRedirect.findMany({ where: { fromSlug: { in: all } }, select: { fromSlug: true, article: { select: { slug: true } } } }),
    ]);
    const bySlug = new Map(rows.map((r) => [r.slug, r]));
    const redirectTo = new Map(redirects.map((r) => [r.fromSlug, r.article.slug]));
    const isPublic = new Set(publicRows.map((r) => r.slug));
    const leaving = new Set(bundle.merges.map((m) => m.from));
    const inBatch = new Set(bundle.posts.map((p) => p.slug));
    const liveAfter = new Set([...[...isPublic].filter((s) => !leaving.has(s)), ...inBatch]);
    const peers = [...publicRows.filter((r) => !leaving.has(r.slug) && !inBatch.has(r.slug)), ...bundle.posts].map((a) => ({
      slug: a.slug,
      title: a.title,
      focusKeyword: a.focusKeyword,
      shingles: articleShingles(a.bodyHtml),
    }));
    const step = (a: Article | undefined, slug: string, action: GuideStepAction, to?: string): void => {
      plan.steps.push({ slug, action, id: a?.id ?? null, updatedAt: a?.updatedAt.toISOString() ?? null, ...(to ? { to } : {}) });
    };
    const ours = (a: Article): boolean => a.updatedById === GUIDE_REWRITE_BATCH;
    const unchanged = (a: Article): boolean => {
      const base = bundle.base[a.slug];
      return base !== undefined && sameContent(a, base);
    };
    const CHANGED = 'bài đã đổi sau lúc chủ duyệt bảng: xem lại trên trang quản trị';
    const checkClaims = (slug: string, input: Parameters<typeof articleClaimReport>[0], ack: readonly string[]): void => {
      const claims = articleClaimReport(input);
      for (const b of claims.block) bad(slug, `câu bị chặn (${b.field}): ${b.sentence}`);
      for (const w of claims.warn) if (!ack.includes(w)) bad(slug, `chữ cần người duyệt xác nhận: ${w}`);
    };

    const planPost = async (p: GuidePost): Promise<void> => {
      const a = bySlug.get(p.slug);
      const topic = await tx.articleTopic.findFirst({ where: { slug: p.topicSlug, isActive: true }, select: { id: true } });
      if (!topic) bad(p.slug, `không có chủ đề "${p.topicSlug}" đang bật`);
      const goods = await guideProductCheck(tx, p);
      for (const x of goods.problems) bad(p.slug, x);
      if (!p.coverImage.startsWith('https://') || !p.coverAlt) bad(p.slug, 'chưa có ảnh bìa (link https) hoặc chữ mô tả ảnh');
      for (const s of guideLinkTargets(p.bodyHtml, 'cam-nang')) if (!liveAfter.has(s)) bad(p.slug, `link tới bài không hiện sau đợt này /cam-nang/${s}`);
      checkClaims(p.slug, p, p.warnAck);
      const quality = articleQualityReport(p, peers);
      for (const b of quality.block) bad(p.slug, b.message);
      plan.notes.push(...quality.warn.map((w) => `${p.slug}: ${w.message}`));

      if (!a) {
        if (redirectTo.has(p.slug)) bad(p.slug, 'slug đang chuyển hướng sang bài khác');
        return step(a, p.slug, 'create');
      }
      if (isPublic.has(p.slug)) {
        if (sameContent(a, { ...p, bodyHtml: sanitizeArticleHtml(p.bodyHtml), topicId: topic?.id ?? null, productIds: goods.productIds })) return step(a, p.slug, 'none');
        const oldBatch = a.createdById === GUIDE_POST_BATCH && a.updatedById === GUIDE_POST_BATCH;
        if (!unchanged(a) && !ours(a) && !oldBatch) bad(p.slug, CHANGED);
        return step(a, p.slug, 'update');
      }
      if (a.status !== 'DRAFT' || !ours(a) || a.createdById !== GUIDE_REWRITE_BATCH) bad(p.slug, `slug đã có bài (${a.status}) do người khác soạn, sửa hoặc hẹn giờ`);
      step(a, p.slug, 'publish-draft');
    };
    // Bài mới lên trước: chúng là đích của link và của chuyển hướng.
    for (const p of [...bundle.posts].sort((x, y) => Number(isPublic.has(x.slug)) - Number(isPublic.has(y.slug)))) await planPost(p);

    for (const p of bundle.patches) {
      const a = bySlug.get(p.slug);
      if (!a || !isPublic.has(p.slug)) {
        bad(p.slug, 'bài không đang đăng');
        continue;
      }
      if (ours(a) && !a.bodyHtml.includes(p.find)) {
        step(a, p.slug, 'none');
        continue;
      }
      if (!unchanged(a)) bad(p.slug, CHANGED);
      const html = patchedHtml(a.bodyHtml, p);
      if (html === null) bad(p.slug, 'không thấy đúng một đoạn cần thay');
      else checkClaims(p.slug, claimInput({ ...a, bodyHtml: html }), [...a.warnAck, ...p.warnAck]);
      step(a, p.slug, 'patch');
    }

    for (const m of bundle.merges) {
      const a = bySlug.get(m.from);
      if (!liveAfter.has(m.to)) bad(m.from, `bài đích ${m.to} không hiện sau đợt này`);
      if (!a) {
        bad(m.from, 'không có bài');
        continue;
      }
      if (a.status === 'DRAFT' && ours(a) && redirectTo.get(m.from) === m.to) {
        step(a, m.from, 'none', m.to);
        continue;
      }
      if (!isPublic.has(m.from)) bad(m.from, 'bài không đang đăng');
      else if (!unchanged(a)) bad(m.from, CHANGED);
      step(a, m.from, 'merge', m.to);
    }
    return plan;
  }, TX_OPTIONS);
}

/** Ghi cả đợt. Đứt giữa chừng thì chạy lại: việc đã xong thành `none`. */
export async function applyRewrite(db: PrismaClient, articles: ArticlesService, bundle: GuideRewriteBundle): Promise<GuideRewritePlan> {
  const plan = await planRewrite(db, bundle);
  if (plan.problems.length > 0) throw new GuidePostError(`Chưa ghi gì.\n${plan.problems.join('\n')}`);
  const posts = new Map(bundle.posts.map((p) => [p.slug, p]));
  const patches = new Map(bundle.patches.map((p) => [p.slug, p]));
  for (const s of plan.steps) {
    if (s.action === 'none') continue;
    const post = posts.get(s.slug);
    const patch = patches.get(s.slug);
    if (post) {
      const { slug, topicSlug, productSlugs: _slugs, warnAck, ...content } = post;
      const [topic, goods] = await Promise.all([db.articleTopic.findUniqueOrThrow({ where: { slug: topicSlug }, select: { id: true } }), guideProductCheck(db, post)]);
      const dto = { ...content, topicId: topic.id, productIds: goods.productIds };
      const id = s.id ?? (await articles.create({ ...dto, slug }, GUIDE_REWRITE_BATCH)).id;
      if (s.id) await articles.update(id, { ...dto, warnAck, expectedUpdatedAt: s.updatedAt! }, GUIDE_REWRITE_BATCH, 'ADMIN');
      if (s.action !== 'update') await articles.publish(id, GUIDE_REWRITE_BATCH, warnAck);
    } else if (patch) {
      const cur = await db.article.findUniqueOrThrow({ where: { id: s.id! }, select: { bodyHtml: true } });
      const html = patchedHtml(cur.bodyHtml, patch);
      if (html === null) throw new GuidePostError(`${s.slug}: đoạn cần thay vừa bị sửa`);
      await articles.update(s.id!, { bodyHtml: html, warnAck: patch.warnAck, expectedUpdatedAt: s.updatedAt! }, GUIDE_REWRITE_BATCH, 'ADMIN');
    } else {
      const [cur, target] = await Promise.all([
        db.article.findUniqueOrThrow({ where: { id: s.id! }, select: { updatedAt: true } }),
        db.article.findUniqueOrThrow({ where: { slug: s.to! }, select: { id: true } }),
      ]);
      if (cur.updatedAt.toISOString() !== s.updatedAt) throw new GuidePostError(`${s.slug}: bài vừa được người khác sửa`);
      await articles.merge(s.id!, target.id, GUIDE_REWRITE_BATCH);
    }
  }
  return plan;
}

/** Nội dung hiện tại của mọi bài đợt này sẽ đụng tới; cất lại TRƯỚC khi ghi để lùi được. */
export async function snapshotRewrite(db: PrismaClient, bundle: GuideRewriteBundle): Promise<GuideSnapshot> {
  return { takenAt: new Date().toISOString(), rows: await db.article.findMany({ where: { slug: { in: slugsOf(bundle) } }, orderBy: { slug: 'asc' } }) };
}

/**
 * Kế hoạch lùi: bài cũ về nội dung trong bản sao lưu, bài đợt này thêm về nháp. `stuck` là bài cũ vừa thử trả lại mà lỗi.
 * Bài mới còn được chuyển hướng tới, hoặc còn link từ bài khách sẽ thấy sau khi lùi, thì giữ lại để không địa chỉ nào ra 404.
 */
export async function planUndo(db: PrismaClient, bundle: GuideRewriteBundle, snap: GuideSnapshot, stuck: ReadonlySet<string> = new Set()): Promise<GuideRewritePlan> {
  const plan: GuideRewritePlan = { steps: [], problems: [], notes: [] };
  const old = new Map(snap.rows.filter((r) => r.createdById !== GUIDE_REWRITE_BATCH).map((r) => [r.slug, r]));
  const order = [...bundle.merges.map((m) => m.from), ...bundle.patches.map((p) => p.slug), ...bundle.posts.map((p) => p.slug)];
  const [found, live, redirects] = await Promise.all([
    db.article.findMany({ where: { slug: { in: order } } }),
    db.article.findMany({ where: publicArticleWhere(new Date()), select: { slug: true, bodyHtml: true } }),
    db.articleRedirect.findMany({ where: { article: { slug: { in: order } } }, select: { fromSlug: true, article: { select: { slug: true } } } }),
  ]);
  const rows = new Map(found.map((a) => [a.slug, a]));
  /** Thân bài khách sẽ thấy sau khi lùi, theo slug. */
  const visible = new Map(live.map((a) => [a.slug, a.bodyHtml]));
  // Bài đã gộp hiện lại trước khi bài đích về nháp, để link cũ không lúc nào trỏ vào trang trống.
  for (const slug of order.sort((x, y) => Number(old.has(y)) - Number(old.has(x)))) {
    if (stuck.has(slug)) continue;
    const a = rows.get(slug);
    const was = old.get(slug);
    if (!a) {
      if (was) plan.problems.push(`${slug}: bài không còn trong DB`);
      continue;
    }
    if (!was && a.createdById !== GUIDE_REWRITE_BATCH) {
      plan.problems.push(`${slug}: bản sao lưu không có bài này`);
      continue;
    }
    const base = bundle.base[slug];
    if (was && (base ? was.status !== 'PUBLISHED' || !sameContent(was, base) : was.updatedById === GUIDE_REWRITE_BATCH)) {
      plan.problems.push(`${slug}: bản sao lưu không phải chữ lúc chủ duyệt bảng, chọn bản chụp trước lần nạp đầu`);
      continue;
    }
    const done = was ? a.status === was.status && sameContent(a, was) : a.status === 'DRAFT';
    if (!done && a.updatedById !== GUIDE_REWRITE_BATCH) {
      plan.problems.push(`${slug}: đã có người sửa sau khi nạp, giữ nguyên`);
      continue;
    }
    plan.steps.push({ slug, action: done ? 'none' : was ? 'restore' : 'unpublish', id: a.id, updatedAt: a.updatedAt.toISOString() });
    if (was?.status === 'PUBLISHED') visible.set(slug, was.bodyHtml);
    else visible.delete(slug);
  }

  // Giữ một bài mới lại thì các bài nó link tới cũng phải giữ, nên lặp tới khi không còn đổi.
  for (let again = true; again; ) {
    again = false;
    for (const s of plan.steps.filter((x) => x.action === 'unpublish')) {
      const from = redirects.filter((r) => r.article.slug === s.slug && !visible.has(r.fromSlug)).map((r) => r.fromSlug);
      const linked = [...visible].filter(([, html]) => guideLinkTargets(html, 'cam-nang').includes(s.slug)).map(([slug]) => slug);
      if (from.length + linked.length === 0) continue;
      plan.problems.push(`${s.slug}: giữ lại vì ${[...from.map((x) => `${x} đang chuyển hướng tới đây`), ...linked.map((x) => `${x} có link tới đây`)].join(', ')}`);
      plan.steps = plan.steps.filter((x) => x !== s);
      visible.set(s.slug, rows.get(s.slug)!.bodyHtml);
      again = true;
    }
  }
  return plan;
}

/** Trả hết bài cũ trước, rồi mới đưa bài mới về nháp. Bài nào không lùi được thì ghi vào `problems` rồi làm tiếp bài khác. */
export async function undoRewrite(db: PrismaClient, articles: ArticlesService, bundle: GuideRewriteBundle, snap: GuideSnapshot): Promise<GuideRewritePlan> {
  const plan = await planUndo(db, bundle, snap);
  const stuck = new Set<string>();
  const old = new Map(snap.rows.map((r) => [r.slug, r]));
  const restore = async (s: GuideStep, was: SnapshotRow): Promise<void> => {
    // Bản cũ từng hiện với khách: chữ cảnh báo của nó được xác nhận lại nguyên trạng, kể cả bài chuyển từ blog chưa từng qua cổng.
    const warnAck = [...new Set([...was.warnAck, ...articleClaimReport(claimInput(was)).warn])];
    const dto = {
      title: was.title,
      description: was.description,
      bodyHtml: was.bodyHtml,
      coverImage: was.coverImage,
      coverAlt: was.coverAlt,
      topicId: was.topicId,
      focusKeyword: was.focusKeyword,
      productIds: was.productIds,
      faq: was.faq as unknown as ArticleClaimFaq[],
      sources: was.sources as unknown as HealthSource[],
      warnAck,
      expectedUpdatedAt: s.updatedAt!,
    };
    const cur = await articles.update(s.id!, dto, GUIDE_REWRITE_BATCH, 'ADMIN');
    if (was.status === 'PUBLISHED' && cur.status !== 'PUBLISHED') await articles.publish(s.id!, GUIDE_REWRITE_BATCH, warnAck);
    // Bài chuyển từ blog có xuống dòng mà bộ lọc HTML của `update` bỏ đi. Trả đúng từng ký tự (đã khớp `base`) thì lượt nạp sau mới nhận ra bản gốc.
    if (cur.bodyHtml !== was.bodyHtml) await db.article.updateMany({ where: { id: s.id!, bodyHtml: cur.bodyHtml }, data: { bodyHtml: was.bodyHtml } });
  };
  const attempt = async (s: GuideStep, run: () => Promise<unknown>): Promise<void> => {
    try {
      await run();
    } catch (e) {
      stuck.add(s.slug);
      plan.problems.push(`${s.slug}: chưa lùi được: ${safeErrorText(e)}`);
    }
  };
  for (const s of plan.steps.filter((x) => x.action === 'restore')) await attempt(s, () => restore(s, old.get(s.slug)!));
  if (stuck.size > 0) {
    // Có bài cũ chưa hiện lại: tính lại xem bài mới nào còn phải giữ.
    const next = await planUndo(db, bundle, snap, stuck);
    plan.steps = plan.steps.filter((s) => !stuck.has(s.slug) && (s.action !== 'unpublish' || next.steps.some((n) => n.slug === s.slug && n.action === 'unpublish')));
    plan.problems.push(...next.problems.filter((p) => !plan.problems.includes(p)));
  }
  for (const s of plan.steps.filter((x) => x.action === 'unpublish')) await attempt(s, () => articles.unpublish(s.id!, GUIDE_REWRITE_BATCH));
  return plan;
}
