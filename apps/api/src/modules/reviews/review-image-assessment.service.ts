import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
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

/** Trần số đánh giá có nhãn đọc một lần khi lọc hàng chờ. */
const LABEL_SCAN_CAP = 3000;

export interface ReviewImageLabel {
  index: number;
  aiVerdict: ReviewImageAiVerdict | null;
  aiReason: string | null;
  decision: ReviewImageDecision | null;
}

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

  /** Cờ bật? Nơi gọi chỉ đọc (danh sách admin) dùng để không đổi payload khi cờ tắt, thay vì bắt 404. */
  async isEnabled(): Promise<boolean> {
    return (await this.config.get<unknown>(REVIEW_AI_IMAGE_SUGGEST_ENABLED_KEY, false)) === true;
  }

  /**
   * Nút "Giữ ảnh": admin xác nhận ảnh dùng được, ghi APPROVED kèm người bấm. `index` và `key` là vị trí và dấu (`imageKeys[index]`) của ảnh admin đang xem:
   * ảnh vừa đổi thì không khớp và trả 409, như gỡ ảnh. Gỡ và khôi phục vẫn đi bằng endpoint có sẵn; ảnh gỡ không còn trong `imageVersions` nên nhãn tự ẩn, khôi phục thì hiện lại.
   */
  async keep(actorId: string, reviewId: string, index: number, key: string): Promise<void> {
    await this.assertEnabled();
    const review = await this.prisma.review.findUnique({ where: { id: reviewId }, select: { imageVersions: true } });
    if (!review) throw new NotFoundException('Không tìm thấy đánh giá.');
    if (!Number.isInteger(index) || index < 0 || review.imageVersions[index] !== key) throw new ConflictException('Ảnh vừa được đổi. Hãy tải lại danh sách rồi thử lại.');
    await this.decide(actorId, reviewId, key, 'APPROVED');
  }

  /** id đánh giá còn ít nhất một ảnh hiện có, AI gắn nhãn khớp và CHƯA có quyết định của người. Cờ tắt: rỗng. */
  async reviewIdsByLabel(label: 'unsuitable' | 'needs_review' | 'any'): Promise<string[]> {
    if (!(await this.isEnabled())) return [];
    const verdicts: ReviewImageAiVerdict[] = label === 'unsuitable' ? ['UNSUITABLE'] : label === 'needs_review' ? ['NEEDS_REVIEW'] : ['NEEDS_REVIEW', 'UNSUITABLE'];
    const rows = await this.prisma.$queryRaw<{ reviewId: string }[]>(Prisma.sql`
      SELECT DISTINCT a."reviewId" FROM review_image_assessments a JOIN reviews r ON r."id" = a."reviewId"
       WHERE a."decision" IS NULL AND a."aiVerdict" = ANY(${verdicts}::"ReviewImageAiVerdict"[]) AND a."imageKey" = ANY(r."imageVersions")
       LIMIT ${LABEL_SCAN_CAP}`);
    return [...new Set(rows.map((r) => r.reviewId))];
  }

  /** Nhãn của các đánh giá trên một trang, theo vị trí ảnh hiện tại (bỏ dòng của ảnh không còn). Không trả khoá ảnh hay người quyết. Cờ tắt: rỗng. */
  async labelsForReviews(reviews: readonly { id: string; imageVersions: readonly string[] }[]): Promise<Map<string, ReviewImageLabel[]>> {
    const out = new Map<string, ReviewImageLabel[]>();
    if (reviews.length === 0 || !(await this.isEnabled())) return out;
    const byId = new Map(reviews.map((r) => [r.id, r.imageVersions]));
    const rows = await this.prisma.reviewImageAssessment.findMany({
      where: { reviewId: { in: [...byId.keys()] } },
      select: { reviewId: true, imageKey: true, aiVerdict: true, aiReason: true, decision: true },
      orderBy: [{ reviewId: 'asc' }, { imageKey: 'asc' }],
    });
    for (const r of rows) {
      const index = byId.get(r.reviewId)?.indexOf(r.imageKey) ?? -1;
      if (index < 0) continue;
      const list = out.get(r.reviewId) ?? [];
      list.push({ index, aiVerdict: r.aiVerdict, aiReason: r.aiReason, decision: r.decision });
      out.set(r.reviewId, list);
    }
    return out;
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
