import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { CRON_TZ } from '../../common/cron-tz';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { HELPFUL_DAILY_CAP, HELPFUL_MINE_MAX_IDS, REVIEW_HELPFUL_ENABLED_KEY } from './review-feedback';

export interface HelpfulResult {
  helpful: boolean;
  count: number;
}

/**
 * Lượt "Hữu ích" của khách cho đánh giá (cờ `reviews.helpful_enabled`, mặc định tắt: ghi trả 404). Mỗi khách một lượt cho mỗi đánh giá, bấm lại là bỏ.
 * `helpfulCount` cộng/trừ CÙNG giao dịch với dòng `review_helpful`, sau khi khoá dòng đánh giá `FOR UPDATE` (hai lần bấm song song của cùng khách xếp hàng, unique
 * `(reviewId, userId)` là chốt cuối). Chỉ đánh giá đang hiện; không tự bấm đánh giá của mình; không thưởng gì. Khách đăng nhập tài khoản thật (guard JWT ở controller).
 */
@Injectable()
export class ReviewHelpfulService {
  private readonly logger = new Logger(ReviewHelpfulService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  private async assertEnabled(): Promise<void> {
    if ((await this.config.get<boolean>(REVIEW_HELPFUL_ENABLED_KEY, false)) !== true) throw new NotFoundException();
  }

  async set(userId: string, reviewId: string, on: boolean): Promise<HelpfulResult> {
    await this.assertEnabled();
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; userId: string | null; isVisible: boolean; helpfulCount: number }[]>`
        SELECT id, "userId", "isVisible", "helpfulCount" FROM reviews WHERE id = ${reviewId} FOR UPDATE`;
      const review = rows[0];
      if (!review || !review.isVisible) throw new NotFoundException('Không tìm thấy đánh giá.');
      if (review.userId === userId) throw new ForbiddenException('Bạn không bấm Hữu ích cho đánh giá của chính mình được.');
      const existing = await tx.reviewHelpful.findUnique({ where: { reviewId_userId: { reviewId, userId } }, select: { id: true } });
      if (on && !existing) {
        // Trần ngày chỉ đếm lượt BẬT mới trong 24 giờ: bật rồi bỏ rồi bật lại vẫn tính, nên không lách được bằng cách bấm đi bấm lại.
        const since = new Date(Date.now() - 24 * 3_600_000);
        if ((await tx.reviewHelpful.count({ where: { userId, createdAt: { gte: since } } })) >= HELPFUL_DAILY_CAP) {
          throw new HttpException('Bạn bấm nhanh quá, đợi một chút nhé.', HttpStatus.TOO_MANY_REQUESTS);
        }
        await tx.reviewHelpful.create({ data: { reviewId, userId } });
        const updated = await tx.review.update({ where: { id: reviewId }, data: { helpfulCount: review.helpfulCount + 1 }, select: { helpfulCount: true } });
        return { helpful: true, count: updated.helpfulCount };
      }
      if (!on && existing) {
        await tx.reviewHelpful.delete({ where: { id: existing.id } });
        const updated = await tx.review.update({ where: { id: reviewId }, // Dòng đã khoá nên số đọc ở trên là số hiện tại; kẹp ở 0 để số đếm đang lệch (xoá tài khoản chờ đối soát) không làm CHECK >= 0 ném lỗi 500.
        data: { helpfulCount: Math.max(0, review.helpfulCount - 1) }, select: { helpfulCount: true } });
        return { helpful: false, count: updated.helpfulCount };
      }
      // Đã ở đúng trạng thái yêu cầu (bấm đôi, mạng thử lại): trả nguyên, không cộng/trừ thêm.
      return { helpful: on, count: review.helpfulCount };
    });
  }

  /** Trong `ids` (tối đa 100, của một trang đánh giá), những đánh giá khách đã bấm. Cần đăng nhập nên KHÔNG nằm trong bản danh sách công khai dùng chung. */
  async mine(userId: string, ids: readonly string[]): Promise<string[]> {
    await this.assertEnabled();
    const unique = [...new Set(ids.filter((i) => typeof i === 'string' && i.length > 0 && i.length <= 64))];
    if (unique.length === 0) return [];
    if (unique.length > HELPFUL_MINE_MAX_IDS) throw new BadRequestException(`Tối đa ${HELPFUL_MINE_MAX_IDS} đánh giá mỗi lần.`);
    const rows = await this.prisma.reviewHelpful.findMany({ where: { userId, reviewId: { in: unique } }, select: { reviewId: true } });
    return rows.map((r) => r.reviewId);
  }

  /**
   * Đối soát hằng tuần (Chủ nhật 03:30): `helpfulCount` phải bằng số dòng `review_helpful`. Lệch (vd xoá/gộp tài khoản làm lượt bấm biến mất theo CASCADE) thì
   * sửa về số thật và ghi cảnh báo. Cờ tắt vẫn chạy: số liệu phải đúng khi bật lại.
   */
  @Cron('30 3 * * 0', { timeZone: CRON_TZ })
  @TrackCron()
  async reconcile(): Promise<{ fixed: number } | { skipped: 'LOCKED' }> {
    const run = await runExclusive(this.prisma, 'cron:reviews.helpful_reconcile', async () => {
      const drift = await this.prisma.$queryRaw<{ id: string; stored: number; actual: number }[]>`
        SELECT r.id, r."helpfulCount" AS stored, COALESCE(h.n, 0)::int AS actual
        FROM reviews r
        LEFT JOIN (SELECT "reviewId", count(*) AS n FROM review_helpful GROUP BY "reviewId") h ON h."reviewId" = r.id
        WHERE r."helpfulCount" <> COALESCE(h.n, 0)`;
      for (const d of drift) await this.prisma.review.update({ where: { id: d.id }, data: { helpfulCount: d.actual } });
      if (drift.length > 0) this.logger.warn(`Đối soát Hữu ích: sửa ${drift.length} đánh giá lệch số lượt (ví dụ ${drift[0]!.id}: ${drift[0]!.stored} -> ${drift[0]!.actual}).`);
      return { fixed: drift.length };
    });
    if (!run.acquired) {
      markCronSkipped('LOCKED');
      return { skipped: 'LOCKED' };
    }
    return run.value;
  }
}
