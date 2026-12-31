import { Injectable, Logger, Optional } from '@nestjs/common';
import { canonicalIds } from '../../common/merged-family';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CRON_TZ } from '../../common/cron-tz';
import { formatVnDate } from '../../common/vn-time';
import { SELLABLE_VARIATION_WHERE } from '../cart/sellable';
import { TrackCron } from '../../common/cron-run/track-cron';
import { SIGNED_IN_ACTIVE_USER_WHERE } from '../../common/real-user';
import { safeErrorText } from '../../common/prisma-log-safe';
import { MssCartEventRecorder } from '../integrations/mss/mss-cart-event.recorder';
import { CART_RECOVERY_SAFE_ENABLED_KEY } from './cart-recovery-window';

/** Khung giờ nhắc giỏ bỏ quên — admin-config-rules so chéo hai khoá này (và mặc định) lúc ghi. */
export const CART_ABANDON_MIN_HOURS_KEY = 'remarketing.cart_abandon_min_hours';
export const CART_ABANDON_MAX_HOURS_KEY = 'remarketing.cart_abandon_max_hours';
/** Công tắc tắt khẩn cấp cả cron nhắc giỏ bỏ dở (tin trong app, ZNS và sự kiện MSS). Mặc định bật: giữ hành vi từ trước khi có cờ. */
export const CART_ABANDON_ENABLED_KEY = 'remarketing.cart_abandon_enabled';
/** Cờ tắt mặc định: bật thì mỗi khách nhận tối đa một tin giỏ bỏ quên trong 24 giờ (giỏ chưa được nhắc vẫn nằm trong khung, lần sau nhắc). */
export const CART_ABANDON_DAILY_CAP_ENABLED_KEY = 'remarketing.cart_abandon_daily_cap_enabled';
/** Cờ tắt mặc định: bật thì câu "trước khi hết hàng" chỉ được nói khi có món trong giỏ tồn ≤ ngưỡng. */
export const CART_ABANDON_LOW_STOCK_WORDING_ENABLED_KEY = 'remarketing.cart_abandon_low_stock_wording_enabled';
export const CART_ABANDON_LOW_STOCK_THRESHOLD_KEY = 'remarketing.cart_abandon_low_stock_threshold';
export const CART_ABANDON_DEFAULT_LOW_STOCK_THRESHOLD = 10;
const CART_ABANDON_DAILY_CAP_MS = 24 * 3600e3;
/** Câu cuối của mẫu CART_ABANDONED qua biến `urgency` (mẫu mặc định trong seed KHÔNG có biến này: admin sửa mẫu, thay câu cố định bằng `{{urgency}}`): cờ tắt thì luôn là câu này, như trước. */
export const CART_ABANDON_URGENCY_TEXT = ' Hoàn tất đơn ngay trước khi hết hàng nhé.';
export const CART_ABANDON_DEFAULT_MIN_HOURS = 6;
export const CART_ABANDON_DEFAULT_MAX_HOURS = 72;
/** Bộ ghi sự kiện giỏ MSS treo (DB chậm, dò /health MSS) quá chừng này thì lô nhắc đi tiếp, không chờ. */
export const MSS_CART_RECORD_TIMEOUT_MS = 10_000;

/** Đọc hai khoá câu thúc giục một lần cho cả lô; trả hàm chọn biến `urgency` theo tồn các món trong giỏ. */
export async function loadCartAbandonUrgency(config: SystemConfigService): Promise<(stocks: number[]) => string> {
  const lowStockWording = (await config.get<unknown>(CART_ABANDON_LOW_STOCK_WORDING_ENABLED_KEY, false)) === true;
  if (!lowStockWording) return () => CART_ABANDON_URGENCY_TEXT;
  const raw = await config.get<unknown>(CART_ABANDON_LOW_STOCK_THRESHOLD_KEY, CART_ABANDON_DEFAULT_LOW_STOCK_THRESHOLD);
  const threshold = typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 ? raw : CART_ABANDON_DEFAULT_LOW_STOCK_THRESHOLD;
  return (stocks) => (stocks.some((s) => s <= threshold) ? CART_ABANDON_URGENCY_TEXT : '');
}

/**
 * Tin trong app đã đi: ghi thêm sự kiện để MSS nhắc qua Zalo (cờ mss.cart_abandoned_zalo_enabled). Bộ ghi không ném; try/catch và hạn
 * MSS_CART_RECORD_TIMEOUT_MS chỉ để chắc lô nhắc không dừng hay treo vì MSS.
 */
export async function recordCartAbandonToMss(
  mssCart: MssCartEventRecorder | undefined,
  logger: Logger,
  input: Parameters<MssCartEventRecorder['onCartAbandonReminded']>[0],
): Promise<void> {
  if (!mssCart) return;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      mssCart.onCartAbandonReminded(input),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, MSS_CART_RECORD_TIMEOUT_MS);
        timer.unref?.();
      }),
    ]);
  } catch (err) {
    logger.warn(`Ghi sự kiện giỏ MSS lỗi (cart=${input.cartId}): ${safeErrorText(err)}`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Remarketing reminders: nhắc user quay lại app.
 *  - Cart-abandonment: giỏ còn món nhưng chưa checkout, bỏ quên đủ lâu.
 *  - Voucher-expiry: voucher cá nhân (scope USER_GROUP) sắp hết hạn, chưa dùng.
 * Mirror LifecycleService: atomic dedup qua updateMany guard (chống double-send
 * khi 2 cron instance chạy chồng), notify() nuốt lỗi (không chặn cả lô).
 */
@Injectable()
export class RemarketingService {
  private readonly logger = new Logger(RemarketingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
    // Optional: không có (test, module không nạp MSS) thì chỉ có tin trong app như trước.
    @Optional() private readonly mssCart?: MssCartEventRecorder,
  ) {}

  private async recentCartAbandonUserIds(nowMs: number): Promise<string[]> {
    const rows = await this.prisma.notificationLog.findMany({
      where: { templateCode: 'CART_ABANDONED', channel: 'INAPP', sentAt: { gte: new Date(nowMs - CART_ABANDON_DAILY_CAP_MS) } },
      select: { userId: true },
      distinct: ['userId'],
    });
    // Log của tài khoản nguồn đã gộp: quy về đích, vì giỏ nằm ở đích; nếu không khách vừa nhận tin ở id nguồn vẫn bị nhắc lại trong ngày.
    const ids = rows.map((r) => r.userId);
    const canonical = await canonicalIds(this.prisma, ids);
    return [...new Set([...ids, ...canonical.values()])];
  }

  /**
   * Cron mỗi giờ: giỏ có món, "updatedAt" đã qua ít nhất min giờ nhưng chưa
   * quá max giờ (khỏi nhắc giỏ quá cũ coi như bỏ hẳn). Chỉ nhắc 1 lần cho mỗi
   * lần bỏ quên — nếu user cập nhật giỏ lại (updatedAt mới hơn lần nhắc trước)
   * thì coi là lần bỏ quên mới, được nhắc lại.
   *
   * Toàn thân bọc try/catch: @Cron không tự bắt lỗi — findMany/updateMany lỗi (DB blip...) ném ra
   * ngoài là unhandledRejection, Node 20 mặc định crash cả process. Lỗi notify từng giỏ đã được
   * cô lập ở try/catch trong vòng lặp bên dưới.
   */
  @Cron('0 * * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async sendCartAbandonReminders(): Promise<void> {
    try {
      // Chỉ boolean true mới chạy: chuỗi "false" (nhập tay) là truthy ở chỗ đọc lỏng nên không được coi là bật.
      if ((await this.config.get<unknown>(CART_ABANDON_ENABLED_KEY, true)) !== true) return;
      // Hàng đợi an toàn (CartRecoveryService) đang giữ việc nhắc giỏ: đường này dừng để khách không nhận hai tin.
      if ((await this.config.get<unknown>(CART_RECOVERY_SAFE_ENABLED_KEY, false)) === true) return;
      const minH = await this.config.get<number>(CART_ABANDON_MIN_HOURS_KEY, CART_ABANDON_DEFAULT_MIN_HOURS);
      const maxH = await this.config.get<number>(CART_ABANDON_MAX_HOURS_KEY, CART_ABANDON_DEFAULT_MAX_HOURS);
      if (!(maxH > minH)) {
        this.logger.warn(
          `Nhắc giỏ bỏ quên đang tắt: ${CART_ABANDON_MIN_HOURS_KEY}=${minH} không nhỏ hơn ${CART_ABANDON_MAX_HOURS_KEY}=${maxH} ` +
            '(khung giờ rỗng). Sửa một trong hai khoá ở trang Cấu hình.',
        );
        return;
      }
      const dailyCap = (await this.config.get<unknown>(CART_ABANDON_DAILY_CAP_ENABLED_KEY, false)) === true;
      const urgencyFor = await loadCartAbandonUrgency(this.config);
      const now = Date.now();
      // Trần 24 giờ lọc NGAY TRONG truy vấn giỏ (không claim, giỏ vẫn đủ điều kiện ở lượt sau khi tin trước quá 24 giờ): lọc sau `take` thì
      // 200 giỏ bị trần giữ lại chiếm hết lô và giỏ mới không bao giờ được nhắc.
      const capped = dailyCap ? await this.recentCartAbandonUserIds(now) : [];
      const carts = await this.prisma.cart.findMany({
        where: {
          ...(capped.length > 0 ? { userId: { notIn: capped } } : {}),
          updatedAt: { lte: new Date(now - minH * 3600e3), gte: new Date(now - maxH * 3600e3) },
          // Giỏ chỉ còn hàng ngừng bán: nhắc thì khách mở giỏ chỉ thấy "đã ngừng bán".
          items: { some: { variation: SELLABLE_VARIATION_WHERE } },
          // Chỉ nhắc tài khoản đã đăng nhập (cả tài khoản Email: có chuông trên web): giỏ của tài khoản guest_ (Mini chưa có SĐT, bản sao giỏ của đơn web không đăng nhập) không có kênh nhận tin.
          user: SIGNED_IN_ACTIVE_USER_WHERE,
          // Lọc giỏ đã nhắc ngay trong truy vấn: lọc sau `take` thì 200 giỏ đã nhắc (còn nằm trong cửa sổ ~66 giờ vì claim đặt updatedAt) chiếm hết lô.
          OR: [{ abandonRemindedAt: null }, { abandonRemindedAt: { lt: this.prisma.cart.fields.updatedAt } }],
        },
        orderBy: { updatedAt: 'asc' },
        include: { items: { where: { variation: SELLABLE_VARIATION_WHERE }, include: { variation: { include: { product: true } } } } },
        take: 200,
      });

      let sent = 0;
      for (const cart of carts) {
        if (!cart.items.length) continue;
        // Đã nhắc cho lần bỏ quên hiện tại (nhắc sau lần cập nhật giỏ cuối) → bỏ qua.
        if (cart.abandonRemindedAt && cart.abandonRemindedAt >= cart.updatedAt) continue;

        // Đã đặt đơn sau lần đổi giỏ cuối: món còn lại là phần khách chưa mua, không phải giỏ bỏ quên (dọn giỏ sau đơn mua một phần giữ nguyên giờ).
        const ordered = await this.prisma.order.findFirst({ where: { userId: cart.userId, createdAt: { gt: cart.updatedAt }, ...INCLUDE_DELETED }, select: { id: true } });
        if (ordered) continue;

        // Atomic guard chống double-send khi cron chạy chồng: chỉ set nếu vẫn
        // chưa nhắc cho updatedAt này (count 0 nghĩa là instance khác đã nhắc).
        // Set CẢ HAI field cùng 1 timestamp: Cart.updatedAt có @updatedAt nên Prisma
        // sẽ tự bump nó ở mọi write — nếu không set tường minh, nó lấy 1 mốc `now()`
        // khác (có thể trễ hơn) so với abandonRemindedAt, làm guard bên trên
        // (`abandonRemindedAt >= updatedAt`) sai lệch và gửi lặp mỗi giờ vô thời hạn.
        const claimedAt = new Date();
        const claimed = await this.prisma.cart.updateMany({
          where: {
            id: cart.id,
            // Khách đổi giỏ giữa lúc đọc và lúc nhận việc: không nhận, không đè giờ mới của giỏ.
            updatedAt: cart.updatedAt,
            OR: [{ abandonRemindedAt: null }, { abandonRemindedAt: { lt: cart.updatedAt } }],
          },
          data: { abandonRemindedAt: claimedAt, updatedAt: claimedAt },
        });
        if (claimed.count === 0) continue;

        const itemCount = cart.items.reduce((s, i) => s + i.quantity, 0);
        const product = cart.items[0]?.variation.product.name ?? '';
        try {
          await this.notifications.notify(cart.userId, 'CART_ABANDONED', {
            item_count: String(itemCount),
            product,
            urgency: urgencyFor(cart.items.map((i) => i.variation.stock)),
          });
          sent++;
        } catch (err) {
          // Đã CLAIM trước khi gửi, nên nuốt lỗi ở đây là mất hẳn lần nhắc đó: guard
          // `abandonRemindedAt >= updatedAt` chặn mọi lượt sau, và `.catch(() => undefined)` xoá
          // sạch dấu vết. Trả cờ về để lượt sau thử lại, và ghi log để lỗi gửi được phát hiện.
          this.logger.error(
            `Nhắc bỏ quên giỏ lỗi (cart=${cart.id}): ${safeErrorText(err)}`,
          );
          await this.prisma.cart
            .updateMany({
              where: { id: cart.id, abandonRemindedAt: claimedAt, updatedAt: claimedAt },
              data: { abandonRemindedAt: cart.abandonRemindedAt, updatedAt: cart.updatedAt },
            })
            .catch((revertErr: unknown) => {
              this.logger.error(`Không trả được cờ nhắc bỏ quên giỏ (cart=${cart.id}), lần nhắc này mất: ${safeErrorText(revertErr)}`);
            });
          continue;
        }
        // abandonedAt là updatedAt đọc trước lần nhận việc (nhận việc đã đặt updatedAt = claimedAt).
        await recordCartAbandonToMss(this.mssCart, this.logger, {
          userId: cart.userId,
          cartId: cart.id,
          abandonedAt: cart.updatedAt,
          remindedAt: claimedAt,
        });
      }
      if (sent) this.logger.log(`Cart abandon reminders sent: ${sent}`);
    } catch (err) {
      this.logger.error(`sendCartAbandonReminders lỗi: ${safeErrorText(err)}`);
    }
  }

  /**
   * Cron 5h sáng: voucher cá nhân (VouchersService cấp: scope USER_GROUP,
   * scopeMeta.userId, usageLimit 1) sắp hết hạn trong N ngày, chưa dùng
   * (usedCount 0), chưa nhắc (remindedAt null). PUBLIC/TIER không phải voucher
   * "của riêng" 1 user nên không nằm trong phạm vi nhắc này.
   *
   * Toàn thân bọc try/catch: @Cron không tự bắt lỗi — findMany/updateMany lỗi ném ra ngoài là
   * unhandledRejection, Node 20 mặc định crash cả process. Lỗi notify từng coupon đã được cô lập
   * ở try/catch trong vòng lặp bên dưới.
   */
  @Cron('0 5 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async sendVoucherExpiryReminders(): Promise<void> {
    try {
      const days = await this.config.get<number>('remarketing.voucher_expiry_days', 3);
      const now = new Date();
      const soon = new Date(now.getTime() + days * 864e5);
      const coupons = await this.prisma.coupon.findMany({
        where: {
          scope: 'USER_GROUP',
          // Mã admin đã tắt hoặc chưa tới ngày dùng thì checkout từ chối, nhắc "dùng ngay" sẽ sai.
          isActive: true,
          startAt: { lte: now },
          usedCount: 0,
          endAt: { gte: now, lte: soon },
          remindedAt: null,
          // Thiếu scopeMeta.userId thì vòng lặp bỏ qua nhưng vẫn chiếm chỗ trong lô 200.
          scopeMeta: { path: ['userId'], not: Prisma.AnyNull },
        },
        orderBy: { endAt: 'asc' },
        take: 200,
      });

      let sent = 0;
      for (const c of coupons) {
        const meta = (c.scopeMeta ?? {}) as { userId?: string };
        if (!meta.userId) continue;

        // Atomic guard tương tự cart-abandon: chỉ claim nếu chưa ai nhắc.
        const claimedAt = new Date();
        const claimed = await this.prisma.coupon.updateMany({
          where: { id: c.id, remindedAt: null },
          data: { remindedAt: claimedAt },
        });
        if (claimed.count === 0) continue;

        try {
          await this.notifications.notify(meta.userId, 'VOUCHER_EXPIRING', {
            code: c.code,
            expires: formatVnDate(c.endAt),
          });
          sent++;
        } catch (err) {
          // Đã CLAIM trước khi gửi (mirror sendCartAbandonReminders) — nuốt lỗi ở đây là mất hẳn
          // lần nhắc đó: query đầu hàm lọc `remindedAt: null` nên voucher này không bao giờ được
          // xét lại. Trả cờ về null để lượt sau thử lại, và log để lỗi gửi được phát hiện.
          this.logger.error(
            `Nhắc voucher sắp hết hạn lỗi (coupon=${c.id}): ${safeErrorText(err)}`,
          );
          await this.prisma.coupon
            .updateMany({ where: { id: c.id, remindedAt: claimedAt }, data: { remindedAt: null } })
            .catch((revertErr: unknown) => {
              this.logger.error(`Không trả được cờ nhắc voucher sắp hết hạn (coupon=${c.id}), lần nhắc này mất: ${safeErrorText(revertErr)}`);
            });
        }
      }
      if (sent) this.logger.log(`Voucher expiry reminders sent: ${sent}`);
    } catch (err) {
      this.logger.error(`sendVoucherExpiryReminders lỗi: ${safeErrorText(err)}`);
    }
  }
}
