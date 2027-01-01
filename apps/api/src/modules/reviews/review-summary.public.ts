import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { MIN_SUPPORT, MIN_TEXT_REVIEWS, REVIEW_SUMMARY_ENABLED_KEY, type SummaryPoint } from './review-summary.rules';

export interface PublicReviewSummary {
  basedOn: number;
  praise: string[];
  complaint: string[];
}

/**
 * Bản tóm tắt đã lưu, lọc lại theo đánh giá đang hiện ngay lúc đọc: ẩn một đánh giá thì ý dựa vào nó mất ngay, không chờ lượt tính lại.
 * Không bao giờ gọi AI ở đây.
 */
export async function publicReviewSummary(
  prisma: Pick<PrismaService, 'review' | 'reviewSummary'>,
  config: Pick<SystemConfigService, 'get'> | undefined,
  productId: string,
): Promise<PublicReviewSummary | null> {
  if ((await config?.get<boolean>(REVIEW_SUMMARY_ENABLED_KEY, false)) !== true) return null;
  const row = await prisma.reviewSummary.findUnique({ where: { productId } });
  const points = (row?.points ?? []) as unknown as SummaryPoint[];
  if (!row || points.length === 0) return null;
  const withText = { productId, isVisible: true, AND: [{ comment: { not: null } }, { comment: { not: '' } }] };
  // Số "từ N đánh giá" chỉ đếm đánh giá đã đọc mà khách còn thấy ở đúng món này, nên không bao giờ lớn hơn số đang hiện.
  const [textCount, visible] = await Promise.all([
    prisma.review.count({ where: withText }),
    prisma.review.findMany({ where: { ...withText, id: { in: row.readIds } }, select: { id: true } }),
  ]);
  if (textCount < MIN_TEXT_REVIEWS) return null;
  const ids = new Set(visible.map((r) => r.id));
  const kept = points.filter((p) => p.reviewIds.filter((id) => ids.has(id)).length >= MIN_SUPPORT);
  // Mất hết ý chê vì đánh giá bị ẩn thì cũng không khoe riêng lời khen.
  const lostComplaint = points.some((p) => p.kind === 'complaint') && !kept.some((p) => p.kind === 'complaint');
  if (kept.length === 0 || lostComplaint) return null;
  const texts = (kind: SummaryPoint['kind']) => kept.filter((p) => p.kind === kind).map((p) => p.text);
  return { basedOn: ids.size, praise: texts('praise'), complaint: texts('complaint') };
}
