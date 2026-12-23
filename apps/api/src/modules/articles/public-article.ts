import type { Prisma } from '@prisma/client';

/**
 * Bài khách thấy được: đã đăng và hẹn giờ (nếu có) đã tới. Mọi nơi đọc bài cho khách phải dùng hàm này, không tự lọc `status: 'PUBLISHED'`
 * (`public-article.spec.ts` chặn). Điều kiện giờ nằm trong `AND` để trải (`...`) chung với một `OR` khác mà không đè nhau.
 */
export const publicArticleWhere = (now: Date): Prisma.ArticleWhereInput => ({ status: 'PUBLISHED', AND: [{ OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] }] });

type Schedulable = { status: string; scheduledAt?: Date | null };

/** Đã duyệt và hẹn giờ nhưng chưa tới mốc: khách chưa thấy. */
export const isScheduledArticle = (a: Schedulable, now: Date): boolean => a.status === 'PUBLISHED' && !!a.scheduledAt && a.scheduledAt.getTime() > now.getTime();

/** Cùng luật với `publicArticleWhere`, cho dòng đã đọc ra (vd câu SQL thô có khoá dòng). */
export const isPublicArticle = (a: Schedulable, now: Date): boolean => a.status === 'PUBLISHED' && !isScheduledArticle(a, now);
