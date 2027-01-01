      // Phân trang keyset theo userId, không dùng LIMIT cố định: LIMIT không ORDER BY lấy lại đúng nhóm đầu mỗi lượt nên khách
      // ngoài nhóm đó không bao giờ được xét. HAVING loại người dưới mốc thấp nhất ngay trong SQL để trang không bị chiếm bởi
      // khách không đủ điều kiện; kết quả cấp không đổi vì chỉ có hit khi spent >= mốc thấp nhất.
import { safeErrorText } from '../../common/prisma-log-safe';
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CRON_TZ } from '../../common/cron-tz';
import { endOfVnDay, endOfVnDayAfterDays, formatVnDate, startOfNextVnMonth, startOfVnMonth, vnDateKey, vnDateParts, vnMonthKey } from '../../common/vn-time';
import { notifyAdmins } from '../../common/notify-admins';
import { OPS_NOTICE_MAX, opsAlertLine } from '../ops/ops-alert-line';
import { ACTIVE_ACCOUNT_SQL, REAL_USER_SQL, REAL_USER_WHERE } from '../../common/real-user';
import { OWN_RETAIL_SPEND_SQL } from '../orders/own-retail-spend';
import { COUNTED_ORDER_WHERE } from '../../common/first-order';
import { voucherCode } from './voucher-code';
import { orderingPaused } from '../checkout/ordering-pause';
import { freeShipThreshold } from '../pricing/pricing.service';
import {
  autoGiftEligible,
  type AutoGiftFacts,
  BIRTHDAY_CATCHUP_DAYS,
  BIRTHDAY_FREESHIP_TEMPLATE,
  type BirthdayGiftStatus,
  birthdayDaysToGrant,
  birthdayInYear,
  birthdayShipReason,
  TIER_UPGRADE_GIFT_TEMPLATE,
  TIER_UPGRADE_GIFTS_DEFAULT,
  TIER_UPGRADE_GIFTS_KEY,
  tierGiftOf,
  tierGiftPhrase,
  tierUpgradeReason,
  VIP_PERKS_ENABLED_KEY,
} from './vip-perks';
import { normalizePhoneVn, phoneIdentityHash } from '../auth/web-login/phone-otp.rules';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { runExclusive } from '../../common/cron-leader/run-exclusive';

type GrantFailures = { count: number; first?: unknown };

/** Các số (dạng 0xxxxxxxxx, bỏ trùng) nhận ra một người ở voucher chào mừng: số lưu trên tài khoản + số Zalo vừa trả về (có thể không lưu được). */
function welcomePhones(...raw: Array<string | null | undefined>): string[] {
  return [...new Set(raw.map((p) => normalizePhoneVn(p)).filter((p): p is string => p !== null))];
}

export type CronBatchResult = { skipped: 'RUNNING' | 'LOCKED' | 'ERROR' } | { granted: number; scanned: number };

/**
 * Voucher tự động (Build Spec §6.6): welcome / birthday / win-back / milestone.
 * Tạo coupon cá nhân (scope USER_GROUP + scopeMeta.userId) — code duy nhất, usageLimit=1
 * nên chỉ user đó dùng được. Hiển thị ở kho voucher qua loyalty.getAvailableCoupons.
 * Mọi tham số đọc từ SystemConfig (không hard-code).
 */
/** Cờ cron win-back; mặc định tắt, không có dòng DB cho tới khi admin bật ở thẻ Bật/tắt tính năng. */
export const WINBACK_ENABLED_KEY = 'vouchers.winback_enabled';
/**
 * Trần số khách mới được cấp mã win-back trong MỘT lượt 02:00. Không đặt (hoặc không phải số nguyên dương) = không trần, như trước.
 * Số khách đủ điều kiện (chưa có mã của tháng) vượt trần thì lượt đó KHÔNG cấp mã nào: tệp bất thường (đổi `voucher.winback_days`, lỗi dữ liệu
 * đơn) không thể phát hàng loạt mã 50.000đ trong đêm; admin được báo trong app và quyết định nâng trần hoặc sửa nguyên nhân.
 */
export const WINBACK_MAX_PER_RUN_KEY = 'voucher.winback_max_per_run';

export interface WinbackPreview {
  enabled: boolean;
  /** null = không đặt trần. */
  cap: number | null;
  /** Số khách đủ điều kiện mà tháng này chưa có mã win-back: chỉ đếm, không có dữ liệu khách. */
  eligible: number;
  /** Lượt 02:00 tới sẽ bị chặn vì vượt trần (chỉ có nghĩa khi cờ bật). */
  blockedByCap: boolean;
  days: number;
  amount: number;
}

@Injectable()
export class VouchersService {
  private static readonly WELCOME_PAGE = 200;
  /** Cửa sổ cron cấp voucher chào mừng tính từ lúc tạo tài khoản; admin gộp tài khoản dựa vào nó để không cấp hai lần. */
  static readonly WELCOME_WINDOW_MS = 24 * 3600 * 1000;
  /** Trần an toàn: 200 × 25 = 5.000 user/giờ, đủ cho mọi chiến dịch thực tế. */
  private static readonly WELCOME_MAX_PAGES = 25;
  /** Kích thước lô keyset cho birthday/winback (quét đến hết, không có trần số trang). */
  private static readonly BATCH_PAGE = 500;
  /** Kích thước trang keyset của milestone: quét hết khách đạt mốc trong tháng, không có trần số trang. */
  private static readonly MILESTONE_PAGE = 1000;
  private static readonly MILESTONE_RECEIVED_PAGE = 5000;
  /** Số tháng trước tháng hiện tại mà milestoneVouchers còn quét (đơn giao muộn + hạn đổi/trả có thể đủ điều kiện sau 1 tháng). */
  private static readonly MILESTONE_LOOKBACK_MONTHS = 3;
  /**
   * Số grant() chạy cùng lúc trong mỗi lô của mọi cron dùng grantInChunks (welcome, birthday, winback, milestone, second-order);
   * mỗi grant giữ 1 kết nối Prisma ngắn hạn. Welcome chạy mỗi giờ nên trùng giờ với second-order lúc 10:00: tối đa 20 grant
   * = connection_limit=20 của docker-compose.vietnix.yml, cộng truy vấn review-invite 10:00 và HTTP: phần vượt xếp hàng chờ
   * pool (pool_timeout=30). Khoá lượt chạy của các cron là lease trong cron_leases, không giữ kết nối. Tăng GRANT_CONCURRENCY
   * hoặc thêm cron chạy cùng giờ thì phải tính lại tổng này.
   */
  private static readonly GRANT_CONCURRENCY = 10;
  /** Số dòng log lỗi từng user mỗi lượt; phần còn lại chỉ nằm trong dòng tổng kết. */
  private static readonly MAX_FAILURE_LOGS = 20;
  /** Cửa sổ NS-1 (analytics-aggregation NS1_WINDOW_DAYS): đơn thứ 2 tính trong 30 ngày kể từ đơn đầu. */
  private static readonly NS1_WINDOW_DAYS = 30;
  private static readonly SECOND_ORDER_PAGE = 200;
  /** Trần mỗi lượt 200 × 25 = 5.000 khách; phần dư lượt ngày mai lấy tiếp (mã đã cấp bị loại khỏi truy vấn). */
  private static readonly SECOND_ORDER_MAX_PAGES = 25;
  private static readonly SECOND_ORDER_LOCK = 'cron:vouchers.second_order';

  private readonly logger = new Logger(VouchersService.name);
  private secondOrderRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Tạo coupon cá nhân + thông báo, idempotent theo reason trong kỳ. */
  private async grant(opts: {
    userId: string;
    reason: string; // vd WELCOME, BIRTHDAY-2026-06, WINBACK-2026-06-13
    type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
    value: number;
    minOrder?: number;
    validDays: number;
    /**
     * Hạn cố định thay cho now + validDays, là NGÀY DÙNG CUỐI (tính cả ngày đó): mã hết 23:59:59.999 giờ VN của ngày chứa `endAt`.
     * Không truyền mốc 00:00 kiểu loại trừ (vd startOfNextVnMonth): mã sẽ sống thêm một ngày. Cần "N ngày" thì dùng validDays.
     */
    endAt?: Date;
    templateCode: string;
    /** Chỉ voucher chào mừng: số của khách (đã chuẩn hoá 0xxxxxxxxx) để giữ luật mỗi người một lần. */
    phones?: string[];
    /**
     * Mã đi kèm (vd mã freeship sinh nhật): tạo TRƯỚC mã chính, không có tin riêng; mã của nó vào biến `companion_code` của tin mã
     * chính để khách nhận một tin cho cả hai mã. Mã kèm đã có (lượt trước tạo xong rồi lỗi ở mã chính) thì dùng lại.
     */
    companion?: { reason: string; type: 'AMOUNT' | 'FREESHIP'; value: number; minOrder?: number; validDays: number };
    /** Biến thêm cho mẫu tin (vd `tier`, `gift`). */
    vars?: Record<string, string>;
    /** Ghi lại tin của mã vừa tạo có gửi được không (notifySafe nuốt lỗi), cho nơi gọi cần gửi tin thay thế khi lỗi. */
    notifyResult?: { sent: boolean };
  }): Promise<boolean> {
    // Dùng full userId (không slice 6) để tránh false-skip khi 2 cuid trùng tiền tố.
    const code = voucherCode(opts.reason, opts.userId);
    const existed = await this.prisma.coupon.findUnique({ where: { code } });
    if (existed) return false;
    if (opts.reason === 'WELCOME' && opts.phones?.length && !(await this.claimWelcomePerson(opts.userId, opts.phones))) return false;

    const now = new Date();
    const endAt = opts.endAt ? endOfVnDay(opts.endAt) : endOfVnDayAfterDays(now, opts.validDays);
    let companionCode: string | null = null;
    if (opts.companion) {
      const c = opts.companion;
      companionCode = voucherCode(c.reason, opts.userId);
      await this.createPersonalCoupon(companionCode, opts.userId, c.reason, c, now, endOfVnDayAfterDays(now, c.validDays));
    }
    // Race multi-instance: instance khác vừa tạo cùng code (P2002) → coi như đã cấp.
    if (!(await this.createPersonalCoupon(code, opts.userId, opts.reason, opts, now, endAt))) return false;
    const sent = await this.notifications
      .notifySafe(opts.userId, opts.templateCode, {
        code,
        // Chỉ mã giảm tiền mới đọc như số tiền; giá trị % để nguyên.
        value: opts.type === 'AMOUNT' ? opts.value.toLocaleString('vi-VN') : String(opts.value),
        // Cả cụm câu (không chỉ con số) để mã không có đơn tối thiểu không in "cho đơn từ 0đ".
        min_order_note: opts.minOrder ? ` cho đơn từ ${opts.minOrder.toLocaleString('vi-VN')}đ` : '',
        expires: formatVnDate(endAt),
        ...(companionCode ? { companion_code: companionCode } : {}),
        ...opts.vars,
      });
    if (opts.notifyResult) opts.notifyResult.sent = sent !== false;
    return true;
  }

  /** Tạo mã cá nhân dùng một lần; false khi mã đã có (P2002). */
  private async createPersonalCoupon(
    code: string,
    userId: string,
    reason: string,
    terms: { type: 'PERCENT' | 'AMOUNT' | 'FREESHIP'; value: number; minOrder?: number },
    startAt: Date,
    endAt: Date,
  ): Promise<boolean> {
    try {
      await this.prisma.coupon.create({
        data: {
          code,
          type: terms.type,
          value: terms.value,
          minOrder: terms.minOrder ?? null,
          startAt,
          endAt,
          usageLimit: 1,
          perUserLimit: 1,
          scope: 'USER_GROUP',
          scopeMeta: { userId, reason },
        },
      });
      return true;
    } catch (err) {
      if (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002') return false;
      throw err;
    }
  }

  /**
   * Voucher chào mừng mỗi NGƯỜI một lần, không mỗi tài khoản: khách xác minh OTP rồi mở Mini App bằng Zalo (số Zalo trùng số đã xác minh nên
   * tài khoản Zalo không được lưu số) có hai tài khoản nhưng là một người. Khoá người = băm số (phoneIdentityHash), giữ chỗ bằng
   * coupon.code @unique nên hai đường cấp chạy song song chỉ một bên thắng. Trả true khi `userId` được cấp.
   *
   * - Tài khoản KHÁC cùng số đã có mã chào mừng từ trước (chưa có dòng giữ chỗ): chặn.
   * - Người thua đua/bị chặn nhận một dòng "đã dùng" mang đúng mã WELCOME-<userId> (lý do WELCOME_DUPLICATE, hết hạn ngay) để grant()
   *   của cron thấy "đã có mã" và không cấp bù ở giờ sau (tài khoản Zalo không lưu số nên cron không tự nhận ra được).
   */
  private async claimWelcomePerson(userId: string, phones: string[]): Promise<boolean> {
    // Chỉ số đã xác minh mới tính là "cùng một người": số tự gõ ở hồ sơ có thể sai hay của người lạ.
    const others = await this.prisma.user.findMany({
      where: { phone: { in: phones }, phoneVerifiedAt: { not: null }, id: { not: userId } },
      select: { id: true },
    });
    const received = others.length
      ? await this.prisma.coupon.findFirst({
          where: { code: { in: others.map((u) => voucherCode('WELCOME', u.id)) }, scopeMeta: { path: ['reason'], equals: 'WELCOME' } },
          select: { code: true },
        })
      : null;
    let allowed = !received;
    if (allowed) {
      for (const phone of phones) {
        const claimCode = `WELCOMEP-${phoneIdentityHash(phone)}`.toUpperCase();
        const holder = await this.createWelcomeMarker(claimCode, { holderUserId: userId, reason: 'WELCOME_PERSON' });
        if (holder !== null && holder !== userId) {
          allowed = false;
          break;
        }
      }
    }
    if (!allowed) {
      await this.createWelcomeMarker(voucherCode('WELCOME', userId), { userId, reason: 'WELCOME_DUPLICATE' });
    }
    return allowed;
  }

  /** Tạo dòng đánh dấu hết hạn ngay, không dùng được. Trả null khi vừa tạo, hoặc userId người giữ chỗ trước nếu code đã có. */
  private async createWelcomeMarker(code: string, scopeMeta: Record<string, string>): Promise<string | null> {
    const now = new Date();
    try {
      await this.prisma.coupon.create({
        data: { code, type: 'AMOUNT', value: 0, startAt: now, endAt: now, usageLimit: 1, perUserLimit: 1, isActive: false, scope: 'USER_GROUP', scopeMeta },
      });
      return null;
    } catch (err) {
      if (typeof err !== 'object' || err === null || (err as { code?: string }).code !== 'P2002') throw err;
      const row = await this.prisma.coupon.findUnique({ where: { code }, select: { scopeMeta: true } });
      const meta = (row?.scopeMeta ?? {}) as { holderUserId?: string };
      return meta.holderUserId ?? '';
    }
  }

  /**
   * Cấp theo nhóm song song có giới hạn (GRANT_CONCURRENCY), trả số coupon thực sự mới tạo. Một grant lỗi KHÔNG dừng các
   * nhóm sau: birthday chỉ quét đúng ngày sinh nhật, không có lượt quét lại, nên dừng giữa chừng là mất voucher của những
   * người đứng sau. Lỗi được ghi vào `failures` (log từng dòng có trần, tổng kết ở `reportGrantFailures`).
   */
  private async grantInChunks<T>(
    label: string,
    items: T[],
    toOpts: (item: T) => Parameters<VouchersService['grant']>[0],
    failures: GrantFailures,
  ): Promise<number> {
    let granted = 0;
    for (let i = 0; i < items.length; i += VouchersService.GRANT_CONCURRENCY) {
      const chunk = items.slice(i, i + VouchersService.GRANT_CONCURRENCY).map(toOpts);
      const results = await Promise.allSettled(chunk.map((opts) => this.grant(opts)));
      results.forEach((r, idx) => {
        if (r.status === 'fulfilled') {
          if (r.value) granted++;
          return;
        }
        failures.count++;
        failures.first ??= r.reason;
        if (failures.count <= VouchersService.MAX_FAILURE_LOGS) {
          this.logger.error(`${label} lỗi cấp cho user ${chunk[idx]!.userId}: ${r.reason instanceof Error ? r.reason.message : r.reason}`);
        }
      });
    }
    return granted;
  }

  /** Một dòng tổng kết mỗi lượt chạy để cảnh báo vẫn thấy lỗi dù các nhóm sau đã được xử lý tiếp. */
  private reportGrantFailures(label: string, failures: GrantFailures, granted: number): void {
    if (failures.count === 0) return;
    this.logger.error(`${label} lỗi: ${failures.count} lượt cấp thất bại, ${granted} đã cấp (lỗi đầu: ${failures.first instanceof Error ? failures.first.message : failures.first})`);
  }

  /**
   * Khách thật, chưa có đơn nào ngoài đơn huỷ (cùng định nghĩa với hasPriorOrder), tạo trong cửa sổ 24h: một điều kiện cho cả cron lẫn đường cấp ngay lúc đăng ký.
   * `anyAge` bỏ riêng cửa sổ 24h cho tài khoản vừa thành khách thật: createdAt của dòng vãng lai nâng cấp là ngày dùng app lần đầu.
   */
  private welcomeWhere(anyAge = false): Prisma.UserWhereInput {
    return {
      ...(anyAge ? {} : { createdAt: { gte: new Date(Date.now() - VouchersService.WELCOME_WINDOW_MS) } }),
      role: 'CUSTOMER',
      orders: { none: COUNTED_ORDER_WHERE },
      mergedIntoId: null,
      // Tài khoản bị khoá trong 24h đầu không nhận voucher chào mừng (sinh nhật, win-back, mốc, đơn hai đã lọc isBlocked ở SQL).
      isBlocked: false,
      ...REAL_USER_WHERE,
    };
  }

  private async welcomeTerms(): Promise<Omit<Parameters<VouchersService['grant']>[0], 'userId'>> {
    const value = await this.config.get<number>('voucher.welcome_amount', 30000);
    const minOrder = await this.config.get<number>('voucher.welcome_min_order', 199000);
    return { reason: 'WELCOME', type: 'AMOUNT', value, minOrder, validDays: 30, templateCode: 'WELCOME_VOUCHER' };
  }

  /**
   * D2-07a: cấp voucher chào mừng NGAY khi tài khoản thật được tạo, để lần mở đầu khách đã thấy mã thay vì chờ cron giờ sau.
   * Cùng điều kiện và cùng grant() (code tất định WELCOME-<userId>) với cron nên gọi trùng, hay chạy song song với cron, vẫn
   * chỉ một mã; cron vẫn là lưới khi bước này lỗi. Trả true khi vừa tạo mã mới.
   *
   * `becameRealNow` chỉ cho các đường vừa thành khách thật (tạo tài khoản Zalo mới, tạo tài khoản OTP SĐT mới, nâng cấp từ khách vãng lai): khách vãng lai
   * dùng app quá 24h rồi mới đăng nhập Zalo vẫn nhận mã. Cron không truyền nên giữ nguyên cửa sổ 24h.
   */
  async grantWelcomeNow(userId: string, opts: { becameRealNow?: boolean; personPhone?: string | null } = {}): Promise<boolean> {
    const eligible = await this.prisma.user.findFirst({
      where: { id: userId, ...this.welcomeWhere(opts.becameRealNow === true) },
      select: { id: true, phone: true, phoneVerifiedAt: true },
    });
    if (!eligible) return false;
    return this.grant({ userId, ...(await this.welcomeTerms()), phones: welcomePhones(eligible.phoneVerifiedAt ? eligible.phone : null, opts.personPhone) });
  }

  /**
   * Welcome: user mới (24h) chưa có đơn → voucher chào mừng. Chạy mỗi giờ.
   *
   * Toàn thân bọc try/catch: @Cron không tự bắt lỗi — findMany lỗi giữa lúc phân trang ném ra
   * ngoài là unhandledRejection, Node 20 mặc định crash cả process. Lỗi cấp/notify từng user đã
   * được `grant()` tự cô lập (P2002 nuốt, tin gửi qua notifySafe: lỗi được log và báo Sentry, không ném).
   */
  @Cron(CronExpression.EVERY_HOUR, { timeZone: CRON_TZ })
  @TrackCron()
  async welcomeVouchers(): Promise<void> {
    const failures: GrantFailures = { count: 0 };
    let granted = 0;
    try {
      const terms = await this.welcomeTerms();
      const where = this.welcomeWhere();

      // Quét HẾT cửa sổ 24h bằng cursor thay vì lấy đúng 200 user cũ nhất.
      //
      // Vì sao: `grant()` trả false ngay với user đã cấp (code tất định theo userId), nên một lô
      // 200 cố định phần lớn là người đã cấp từ lượt trước. Một chiến dịch kéo 1.000 đăng ký trong
      // một giờ khiến 800 người mới chỉ leo lên top-200 khi lứa cũ rời cửa sổ 24h — mà cả nhóm rời
      // gần như cùng lúc. Hàng trăm khách mới KHÔNG BAO GIỜ nhận voucher chào mừng, không lỗi nào
      // được ghi.
      let scanned = 0;
      let cursor: string | undefined;
      for (let page = 0; page < VouchersService.WELCOME_MAX_PAGES; page++) {
        const users = await this.prisma.user.findMany({
          // Thiếu filter `orders: { none: ... }` thì user đã đặt đơn trong 24h đầu vẫn bị cấp voucher chào mừng, sai business rule.
          where,
          orderBy: { id: 'asc' }, // khoá cursor ổn định (createdAt có thể trùng nhau hàng loạt)
          take: VouchersService.WELCOME_PAGE,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          select: { id: true, phone: true, phoneVerifiedAt: true },
        });
        if (users.length === 0) break;
        scanned += users.length;
        cursor = users[users.length - 1]!.id;
        granted += await this.grantInChunks('welcomeVouchers', users, (u) => ({ userId: u.id, ...terms, phones: welcomePhones(u.phoneVerifiedAt ? u.phone : null) }), failures);
        if (users.length < VouchersService.WELCOME_PAGE) break;
      }
      if (granted) this.logger.log(`Welcome vouchers granted: ${granted}/${scanned} user trong cửa sổ 24h.`);
    } catch (err) {
      this.logger.error(`welcomeVouchers lỗi: ${safeErrorText(err)}`);
    } finally {
      this.reportGrantFailures('welcomeVouchers', failures, granted);
    }
  }

  /**
   * Birthday: user có dob trùng ngày hôm nay. Chạy 1 giờ sáng hằng ngày.
   *
   * Toàn thân bọc try/catch: @Cron không tự bắt lỗi — $queryRaw lỗi ném ra ngoài là
   * unhandledRejection, Node 20 mặc định crash cả process.
   */
  @Cron('0 1 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async birthdayVouchers(): Promise<void> {
    const failures: GrantFailures = { count: 0 };
    let granted = 0;
    try {
      const days = birthdayDaysToGrant(vnDateParts());
      const dayByDob = new Map(days.map((d) => [`${d.dobMonth}/${d.dobDay}`, d]));
      const defaultValue = await this.config.get<number>('voucher.birthday_amount', 50000);
      // Mức riêng theo hạng (birthdayVoucherAmount null = hạng chưa có/không hứa mức riêng →
      // dùng mặc định chung, không phải 0 — không tự ý cắt quyền lợi hạng cơ bản đang có).
      const tiers = await this.prisma.membershipTier.findMany({ select: { id: true, birthdayVoucherAmount: true } });
      const amountByTier = new Map(tiers.map((t) => [t.id, t.birthdayVoucherAmount]));
      // Cờ quà hạng: kèm mã freeship cho khách mà hạng chưa được miễn phí giao mọi đơn (ngưỡng freeship còn > 0).
      const vipOn = (await this.config.get<boolean>(VIP_PERKS_ENABLED_KEY, false)) === true;
      const needsShipByTier = new Map<string | null, boolean>();
      const needsShip = async (tierId: string | null): Promise<boolean> => {
        if (!vipOn) return false;
        if (!needsShipByTier.has(tierId)) needsShipByTier.set(tierId, (await freeShipThreshold(this.config, tierId)) > 0);
        return needsShipByTier.get(tierId)!;
      };
      // Mỗi ngày sinh khớp một vế, kèm "chưa có mã của kỳ đó": quét bù BIRTHDAY_CATCHUP_DAYS ngày không đọc lại người đã nhận.
      const dayMatch = Prisma.join(
        days.map(
          (d) => Prisma.sql`(EXTRACT(MONTH FROM u.dob) = ${d.dobMonth} AND EXTRACT(DAY FROM u.dob) = ${d.dobDay}
            AND NOT EXISTS (SELECT 1 FROM coupons c WHERE c.code = UPPER(${`BIRTHDAY-${d.year}-${d.month}-`} || u.id)))`,
        ),
        ' OR ',
      );
      // Keyset theo id: trước đây một lần `LIMIT 500` không ORDER BY — ngày có > 500 người cùng
      // sinh nhật thì phần dư không bao giờ được cấp (Postgres trả tập tuỳ ý, mỗi lần chạy như
      // nhau). Chạy lại/2 instance song song vẫn an toàn nhờ code coupon tất định trong grant().
      let cursor = '';
      for (;;) {
        // Lấy kèm tierId để cấp ĐÚNG mức hạng đã hứa (P0 A3-05 — xem prisma/seed.ts TIERS[].perks).
        const users = await this.prisma.$queryRaw<{ id: string; tierId: string | null; m?: number; d?: number }[]>`
          SELECT u.id, u."tierId", EXTRACT(MONTH FROM u.dob)::int AS m, EXTRACT(DAY FROM u.dob)::int AS d FROM users u
          WHERE u.dob IS NOT NULL
            AND (${dayMatch})
            AND u.role::text NOT IN ('STAFF', 'ADMIN')
            AND ${REAL_USER_SQL} AND ${ACTIVE_ACCOUNT_SQL}
            AND u.id > ${cursor}
          ORDER BY u.id
          LIMIT ${VouchersService.BATCH_PAGE}`;
        const withShip = await Promise.all(users.map(async (u) => ({ ...u, ship: await needsShip(u.tierId) })));
        granted += await this.grantInChunks('birthdayVouchers', withShip, (u) => {
          const day = dayByDob.get(`${u.m}/${u.d}`) ?? days[0]!;
          const value = (u.tierId ? amountByTier.get(u.tierId) : null) ?? defaultValue;
          const base = { userId: u.id, reason: `BIRTHDAY-${day.year}-${day.month}`, type: 'AMOUNT' as const, value, validDays: 30 };
          if (!u.ship) return { ...base, templateCode: 'BIRTHDAY_VOUCHER' };
          return {
            ...base,
            templateCode: BIRTHDAY_FREESHIP_TEMPLATE,
            companion: { reason: birthdayShipReason(day.year, day.month), type: 'FREESHIP', value: 0, validDays: 30 },
          };
        }, failures);
        if (users.length < VouchersService.BATCH_PAGE) break;
        cursor = users[users.length - 1]!.id;
      }
      if (granted) this.logger.log(`Birthday vouchers granted: ${granted}`);
    } catch (err) {
      this.logger.error(`birthdayVouchers lỗi: ${safeErrorText(err)}`);
    } finally {
      this.reportGrantFailures('birthdayVouchers', failures, granted);
    }
  }

  /**
   * Quà lên hạng (cờ `loyalty.vip_perks_enabled`): một mã theo `loyalty.tier_upgrade_gifts` cho hạng vừa lên, MỘT LẦN mỗi hạng trong đời tài
   * khoản (mã `TIERUP-<hạng>-<userId>` tất định), nên rớt hạng rồi lên lại hay trả hàng rồi mua lại không nhận thêm. Chỉ khách thật, chưa khoá,
   * chưa gộp, không phải nhân viên. true = vừa cấp và đã gửi tin (người gọi bỏ tin chúc mừng riêng để khách nhận một tin).
   */
  async grantTierUpgradeGift(userId: string, tier: { id: string; name: string }): Promise<boolean> {
    if ((await this.config.get<boolean>(VIP_PERKS_ENABLED_KEY, false)) !== true) return false;
    const gift = tierGiftOf(await this.config.get<unknown>(TIER_UPGRADE_GIFTS_KEY, TIER_UPGRADE_GIFTS_DEFAULT), tier.id);
    if (!gift) return false;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, isBlocked: true, mergedIntoId: true, phone: true, zaloId: true, phoneVerifiedAt: true },
    });
    if (!autoGiftEligible(user)) return false;
    const notifyResult = { sent: false };
    const granted = await this.grant({
      userId,
      reason: tierUpgradeReason(tier.id),
      type: gift.type,
      value: gift.value,
      ...(gift.minOrder ? { minOrder: gift.minOrder } : {}),
      validDays: gift.validDays,
      templateCode: TIER_UPGRADE_GIFT_TEMPLATE,
      vars: { tier: tier.name, gift: tierGiftPhrase(gift) },
      notifyResult,
    });
    // true chỉ khi tin quà gửi được: tin lỗi thì nơi gọi vẫn gửi tin chúc mừng, khách không lên hạng trong im lặng.
    // Đang tạm ngưng thì tin quà bị chặn ở NotificationsService: trả false để khách vẫn nhận tin lên hạng.
    return granted && notifyResult.sent && !(await orderingPaused(this.config));
  }

  /**
   * Trạng thái quà sinh nhật cho màn Điểm Xanh (cờ `loyalty.vip_perks_enabled`; tắt thì null):
   * - NEED_DOB: chưa có ngày sinh (đặt được một lần ở Hồ sơ).
   * - READY: đã có mã sinh nhật năm nay, còn hạn và chưa dùng (kèm mã freeship nếu có).
   * - UPCOMING: ngày nhận quà kế tiếp, kèm mức quà theo hạng hiện tại.
   * Đọc 1–2 dòng theo khoá chính (mã tất định), không quét bảng. Tài khoản lượt quét sinh nhật không cấp (cùng điều kiện REAL_USER_SQL +
   * ACTIVE_ACCOUNT_SQL + không nhân viên) thì null: không hứa quà sẽ không đến.
   */
  async birthdayGiftStatus(
    user: AutoGiftFacts & { id: string; dob: Date | null; tierId: string | null },
    birthdayAmount: number | null,
    now = new Date(),
  ): Promise<BirthdayGiftStatus | null> {
    if ((await this.config.get<boolean>(VIP_PERKS_ENABLED_KEY, false)) !== true) return null;
    if (!autoGiftEligible(user)) return null;
    if (!user.dob) return { status: 'NEED_DOB' };
    const dobMonth = user.dob.getUTCMonth() + 1;
    const dobDay = user.dob.getUTCDate();
    const today = vnDateParts(now);
    const amount = birthdayAmount ?? (await this.config.get<number>('voucher.birthday_amount', 50000));
    const freeship = (await freeShipThreshold(this.config, user.tierId)) > 0;
    // Mã của sinh nhật gần nhất đã qua (năm nay, hoặc năm trước khi sinh nhật cuối tháng 12 còn hạn sang tháng 1).
    let receivedThisYear = false;
    for (const year of [today.year, today.year - 1]) {
      const b = birthdayInYear(year, dobMonth, dobDay);
      const coupon = await this.prisma.coupon.findUnique({
        where: { code: voucherCode(`BIRTHDAY-${year}-${b.month}`, user.id) },
        select: { code: true, endAt: true, usedCount: true, isActive: true },
      });
      if (coupon && year === today.year) receivedThisYear = true;
      if (coupon && coupon.isActive && coupon.usedCount === 0 && coupon.endAt > now) {
        const ship = await this.prisma.coupon.findUnique({
          where: { code: voucherCode(birthdayShipReason(year, b.month), user.id) },
          select: { code: true, endAt: true, usedCount: true },
        });
        return {
          status: 'READY',
          code: coupon.code,
          expiresAt: coupon.endAt.toISOString(),
          shipCode: ship && ship.usedCount === 0 && ship.endAt > now ? ship.code : null,
        };
      }
    }
    // Ngày nhận kế tiếp: mã năm nay đã có (đã dùng hay hết hạn) thì sang năm sau; sinh nhật vừa qua trong cửa sổ quét bù mà chưa có mã
    // thì vẫn là quà năm nay (lượt 01:00 kế tiếp cấp), không nhảy sớm sang năm sau.
    const thisYear = birthdayInYear(today.year, dobMonth, dobDay);
    const daysSince = Math.round((Date.UTC(today.year, today.month - 1, today.day) - Date.UTC(today.year, thisYear.month - 1, thisYear.day)) / 86_400_000);
    const nextYear = receivedThisYear || daysSince > BIRTHDAY_CATCHUP_DAYS ? today.year + 1 : today.year;
    const next = birthdayInYear(nextYear, dobMonth, dobDay);
    return { status: 'UPCOMING', year: nextYear, month: next.month, day: next.day, amount, freeship };
  }

  /**
   * Win-back (cờ `vouchers.winback_enabled`, mặc định tắt): user từng mua nhưng >60 ngày không đặt đơn. Chạy 2 giờ sáng.
   *
   * Toàn thân bọc try/catch: @Cron không tự bắt lỗi — $queryRaw lỗi ném ra ngoài là
   * unhandledRejection, Node 20 mặc định crash cả process.
   */
  @Cron('0 2 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async winbackVouchers(): Promise<void> {
    const failures: GrantFailures = { count: 0 };
    let granted = 0;
    try {
      // Cờ mặc định TẮT (PO 12/12): chưa bật thì không cấp mã win-back 50k. Mã chào mừng và các mã khác không phụ thuộc cờ này.
      if ((await this.config.get<unknown>(WINBACK_ENABLED_KEY, false)) !== true) return;
      const days = await this.config.get<number>('voucher.winback_days', 60);
      const cutoff = new Date(Date.now() - days * 864e5);
      const value = await this.config.get<number>('voucher.winback_amount', 50000);
      const reason = `WINBACK-${vnMonthKey()}`;
      const cap = await this.winbackCap();
      if (cap !== null) {
        const eligible = await this.winbackPending(cutoff, reason);
        if (eligible > cap) {
          this.logger.warn(`Win-back không cấp lượt này: ${eligible} khách đủ điều kiện vượt trần ${cap} (${WINBACK_MAX_PER_RUN_KEY}).`);
          await this.notifyWinbackBlocked(eligible, cap);
          return;
        }
      }
      // Keyset theo userId, cùng lý do với birthdayVouchers (LIMIT 500 không ORDER BY bỏ sót).
      let cursor = '';
      for (;;) {
        const rows = await this.prisma.$queryRaw<{ userId: string }[]>`
          SELECT o."userId"
          FROM orders o
          JOIN users u ON u.id = o."userId"
          WHERE u.role::text NOT IN ('STAFF', 'ADMIN') AND ${REAL_USER_SQL} AND ${ACTIVE_ACCOUNT_SQL} AND o."userId" > ${cursor}
          GROUP BY o."userId"
          HAVING MAX(o."createdAt") < ${cutoff}
          ORDER BY o."userId"
          LIMIT ${VouchersService.BATCH_PAGE}`;
        granted += await this.grantInChunks('winbackVouchers', rows, (r) => ({
          userId: r.userId, reason, type: 'AMOUNT', value, validDays: 21, templateCode: 'WINBACK_VOUCHER',
        }), failures);
        if (rows.length < VouchersService.BATCH_PAGE) break;
        cursor = rows[rows.length - 1]!.userId;
      }
      if (granted) this.logger.log(`Win-back vouchers granted: ${granted}`);
    } catch (err) {
      this.logger.error(`winbackVouchers lỗi: ${safeErrorText(err)}`);
    } finally {
      this.reportGrantFailures('winbackVouchers', failures, granted);
    }
  }

  /** Trần mỗi lượt từ cấu hình: chỉ số nguyên dương mới là trần; thiếu hay sai kiểu = không trần (hành vi cũ). */
  private async winbackCap(): Promise<number | null> {
    const raw = await this.config.get<unknown>(WINBACK_MAX_PER_RUN_KEY, null);
    return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : null;
  }

  /** Đếm đúng tập mà cron sẽ xét (cùng điều kiện khách và mốc ngày), trừ người đã có mã `reason` (grant() bỏ qua họ). Không trả dữ liệu khách. */
  private async winbackPending(cutoff: Date, reason: string): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM (
        SELECT o."userId"
        FROM orders o
        JOIN users u ON u.id = o."userId"
        WHERE u.role::text NOT IN ('STAFF', 'ADMIN') AND ${REAL_USER_SQL} AND ${ACTIVE_ACCOUNT_SQL}
        GROUP BY o."userId"
        HAVING MAX(o."createdAt") < ${cutoff}
      ) e
      WHERE NOT EXISTS (SELECT 1 FROM coupons c WHERE c.code = UPPER(${reason}::text || '-' || e."userId"))`;
    return Number(rows[0]?.n ?? 0);
  }

  private async notifyWinbackBlocked(eligible: number, cap: number): Promise<void> {
    try {
      const title = 'Win-back 50k tạm dừng';
      const summary = opsAlertLine({
        name: title,
        detail: `${eligible} khách đủ điều kiện, vượt trần ${cap}; không cấp mã nào hôm nay`,
        where: 'Admin › Cấu hình › voucher.winback_max_per_run',
        max: OPS_NOTICE_MAX - title.length - 2,
      });
      await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        { template: 'OPS_HEALTH_ALERT', subject: 'win-back vượt trần', dedupeKey: `winback-cap:${vnDateKey()}`, data: () => ({ title, summary }) },
      );
    } catch (err) {
      this.logger.warn(`Không báo được admin về win-back vượt trần: ${safeErrorText(err)}`);
    }
  }

  /** Thẻ admin chỉ đọc: lượt 02:00 tới có cấp không và cho bao nhiêu khách. Chỉ đếm, không có dữ liệu khách. */
  async winbackPreview(): Promise<WinbackPreview> {
    const enabled = (await this.config.get<unknown>(WINBACK_ENABLED_KEY, false)) === true;
    const days = await this.config.get<number>('voucher.winback_days', 60);
    const amount = await this.config.get<number>('voucher.winback_amount', 50000);
    const cap = await this.winbackCap();
    const eligible = await this.winbackPending(new Date(Date.now() - days * 864e5), `WINBACK-${vnMonthKey()}`);
    return { enabled, cap, eligible, blockedByCap: enabled && cap !== null && eligible > cap, days, amount };
  }

  /**
   * Milestone (§6.6): chi tiêu đạt mốc trong tháng (đơn RETAIL khách tự đặt, đã hết hạn đổi/trả) → voucher tri ân. Chạy 5h sáng.
   * Mặc định 1tr→30k, 3tr→100k, 5tr→200k. Idempotent theo (mốc, tháng tạo đơn) qua grant. Đạt bậc cao hơn bậc đã nhận trong cùng
   * tháng thì cấp thêm phần chênh (1tr rồi 3tr: 30k + 70k), nên tổng nhận luôn bằng thưởng của bậc cao nhất.
   *
   * Toàn thân bọc try/catch: @Cron không tự bắt lỗi — $queryRaw lỗi ném ra ngoài là
   * unhandledRejection, Node 20 mặc định crash cả process.
   */
  @Cron('0 5 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async milestoneVouchers(): Promise<void> {
    const failures: GrantFailures = { count: 0 };
    let granted = 0;
    try {
      const milestones = await this.config.get<{ spend: number; reward: number }[]>('voucher.milestones', [
        { spend: 1_000_000, reward: 30_000 },
        { spend: 3_000_000, reward: 100_000 },
        { spend: 5_000_000, reward: 200_000 },
      ]);
      // Mỗi kỳ là một tháng dương lịch GIỜ VN theo THÁNG TẠO ĐƠN, khớp khoá idempotency `...-yyyy-mm` (container chạy UTC nên
      // không dùng getMonth() trần). Gom theo 30 ngày trượt mà khoá theo tháng từng cấp voucher lần 2 cho cùng một lần chi
      // tiêu (P2, docs/2026-09-08-review-progress.md). Đơn chỉ được tính sau khi giao + hết hạn đổi/trả và không còn yêu cầu
      // đổi/trả mở, nên đơn tạo 28/9 giao 28/10 chỉ đủ điều kiện từ 4/11: cron xét tháng hiện tại cùng MILESTONE_LOOKBACK_MONTHS
      // tháng trước để kỳ cũ vẫn thấy đơn đó; khoá chống trùng ngăn cấp hai lần.
      const now = Date.now();
      const currentStart = startOfVnMonth(new Date(now));
      const periods = [{ start: currentStart, end: startOfNextVnMonth(new Date(now)) }];
      for (let i = 0, end = currentStart; i < VouchersService.MILESTONE_LOOKBACK_MONTHS; i++) {
        const start = startOfVnMonth(new Date(end.getTime() - 1));
        periods.unshift({ start, end });
        end = start;
      }
      const windowDays = await this.returnWindowDays();
      const deliveredBefore = new Date(now - windowDays * 864e5);
      // Mốc CAO NHẤT đạt được; phần đã nhận ở các bậc thấp hơn trong cùng tháng được trừ ra khi cấp.
      const byDescSpend = [...milestones].sort((a, b) => b.spend - a.spend);
      const lowestSpend = byDescSpend[byDescSpend.length - 1]?.spend;
      if (lowestSpend === undefined) return;
      for (const { start, end } of periods) {
        const period = vnMonthKey(start);
        // Phân trang keyset theo userId: trước đây `GROUP BY ... LIMIT 1000` không ORDER BY nên khách ngoài 1000 dòng đầu
        // không bao giờ được xét, lượt nào cũng lấy lại đúng nhóm đó. HAVING loại người dưới mốc thấp nhất ngay trong SQL
        // để trang không bị chiếm bởi khách không đủ điều kiện; kết quả cấp không đổi vì hit chỉ có khi spent >= mốc thấp nhất.
        // Đã nhận trong kỳ đọc từ chính các coupon đã cấp (scopeMeta.reason), không dựng mã từ cấu hình bậc hiện tại: admin đổi bậc
        // giữa tháng thì mã theo bậc cũ vẫn tính. Một lần mỗi kỳ vì mỗi khách chỉ xuất hiện một lần trong kỳ.
        const received = await this.milestoneReceived(period);
        let cursor = '';
        for (;;) {
          // Chi tiêu RÒNG: trả MỘT PHẦN vẫn để đơn ở DELIVERED với nguyên `total`, nên trừ tiền hàng + ship đã hoàn của các
          // yêu cầu APPROVED (fullReturn=false, cùng định nghĩa LoyaltyService.partialReturnsByOrder), kẹp ở 0. Voucher mốc
          // đã cấp KHÔNG thu hồi: coupon đã phát cho khách, chỉ lượt cấp sau mới tính theo số ròng.
          // Chỉ đơn RETAIL khách tự đặt (đơn đại lý / CTV đặt hộ không phải chi tiêu của chính người đó, như đơn thứ 2),
          // đã giao quá hạn đổi/trả và không còn yêu cầu đổi/trả đang xử lý (chờ duyệt, hoặc đã duyệt mà hàng chưa về kho).
          const rows = await this.prisma.$queryRaw<{ userId: string; spent: bigint }[]>`
            SELECT o."userId", GREATEST(SUM(o."total") - COALESCE(SUM(rr."refunded"), 0), 0) AS spent
            FROM orders o
            LEFT JOIN (
              SELECT "orderId", SUM(COALESCE("refundAmount", 0) + "shippingRefund") AS refunded
              FROM return_requests
              WHERE status::text = 'APPROVED' AND "fullReturn" = false
              GROUP BY "orderId"
            ) rr ON rr."orderId" = o.id
            JOIN users u ON u.id = o."userId"
            WHERE o.status::text = 'DELIVERED'
              AND ${OWN_RETAIL_SPEND_SQL}
              AND o."createdAt" >= ${start} AND o."createdAt" < ${end}
              AND o."deliveredAt" IS NOT NULL AND o."deliveredAt" <= ${deliveredBefore}
              AND NOT EXISTS (
                SELECT 1 FROM return_requests open_rr
                WHERE open_rr."orderId" = o.id
                  AND (open_rr.status::text = 'REQUESTED'
                    OR (open_rr.status::text = 'APPROVED' AND open_rr."receivedAt" IS NULL)))
              AND o."userId" > ${cursor}
              AND u.role::text NOT IN ('STAFF', 'ADMIN')
              AND ${REAL_USER_SQL} AND ${ACTIVE_ACCOUNT_SQL}
            GROUP BY o."userId"
            HAVING GREATEST(SUM(o."total") - COALESCE(SUM(rr."refunded"), 0), 0) >= ${lowestSpend}
            ORDER BY o."userId"
            LIMIT ${VouchersService.MILESTONE_PAGE}`;
          const hits = rows.flatMap((r) => {
            const spent = Number(r.spent);
            const hit = byDescSpend.find((m) => spent >= m.spend);
            return hit ? [{ userId: r.userId, hit }] : [];
          });
          // Bù chênh lệch: tổng voucher mốc trong tháng bằng thưởng của bậc cao nhất đạt được, không cấp chồng cả hai bậc.
          // Voucher đã cấp tính theo giá trị lúc cấp, dù khách đã dùng hay chưa.
          const grants = hits.flatMap(({ userId, hit }) => {
            const prior = received.get(userId);
            if (prior?.codes.has(voucherCode(`MILESTONE${hit.spend}-${period}`, userId))) return [];
            const value = hit.reward - (prior?.sum ?? 0);
            return value > 0 ? [{ userId, hit, value }] : [];
          });
          granted += await this.grantInChunks('milestoneVouchers', grants, ({ userId, hit, value }) => ({
            userId, reason: `MILESTONE${hit.spend}-${period}`, type: 'AMOUNT', value, validDays: 30, templateCode: 'MILESTONE_VOUCHER',
          }), failures);
          if (rows.length < VouchersService.MILESTONE_PAGE) break;
          cursor = rows[rows.length - 1]!.userId;
        }
      }
      if (granted) this.logger.log(`Milestone vouchers granted: ${granted}`);
    } catch (err) {
      this.logger.error(`milestoneVouchers lỗi: ${safeErrorText(err)}`);
    } finally {
      this.reportGrantFailures('milestoneVouchers', failures, granted);
    }
  }

  /** Voucher mốc đã cấp trong kỳ cho mọi khách (mọi bậc, kể cả bậc đã bị xoá khỏi cấu hình), gom theo userId trong scopeMeta. */
  private async milestoneReceived(period: string): Promise<Map<string, { codes: Set<string>; sum: number }>> {
    const out = new Map<string, { codes: Set<string>; sum: number }>();
    // Hậu tố kỳ so bằng right(..., 8) và `code LIKE 'MILESTONE%'` viết literal để khớp đúng index coupons_milestone_period_idx
    // (partial + biểu thức). `LIKE '%-yyyy-mm'` không dùng được index nào, và tham số hoá `code LIKE $1` thì partial index không được chọn.
    const suffix = `-${period}`;
    let after = '';
    for (;;) {
      const page = await this.prisma.$queryRaw<{ id: string; code: string; value: number; scopeMeta: unknown }[]>`
        SELECT id, code, value, "scopeMeta" FROM coupons
        WHERE code LIKE 'MILESTONE%' AND right("scopeMeta" ->> 'reason', 8) = ${suffix} AND id > ${after}
        ORDER BY id
        LIMIT ${VouchersService.MILESTONE_RECEIVED_PAGE}`;
      for (const c of page) {
        const meta = c.scopeMeta as { userId?: unknown; reason?: unknown } | null;
        if (typeof meta?.userId !== 'string' || typeof meta.reason !== 'string' || !/^MILESTONE\d+-/.test(meta.reason)) continue;
        const cur = out.get(meta.userId) ?? { codes: new Set<string>(), sum: 0 };
        cur.codes.add(c.code);
        cur.sum += Number(c.value);
        out.set(meta.userId, cur);
      }
      if (page.length < VouchersService.MILESTONE_RECEIVED_PAGE) return out;
      after = page[page.length - 1]!.id;
    }
  }

  /**
   * Đơn thứ 2 (C-017, north-star NS-1 "đơn thứ 2 trong 30 ngày kể từ đơn đầu"): khách thật có đúng một đơn (không tính
   * đơn huỷ), đơn đó đã giao được `voucher.second_order_delay_days` ngày → mã giảm giá hạn tới hết cửa sổ 30 ngày.
   * Mỗi khách một mã cả đời (code tất định `SECOND-ORDER-<userId>`). Còn dưới `voucher.second_order_min_remaining_days`
   * ngày thì bỏ, vì mã sắp hết hạn chỉ làm phiền. Tin đi qua NotificationsService nên khách tắt "Khuyến mãi" không nhận
   * tin (SECOND_ORDER_VOUCHER là nhóm PROMO), mã vẫn nằm trong kho voucher.
   *
   * Không xét: đơn lên hộ (userId là CTV), đơn đại lý, đơn sinh từ gói định kỳ và khách còn gói định kỳ (đơn kế tiếp
   * đã tự có, giảm giá chỉ là chi phí).
   */
  @Cron('0 10 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async secondOrderVouchers(): Promise<CronBatchResult> {
    if (this.secondOrderRunning) { markCronSkipped('RUNNING'); return { skipped: 'RUNNING' }; }
    this.secondOrderRunning = true;
    try {
      // Khoá lượt chạy (cron_leases), không giữ kết nối DB: nhiều instance cùng lên lịch thì chỉ một chạy. Việc cấp chạy lô nào commit lô đó; code coupon @unique vẫn là chốt cuối.
      const run = await runExclusive(this.prisma, VouchersService.SECOND_ORDER_LOCK, () => this.grantSecondOrderBatches());
      if (!run.acquired) { markCronSkipped('LOCKED'); return { skipped: 'LOCKED' as const }; }
      return run.value;
    } catch (err) {
      this.logger.error(`secondOrderVouchers lỗi: ${safeErrorText(err)}`);
      return { skipped: 'ERROR' };
    } finally {
      this.secondOrderRunning = false;
    }
  }

  /** returns.window_days (cùng khoá/mặc định 7 với OrdersService.requestReturn); sai kiểu hoặc âm → 7. */
  private async returnWindowDays(): Promise<number> {
    const v = Number(await this.config.get<number>('returns.window_days', 7));
    return Number.isFinite(v) && v >= 0 ? v : 7;
  }

  private async grantSecondOrderBatches(): Promise<{ granted: number; scanned: number }> {
    const value = await this.config.get<number>('voucher.second_order_amount', 30000);
    const minOrder = await this.config.get<number>('voucher.second_order_min_order', 199000);
    const delayDays = await this.config.get<number>('voucher.second_order_delay_days', 3);
    const minRemainingDays = await this.config.get<number>('voucher.second_order_min_remaining_days', 3);
    const now = Date.now();
    const deliveredBefore = new Date(now - delayDays * 864e5);
    const createdAfter = new Date(now - (VouchersService.NS1_WINDOW_DAYS - minRemainingDays) * 864e5);

    const failures: GrantFailures = { count: 0 };
    let granted = 0;
    let scanned = 0;
    let cursor = '';
    try {
      for (let page = 0; page < VouchersService.SECOND_ORDER_MAX_PAGES; page++) {
        const rows = await this.prisma.$queryRaw<{ userId: string; firstAt: Date }[]>`
          SELECT o."userId", o."createdAt" AS "firstAt"
          FROM orders o
          JOIN users u ON u.id = o."userId"
          WHERE o.status::text = 'DELIVERED'
            AND ${OWN_RETAIL_SPEND_SQL}
            AND o."subscriptionId" IS NULL
            AND o."createdAt" >= ${createdAfter}
            AND o."deliveredAt" IS NOT NULL AND o."deliveredAt" <= ${deliveredBefore}
            AND u.role::text = 'CUSTOMER'
            AND ${REAL_USER_SQL} AND ${ACTIVE_ACCOUNT_SQL}
            AND o."userId" > ${cursor}
            AND NOT EXISTS (
              SELECT 1 FROM orders o2
              WHERE o2."userId" = o."userId" AND o2.id <> o.id AND o2.status::text <> 'CANCELLED')
            AND NOT EXISTS (
              SELECT 1 FROM subscriptions s
              WHERE s."userId" = o."userId" AND s.status IN ('ACTIVE', 'PAUSED'))
            AND NOT EXISTS (
              SELECT 1 FROM coupons c WHERE c.code = upper('SECOND-ORDER-' || o."userId"))
          ORDER BY o."userId"
          LIMIT ${VouchersService.SECOND_ORDER_PAGE}`;
        scanned += rows.length;
        granted += await this.grantInChunks('secondOrderVouchers', rows, (r) => ({
          userId: r.userId,
          reason: 'SECOND-ORDER',
          type: 'AMOUNT',
          value,
          minOrder,
          validDays: VouchersService.NS1_WINDOW_DAYS,
          endAt: new Date(new Date(r.firstAt).getTime() + VouchersService.NS1_WINDOW_DAYS * 864e5),
          templateCode: 'SECOND_ORDER_VOUCHER',
        }), failures);
        if (rows.length < VouchersService.SECOND_ORDER_PAGE) break;
        cursor = rows[rows.length - 1]!.userId;
      }
    } finally {
      this.reportGrantFailures('secondOrderVouchers', failures, granted);
    }
    if (granted) this.logger.log(`Second-order vouchers granted: ${granted}/${scanned}`);
    return { granted, scanned };
  }
}
