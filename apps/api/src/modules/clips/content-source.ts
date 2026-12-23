import type { PrismaService } from '../../prisma/prisma.service';
import { redirectTargetId } from '../articles/article-redirects';
import { publicArticleWhere } from '../articles/public-article';
import { publicClipWhere } from './clips.service';

export type ContentKind = 'ARTICLE' | 'VIDEO';
export const CONTENT_KINDS: readonly ContentKind[] = ['ARTICLE', 'VIDEO'];

/** Lần chạm nội dung chỉ được ghi công cho đơn trong chừng này (cùng hạn với bộ nhớ máy khách). */
export const CONTENT_SOURCE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Đồng hồ máy khách chạy trước máy chủ tới chừng này vẫn coi là hợp lệ. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;
/** Mã video (hex), mã bài (cuid) và slug bài (chữ thường, số, gạch nối) đều nằm trong khuôn này; ký tự lạ (NUL...) làm Postgres ném lỗi nên không cho tới câu truy vấn. */
export const CONTENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface ContentTarget {
  type: ContentKind;
  id: string;
}

/**
 * Đọc `contentSource` máy khách gửi kèm đơn. Chỉ nhận đúng khuôn, `at` trong 7 ngày gần đây: sai thì trả null (không ném) vì đơn phải đặt được
 * dù trường này hỏng, và máy chủ không nói gì về lý do để không thành chỗ dò.
 */
export function parseContentSource(raw: unknown, now: Date): ContentTarget | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { type, id, at } = raw as Record<string, unknown>;
  if (type !== 'ARTICLE' && type !== 'VIDEO') return null;
  if (typeof id !== 'string' || !CONTENT_ID_RE.test(id)) return null;
  if (typeof at !== 'string') return null;
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) return null;
  const age = now.getTime() - ms;
  if (age < -CLOCK_SKEW_MS || age > CONTENT_SOURCE_MAX_AGE_MS) return null;
  return { type, id };
}

type Db = Pick<PrismaService, 'article' | 'articleRedirect' | 'shortVideo'>;

/**
 * Nội dung khách thấy được kèm các sản phẩm gắn trên đó (null nếu không có hoặc chưa/không còn đăng). Bài viết nhận cả mã lẫn slug vì trang bài chỉ
 * biết slug: mọi nơi ghi sau đây dùng mã thật để thống kê gộp đúng một bài.
 */
export async function resolveContent(db: Db, type: ContentKind, id: string, now: Date): Promise<{ id: string; productIds: string[] } | null> {
  const select = { id: true, productIds: true } as const;
  const article = async () => {
    const direct = await db.article.findFirst({ where: { ...publicArticleWhere(now), OR: [{ id }, { slug: id }] }, select });
    if (direct) return direct;
    // Khách đọc bài trước khi bài được gộp hay đổi slug: máy khách còn giữ slug cũ tới 7 ngày.
    const movedTo = await redirectTargetId(db, id, now);
    return movedTo ? db.article.findFirst({ where: { ...publicArticleWhere(now), id: movedTo }, select }) : null;
  };
  const found = type === 'VIDEO' ? await db.shortVideo.findFirst({ where: { id, ...publicClipWhere(now) }, select }) : await article();
  return found ? { id: found.id, productIds: found.productIds } : null;
}

export async function resolveContentId(db: Db, type: ContentKind, id: string, now: Date): Promise<string | null> {
  return (await resolveContent(db, type, id, now))?.id ?? null;
}

/** Nguồn nội dung để đóng dấu lên đơn: null (đơn vẫn tạo bình thường) khi trường thiếu, sai khuôn, quá 7 ngày hoặc nội dung không còn đăng. */
export async function resolveContentSource(db: Db, raw: unknown, now: Date): Promise<ContentTarget | null> {
  const parsed = parseContentSource(raw, now);
  if (!parsed) return null;
  const id = await resolveContentId(db, parsed.type, parsed.id, now);
  return id ? { type: parsed.type, id } : null;
}
