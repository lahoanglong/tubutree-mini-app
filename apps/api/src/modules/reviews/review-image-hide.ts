import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY } from './review-image-assessment.service';

/** Người đã loại, hoặc AI chê mà chưa người nào quyết. */
const HIDDEN_WHERE = [{ decision: 'REJECTED' as const }, { decision: null, aiVerdict: 'UNSUITABLE' as const }];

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
  if (!config || reviewIds.length === 0) return new Map();
  if ((await config.get<unknown>(REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY, false)) !== true) return new Map();
  const rows = await prisma.reviewImageAssessment.findMany({
    where: { reviewId: { in: [...new Set(reviewIds)] }, OR: HIDDEN_WHERE },
    select: { reviewId: true, imageKey: true },
  });
  return groupByReview(rows);
}

/** Trần số ảnh bị ẩn đọc cho một sản phẩm: vượt trần thì vài đánh giá có thể vẫn được tính "Có ảnh" (lệch an toàn), không quét vô hạn. */
const FULLY_HIDDEN_SCAN = 2000;

/**
 * id các đánh giá đang hiện của sản phẩm mà MỌI ảnh đều bị ẩn (cùng luật `hiddenReviewImages`). Khách không thấy ảnh nào của chúng, nên chúng không được
 * tính vào chip "Có ảnh", không ra ở bộ lọc "Có ảnh" và không chiếm chỗ trong dải ảnh. Cờ tắt hoặc không ảnh nào bị ẩn thì rỗng, chỉ tốn một truy vấn khi cờ bật.
 */
export async function fullyHiddenPhotoReviews(
  prisma: Pick<PrismaService, 'reviewImageAssessment' | 'review'>,
  config: Pick<SystemConfigService, 'get'> | undefined,
  productId: string,
): Promise<string[]> {
  if (!config) return [];
  if ((await config.get<unknown>(REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY, false)) !== true) return [];
  const rows = await prisma.reviewImageAssessment.findMany({
    where: { review: { productId, isVisible: true }, OR: HIDDEN_WHERE },
    select: { reviewId: true, imageKey: true },
    orderBy: [{ reviewId: 'asc' }, { imageKey: 'asc' }],
    take: FULLY_HIDDEN_SCAN,
  });
  if (rows.length === 0) return [];
  const hidden = groupByReview(rows);
  const reviews = await prisma.review.findMany({ where: { id: { in: [...hidden.keys()] } }, select: { id: true, imageVersions: true } });
  return reviews.filter((r) => r.imageVersions.length > 0 && r.imageVersions.every((k) => hidden.get(r.id)?.has(k))).map((r) => r.id);
}

function groupByReview(rows: readonly { reviewId: string; imageKey: string }[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = out.get(r.reviewId) ?? new Set<string>();
    set.add(r.imageKey);
    out.set(r.reviewId, set);
  }
  return out;
}
