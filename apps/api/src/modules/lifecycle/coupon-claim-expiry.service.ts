import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { loadPromoRequireConfirmed } from '../notifications/notification-categories';
import { CRON_TZ } from '../../common/cron-tz';
import { SIGNED_IN_ACTIVE_USER_SQL } from '../../common/real-user';
import { formatVnDate } from '../../common/vn-time';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { runExclusive } from '../../common/cron-leader/run-exclusive';

/** Cờ bật nhắc mã đã lưu sắp hết hạn (tin trong app, KHÔNG gửi ZNS/email/SMS). Mặc định TẮT. */
export const COUPON_CLAIM_EXPIRY_ENABLED_KEY = 'coupons.claim_expiry_notice_enabled';
/** Mã còn chừng này giờ nữa là hết hạn thì nhắc. */
export const COUPON_CLAIM_EXPIRY_WINDOW_HOURS = 48;
/** Khoá khử trùng của một mã với một khách: tin chỉ một lần cho mỗi cặp (khách, mã), kể cả khi cron chạy lại hay chạy hai nơi. */
export const couponClaimExpiryDedupeKey = (couponId: string): string => `coupon-claim-expiring:${couponId}`;

export type CouponClaimExpiryResult = { skipped: 'RUNNING' | 'LOCKED' | 'DISABLED' | 'ERROR' } | { due: number; sent: number };

interface DueClaim {
  id: string;
  couponId: string;
  userId: string;
  code: string;
  endAt: Date;
}

/**
 * Nhắc mã đã lưu sắp hết hạn, CHỈ trong app. Mỗi ngày một lượt (9h30 giờ VN): với mỗi dòng ví `coupon_claims` (mã ẩn khách đã nhận bằng thẻ in/link/gõ mã,
 * scope CLAIM) mà mã còn hiệu lực (đang bật, đã tới ngày dùng, còn lượt dùng chung), hết hạn trong 48 giờ tới và khách CHƯA dùng (không có
 * `coupon_redemptions` của cặp này), gửi một tin `VOUCHER_EXPIRING` trong app. Khử trùng bằng `dedupeKey` của thông báo (`coupon-claim-expiring:<mã>` cho
 * từng khách): mỗi cặp một tin duy nhất, cron chạy lại sau lỗi thì nhắc nốt chỗ còn thiếu mà không nhắc lần hai. `inAppOnly`: không bao giờ gửi ZNS kể
 * cả khi mẫu gắn mã ZNS. Khách đã tắt nhóm tin khuyến mãi thì `notify` tự bỏ qua. Chỉ tài khoản đã đăng nhập thật (không phải khách guest).
 * Cờ tắt thì không đọc gì và không gửi gì. Cờ `notify.promo_require_confirmed_enabled` (TB-07/TB-17) bật thì còn loại khách chưa có mốc đồng ý khuyến mãi (`notifyPromoAt`),
 * kể cả khỏi tin trong app này: đây là tin trong app DUY NHẤT bị cổng đồng ý chặn (quyết định sản phẩm đang chờ chủ).
 */
@Injectable()
export class CouponClaimExpiryService {
  private static readonly PAGE = 200;
  /** 200 × 10 = 2.000 dòng/lượt; phần dư lượt sau lấy tiếp (mã còn hạn trong cửa sổ 48 giờ và chưa được nhắc). */
  private static readonly MAX_PAGES = 10;
  private static readonly LOCK_KEY = 'cron:lifecycle.coupon_claim_expiry';

  private readonly logger = new Logger(CouponClaimExpiryService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('30 9 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async sendClaimExpiryNotices(): Promise<CouponClaimExpiryResult> {
    if (this.running) {
      markCronSkipped('RUNNING');
      return { skipped: 'RUNNING' };
    }
    this.running = true;
    try {
      if ((await this.config.get<boolean>(COUPON_CLAIM_EXPIRY_ENABLED_KEY, false)) !== true) {
        markCronSkipped('DISABLED');
        return { skipped: 'DISABLED' };
      }
      const run = await runExclusive(this.prisma, CouponClaimExpiryService.LOCK_KEY, () => this.processPages(new Date()));
      if (!run.acquired) {
        markCronSkipped('LOCKED');
        return { skipped: 'LOCKED' };
      }
      return run.value;
    } catch (err) {
      this.logger.error(`sendClaimExpiryNotices lỗi: ${err instanceof Error ? err.message : err}`);
      return { skipped: 'ERROR' };
    } finally {
      this.running = false;
    }
  }

  async processPages(now: Date): Promise<{ due: number; sent: number }> {
    const soon = new Date(now.getTime() + COUPON_CLAIM_EXPIRY_WINDOW_HOURS * 36e5);
    let due = 0;
    let sent = 0;
    let cursor = '';
    // TB-17: cờ notify.promo_require_confirmed_enabled bật thì chỉ nhắc khách đã có mốc đồng ý khuyến mãi; tắt thì đoạn này rỗng (truy vấn y hệt cũ).
    const requireConfirmed = await loadPromoRequireConfirmed(this.config);
    const consentSql = requireConfirmed ? Prisma.sql`AND u."notifyPromoAt" IS NOT NULL` : Prisma.empty;
    for (let page = 0; page < CouponClaimExpiryService.MAX_PAGES; page++) {
      const rows = await this.prisma.$queryRaw<DueClaim[]>`
        SELECT cc.id, cc."couponId", cc."userId", c.code, c."endAt"
        FROM coupon_claims cc
        JOIN coupons c ON c.id = cc."couponId"
        WHERE c.scope::text = 'CLAIM'
          -- Mã admin đã tắt, chưa tới ngày dùng hay hết lượt dùng chung thì checkout từ chối: nhắc "dùng ngay" sẽ sai.
          AND c."isActive" = true
          AND c."startAt" <= ${now}
          AND c."endAt" >= ${now} AND c."endAt" <= ${soon}
          AND (c."usageLimit" IS NULL OR c."usedCount" < c."usageLimit")
          -- Khách đã dùng mã (dù một lần) thì không nhắc.
          AND NOT EXISTS (SELECT 1 FROM coupon_redemptions r WHERE r."couponId" = cc."couponId" AND r."userId" = cc."userId")
          -- Chỉ tài khoản đã đăng nhập thật (có chuông trong app); tài khoản guest_ không thấy tin.
          -- Đã gộp vào tài khoản khác hoặc đã tắt tin khuyến mãi (VOUCHER_EXPIRING thuộc nhóm PROMO): notify() bỏ qua nên không bao giờ có tin, mà dòng cũng không bao giờ "đã nhắc",
          -- nên chúng chiếm mãi chỗ trong 2.000 dòng/lượt và dồn khách còn lại ra ngoài.
          -- Điều kiện mốc đồng ý (cờ notify.promo_require_confirmed_enabled bật) là ngoại lệ: notify() KHÔNG chặn tin trong app theo mốc, nên ở đây bộ lọc chính là cổng.
          AND EXISTS (SELECT 1 FROM users u WHERE u.id = cc."userId" AND ${SIGNED_IN_ACTIVE_USER_SQL} AND u."mergedIntoId" IS NULL AND u."notifyPromo" = true ${consentSql})
          -- Cặp đã được nhắc (dedupeKey của tin trong app) thì bỏ khỏi truy vấn, nếu không mỗi lượt cron đọc lại đúng 2.000 dòng đầu và dòng thứ 2.001 trở đi không bao giờ tới lượt.
          -- Hai NOT EXISTS riêng, không gộp bằng OR: OR giữa cột và truy vấn con khiến Postgres không dùng được index của notification_logs.
          AND NOT EXISTS (
            SELECT 1 FROM notification_logs n
            WHERE n."userId" = cc."userId"
              AND n.channel = 'INAPP' AND n.payload->>'dedupeKey' = 'coupon-claim-expiring:' || cc."couponId"
          )
          -- Log nhắc của tài khoản nguồn đã gộp nằm lại ở nguồn (dòng ví đã dời về đích): tra thêm nguồn, MỘT tầng gộp.
          -- notify() hiện chỉ dedupe đúng userId; dedupe theo cả họ (nhiều tầng) chỉ có sau khi gộp nhánh dedupe-merged-family, nên SQL này và notify() chưa khớp hẳn.
          AND NOT EXISTS (
            SELECT 1 FROM users m JOIN notification_logs n ON n."userId" = m.id
            WHERE m."mergedIntoId" = cc."userId"
              AND n.channel = 'INAPP' AND n.payload->>'dedupeKey' = 'coupon-claim-expiring:' || cc."couponId"
          )
          AND cc.id > ${cursor}
        ORDER BY cc.id
        LIMIT ${CouponClaimExpiryService.PAGE}`;
      for (const row of rows) {
        due++;
        try {
          await this.notifications.notify(
            row.userId,
            'VOUCHER_EXPIRING',
            { code: row.code, expires: formatVnDate(row.endAt) },
            { dedupeKey: couponClaimExpiryDedupeKey(row.couponId), inAppOnly: true },
          );
          sent++;
        } catch (err) {
          // Một dòng lỗi không dừng cả lô; không đánh dấu gì nên lượt sau thử lại đúng dòng này.
          this.logger.error(`Nhắc mã sắp hết hạn lỗi (claim=${row.id}): ${err instanceof Error ? err.message : err}`);
        }
      }
      if (rows.length < CouponClaimExpiryService.PAGE) break;
      cursor = rows[rows.length - 1]!.id;
    }
    if (due) this.logger.log(`Nhắc mã đã lưu sắp hết hạn: ${sent}/${due} dòng.`);
    return { due, sent };
  }
}
