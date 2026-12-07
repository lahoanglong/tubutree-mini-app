import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type ReviewImageAiVerdict, type ReviewImageDecision } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';

/** Cờ gợi ý ảnh đánh giá bằng AI. Tắt (mặc định): mọi đường ghi 404, không đụng DB. */
export const REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY = 'reviews.ai_image_suggest_enabled';

const VERDICTS: readonly ReviewImageAiVerdict[] = ['SUITABLE', 'NEEDS_REVIEW', 'UNSUITABLE'];
const DECISIONS: readonly ReviewImageDecision[] = ['APPROVED', 'REJECTED'];
const IMAGE_KEY_MAX = 500;
const REASON_MAX = 300;
const MODEL_MAX = 80;

export type RecordAiOutcome = 'written' | 'kept_human_decision';

export interface RecordAiInput {
  reviewId: string;
  imageKey: string;
  verdict: ReviewImageAiVerdict;
  reason?: string | null;
  model?: string | null;
}

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/g;
const cleanText = (v: string | null | undefined, max: number): string | null => {
  const t = (v ?? '').replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(CONTROL_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  return t === '' ? null : t;
};

/**
 * Gợi ý của AI và quyết định của người cho từng ảnh đánh giá (bảng `review_image_assessments`). Quy tắc cứng: ghi của AI KHÔNG BAO GIỜ đè dòng đã có
 * quyết định của người. Việc đó nằm trong CÂU SQL (`ON CONFLICT ... DO UPDATE ... WHERE decision IS NULL`), không ở kiểm-rồi-ghi của mã, nên hai lượt song song
 * (AI chấm lại trong lúc admin bấm) cũng không đè. Người quyết thì luôn ghi được, kể cả đổi ý. Không đọc, không ghi bảng `reviews`: đường đọc công khai không đổi.
 */
@Injectable()
export class ReviewImageAssessmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  private async assertEnabled(): Promise<void> {
    if ((await this.config.get<unknown>(REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY, false)) !== true) throw new NotFoundException();
  }

  /** Ảnh phải là một phần tử của `reviews.imageVersions` của đúng đánh giá đó. */
  private async assertImage(reviewId: string, imageKey: string): Promise<void> {
    if (imageKey === '' || imageKey.length > IMAGE_KEY_MAX) throw new BadRequestException('Mã ảnh không hợp lệ.');
    const review = await this.prisma.review.findUnique({ where: { id: reviewId }, select: { imageVersions: true } });
    if (!review) throw new NotFoundException('Không tìm thấy đánh giá.');
    if (!review.imageVersions.includes(imageKey)) throw new BadRequestException('Ảnh không thuộc đánh giá này.');
  }

  /** Đánh giá bị xoá giữa lúc kiểm và lúc ghi: khoá ngoại báo lỗi 23503, trả 404 như lúc kiểm thay vì 500. */
  private async rawWrite<T>(sql: Prisma.Sql): Promise<T> {
    try {
      return await this.prisma.$queryRaw<T>(sql);
    } catch (e) {
      const meta = (e as { meta?: { code?: string } }).meta;
      if (meta?.code === '23503' || (e as { code?: string }).code === '23503') throw new NotFoundException('Không tìm thấy đánh giá.');
      throw e;
    }
  }

  async recordAi(input: RecordAiInput): Promise<RecordAiOutcome> {
    await this.assertEnabled();
    if (!VERDICTS.includes(input.verdict)) throw new BadRequestException('Kết luận AI không hợp lệ.');
    await this.assertImage(input.reviewId, input.imageKey);
    const reason = cleanText(input.reason, REASON_MAX);
    const model = cleanText(input.model, MODEL_MAX);
    const now = new Date();
    const rows = await this.rawWrite<{ id: string }[]>(Prisma.sql`
      INSERT INTO review_image_assessments (id, "reviewId", "imageKey", "aiVerdict", "aiReason", "aiModel", "assessedAt", "createdAt", "updatedAt")
      VALUES (gen_random_uuid()::text, ${input.reviewId}, ${input.imageKey}, ${input.verdict}::"ReviewImageAiVerdict", ${reason}, ${model}, ${now}, ${now}, ${now})
      ON CONFLICT ("reviewId", "imageKey") DO UPDATE SET
        "aiVerdict" = EXCLUDED."aiVerdict", "aiReason" = EXCLUDED."aiReason", "aiModel" = EXCLUDED."aiModel",
        "assessedAt" = EXCLUDED."assessedAt", "updatedAt" = EXCLUDED."updatedAt"
      WHERE review_image_assessments."decision" IS NULL
      RETURNING id`);
    return rows.length > 0 ? 'written' : 'kept_human_decision';
  }

  async decide(actorId: string, reviewId: string, imageKey: string, decision: ReviewImageDecision): Promise<void> {
    await this.assertEnabled();
    if (actorId.trim() === '') throw new BadRequestException('Thiếu người quyết định.');
    if (!DECISIONS.includes(decision)) throw new BadRequestException('Quyết định không hợp lệ.');
    await this.assertImage(reviewId, imageKey);
    const now = new Date();
    await this.rawWrite(Prisma.sql`
      INSERT INTO review_image_assessments (id, "reviewId", "imageKey", "decision", "decidedBy", "decidedAt", "createdAt", "updatedAt")
      VALUES (gen_random_uuid()::text, ${reviewId}, ${imageKey}, ${decision}::"ReviewImageDecision", ${actorId}, ${now}, ${now}, ${now})
      ON CONFLICT ("reviewId", "imageKey") DO UPDATE SET
        "decision" = EXCLUDED."decision", "decidedBy" = EXCLUDED."decidedBy", "decidedAt" = EXCLUDED."decidedAt", "updatedAt" = EXCLUDED."updatedAt"
      RETURNING id`);
  }

  /** Chỉ dành cho admin (nơi gọi kiểm quyền). */
  async listForReview(reviewId: string) {
    await this.assertEnabled();
    // Ảnh đã bị khách sửa/gỡ khỏi đánh giá thì dòng cũ còn trong bảng nhưng không ai quyết được nữa: không liệt kê.
    const review = await this.prisma.review.findUnique({ where: { id: reviewId }, select: { imageVersions: true } });
    if (!review) throw new NotFoundException('Không tìm thấy đánh giá.');
    return this.prisma.reviewImageAssessment.findMany({ where: { reviewId, imageKey: { in: review.imageVersions } }, orderBy: { imageKey: 'asc' } });
  }
}
