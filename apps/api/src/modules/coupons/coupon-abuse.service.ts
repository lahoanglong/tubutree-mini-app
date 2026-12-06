import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { warnThrottled } from '../../common/warn-throttled';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { AnalyticsEventsService } from '../analytics/analytics-events.service';
import {
  COUPON_ABUSE_DEFAULT_MODE,
  COUPON_ABUSE_MODE_KEY,
  COUPON_ABUSE_PRIOR_USERS_IN_EVENT,
  COUPON_ABUSE_SCAN_LIMIT,
  COUPON_PER_PERSON_CODE,
  COUPON_PER_PERSON_MESSAGE,
  couponAbuseModeOf,
  markDigest,
  marksOf,
  matchPriorRedemptions,
  type AbuseMatch,
  type CouponAbuseMode,
} from './coupon-abuse';

/** Tên sự kiện báo cáo (máy chủ ghi, máy khách không gửi được: không có trong luật sự kiện của máy khách). */
export const COUPON_ABUSE_EVENT = 'coupon_abuse_flag';

export interface CouponAbuseInput {
  code: string;
  userId: string;
  /** Ảnh chụp địa chỉ giao của đơn (`orders.shippingAddress`): có `phone`, `street`, `ward`, `district`, `province`. */
  shippingAddress: unknown;
  platform: 'miniapp' | 'web';
}

/**
 * Kiểm một người dùng mã bằng nhiều tài khoản (tubu-w125), chạy NGOÀI giao dịch đặt đơn, ngay sau khi biết mã áp được và địa chỉ giao. Ba chế độ
 * (`coupon.abuse_guard_mode`): `off` không làm gì; `report` (mặc định) ghi một sự kiện `coupon_abuse_flag` cho báo cáo admin nhưng KHÔNG chặn; `block` ghi
 * sự kiện rồi từ chối đặt đơn kèm lời nhắn bỏ mã (khách vẫn đặt được khi bỏ mã). Lỗi đọc dữ liệu không bao giờ làm hỏng đơn (nuốt, ghi log), trừ khi
 * đã kết luận trùng ở chế độ block. Mã dùng lại sau khi đơn bị huỷ/hoàn: lượt dùng của đơn đó được hoàn nên không tính.
 */
@Injectable()
export class CouponAbuseGuard {
  private readonly logger = new Logger(CouponAbuseGuard.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly analytics: AnalyticsEventsService,
  ) {}

  async mode(): Promise<CouponAbuseMode> {
    try {
      return couponAbuseModeOf(await this.config.get<unknown>(COUPON_ABUSE_MODE_KEY, COUPON_ABUSE_DEFAULT_MODE));
    } catch (err) {
      // Đọc cấu hình lỗi thì dùng chế độ mặc định: ghi dấu vết (bộ chặn lạm dụng có thể đang chạy sai chế độ), có giới hạn vì lặp mỗi lần đặt đơn.
      warnThrottled(this.logger, 'coupon-abuse-mode', `Không đọc được chế độ chặn lạm dụng mã giảm giá, dùng mặc định: ${err instanceof Error ? err.message : String(err)}`);
      return couponAbuseModeOf(undefined);
    }
  }

  /** Tìm tài khoản khác đã dùng mã với cùng SĐT hoặc địa chỉ; null khi không trùng hoặc mã không giới hạn theo người. */
  async find(input: CouponAbuseInput): Promise<AbuseMatch | null> {
    const coupon = await this.prisma.coupon.findUnique({ where: { code: input.code }, select: { id: true, perUserLimit: true } });
    if (!coupon || !(coupon.perUserLimit > 0)) return null;
    const marks = marksOf(input.shippingAddress);
    if (!marks.phone && !marks.address) return null;
    const redemptions = await this.prisma.couponRedemption.findMany({
      where: { couponId: coupon.id, userId: { not: input.userId }, orderId: { not: null } },
      orderBy: { redeemedAt: 'desc' },
      take: COUPON_ABUSE_SCAN_LIMIT,
      select: { userId: true, orderId: true },
    });
    if (redemptions.length === 0) return null;
    const orders = await this.prisma.order.findMany({
      where: { id: { in: redemptions.map((r) => r.orderId!) } },
      select: { id: true, shippingAddress: true },
    });
    const addressByOrder = new Map(orders.map((o) => [o.id, o.shippingAddress]));
    const priors = redemptions.filter((r) => addressByOrder.has(r.orderId!)).map((r) => ({ userId: r.userId, marks: marksOf(addressByOrder.get(r.orderId!)) }));
    return matchPriorRedemptions({ userId: input.userId, marks }, priors, coupon.perUserLimit);
  }

  /** Gọi trước giao dịch đặt đơn. Ném 400 `COUPON_PER_PERSON` chỉ ở chế độ `block` khi trùng. */
  async enforce(input: CouponAbuseInput): Promise<void> {
    const mode = await this.mode();
    if (mode === 'off') return;
    let match: AbuseMatch | null;
    try {
      match = await this.find(input);
    } catch (err) {
      this.logger.warn(`Kiểm dùng mã nhiều tài khoản lỗi, bỏ qua lượt này: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (!match) return;
    const marks = marksOf(input.shippingAddress);
    // Chỉ chặn khi trùng SĐT: địa chỉ trùng một mình có thể là cùng thôn/toà nhà (không có số nhà), chỉ báo cáo.
    const blocked = mode === 'block' && match.matchedOn !== 'address';
    await this.analytics.recordBestEffort({
      eventName: COUPON_ABUSE_EVENT,
      userId: input.userId,
      platform: input.platform,
      props: {
        couponCode: input.code,
        matchedOn: match.matchedOn,
        otherAccounts: match.otherUsers.length,
        priorUserIds: match.otherUsers.slice(0, COUPON_ABUSE_PRIOR_USERS_IN_EVENT),
        phoneMark: markDigest('phone', marks.phone),
        addressMark: markDigest('address', marks.address),
        blocked,
        mode,
      },
    });
    if (blocked) {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: COUPON_PER_PERSON_CODE, message: COUPON_PER_PERSON_MESSAGE });
    }
  }
}
