import type { PrismaService } from '../../prisma/prisma.service';
import { publicArticleWhere } from './public-article';

/** Số dòng chuyển hướng đọc một lần cho web; trần để một request không quét bảng vô hạn. */
const REDIRECTS_MAX = 5000;

type Db = Pick<PrismaService, 'article' | 'articleRedirect'>;

/**
 * Slug cũ dẫn tới đâu LÚC NÀY: bài từng dùng slug (`ownerId`) nếu chính nó đang hiện, không thì bài đích (`articleId`) nếu bài đích đang hiện, không thì không đâu cả.
 * Bài đã gộp mà hẹn giờ đăng lại tự hiện lúc tới giờ, không có lệnh ghi nào chạy: xét bài cũ trước ngay lúc đọc thì link cũ quay về đúng lúc đó, không sớm không muộn.
 */
export async function redirectTargetId(db: Db, slug: string, now: Date): Promise<string | null> {
  const r = await db.articleRedirect.findUnique({ where: { fromSlug: slug }, select: { articleId: true, ownerId: true } });
  if (!r) return null;
  const ids = [...new Set([r.ownerId ?? r.articleId, r.articleId])];
  const shown = new Set((await db.article.findMany({ where: { ...publicArticleWhere(now), id: { in: ids } }, select: { id: true } })).map((a) => a.id));
  return ids.find((id) => shown.has(id)) ?? null;
}

/** Cả bảng chuyển hướng đang có hiệu lực, cùng luật với `redirectTargetId`. Slug mà một bài đang hiện dùng thì không chuyển: bài thật thắng. */
export async function liveRedirects(db: Db, now: Date): Promise<{ from: string; to: string }[]> {
  const rows = await db.articleRedirect.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: REDIRECTS_MAX,
    select: { fromSlug: true, articleId: true, ownerId: true },
  });
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.flatMap((r) => (r.ownerId ? [r.ownerId, r.articleId] : [r.articleId])))];
  const shown = await db.article.findMany({
    where: { ...publicArticleWhere(now), OR: [{ id: { in: ids } }, { slug: { in: rows.map((r) => r.fromSlug) } }] },
    select: { id: true, slug: true },
  });
  const slugOf = new Map(shown.map((a) => [a.id, a.slug]));
  const taken = new Set(shown.map((a) => a.slug));
  return rows.flatMap((r) => {
    const to = slugOf.get(r.ownerId ?? r.articleId) ?? slugOf.get(r.articleId);
    return to && !taken.has(r.fromSlug) ? [{ from: r.fromSlug, to }] : [];
  });
}
