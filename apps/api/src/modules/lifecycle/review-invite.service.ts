import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CRON_TZ } from '../../common/cron-tz';
import { SIGNED_IN_ACTIVE_USER_SQL } from '../../common/real-user';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { runExclusive } from '../../common/cron-leader/run-exclusive';

export type ReviewInviteRunResult = { skipped: 'RUNNING' | 'LOCKED' | 'ERROR' } | { sent: number; claimed: number };

interface DueOrder {
  id: string;
  code: string;
  userId: string;
}

interface UnreviewedItem {
  productName: string;
  productSlug: string | null;
  /** Sản phẩm đang bán và đã duyệt: tin mời mở trang sản phẩm, hàng ngừng bán thì trang đó 404. */
  onSale: boolean;
}

/**
 * Tin mời đánh giá sau giao (C-017). Tin giao dịch (REVIEW_REQUEST không thuộc nhóm PROMO) về đúng đơn khách đã nhận,
 * gửi một lần mỗi đơn sau `review.invite_delay_hours` giờ để khách kịp dùng thử. Chỉ nêu SP khách CHƯA đánh giá
 * (Q-30: một đánh giá/SP, điểm chỉ thưởng lần đầu) và bỏ dòng đã có yêu cầu trả được duyệt (trả một phần cũng bỏ, vì đánh giá
 * viết sau lần duyệt không được thưởng); đơn không còn món nào để mời thì đánh dấu và không gửi.
 *
 * Chỉ xét đơn giao trong `review.invite_max_age_days` ngày gần nhất: cột reviewInvitedAt mới thêm nên mọi đơn cũ đều
 * NULL, không có trần này thì lần chạy đầu sau deploy gửi tin cho toàn bộ lịch sử đơn.
 */
@Injectable()
export class ReviewInviteService {
  private static readonly PAGE = 200;
  /** 200 × 10 = 2.000 đơn/lượt; phần dư lượt sau lấy tiếp vì đơn đã nhận có reviewInvitedAt. */
  private static readonly MAX_PAGES = 10;
  /** Chặn dưới createdAt để truy vấn đi qua index (status, createdAt) thay vì quét mọi đơn DELIVERED. */
  private static readonly CREATED_LOOKBACK_DAYS = 60;
  private static readonly LOCK_KEY = 'cron:lifecycle.review_invite';

  private readonly logger = new Logger(ReviewInviteService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  /** 10h và 19h giờ VN: tránh gửi tin lúc khách ngủ. */
  @Cron('0 10,19 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async sendReviewInvites(): Promise<ReviewInviteRunResult> {
    if (this.running) { markCronSkipped('RUNNING'); return { skipped: 'RUNNING' }; }
    this.running = true;
    try {
      // Khoá lượt chạy (cron_leases), không giữ kết nối DB: nhiều instance cùng lên lịch thì chỉ một chạy. Claim từng đơn vẫn là chốt cuối.
      const run = await runExclusive(this.prisma, ReviewInviteService.LOCK_KEY, () => this.processBatches());
      if (!run.acquired) { markCronSkipped('LOCKED'); return { skipped: 'LOCKED' as const }; }
      return run.value;
    } catch (err) {
      this.logger.error(`sendReviewInvites lỗi: ${err instanceof Error ? err.message : err}`);
      return { skipped: 'ERROR' };
    } finally {
      this.running = false;
    }
  }

  private async processBatches(): Promise<{ sent: number; claimed: number }> {
    const delayHours = await this.config.get<number>('review.invite_delay_hours', 48);
    const maxAgeDays = await this.config.get<number>('review.invite_max_age_days', 7);
    const now = Date.now();
    const dueBefore = new Date(now - delayHours * 3600e3);
    const oldest = new Date(now - maxAgeDays * 864e5);
    const createdFloor = new Date(now - ReviewInviteService.CREATED_LOOKBACK_DAYS * 864e5);

    let sent = 0;
    let claimed = 0;
    let cursor = '';
    for (let page = 0; page < ReviewInviteService.MAX_PAGES; page++) {
      // Đơn lên hộ mang userId của CTV, đơn đại lý là hàng buôn: người nhận tin không phải người dùng SP.
      const orders = await this.prisma.$queryRaw<DueOrder[]>`
        SELECT o.id, o.code, o."userId"
        FROM orders o
        WHERE o.status::text = 'DELIVERED'
          AND o."reviewInvitedAt" IS NULL
          AND o.type::text = 'RETAIL'
          AND o."placedForCustomer" = false
          -- Chỉ mời tài khoản đã đăng nhập (cả tài khoản Email, có chuông trên web): tài khoản guest_ (Mini chưa có SĐT, đơn web đặt không đăng nhập chưa gộp về Zalo) không có kênh nhận tin.
          AND EXISTS (SELECT 1 FROM users u WHERE u.id = o."userId" AND ${SIGNED_IN_ACTIVE_USER_SQL})
          AND o."createdAt" >= ${createdFloor}
          AND o."deliveredAt" IS NOT NULL AND o."deliveredAt" <= ${dueBefore} AND o."deliveredAt" >= ${oldest}
          AND o.id > ${cursor}
        ORDER BY o.id
        LIMIT ${ReviewInviteService.PAGE}`;
      for (const o of orders) {
        const outcome = await this.inviteOne(o).catch((err: unknown) => {
          this.logger.error(`Mời đánh giá lỗi (order=${o.id}): ${err instanceof Error ? err.message : err}`);
          return 'SKIPPED' as const;
        });
        if (outcome !== 'SKIPPED') claimed++;
        if (outcome === 'SENT') sent++;
      }
      if (orders.length < ReviewInviteService.PAGE) break;
      cursor = orders[orders.length - 1]!.id;
    }
    if (claimed) this.logger.log(`Review invites: gửi ${sent}/${claimed} đơn đã nhận.`);
    return { sent, claimed };
  }

  private async inviteOne(o: DueOrder): Promise<'SENT' | 'NOTHING_TO_REVIEW' | 'SKIPPED'> {
    const unreviewed = await this.prisma.$queryRaw<UnreviewedItem[]>`
      SELECT DISTINCT ON (v."productId") oi."productName", oi."productSlug",
             (p."isActive" AND p."approvalStatus"::text = 'APPROVED') AS "onSale"
      FROM order_items oi
      JOIN variations v ON v.id = oi."variationId"
      JOIN products p ON p.id = v."productId"
      WHERE oi."orderId" = ${o.id}
        AND oi."isGift" = false
        -- Dòng có yêu cầu trả đã duyệt (mọi số lượng): cùng luật orderLineReviews của thẻ nhắc trong app, đánh giá viết sau đó không được thưởng điểm.
        AND NOT EXISTS (
          SELECT 1 FROM return_request_items rri
          JOIN return_requests rr ON rr.id = rri."returnRequestId"
          WHERE rri."orderItemId" = oi.id AND rri.quantity > 0 AND rr.status::text = 'APPROVED')
        AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r."userId" = ${o.userId} AND r."productId" = v."productId")
      ORDER BY v."productId", oi.id`;
    const items = unreviewed.filter((i) => i.onSale);
    // Còn hàng chưa đánh giá nhưng đều đang ngừng bán: bỏ qua, KHÔNG đánh dấu, để hàng bật lại trong cửa sổ mời thì lượt sau
    // vẫn mời được.
    if (unreviewed.length > 0 && items.length === 0) return 'SKIPPED';

    const claimedAt = new Date();
    const claim = await this.prisma.order.updateMany({
      where: { id: o.id, reviewInvitedAt: null },
      data: { reviewInvitedAt: claimedAt },
    });
    if (claim.count === 0) return 'SKIPPED';
    if (items.length === 0) return 'NOTHING_TO_REVIEW';

    const first = items[0]!;
    const data: Record<string, string> = {
      order_code: o.code,
      // Nút "Viết đánh giá" mở thẳng form cho đúng lần mua; tin cũ không có trường này thì nút về chi tiết đơn.
      order_id: o.id,
      product: items.length > 1 ? `${first.productName} và ${items.length - 1} sản phẩm khác` : first.productName,
    };
    if (first.productSlug) data.product_slug = first.productSlug;
    try {
      await this.notifications.notify(o.userId, 'REVIEW_REQUEST', data);
      return 'SENT';
    } catch (err) {
      // Đã claim trước khi gửi: không trả cờ thì đơn này không bao giờ được mời lại.
      this.logger.error(`Gửi tin mời đánh giá lỗi (order=${o.id}): ${err instanceof Error ? err.message : err}`);
      await this.prisma.order
        .updateMany({ where: { id: o.id, reviewInvitedAt: claimedAt }, data: { reviewInvitedAt: null } })
        .catch(() => undefined);
      return 'SKIPPED';
    }
  }
}
