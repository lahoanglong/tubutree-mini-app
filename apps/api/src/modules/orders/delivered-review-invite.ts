import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { SIGNED_IN_ACTIVE_USER_SQL } from '../../common/real-user';
import { safeErrorText } from '../../common/prisma-log-safe';
import { formatPoints } from '../../common/format-points';
import { invitableReviewItems } from '../reviews/review-invitable-items';
import { readGreenCornerConfig } from '../reviews/review-green-corner';

/** Cờ vòng sau giao: tin "Đã giao" mang luôn lời mời đánh giá ảnh thật và nút "Mua lại đơn này". Mặc định tắt. */
export const POST_DELIVERY_LOOP_KEY = 'reviews.post_delivery_loop_enabled';
export const DELIVERED_REVIEW_TEMPLATE = 'ORDER_DELIVERED_REVIEW';

/** Đơn giao quá hạn này mới xong việc sau giao (lượt chạy lại) thì gửi tin "Đã giao" thường: lời mời cũ không còn đúng lúc. */
const INVITE_MAX_AGE_DAYS_KEY = 'review.invite_max_age_days';
const INVITE_MAX_AGE_DAYS_DEFAULT = 7;

export interface DeliveredReviewInvitePlan {
  data: Record<string, string>;
  /** Trả lại chỗ giữ lời mời khi tin không gửi được, để tin mời theo giờ (ReviewInviteService) vẫn mời đơn này. */
  release: () => Promise<void>;
  /**
   * Tin kèm lời mời đã thật sự được lưu. notify() trả true cả khi bị khoá chống gửi đôi chặn (vd lượt giao lặp đã gửi tin "Đã giao" thường
   * trước): khi đó phải trả chỗ, nếu không đơn bị đánh dấu đã mời mà khách chưa từng nhận lời mời.
   */
  wasSent: () => Promise<boolean>;
}

/** Lệch giờ giữa máy chủ ứng dụng và DB (sentAt do DB đặt) khi tìm tin vừa gửi. */
const SENT_LOOKBACK_MS = 5 * 60_000;

/**
 * Tin "Đã giao" kèm lời mời đánh giá (ORDER_DELIVERED_REVIEW): thay chứ không thêm tin. Đơn đủ điều kiện nhận MỘT tin lúc giao (chung khoá chống
 * gửi đôi với ORDER_DELIVERED) và được đánh dấu đã mời (`reviewInvitedAt`), nên tin mời 48 giờ sau không gửi nữa: mỗi đơn một tin thay vì hai.
 *
 * Điều kiện giống tin mời theo giờ: đơn RETAIL không lên hộ, tài khoản đã đăng nhập, còn món đang bán chưa đánh giá. Không đủ (hay lỗi bất kỳ)
 * thì trả null để người gọi gửi tin "Đã giao" thường: lời mời không bao giờ làm mất tin giao hàng.
 *
 * Lời thưởng chỉ nêu khi Góc Sống Xanh bật và điểm thưởng > 0: chỉ khi đó ảnh thật mới qua duyệt và được cộng đúng `reviews.photo_reward_points`.
 */
@Injectable()
export class DeliveredReviewInvite {
  private readonly logger = new Logger(DeliveredReviewInvite.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async prepare(order: {
    id: string;
    code: string;
    userId: string;
  }): Promise<DeliveredReviewInvitePlan | null> {
    try {
      return await this.plan(order);
    } catch (err) {
      this.logger.warn(
        `Không dựng được lời mời đánh giá cho đơn ${order.code}, gửi tin "Đã giao" thường: ${safeErrorText(err)}`,
      );
      return null;
    }
  }

  private async plan(order: {
    id: string;
    code: string;
    userId: string;
  }): Promise<DeliveredReviewInvitePlan | null> {
    if ((await this.config.get<unknown>(POST_DELIVERY_LOOP_KEY, false)) !== true) return null;
    // Mẫu tin tạo qua seed-reference: chưa có thì NotificationsService gửi câu mặc định, thà gửi tin "Đã giao" thường.
    const tpl = await this.prisma.notificationTemplate.findUnique({
      where: { code: DELIVERED_REVIEW_TEMPLATE },
      select: { id: true },
    });
    if (!tpl) return null;

    const maxAgeRaw = await this.config.get<unknown>(
      INVITE_MAX_AGE_DAYS_KEY,
      INVITE_MAX_AGE_DAYS_DEFAULT,
    );
    const maxAgeDays =
      typeof maxAgeRaw === 'number' && Number.isFinite(maxAgeRaw) && maxAgeRaw > 0
        ? maxAgeRaw
        : INVITE_MAX_AGE_DAYS_DEFAULT;
    const oldest = new Date(Date.now() - maxAgeDays * 864e5);
    // Cùng luật chọn đơn của tin mời theo giờ: đơn lên hộ mang userId của CTV, đơn đại lý là hàng buôn, tài khoản guest_ không có chuông.
    const due = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT o.id FROM orders o
      WHERE o.id = ${order.id}
        AND o.status::text = 'DELIVERED'
        AND o."reviewInvitedAt" IS NULL
        AND o.type::text = 'RETAIL'
        AND o."placedForCustomer" = false
        AND o."deliveredAt" IS NOT NULL AND o."deliveredAt" >= ${oldest}
        AND EXISTS (SELECT 1 FROM users u WHERE u.id = o."userId" AND ${SIGNED_IN_ACTIVE_USER_SQL})`;
    if (due.length === 0) return null;

    const items = (await invitableReviewItems(this.prisma, order.id, order.userId)).filter(
      (i) => i.onSale,
    );
    if (items.length === 0) return null;

    const claimedAt = new Date();
    const claim = await this.prisma.order.updateMany({
      where: { id: order.id, reviewInvitedAt: null },
      data: { reviewInvitedAt: claimedAt },
    });
    if (claim.count === 0) return null;

    const program = await readGreenCornerConfig(this.config);
    const data: Record<string, string> = {
      review_note:
        program.enabled && program.rewardPoints > 0 && program.dailyCap > 0
          ? ` Chụp ảnh thật đánh giá, nhận +${formatPoints(program.rewardPoints)} Điểm Xanh khi Tubu duyệt.`
          : ' Bạn thấy hàng thế nào? Đánh giá ngay nhé.',
    };
    // Một món: nút mở thẳng form đánh giá của đúng lần mua. Nhiều món: về chi tiết đơn, màn đó cuộn tới món đầu còn chờ đánh giá.
    const only = items.length === 1 ? items[0]! : null;
    if (only?.productSlug) {
      data.order_id = order.id;
      data.product_slug = only.productSlug;
    }
    return {
      data,
      release: async () => {
        await this.prisma.order
          .updateMany({
            where: { id: order.id, reviewInvitedAt: claimedAt },
            data: { reviewInvitedAt: null },
          })
          .catch((err: unknown) =>
            this.logger.warn(
              `Không trả được chỗ mời đánh giá của đơn ${order.code}: ${safeErrorText(err)}`,
            ),
          );
      },
      // Mã đơn là duy nhất nên không lọc userId (tài khoản gộp có thể lưu tin dưới id khác); index (templateCode, sentAt) giữ quét hẹp.
      // Lỗi đọc thì coi như đã gửi: thà mất một lời mời còn hơn mời hai lần.
      wasSent: async () => {
        try {
          const row = await this.prisma.notificationLog.findFirst({
            where: {
              templateCode: DELIVERED_REVIEW_TEMPLATE,
              sentAt: { gte: new Date(claimedAt.getTime() - SENT_LOOKBACK_MS) },
              payload: { path: ['data', 'order_code'], equals: order.code },
            },
            select: { id: true },
          });
          return row !== null;
        } catch (err) {
          this.logger.warn(
            `Không kiểm được tin mời đánh giá của đơn ${order.code}, giữ chỗ mời: ${safeErrorText(err)}`,
          );
          return true;
        }
      },
    };
  }
}
