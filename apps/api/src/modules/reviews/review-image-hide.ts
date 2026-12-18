import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY } from './review-image-assessment.service';

/**
 * Ảnh đánh giá không được hiện công khai: người đã quyết loại (REJECTED), hoặc AI kết luận "không phù hợp" và chưa người nào giữ lại.
 * Người luôn thắng AI: ảnh người đã giữ (APPROVED) hiện dù AI chê. Ảnh "cần xem lại" của AI vẫn hiện cho tới khi người loại.
 * Cờ `reviews.ai_image_suggest_enabled` tắt thì không đọc gì và không ẩn gì. Trả theo id đánh giá: tập khoá ảnh (phần tử của `imageVersions`).
 */
export async function hiddenReviewImages(
  prisma: Pick<PrismaService, 'reviewImageAssessment'>,
  config: Pick<SystemConfigService, 'get'> | undefined,
  reviewIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (!config || reviewIds.length === 0) return out;
  if ((await config.get<unknown>(REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY, false)) !== true) return out;
  const rows = await prisma.reviewImageAssessment.findMany({
    where: { reviewId: { in: [...new Set(reviewIds)] }, OR: [{ decision: 'REJECTED' }, { decision: null, aiVerdict: 'UNSUITABLE' }] },
    select: { reviewId: true, imageKey: true },
  });
  for (const r of rows) {
    const set = out.get(r.reviewId) ?? new Set<string>();
    set.add(r.imageKey);
    out.set(r.reviewId, set);
  }
  return out;
}
