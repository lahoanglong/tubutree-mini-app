import { safeErrorText } from '../../common/prisma-log-safe';
import { canonicalUserId } from '../external-points/external-claim-audit';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { znsTemplateData } from './notification-variables';
import { buildNotificationCard, CARD_TEMPLATE_CODES, loadCardsEnabled } from './notification-card';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { Prisma } from '@prisma/client';
import type { ReminderExcludeReason } from '@tubutree/shared-types';
import { resolveMergedUserId } from '../wallet/referral-reward';
import { PrismaService } from '../../prisma/prisma.service';
import { ZnsClient } from '../integrations/zns/zns.client';
import { znsFailureText, type ZnsSendResult } from '../integrations/zns/zns-result';
import { QUEUE_NOTIFICATIONS, QUEUE_NOTIFICATIONS_INAPP_RETRY } from '../../jobs/queues';
import { withQueueTimeout } from '../../jobs/queue-timeout';
import { AnalyticsEventsService } from '../analytics/analytics-events.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { maskFreeTextForCustomer } from './notification-free-text';
import { mergedFamilies } from '../../common/merged-family';
import { SIGNED_IN_ACTIVE_USER_WHERE } from '../../common/real-user';
import { startOfNextVnMonth, startOfVnMonth, VN_OFFSET_MS } from '../../common/vn-time';
import { getTemplateCached } from './notification-template-cache';
import { NOTIFICATION_DISMISSED } from './notification-feed.service';
import { isAllowedByPrefs, isSuppressedWhileDeletionPending, loadPromoRequireConfirmed, notificationCategory, promoAllowed, type NotificationPrefs } from './notification-categories';
import { hasPendingDeletionRequest } from './pending-deletion';
import { BUY_INVITE_CODES } from './buy-invite-codes';
import { PAUSED_BODIES } from './paused-bodies';
import { orderingPaused } from '../checkout/ordering-pause';
import { MARKETING_TEMPLATE_CODES } from './notification-templates-admin.service';
import { captureServerError } from '../../config/sentry';
import { ZNS_REVIEW_PREFIX } from './zns-review-prefix';
import { MSS_ZNS_HOLD, type MssZnsHoldPort } from '../integrations/mss/mss-order-event-types';
import { isMssPointsTemplate, MSS_POINTS_EVENT_BRIDGE, type MssPointsEventPort } from '../integrations/mss/mss-points-event-types';
import { notificationDelivery, type ProactiveGroup } from './notification-delivery';
import type { ReadDb, ReminderPick } from './reminder-sample';
import { silencesNotice } from '../orders/late-pancake-silence';
import {
  claimProactiveSlot,
  hasProactiveRoom,
  isPreemptedZnsLog,
  preemptableLogs,
  proactiveDayKey,
  proactiveMarkOf,
  proactiveUsageByUser,
  readProactiveCap,
  type ProactiveCapLimits,
  type ProactiveMark,
} from './notification-proactive-cap';

/**
 * Mẫu KHÔNG chịu trần ZNS khuyến mãi theo tháng dù nằm trong danh sách Marketing sửa được: tin kiểm duyệt bài viết của chính khách, khách phải được báo.
 * Khai tường minh, không suy từ NOTIFICATION_DELIVERY: MILESTONE_VOUCHER ("Tặng voucher tri ân", voucher mốc chi tiêu do cron cấp) là tin hậu mãi và
 * GIỮ trong trần 2 tin/khách/tháng theo luật chủ (docs/2026-10-18-launch-review/03-cau-hoi-sang.md:127).
 */
const PROMO_CAP_EXEMPT_CODES: ReadonlySet<string> = new Set(['COMMUNITY_POST_APPROVED', 'COMMUNITY_POST_REJECTED', 'COMMUNITY_POST_HIDDEN']);
/** Mẫu chịu trần ZNS khuyến mãi theo tháng (áp ở notify và đếm ở promoZnsCount): mẫu Marketing sửa được trừ PROMO_CAP_EXEMPT_CODES. */
const PROMO_CAPPED_CODES: ReadonlySet<string> = new Set([...MARKETING_TEMPLATE_CODES].filter((code) => !PROMO_CAP_EXEMPT_CODES.has(code)));

/** Nguồn của một lần khách đổi công tắc nhận tin (cột `notify*Source`). */
/** `footer_signup` / `post_order`: ô "Đăng ký nhận tin ưu đãi" ở chân trang web và sau đặt đơn (tubu-w142), khách bấm nút đăng ký có câu đồng ý rõ ràng. */
export const NOTIFY_CONSENT_SOURCES = ['settings', 'onboarding', 'unsubscribe_link', 'footer_signup', 'post_order'] as const;
export type NotifyConsentSource = (typeof NOTIFY_CONSENT_SOURCES)[number];

/** Kết quả của `notifyWithOutcome` (xem chú thích ở đó). */
export type NotifyOutcome = 'STORED' | 'ZNS_ONLY' | 'SKIPPED';

export interface NotifyOptions {
  dedupeKey?: string;
  dedupeWithinMs?: number;
  znsTemplateId?: string;
  retryZns?: boolean;
  inAppOnly?: boolean;
  card?: CardHints;
}
/** Câu chữ của client chưa gửi phiên bản: hai công tắc "Khuyến mãi & mã giảm giá" và "Nhắc nhở Vườn Xanh & tương tác bài viết". */
export const NOTIFY_PREFS_LEGACY_TEXT_VERSION = 'notify-prefs-v1';

export interface NotificationPrefsPatch extends Partial<NotificationPrefs> {
  source?: NotifyConsentSource;
  textVersion?: string;
}

/** Nội dung dùng khi template chưa được seed — tuyệt đối không in mã code ra cho khách. */
const MISSING_TEMPLATE_BODY = 'Tubu Tree có cập nhật mới cho bạn. Mở mục liên quan trong app để xem chi tiết nhé 🌿';

/** Job gửi ZNS qua BullMQ (xem notifications.processor.ts): lần gửi đầu và mọi lần thử lại. */
export interface ZnsSendJobData {
  notificationLogId: string;
  /**
   * CHỈ còn ở job xếp trước tubu-w402b (đang nằm trong hàng lúc deploy). Job mới KHÔNG mang số: Redis giữ job xong 1000 cái và job lỗi 30 ngày
   * (AOF bật), nên số thô ở đó là rò rỉ; worker nạp số từ tài khoản của log lúc gửi (`deliverZns`).
   */
  phone?: string;
  templateId: string;
  templateData: Record<string, string>;
}

/**
 * Lần gửi ZNS đầu tiên cũng đi qua queue để request đặt hàng/thanh toán không phải chờ Zalo (timeout 25s mỗi lần
 * gọi, xem ZNS_REQUEST_TIMEOUT_MS). Backoff dài hơn mặc định của queue (2s): ZNS lỗi tạm thời thường là Zalo gián đoạn hoặc access token chờ làm
 * mới nên thử lại sau vài chục giây là vô ích. 6 lần ≈ 15 phút.
 */
export const ZNS_SEND_JOB_OPTIONS = {
  attempts: 6,
  backoff: { type: 'exponential' as const, delay: 30_000 },
};

/** Job thử lại tin trong app (xem notifyWithRetry). */
export interface InAppRetryJobData {
  userId: string;
  templateCode: string;
  data: Record<string, string>;
  dedupeKey: string;
  context?: string;
  /** Lượt thử lại cũng không gửi ZNS (xem `inAppOnly` của notify). Job cũ xếp trước khi có trường này không mang nó. */
  inAppOnly?: boolean;
  /** Tin gắn với một đơn (vd "đã xác nhận"): lượt thử lại đọc lại trạng thái đơn và bỏ qua khi đơn đã huỷ/trả. Job cũ không mang trường này. */
  orderId?: string;
}

export const INAPP_RETRY_JOB = 'inapp-retry';
/** Tên job gửi ZNS trong QUEUE_NOTIFICATIONS (dispatchZns xếp, processor và sự kiện failed lọc theo tên này). */
export const ZNS_SEND_JOB = 'zns-send';

/** Câu lỗi thô (Prisma tiếng Anh nhiều dòng, có khi kèm câu truy vấn) thành một dòng ngắn để đặt sau câu tiếng Việt trong cột `error`, hiện ở trang admin. */
export function oneLineReason(raw: unknown, max = 160): string {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * Lỗi ghi tin trong app gần như luôn là DB hay kết nối chập chờn: 6 lần, 30 giây nhân đôi (≈ 15 phút) như ZNS. Không đặt jobId:
 * BullMQ giữ job xong/lỗi (removeOnComplete/removeOnFail) nên jobId cố định làm lần xếp sau thành no-op; chống trùng đã có dedupeKey.
 */
export const INAPP_RETRY_JOB_OPTIONS = {
  attempts: 6,
  backoff: { type: 'exponential' as const, delay: 30_000 },
};

const QUIET_START_KEY = 'notifications.zns_quiet_start_hour';
const QUIET_END_KEY = 'notifications.zns_quiet_end_hour';
const QUIET_START_MINUTE_KEY = 'notifications.zns_quiet_start_minute';
const QUIET_END_MINUTE_KEY = 'notifications.zns_quiet_end_minute';
const PROMO_CAP_KEY = 'notifications.zns_promo_monthly_cap';
/** Giờ nghỉ Zalo mặc định 21:30–07:30 giờ VN (chủ chốt 21/12): không tin Zalo nào tới khách trong khung này. */
const DEFAULT_QUIET_START_HOUR = 21;
const DEFAULT_QUIET_START_MINUTE = 30;
const DEFAULT_QUIET_END_HOUR = 7;
const DEFAULT_QUIET_END_MINUTE = 30;
const DEFAULT_PROMO_MONTHLY_CAP = 2;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export { ZNS_REVIEW_PREFIX };

/** Số khách mỗi lô của phần xem thử: dưới trần 32.767 tham số của một câu Postgres. */
const PREVIEW_CHUNK = 5_000;

/** Mã mẫu ZNS của lần gửi: mẫu kênh ZNS đã gắn mã, hoặc mã nơi gọi đưa; null là tin chỉ trong app. */
function znsTemplateIdOf(tpl: { channel: string; zaloTemplateId: string | null } | null, fromCaller?: string): string | null {
  return (tpl?.channel === 'ZNS' && tpl.zaloTemplateId) || fromCaller || null;
}

const releasedZnsDedupeKey = (dedupeKey: string, logId: string) => `${dedupeKey}:failed:${logId}`;

/**
 * Payload của log ZNS sắp đóng FAILED với khoá chống trùng đã nhả (`<khoá>:failed:<id>`, giữ nguyên `data` và `dedupeWithinMs`), hoặc undefined
 * nếu log không có khoá hay khoá đã nhả. Mọi chỗ đóng log ZNS mà log đó còn có thể được job chạy lại phải ghi kèm payload này: không thì job
 * sống lại (khôi phục Redis, retry tay) thấy FAILED chưa nhả khoá và gửi tiếp (isReleasedZnsLog), trong khi tin cùng sự kiện đã đi bằng log khác.
 */
function releasedPayload(payload: unknown, logId: string): Prisma.InputJsonObject | undefined {
  const p = payload as { dedupeKey?: unknown } | null;
  const key = p?.dedupeKey;
  if (typeof key !== 'string' || /:failed:[^:]+$/.test(key)) return undefined;
  return { ...p, dedupeKey: releasedZnsDedupeKey(key, logId) } as Prisma.InputJsonObject;
}

/**
 * Log ZNS đã đóng FAILED và đã nhả khoá chống trùng. Mọi đường nhả đều ghi `<khoá>:failed:<id>`: dispatchZns (không xếp được hàng đợi),
 * claimUnderDedupeLock (nhánh FAILED), closeStuckZnsLog (cron và sự kiện failed của processor) và deliverZns (FAILED cuối, writeFailure).
 */
function isReleasedZnsLog(payload: unknown, logId: string): boolean {
  const key = (payload as { dedupeKey?: unknown } | null)?.dedupeKey;
  return typeof key === 'string' && key.endsWith(`:failed:${logId}`);
}

/**
 * Số mili giây phải chờ để tin Zalo rời khỏi giờ nghỉ (giờ VN, từ `startHour:startMinute` tới trước `endHour:endMinute`, qua nửa đêm
 * được); 0 khi đang trong giờ gửi hoặc khi hai mốc bằng nhau (tắt giờ nghỉ). Không truyền phút thì tính theo giờ chẵn.
 */
export function znsQuietDelayMs(now: Date, startHour: number, endHour: number, startMinute = 0, endMinute = 0): number {
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  if (start === end) return 0;
  const vnNow = now.getTime() + VN_OFFSET_MS;
  const day = new Date(vnNow);
  const minuteOfDay = day.getUTCHours() * 60 + day.getUTCMinutes();
  const quiet = start < end ? minuteOfDay >= start && minuteOfDay < end : minuteOfDay >= start || minuteOfDay < end;
  if (!quiet) return 0;
  const endToday = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) + end * MINUTE_MS;
  return (endToday > vnNow ? endToday : endToday + DAY_MS) - vnNow;
}

interface PromoCap {
  userId: string;
  /** Tài khoản đích + mọi tài khoản đã gộp vào nó (log ZNS cũ nằm lại ở nguồn khi gộp). */
  userIds?: string[];
  limit: number;
  from: Date;
  to: Date;
}

/** Tin chủ động khi trần tin chủ động bật (notify.proactive_cap_enabled): ngày tính trần, nhóm ưu tiên và trần đang áp. */
interface ProactiveCtx {
  limits: ProactiveCapLimits;
  mark: ProactiveMark;
  /** Tài khoản đích + mọi tài khoản đã gộp vào nó: bộ đếm tin chủ động của các id nguồn vẫn tính. */
  userIds: string[];
}

/** Lý do bản ZNS bị bỏ: ba lý do của trần tin chủ động, và `promo_monthly` của trần tin khuyến mãi ZNS theo tháng. */
type SuppressReason = 'day_cap' | 'week_cap' | 'preempted' | 'promo_monthly' | 'prefs_at_send';

/** Kết quả ghi log ZNS dưới khoá trần: log mới, hoặc lý do không ghi; kèm log tin kém ưu tiên vừa nhường lượt (nếu có). */
type GuardedZnsLog =
  | { log: { id: string }; preempted: { id: string; templateCode: string } | null }
  | { log: null; reason: 'promo_monthly' | 'day_cap' | 'week_cap' };

/**
 * Kết cục một lần xử lý job ZNS: RETRY = lỗi tạm thời còn lượt thử lại, processor phải ném lỗi để BullMQ xếp lịch;
 * SKIPPED = job đến muộn sau khi log đã bị đóng và khoá chống trùng đã nhả, không gọi Zalo.
 */
export type ZnsDeliveryOutcome = 'SENT' | 'RETRY' | 'FAILED' | 'SKIPPED';

/** Kết quả gửi ZNS đã hoãn: NO_PHONE / PREFS = không có ZNS nào đi, đường lui chuyển sang email xác nhận đơn. */
export type HeldZnsOutcome = 'DISPATCHED' | 'DUPLICATE' | 'NO_PHONE' | 'PREFS';

/** Gợi ý dựng thẻ ngoài `data` (không đi vào thân tin hay payload.data): ngày dự kiến cộng điểm của tin điểm đang chờ. */
export type CardHints = { expectedDate?: Date | string | null };

/**
 * Gửi thông báo theo template code (Build Spec §4.10, §11).
 * Tra NotificationTemplate → gửi qua kênh tương ứng (ZNS/INAPP) → ghi NotificationLog.
 * Luôn ghi INAPP để user xem trong app dù ZNS chưa cấu hình.
 */
@Injectable()
export class NotificationsService {
  /** Khoảng nghỉ giữa các lần ghi lại SENT: 3 lần thử tổng cộng. */
  private static readonly SENT_WRITE_RETRY_DELAYS_MS = [100, 300];

  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly zns: ZnsClient,
    private readonly analytics: AnalyticsEventsService,
    // Optional: giữ tương thích test/call site cũ khởi tạo trực tiếp `new NotificationsService(prisma, zns, analytics)`
    // (không qua DI, không truyền queue) — notify() vẫn chạy đúng, chỉ bỏ qua bước enqueue retry.
    @InjectQueue(QUEUE_NOTIFICATIONS) private readonly notificationsQueue?: Queue,
    // Optional như queue: khởi tạo trực tiếp không có cấu hình thì dùng mặc định trong mã.
    @Optional() private readonly config?: SystemConfigService,
    // Hàng riêng cho job thử lại tin trong app; không có (khởi tạo trực tiếp) thì notifyWithRetry trả LOST khi lỗi như khi không có hàng.
    @Optional() @InjectQueue(QUEUE_NOTIFICATIONS_INAPP_RETRY) private readonly inAppRetryQueue?: Queue,
    // Luật "một kênh ngoài app" khi MSS gửi tin đơn qua Zalo (wave tubu-mss-order-events); không có thì ZNS đi đường cũ.
    @Optional() @Inject(MSS_ZNS_HOLD) private readonly mssZnsHold?: MssZnsHoldPort,
    // Tin tích điểm đơn sàn sang MSS (Zalo), sau cờ mss.external_points_zalo_enabled; không có thì chỉ tin trong app như cũ.
    @Optional() @Inject(MSS_POINTS_EVENT_BRIDGE) private readonly mssPoints?: MssPointsEventPort,
  ) {}

  /**
   * `dedupeKey`: tin gắn với một sự kiện chỉ xảy ra một lần (vd một dòng sổ điểm) — gọi lại với cùng khoá cho cùng khách thì
   * không ghi/gửi lần hai. Khoá nằm trong payload, kiểm và ghi dưới khoá advisory theo (khách, khoá) nên hai lần gọi song song
   * cũng chỉ một lần thắng. `dedupeWithinMs`: khoá chỉ chặn khi tin trước còn trong chừng này mili giây (gộp tin lặp theo
   * thời gian, vd "bài của bạn có người thích" tối đa một tin mỗi giờ). Chỉ số dương mới là cửa sổ hợp lệ; bỏ trống, 0, âm
   * hay NaN đều chặn vĩnh viễn như trước (không bao giờ hiểu nhầm thành "không chặn").
   * `retryZns` (cần `dedupeKey`): khoá được tính riêng cho kênh ZNS. Tin trong app đã lưu mà bước ZNS lỗi thì lần gọi lại chỉ
   * gửi nốt ZNS (không lưu thêm tin trong app); log ZNS mang cùng khoá nên đã gửi thì không gửi lại. Chỉ dành cho nơi gọi
   * đã tự tuần tự hoá các lượt (vd cron có bước nhận phần việc), vì lượt song song đều thấy "chưa có log ZNS".
   * `inAppOnly`: chỉ lưu tin trong app, không gửi ZNS kể cả khi mẫu đã gắn mã ZNS (nơi gọi giữ cờ riêng cho kênh ngoài app).
   */
  async notify(toUserId: string, templateCode: string, data: Record<string, string>, opts: NotifyOptions = {}): Promise<void> {
    await this.notifyWithOutcome(toUserId, templateCode, data, opts);
  }

  /**
   * Như `notify`, kèm kết quả: STORED khi lần này lưu tin trong app; ZNS_ONLY khi chỉ thử nốt ZNS (`retryZns`); SKIPPED khi không lưu
   * gì (đã gửi, khách tắt nhóm tin, chờ xoá tài khoản). Nơi gửi thêm kênh ngoài app tự quản (vd tin Refill qua MSS) chỉ gửi khi STORED.
   */
  async notifyWithOutcome(toUserId: string, templateCode: string, data: Record<string, string>, opts: NotifyOptions = {}): Promise<NotifyOutcome> {
    // Chữ tự do do người vận hành gõ (reason, note, detail, message) không mang số điện thoại tới khách (in-app, ZNS và nhật ký tin).
    data = maskFreeTextForCustomer(templateCode, data);
    // Tài khoản đã gộp không còn ai đăng nhập: tin (in-app, ZNS, dedupe) đi theo tài khoản đích, tối đa 8 bước mergedIntoId.
    const userId = await canonicalUserId(this.prisma, toUserId);
    if (silencesNotice([toUserId, userId], templateCode)) {
      this.logger.log(`Bỏ qua ${templateCode} cho ${userId}: trạng thái Pancake tới muộn của đơn cũ.`);
      return 'SKIPPED';
    }
    if (BUY_INVITE_CODES.has(templateCode) && (await orderingPaused(this.config))) {
      this.logger.debug(`Bỏ qua ${templateCode} cho ${userId}: đang tạm ngưng đặt hàng.`);
      return 'SKIPPED';
    }
    const dedupeKey = opts.dedupeKey;
    // Cả tập tài khoản đã gộp về đích (log cũ nằm lại ở nguồn): nơi gọi truyền id đích hay id nguồn đều thấy log cũ. Chỉ tìm khi có dedupeKey.
    const dedupeIds = dedupeKey ? await this.dedupeUserIds(userId, toUserId) : userId;
    const withinMs = opts.dedupeWithinMs != null && opts.dedupeWithinMs > 0 ? opts.dedupeWithinMs : null;
    // Đọc nhanh ngoài transaction: bài viral có hàng trăm lượt tương tác/phút mà chỉ một tin được ghi, nên các lượt còn lại
    // phải rời đi sau đúng một truy vấn thay vì mỗi lượt giữ một kết nối chờ khoá advisory. Kiểm lại trong transaction bên
    // dưới vẫn là cổng quyết định khi hai lượt cùng thấy "chưa có tin".
    let znsOnly = false;
    if (dedupeKey && (await this.prisma.notificationLog.findFirst({ where: this.dedupeWhere(dedupeIds, dedupeKey, withinMs), select: { id: true } }))) {
      if (!opts.retryZns || (await this.prisma.notificationLog.findFirst({ where: this.dedupeWhere(dedupeIds, dedupeKey, withinMs, 'ZNS'), select: { id: true } }))) {
        this.logger.debug(`Bỏ qua ${templateCode} cho ${userId}: đã gửi tin cho sự kiện này.`);
        return 'SKIPPED';
      }
      znsOnly = true;
    }
    const tpl = await getTemplateCached(this.prisma, templateCode);
    // Chỉ các cột dưới đây được dùng: số điện thoại cho ZNS (mốc xác minh cho tin MSS) và các cờ nhóm tin của isAllowedByPrefs.
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true, phoneVerifiedAt: true, isBlocked: true, notifyPromo: true, notifyPromoAt: true, notifyGarden: true, notifySocial: true } });
    if (!isAllowedByPrefs(templateCode, user)) {
      this.logger.debug(`Bỏ qua ${templateCode} cho ${userId}: khách đã tắt nhóm tin này.`);
      return 'SKIPPED';
    }
    if (await this.suppressedByPendingDeletion(userId, templateCode)) {
      this.logger.debug(`Bỏ qua ${templateCode} cho ${userId}: khách có yêu cầu xoá tài khoản đang chờ.`);
      return 'SKIPPED';
    }

    // In-app luôn lưu để hiển thị danh sách thông báo.
    // Thiếu template KHÔNG được in mã code ra cho khách (họ nhận thông báo nội dung là
    // "SUBSCRIPTION_ORDER_FAILED"). Hiện câu trung tính, còn mã vẫn nằm ở cột templateCode để
    // dò, kèm log warn để template thiếu được phát hiện thay vì âm thầm.
    if (!tpl) {
      this.logger.warn(`Thiếu NotificationTemplate "${templateCode}" — đã gửi nội dung mặc định.`);
    }
    const body = (await this.pausedBody(templateCode, data)) ?? this.bodyOf(tpl, data);
    // TB-53: cờ notify.cards_enabled (mặc định tắt). Tắt: payload y hệt cũ (không có khoá `card`). Bật: thẻ dữ liệu của tin điểm/tin đơn
    // dựng từ chính các chuỗi đã dùng cho thân tin; mẫu không có thẻ hay giá trị lạ thì không thêm gì.
    const card = znsOnly || !CARD_TEMPLATE_CODES.includes(templateCode) || !(await loadCardsEnabled(this.config)) ? null : buildNotificationCard(templateCode, data, opts.card);
    const cardPart = card ? { card } : {};
    const inAppLog = znsOnly
      ? null
      : dedupeKey
      ? await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`notify:${userId}:${dedupeKey}`}))`;
          const seen = await tx.notificationLog.findFirst({ where: this.dedupeWhere(dedupeIds, dedupeKey, withinMs), select: { id: true } });
          if (seen) return null;
          return tx.notificationLog.create({
            data: { userId, templateCode, channel: 'INAPP', payload: { body, data, dedupeKey, ...cardPart }, status: 'SENT' },
          });
        })
      : await this.prisma.notificationLog.create({
          data: { userId, templateCode, channel: 'INAPP', payload: { body, data, ...cardPart }, status: 'SENT' },
        });
    if (!inAppLog && !znsOnly) {
      this.logger.debug(`Bỏ qua ${templateCode} cho ${userId}: đã gửi tin cho sự kiện này.`);
      return 'SKIPPED';
    }
    const outcome: NotifyOutcome = inAppLog ? 'STORED' : 'ZNS_ONLY';
    if (inAppLog && this.mssPoints && !opts.inAppOnly && isMssPointsTemplate(templateCode)) {
      // Không chờ: MSS chậm hay hỏng không được kéo dài lượt cộng điểm. forward() tự nuốt lỗi; catch chỉ là lưới cuối.
      const bridge = this.mssPoints;
      void (async () => {
        // Giờ yên tĩnh của ZNS cũng áp cho tin Zalo qua MSS (cron cộng điểm chạy cả đêm).
        const quiet = (await this.quietDelayMs()) > 0;
        await bridge.forward({
          userId,
          phone: user?.phone,
          phoneVerified: !!user?.phoneVerifiedAt,
          templateCode,
          data,
          dedupeKey: dedupeKey ?? `inapp:${inAppLog.id}`,
          expectedDate: opts.card?.expectedDate,
          quiet,
        });
      })().catch((err: unknown) => this.logger.warn(`Chuyển ${templateCode} sang MSS lỗi: ${safeErrorText(err)}`));
    }
    if (inAppLog) {
      await this.analytics.recordBestEffort({
        eventName: 'notification_sent',
        userId,
        platform: 'system',
        notificationId: inAppLog.id,
        props: { templateCode, channel: 'INAPP' },
      });
    }

    // ZNS nếu template là kênh ZNS + user có phone. `opts.znsTemplateId` (mã mẫu ZNS lấy từ cấu hình của nơi gọi) chỉ dùng khi
    // mẫu chưa gắn mã ZNS riêng.
    const znsTemplateId = znsTemplateIdOf(tpl, opts.znsTemplateId);
    if (user?.phone && znsTemplateId && !opts.inAppOnly) {
      // Cổng đồng ý (TB-07, cờ notify.promo_require_confirmed_enabled, mặc định tắt): tin tiếp thị ngoài app chỉ đi khi khách có mốc đồng ý. Tin trong app đã lưu ở trên.
      if (notificationCategory(templateCode) === 'PROMO' && !promoAllowed(user, await this.promoRequireConfirmed())) {
        this.promoZnsBlocked++;
        this.logger.log(`Chặn ZNS ${templateCode}: khách chưa có mốc đồng ý nhận tin khuyến mãi (đã chặn ${this.promoZnsBlocked} tin từ lúc khởi động).`);
        return outcome;
      }
      // MSS đang giữ hoặc đã gửi tin Zalo của sự kiện đơn này: ZNS hoãn, đường lui của MSS gửi nếu MSS không gửi được.
      const znsData = znsTemplateData(data, tpl?.bodyTemplate);
      if (this.mssZnsHold && (await this.mssZnsHold.holdZns(userId, templateCode, znsData, znsTemplateId))) return outcome;
      await this.dispatchZns(userId, templateCode, user.phone, znsTemplateId, znsData, opts.retryZns ? dedupeKey : undefined, withinMs);
    }
    return outcome;
  }

  /**
   * Đường lui của luật hoãn ZNS (MSS không gửi được tin đơn): gửi nốt kênh ZNS của tin đã hoãn. Tin trong app đã lưu lúc hoãn nên ở
   * đây chỉ có ZNS; `dedupeKey` riêng của sự kiện MSS chặn gửi lần hai. Lỗi xếp hàng ZNS thì ném cho nơi gọi ghi log.
   * Trả NO_PHONE (khách không có SĐT) hay PREFS (khách tắt nhóm tin) khi không có ZNS nào đi, để đường lui gửi email thay.
   */
  async sendHeldZns(toUserId: string, templateCode: string, data: Record<string, string>, znsTemplateId: string, dedupeKey: string): Promise<HeldZnsOutcome> {
    // Như notify(): tin đã hoãn từ trước lúc gộp vẫn đi theo tài khoản đích; log ZNS cũ ở id nguồn vẫn chặn gửi lần hai.
    const userId = await canonicalUserId(this.prisma, toUserId);
    if (await this.prisma.notificationLog.findFirst({ where: this.dedupeWhere(await this.dedupeUserIds(userId, toUserId), dedupeKey, null, 'ZNS'), select: { id: true } })) return 'DUPLICATE';
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true, isBlocked: true, notifyPromo: true, notifyGarden: true, notifySocial: true } });
    if (!user?.phone) return 'NO_PHONE';
    if (!isAllowedByPrefs(templateCode, user)) return 'PREFS';
    if (await this.suppressedByPendingDeletion(userId, templateCode)) return 'PREFS';
    await this.dispatchZns(userId, templateCode, user.phone, znsTemplateId, data, dedupeKey, null);
    return 'DISPATCHED';
  }

  /** Chỉ tin tiếp thị mới tốn thêm một truy vấn; tin giao dịch đi thẳng. Yêu cầu xoá nằm bảng riêng (không có quan hệ với users) nên không gộp vào select hồ sơ. */
  private async suppressedByPendingDeletion(userId: string, templateCode: string): Promise<boolean> {
    if (!isSuppressedWhileDeletionPending(templateCode)) return false;
    return hasPendingDeletionRequest(this.prisma, userId);
  }

  /** Đơn đã huỷ hoặc trả: tin "đã xác nhận" xếp thử lại không còn đúng. Đọc lỗi thì ném, job thử lại theo lượt của hàng (không gửi mù). */
  async isOrderClosedForRetry(orderId: string): Promise<boolean> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { status: true } });
    return order?.status === 'CANCELLED' || order?.status === 'RETURNED';
  }

  /**
   * Như notifySafe nhưng tin không được mất (vd "đã xuất hoá đơn": nút admin không bấm lại được sau ISSUED): lỗi thì xếp
   * job thử lại vào QUEUE_NOTIFICATIONS_INAPP_RETRY cùng `dedupeKey`, nên lượt thử lại và mọi nơi khác gọi cùng khoá chỉ ghi một tin. Không ném.
   * Trả SENT (đã gửi, đã có tin cho khoá này, hoặc khách tắt nhóm tin), QUEUED (đã xếp hàng thử lại) hay LOST (không có hàng đợi hoặc
   * xếp hàng lỗi: ghi log error và báo Sentry để không mất im lặng). `context` là nhãn ngắn kiểu `order=<mã>`.
   * Chỉ bảo đảm tin trong app: mẫu kênh ZNS mà bước ZNS lỗi sau khi tin trong app đã lưu thì lượt thử lại thấy khoá và dừng, ZNS không
   * gửi nốt (`retryZns` chỉ dành cho nơi gọi tự tuần tự hoá các lượt, ở đây nút admin và webhook chạy song song).
   * `inAppOnly`: như ở notify, đi theo cả job thử lại.
   */
  async notifyWithRetry(
    userId: string,
    templateCode: string,
    data: Record<string, string>,
    opts: { dedupeKey: string; inAppOnly?: boolean; orderId?: string },
    context?: string,
  ): Promise<'SENT' | 'QUEUED' | 'LOST'> {
    const inAppOnly = opts.inAppOnly === true;
    try {
      await this.notify(userId, templateCode, data, { dedupeKey: opts.dedupeKey, ...(inAppOnly ? { inAppOnly } : {}) });
      return 'SENT';
    } catch (err) {
      const what = `${templateCode} cho ${userId}${context ? ` (${context})` : ''}`;
      const reason = safeErrorText(err);
      const queue = this.inAppRetryQueue;
      if (queue) {
        const job: InAppRetryJobData = {
          userId,
          templateCode,
          // Che chữ tự do TRƯỚC khi vào hàng đợi: job nằm trong Redis (và log BullMQ) tới khi chạy, không để SĐT thô ở đó. Chạy lại qua notify() che thêm lần nữa (idempotent).
          data: maskFreeTextForCustomer(templateCode, data),
          dedupeKey: opts.dedupeKey,
          ...(context ? { context } : {}),
          ...(inAppOnly ? { inAppOnly } : {}),
          ...(opts.orderId ? { orderId: opts.orderId } : {}),
        };
        try {
          await withQueueTimeout(queue.add(INAPP_RETRY_JOB, job, INAPP_RETRY_JOB_OPTIONS), `${QUEUE_NOTIFICATIONS_INAPP_RETRY} ${INAPP_RETRY_JOB}`);
          this.logger.warn(`Gửi tin ${what} lỗi (${reason}), đã xếp hàng thử lại.`);
          return 'QUEUED';
        } catch (queueErr) {
          this.logger.error(
            `Gửi tin ${what} lỗi: ${reason}; xếp hàng thử lại cũng lỗi: ${safeErrorText(queueErr)}`,
          );
          captureServerError(err);
          return 'LOST';
        }
      }
      this.logger.error(`Gửi tin ${what} lỗi: ${reason}; không có hàng đợi để thử lại.`);
      captureServerError(err);
      return 'LOST';
    }
  }

  /**
   * Dùng ở nơi tin là việc phụ của một thao tác đã xong (đơn đã xác nhận, đã hoàn tiền...): lỗi gửi không được làm hỏng thao tác
   * đó, nhưng cũng không được mất dấu — ghi log error (mã tin, khách, ngữ cảnh) và báo Sentry. Trả false khi lỗi để nơi gọi
   * biết mà nhả phần việc đã nhận (nếu có). `context` là nhãn ngắn kiểu `order=<mã>`, không đưa dữ liệu cá nhân vào.
   */
  async notifySafe(
    userId: string,
    templateCode: string,
    data: Record<string, string>,
    opts?: { dedupeKey?: string; dedupeWithinMs?: number; znsTemplateId?: string; retryZns?: boolean; card?: CardHints },
    context?: string,
  ): Promise<boolean> {
    try {
      await this.notify(userId, templateCode, data, opts);
      return true;
    } catch (err) {
      this.logger.error(
        `Gửi tin ${templateCode} cho ${userId}${context ? ` (${context})` : ''} lỗi: ${safeErrorText(err)}`,
      );
      captureServerError(err);
      return false;
    }
  }

  /**
   * Đích + mọi tài khoản có chuỗi mergedIntoId về đích (tối đa 8 bước, duyệt từng tầng: một truy vấn khi không ai gộp vào, như WITH RECURSIVE nhưng
   * không cần SQL thô). Trả đúng `canonical` (chuỗi) khi không có ai, để truy vấn dedupe giữ nguyên dạng cũ.
   */
  private async mergedFamily(canonical: string): Promise<string[]> {
    const seen = new Set<string>([canonical]);
    let frontier = [canonical];
    for (let depth = 0; depth < 8 && frontier.length > 0; depth++) {
      const rows = await this.prisma.user.findMany({ where: { mergedIntoId: { in: frontier } }, select: { id: true } });
      frontier = rows.map((r) => r.id).filter((id) => !seen.has(id));
      frontier.forEach((id) => seen.add(id));
    }
    return [...seen];
  }

  private async dedupeUserIds(canonical: string, called: string): Promise<string | string[]> {
    const ids = new Set(await this.mergedFamily(canonical));
    ids.add(called);
    return ids.size === 1 ? canonical : [canonical, ...[...ids].filter((id) => id !== canonical)];
  }

  /** `userIds`: id đích đứng đầu, kèm id nguồn khi tài khoản đã gộp (notification_logs nằm lại ở nguồn: dedupe phải thấy cả hai). */
  private dedupeWhere(userIds: string | readonly string[], dedupeKey: string, withinMs: number | null, channel: 'INAPP' | 'ZNS' = 'INAPP') {
    const ids = typeof userIds === 'string' ? [userIds] : [...new Set(userIds)];
    return {
      userId: ids.length === 1 ? ids[0]! : { in: ids },
      channel,
      payload: { path: ['dedupeKey'], equals: dedupeKey },
      // Log ZNS FAILED không chặn lượt gửi lại: chỉ log đang chờ, đang thử lại hay đã gửi mới tính là "đã gửi ZNS cho sự kiện này".
      // Lưu ý: hàm này chỉ cho phép gửi lại khi nơi gọi gọi lại notify(). Cron báo hạ hạng chỉ gọi lại khi lần trước ném lỗi
      // (xếp hàng hỏng); Zalo từ chối hết lượt ở worker thì log FAILED bất đồng bộ và cron không gửi lại trong cùng kỳ giữ hạng.
      ...(channel === 'ZNS' ? { status: { in: ['PENDING', 'RETRYING', 'SENT'] } } : {}),
      ...(withinMs != null ? { sentAt: { gte: new Date(Date.now() - withinMs) } } : {}),
    };
  }

  /**
   * Có queue: ghi log PENDING rồi xếp job — người gọi (checkout, thanh toán...) không chờ Zalo. Trạng thái cuối
   * (SENT/RETRYING/FAILED kèm mã + lý do trong cột `error`) do deliverZns() ghi. Không có queue (test, khởi tạo trực
   * tiếp): gửi ngay tại chỗ và ghi kết quả, lỗi tạm thời không ai thử lại nên ghi FAILED.
   */
  private async dispatchZns(
    userId: string,
    templateCode: string,
    phone: string,
    templateId: string,
    data: Record<string, string>,
    dedupeKey?: string,
    withinMs: number | null = null,
  ): Promise<void> {
    const queue = this.notificationsQueue;
    // Đọc cấu hình giờ yên tĩnh TRƯỚC khi ghi log: lỗi DB ở đây không để lại log PENDING không có job (kẹt mãi, và tin
    // khuyến mãi vẫn bị đếm vào trần). Không có queue thì gửi ngay, không trễ.
    const delay = queue ? await this.quietDelayMs() : 0;
    const deliverAt = new Date(Date.now() + delay);
    // Trần chỉ áp cho tin khuyến mãi/hậu mãi (mẫu Marketing được sửa, trừ PROMO_CAP_EXEMPT_CODES); bỏ ZNS thì tin trong app vẫn đã lưu.
    // Tin tạo trong giờ yên tĩnh tới tay khách sau nửa đêm: tính vào tháng của lúc tới, nếu không khách nhận 3 tin trong một
    // tháng dương lịch khi tin tạo ngày cuối tháng.
    // Trần tính cả tin đã gửi cho tài khoản nguồn đã gộp vào đích; chỉ tìm tập đó với mẫu có trần.
    // Cấu hình trần (promoCap, proactiveCtx) đọc trước; chỉ tìm họ tài khoản đã gộp khi có ít nhất một trần đang bật.
    const cap = PROMO_CAPPED_CODES.has(templateCode) ? await this.promoCap(userId, deliverAt) : null;
    const proactive = await this.proactiveCtx(templateCode, deliverAt, [userId]);
    if (cap || proactive) {
      const family = await this.mergedFamily(userId);
      if (cap) cap.userIds = family;
      if (proactive) proactive.userIds = family;
    }
    if (cap && (await this.promoZnsCount(this.prisma, cap)) >= cap.limit) {
      this.logger.debug(`Bỏ ZNS ${templateCode} cho ${userId}: đủ ${cap.limit} tin khuyến mãi ZNS trong tháng.`);
      return this.recordPromoMonthlyCapped(userId, templateCode);
    }
    // Không có hàng đợi thì ZNS gửi ngay bên dưới, trước khi có log: giành lượt trước khi gọi Zalo.
    if (proactive && !queue) {
      const slot = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`zns-cap:${userId}`}))`;
        return claimProactiveSlot(tx, { userId, userIds: proactive.userIds, dayKey: proactive.mark.dayKey, group: proactive.mark.group, templateCode, limits: proactive.limits, releasedPayload });
      });
      if (!slot.ok) return this.recordSuppressed(userId, templateCode, proactive.mark.group, slot.reason);
      if (slot.preempted) await this.afterPreempt(userId, slot.preempted, templateCode);
    }
    let result: ZnsSendResult | null = null;
    if (!queue) result = await this.zns.sendTemplate(phone, templateId, data);

    const logData = {
      userId,
      templateCode,
      channel: 'ZNS',
      // dedupeWithinMs đi theo log để lúc gửi (deliverZns) xét đúng cửa sổ của nơi gọi: log SENT cũ hơn cửa sổ không chặn tin mới cùng khoá.
      payload: {
        ...(dedupeKey ? { data, dedupeKey, ...(withinMs ? { dedupeWithinMs: withinMs } : {}) } : { data }),
        ...(proactive ? { proactive: { ...proactive.mark } } : {}),
      },
      status: !result ? 'PENDING' : result.ok ? 'SENT' : 'FAILED',
      error: result && !result.ok ? znsFailureText(result) : null,
      // Trần đếm theo sentAt: tin khuyến mãi bị trễ ghi mốc tới tay khách để rơi đúng tháng.
      ...(cap && delay > 0 ? { sentAt: deliverAt } : {}),
    };
    const guarded: GuardedZnsLog =
      (cap || proactive) && queue
        ? await this.createGuardedZnsLog(logData, cap, proactive, templateCode)
        : { log: await this.prisma.notificationLog.create({ data: logData }), preempted: null };
    if (!guarded.log) {
      if (guarded.reason === 'promo_monthly') {
        this.logger.debug(`Bỏ ZNS ${templateCode} cho ${userId}: đủ ${cap?.limit} tin khuyến mãi ZNS trong tháng.`);
        return this.recordPromoMonthlyCapped(userId, templateCode);
      }
      return this.recordSuppressed(userId, templateCode, proactive!.mark.group, guarded.reason);
    }
    const log = guarded.log;
    if (guarded.preempted) await this.afterPreempt(userId, guarded.preempted, templateCode);
    await this.analytics.recordBestEffort({
      eventName: 'notification_sent',
      userId,
      platform: 'system',
      notificationId: log.id,
      props: { templateCode, channel: 'ZNS' },
    });
    if (!queue) return;

    const job: ZnsSendJobData = { notificationLogId: log.id, templateId, templateData: data };
    try {
      await withQueueTimeout(
        queue.add(ZNS_SEND_JOB, job, { ...ZNS_SEND_JOB_OPTIONS, jobId: `zns-${log.id}`, ...(delay > 0 ? { delay } : {}) }),
        `${QUEUE_NOTIFICATIONS} ${log.id}`,
      );
    } catch (err) {
      const reason = `Không xếp được hàng đợi gửi ZNS: ${safeErrorText(err)}`;
      this.logger.error(`${reason} (log ${log.id})`);
      // Chỉ đóng log còn PENDING: job vào Redis trước khi báo lỗi quá hạn có thể đã được worker nhận (deliverZns đổi PENDING thành
      // RETRYING trước khi gọi Zalo), đã gửi (SENT) hoặc đang thử lại; đóng đè lên đó rồi nhả khoá sẽ làm đêm sau gửi đôi.
      const closed = await this.prisma.notificationLog.updateMany({
        where: { id: log.id, status: 'PENDING' },
        data: {
          status: 'FAILED',
          error: reason,
          // Nhả khoá để lượt gửi lại sau (retryZns) tạo log mới thay vì coi là đã gửi.
          ...(dedupeKey ? { payload: { data, dedupeKey: releasedZnsDedupeKey(dedupeKey, log.id) } } : {}),
        },
      });
      // Tin không đi được thì trả lượt tin chủ động đã giành (không để tin hỏng chiếm chỗ của tin sau trong ngày).
      if (proactive && closed.count > 0) await this.returnProactiveSlot(userId, proactive.mark.dayKey);
      // Chỉ nơi gọi dùng retryZns (đã tự nhận phần việc) mới cần biết để nhả phần việc của nó; tin thường thì lỗi này không ném ra ngoài.
      // Không đóng được log nào (count 0) nghĩa là worker đã nhận log: kết cục (SENT/FAILED) do worker ghi, như khi xếp hàng thành
      // công, nên không ném; nếu ném, nơi gọi trả phần việc và đêm sau tính lại một khách đã được báo.
      if (dedupeKey && closed.count > 0) throw err;
      // Tin thường (không khoá) không ném và không có lượt xếp lại: báo Sentry để ops thấy khách không nhận được ZNS, kèm log + mẫu tin.
      if (closed.count > 0) captureServerError(new Error(`Không xếp được hàng đợi ZNS (log ${log.id}, mẫu ${templateCode}): ${safeErrorText(err)}`));
    }
  }

  private async configInt(key: string, fallback: number, max: number): Promise<number> {
    const raw = this.config ? await this.config.get<unknown>(key, fallback) : fallback;
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= max ? raw : fallback;
  }

  /**
   * Tin tích điểm đơn sàn gửi theo SĐT cho khách chưa có tài khoản (tích điểm không đăng nhập): không có dòng tin trong app, chỉ chuyển sang MSS.
   * SĐT khách tự gõ nên mang nguồn `checkout_contact`. Cờ `mss.external_points_zalo_enabled` tắt thì không gửi (cầu tự trả `flag_off`).
   * Không bao giờ ném; không có cầu MSS (môi trường thử) thì bỏ qua.
   */
  async forwardPointsByPhone(
    phone: string,
    templateCode: 'EXTERNAL_POINTS_PENDING' | 'EXTERNAL_POINTS_REVIEW' | 'EXTERNAL_POINTS_VOIDED',
    data: Record<string, string>,
    opts: { dedupeKey: string; expectedDate?: Date | string | null },
  ): Promise<void> {
    if (!this.mssPoints) return;
    try {
      const quiet = (await this.quietDelayMs()) > 0;
      await this.mssPoints.forward({ phone, phoneVerified: false, templateCode, data, dedupeKey: opts.dedupeKey, expectedDate: opts.expectedDate, quiet });
    } catch (err) {
      this.logger.warn(`Chuyển ${templateCode} theo SĐT sang MSS lỗi: ${safeErrorText(err)}`);
    }
  }

  /**
   * Số ms còn lại của giờ nghỉ Zalo (0 khi đang trong giờ gửi). Dùng ở: ZNS (lượt đầu và lượt thử lại ở processor), cầu điểm MSS (`quiet`),
   * tin Zalo OA báo tặng thiện chí. KHÔNG áp: tin đơn gửi qua MSS (`/order-events`, hạn sống theo hợp đồng MSS mục 5.2), mã OTP, trả lời
   * tự động khi khách vừa nhắn OA (khách tự mở lời).
   */
  async quietDelayMs(now: Date = new Date()): Promise<number> {
    const [start, end] = await Promise.all([
      this.configInt(QUIET_START_KEY, DEFAULT_QUIET_START_HOUR, 23),
      this.configInt(QUIET_END_KEY, DEFAULT_QUIET_END_HOUR, 23),
    ]);
    // Thiếu dòng phút: phút 30 chỉ đi với khung mặc định 21 → 7 (như migration notify_quiet_minutes); khung giờ khác giữ giờ chẵn,
    // để DB còn 21 → 8 không thành 21:30–08:30.
    const defaultMinutes = start === DEFAULT_QUIET_START_HOUR && end === DEFAULT_QUIET_END_HOUR;
    const [startMinute, endMinute] = await Promise.all([
      this.configInt(QUIET_START_MINUTE_KEY, defaultMinutes ? DEFAULT_QUIET_START_MINUTE : 0, 59),
      this.configInt(QUIET_END_MINUTE_KEY, defaultMinutes ? DEFAULT_QUIET_END_MINUTE : 0, 59),
    ]);
    return znsQuietDelayMs(now, start, end, startMinute, endMinute);
  }

  /** null khi trần tắt (0) hoặc giá trị không hợp lệ thì dùng mặc định. */
  private async promoCap(userId: string, at: Date): Promise<PromoCap | null> {
    const raw = this.config ? await this.config.get<unknown>(PROMO_CAP_KEY, DEFAULT_PROMO_MONTHLY_CAP) : DEFAULT_PROMO_MONTHLY_CAP;
    const limit = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : DEFAULT_PROMO_MONTHLY_CAP;
    if (limit === 0) return null;
    return { userId, limit, from: startOfVnMonth(at), to: startOfNextVnMonth(at) };
  }

  private promoZnsCount(db: Pick<PrismaService, 'notificationLog'>, cap: PromoCap): Promise<number> {
    return db.notificationLog.count({ where: this.promoZnsWhere(cap.userIds && cap.userIds.length > 1 ? { in: cap.userIds } : cap.userId, cap) });
  }

  private promoZnsWhere(userId: string | { in: string[] }, cap: Pick<PromoCap, 'from' | 'to'>) {
    return {
      userId,
      channel: 'ZNS',
      templateCode: { in: [...PROMO_CAPPED_CODES] },
      status: { in: ['PENDING', 'RETRYING', 'SENT'] },
      sentAt: { gte: cap.from, lt: cap.to },
    };
  }

  /**
   * Xem thử, chỉ đọc, theo lô: `notify` sẽ làm gì với từng khách. Cùng cổng và cùng thứ tự với notifyWithOutcome (chống trùng, công tắc nhóm tin,
   * chờ xoá tài khoản). Khoá kết quả là tài khoản ĐÍCH; null = tin sẽ được lưu. `asOf`: bỏ qua tin lưu sau thời điểm đó, để xem lại một ngày cũ.
   */
  async previewInApp(db: ReadDb, templateCode: string, picks: readonly Pick<ReminderPick, 'userId' | 'dedupeKey'>[], asOf: Date): Promise<Map<string, ReminderExcludeReason | null>> {
    const out = new Map<string, ReminderExcludeReason | null>();
    for (let i = 0; i < picks.length; i += PREVIEW_CHUNK) {
      const chunk = picks.slice(i, i + PREVIEW_CHUNK);
      const { family, owner } = await mergedFamilies(db, chunk.map((p) => p.userId));
      const ownerOf = (id: string) => owner.get(id) ?? id;
      const ids = [...new Set(chunk.map((p) => ownerOf(p.userId)))];
      const keys = [...new Set(chunk.flatMap((p) => (p.dedupeKey ? [p.dedupeKey] : [])))];
      const members = [...new Set(ids.flatMap((id) => family.get(id) ?? [id]))];
      const seen = new Set<string>();
      if (keys.length > 0) {
        const logs = await db.$queryRaw<{ userId: string; key: string }[]>`
          SELECT DISTINCT "userId", payload ->> 'dedupeKey' AS key FROM notification_logs
           WHERE "userId" IN (${Prisma.join(members)}) AND channel = 'INAPP' AND payload ->> 'dedupeKey' IN (${Prisma.join(keys)})
             AND "sentAt" <= ${asOf}`;
        for (const l of logs) seen.add(`${ownerOf(l.userId)}|${l.key}`);
      }
      const rows = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, isBlocked: true, notifyPromo: true, notifyGarden: true, notifySocial: true } });
      const users = new Map(rows.map((u) => [u.id, u]));
      const deleting = isSuppressedWhileDeletionPending(templateCode)
        ? new Set((await db.accountDeletionRequest.findMany({ where: { userId: { in: ids }, status: 'PENDING' }, select: { userId: true } })).map((d) => d.userId))
        : new Set<string>();
      for (const p of chunk) {
        const id = ownerOf(p.userId);
        if (out.get(id) === null) continue;
        if (p.dedupeKey && seen.has(`${id}|${p.dedupeKey}`)) out.set(id, 'ALREADY_REMINDED');
        else if (!isAllowedByPrefs(templateCode, users.get(id) ?? null) || deleting.has(id)) out.set(id, 'OPTED_OUT');
        else out.set(id, null);
      }
    }
    return out;
  }

  /**
   * Xem thử, chỉ đọc, theo lô: bản ZNS của tin đã qua `previewInApp` (`userIds` là tài khoản đích). null khi mẫu chưa gắn mã ZNS. Cùng cổng với
   * notify và dispatchZns: số điện thoại, mốc đồng ý, trần khuyến mãi tháng, trần tin chủ động. Giờ nghỉ chỉ dời giờ gửi nên trả riêng ở `delayed`.
   */
  async previewZns(db: ReadDb, templateCode: string, userIds: readonly string[], now: Date): Promise<{ reasons: Map<string, ReminderExcludeReason | null>; delayed: boolean } | null> {
    if (!znsTemplateIdOf(await db.notificationTemplate.findUnique({ where: { code: templateCode } }))) return null;
    const delay = await this.quietDelayMs(now);
    const deliverAt = new Date(now.getTime() + delay);
    const reasons = new Map<string, ReminderExcludeReason | null>();
    const requireConfirmed = await this.promoRequireConfirmed();
    const cap = PROMO_CAPPED_CODES.has(templateCode) ? await this.promoCap('', deliverAt) : null;
    const proactive = await this.proactiveCtx(templateCode, deliverAt, []);
    for (let i = 0; i < userIds.length; i += PREVIEW_CHUNK) {
      const ids = userIds.slice(i, i + PREVIEW_CHUNK);
      const rows = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, phone: true, notifyPromo: true, notifyPromoAt: true } });
      const users = new Map(rows.map((u) => [u.id, u]));
      const family = cap || proactive ? (await mergedFamilies(db, ids)).family : new Map<string, string[]>();
      const members = [...new Set(ids.flatMap((id) => family.get(id) ?? [id]))];
      const monthly = new Map<string, number>();
      if (cap) {
        const groups = await db.notificationLog.groupBy({ by: ['userId'], where: this.promoZnsWhere({ in: members }, cap), _count: { _all: true } });
        for (const g of groups) monthly.set(g.userId, g._count._all);
      }
      const usage = proactive ? await proactiveUsageByUser(db, members, proactive.mark.dayKey) : new Map<string, { day: number; week: number }>();
      for (const id of ids) {
        const u = users.get(id);
        const own = family.get(id) ?? [id];
        const sum = (pick: (member: string) => number | undefined) => own.reduce((n, m) => n + (pick(m) ?? 0), 0);
        let reason: ReminderExcludeReason | null = null;
        if (!u?.phone) reason = 'NO_PHONE';
        else if (notificationCategory(templateCode) === 'PROMO' && !promoAllowed(u, requireConfirmed)) reason = 'NO_CONSENT';
        else if (cap && sum((m) => monthly.get(m)) >= cap.limit) reason = 'CAP';
        else if (proactive && !hasProactiveRoom({ day: sum((m) => usage.get(m)?.day), week: sum((m) => usage.get(m)?.week) }, proactive.limits)) {
          // Hết lượt nhưng tin kém ưu tiên hơn đang chờ thì tin này giành được lượt. Chỉ khách đã đủ trần mới tốn thêm truy vấn này.
          const yielding = await preemptableLogs(db, { userId: id, userIds: own, dayKey: proactive.mark.dayKey, group: proactive.mark.group });
          if (yielding.length === 0) reason = 'CAP';
        }
        reasons.set(id, reason);
      }
    }
    return { reasons, delayed: delay > 0 };
  }

  /**
   * Đếm lại, giành lượt tin chủ động và ghi log trong CÙNG một transaction giữ khoá advisory theo khách: hai tin song song không cùng thấy
   * "còn chỗ" (trần khuyến mãi theo tháng lẫn trần tin chủ động theo ngày/tuần).
   */
  private createGuardedZnsLog(
    data: Prisma.NotificationLogUncheckedCreateInput,
    cap: PromoCap | null,
    proactive: ProactiveCtx | null,
    templateCode: string,
  ): Promise<GuardedZnsLog> {
    const userId = data.userId;
    return this.prisma.$transaction(async (tx): Promise<GuardedZnsLog> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`zns-cap:${userId}`}))`;
      if (cap && (await this.promoZnsCount(tx, cap)) >= cap.limit) return { log: null, reason: 'promo_monthly' };
      let preempted: { id: string; templateCode: string } | null = null;
      if (proactive) {
        const slot = await claimProactiveSlot(tx, { userId, userIds: proactive.userIds, dayKey: proactive.mark.dayKey, group: proactive.mark.group, templateCode, limits: proactive.limits, releasedPayload });
        if (!slot.ok) return { log: null, reason: slot.reason };
        preempted = slot.preempted;
      }
      return { log: await tx.notificationLog.create({ data, select: { id: true } }), preempted };
    });
  }

  /** null khi trần tin chủ động tắt (mặc định) hoặc mẫu là tin giao dịch: tin đi đường cũ, không đếm. */
  private async proactiveCtx(templateCode: string, deliverAt: Date, userIds: string[]): Promise<ProactiveCtx | null> {
    const delivery = notificationDelivery(templateCode);
    if (delivery.kind !== 'PROACTIVE') return null;
    const limits = await readProactiveCap(this.config);
    return limits ? { limits, mark: { dayKey: proactiveDayKey(deliverAt), group: delivery.group }, userIds } : null;
  }

  /** Trần tin khuyến mãi ZNS theo tháng bỏ bản ZNS: ghi cùng sự kiện với trần tin chủ động để bảng "Tin nào ra đơn" đếm được. */
  private recordPromoMonthlyCapped(userId: string, templateCode: string): Promise<void> {
    const delivery = notificationDelivery(templateCode);
    return this.recordSuppressed(userId, templateCode, delivery.kind === 'PROACTIVE' ? delivery.group : 'promo', 'promo_monthly');
  }

  /** Tin trong app đã lưu; chỉ kênh ngoài app bị bỏ. Ghi sự kiện để đo số tin bị trần theo nhóm và lý do. */
  private async recordSuppressed(userId: string, templateCode: string, group: ProactiveGroup, reason: SuppressReason): Promise<void> {
    if (reason !== 'promo_monthly') this.logger.debug(`Bỏ ZNS ${templateCode} cho ${userId}: trần tin chủ động (${reason}).`);
    await this.analytics.recordBestEffort({
      eventName: 'notification_suppressed',
      userId,
      platform: 'system',
      props: { templateCode, category: group, reason, channel: 'ZNS' },
    });
  }

  /** Tin kém ưu tiên vừa nhường lượt: gỡ job hẹn giờ của nó (không gỡ được thì deliverZns vẫn bỏ qua nhờ dấu preemptedBy) và ghi sự kiện. */
  private async afterPreempt(userId: string, preempted: { id: string; templateCode: string }, byTemplate: string): Promise<void> {
    const queue = this.notificationsQueue;
    if (queue) {
      try {
        await withQueueTimeout(queue.remove(`zns-${preempted.id}`), `${QUEUE_NOTIFICATIONS} remove ${preempted.id}`);
      } catch (err) {
        this.logger.warn(`Không gỡ được job ZNS ${preempted.id} đã nhường lượt cho ${byTemplate}: ${safeErrorText(err)}`);
      }
    }
    const delivery = notificationDelivery(preempted.templateCode);
    await this.recordSuppressed(userId, preempted.templateCode, delivery.kind === 'PROACTIVE' ? delivery.group : 'promo', 'preempted');
  }

  /** Tin bị bỏ vì khách tắt nhóm tin sau khi xếp job: trả lượt tin chủ động đã giành (nếu có) và ghi sự kiện để đo. Lỗi ở đây không ảnh hưởng kết cục gửi. */
  private async afterDeclinedAtSend(logId: string): Promise<void> {
    try {
      const log = await this.prisma.notificationLog.findUnique({ where: { id: logId }, select: { userId: true, templateCode: true, payload: true } });
      if (!log) return;
      const mark = proactiveMarkOf(log.payload);
      if (mark) await this.returnProactiveSlot(log.userId, mark.dayKey);
      const delivery = notificationDelivery(log.templateCode);
      await this.recordSuppressed(log.userId, log.templateCode, mark?.group ?? (delivery.kind === 'PROACTIVE' ? delivery.group : 'promo'), 'prefs_at_send');
    } catch (err) {
      this.logger.warn(`Không ghi được kết cục tin bỏ vì tắt nhóm tin (log ${logId}): ${safeErrorText(err)}`);
    }
  }

  private async returnProactiveSlot(userId: string, dayKey: string): Promise<void> {
    try {
      await this.prisma.$executeRaw`
        UPDATE "notification_proactive_counters" SET "count" = "count" - 1
         WHERE "userId" = ${userId} AND "dayKey" = ${dayKey}::date AND "count" > 0`;
    } catch (err) {
      this.logger.warn(`Không trả được lượt tin chủ động của ${userId} ngày ${dayKey}: ${safeErrorText(err)}`);
    }
  }

  /**
   * Gọi bởi NotificationsProcessor cho mỗi lượt gửi ZNS của một NotificationLog (lượt đầu lẫn thử lại). Ghi kết quả vào
   * log: SENT; RETRYING (đang gửi, hoặc lỗi tạm thời còn lượt); FAILED (lỗi vĩnh viễn hoặc hết lượt) kèm mã + lý do để admin lọc.
   * Trả kết cục thay vì ném — processor tự quyết định khi nào ném cho BullMQ xếp lịch thử lại.
   */
  async deliverZns(job: ZnsSendJobData, finalAttempt: boolean): Promise<ZnsDeliveryOutcome> {
    const where = { id: job.notificationLogId };
    // Log mang dedupeKey: quyết định "ai được gửi" và nhận log nằm chung trong một khoá advisory ngắn (xem claimUnderDedupeLock).
    const guarded = await this.claimUnderDedupeLock(job.notificationLogId, finalAttempt);
    if (guarded === 'SKIPPED' || guarded === 'RETRY' || guarded === 'FAILED') return guarded;
    // Nhận log trước khi gọi Zalo, cùng một câu lệnh với việc kiểm trạng thái: catch của dispatchZns (queue.add quá hạn dù Redis đã
    // nhận job) chỉ đóng log còn PENDING, nên sau bước này nó không còn nhả khoá của một tin đang đi được. RETRYING ở đây là "đang
    // gửi hoặc chờ thử lại"; kết quả cuối ghi đè ở dưới. Với log không có khoá, đây không phải khoá loại trừ giữa các worker: RETRYING
    // vẫn nhận lại được, nên job BullMQ bị coi là treo khi Zalo trả chậm có thể được worker khác gửi lần nữa (giống trước đây).
    const claimed =
      guarded === 'CLAIMED'
        ? { count: 1 }
        : await this.prisma.notificationLog.updateMany({
            where: { ...where, status: { in: ['PENDING', 'RETRYING'] } },
            data: { status: 'RETRYING' },
          });
    // Log từng được cron đánh dấu chờ đối soát mà nay được nhận lại: bỏ tiền tố, nếu không lần kẹt tiếp theo bị cron loại khỏi truy vấn mãi.
    if (claimed.count > 0) {
      await this.prisma.notificationLog.updateMany({ where: { ...where, error: { startsWith: ZNS_REVIEW_PREFIX } }, data: { error: null } });
    }
    if (claimed.count === 0) {
      const current = await this.prisma.notificationLog.findUnique({ where, select: { status: true, payload: true } });
      if (current?.status === 'SENT') return 'SENT';
      // Log bị đóng vì xếp hàng báo lỗi (dù Redis vẫn nhận job) đã nhả khoá để lượt retryZns sau tạo log mới: gửi tiếp ở đây là gửi đôi.
      // Tin thường không có khoá để nhả và không ai gửi lại, nên job đến muộn vẫn phải gửi (catch chỉ đóng PENDING nên không còn
      // ai tranh log này nữa).
      if (current?.status === 'FAILED' && isReleasedZnsLog(current.payload, job.notificationLogId)) return 'SKIPPED';
      // Log đã nhường lượt tin chủ động cho tin ưu tiên hơn (gỡ job hẹn giờ không được): không gửi.
      if (current?.status === 'FAILED' && isPreemptedZnsLog(current.payload)) return 'SKIPPED';
    }

    // Luôn tra số HIỆN TẠI, bỏ `job.phone` của job cũ: số đã gỡ (khách xoá tài khoản, số chưa xác minh bị chủ thật lấy lại) thì job cũ cũng không được gửi tới số đó.
    const { phone, reason, declined } = await this.phoneOfLog(job.notificationLogId);
    if (declined) {
      const closed = await this.writeFailure(job.notificationLogId, 'FAILED', reason);
      if (closed > 0) await this.afterDeclinedAtSend(job.notificationLogId);
      return 'SKIPPED';
    }
    if (!phone) {
      // Khách đã xoá/ẩn danh tài khoản (số bị gỡ), log mất giữa chừng, hoặc tin tiếp thị của tài khoản đã gộp: không gửi, không thử lại.
      await this.writeFailure(job.notificationLogId, 'FAILED', reason);
      return 'FAILED';
    }
    const result = await this.zns.sendTemplate(phone, job.templateId, job.templateData, job.notificationLogId);
    if (result.ok) {
      await this.markZnsSent(job.notificationLogId);
      return 'SENT';
    }
    const failureText = znsFailureText(result);
    const retrying = result.retryable && !finalAttempt;
    // Một câu UPDATE có điều kiện status <> 'SENT' (xem writeFailure): worker khác có thể đã ghi SENT cho log này trong lúc ta chờ Zalo.
    // Khi đó log đã đúng là "đã gửi": trả SENT (processor không ném nên BullMQ không thử lại), không đè FAILED/RETRYING và không nhả khoá.
    if ((await this.writeFailure(job.notificationLogId, retrying ? 'RETRYING' : 'FAILED', failureText)) === 0) {
      const now = await this.prisma.notificationLog.findUnique({ where, select: { status: true } });
      if (now?.status === 'SENT') {
        this.logger.warn(`ZNS log ${job.notificationLogId} đã SENT bởi lượt khác; kết quả lỗi của lượt này bị bỏ qua: ${failureText}`);
        return 'SENT';
      }
      // Lượt RETRYING muộn gặp log đã đóng FAILED (sự kiện failed/cron, đã nhả khoá): không còn gì để thử lại, đừng tốn lượt của BullMQ.
      if (now?.status === 'FAILED') return 'SKIPPED';
    }
    return retrying ? 'RETRY' : 'FAILED';
  }

  /**
   * Số điện thoại hiện tại của chủ log ZNS (job không mang số, xem ZnsSendJobData). `phone` null kèm lý do ghi vào log nếu log hay số không còn.
   * Tài khoản đã gộp: chỉ tin GIAO DỊCH (đơn, hoàn tiền) đi theo gốc gộp. Tin tiếp thị/Vườn Xanh KHÔNG: đồng ý nhận tin nằm ở tài khoản nguồn,
   * không được chép sang gốc khi gộp, nên gửi tới số của gốc là gửi khi chưa có đồng ý của chủ số đó.
   * Tin tiếp thị đã xếp hàng/hoãn giờ yên tĩnh mà khách vừa gửi yêu cầu xoá tài khoản (PENDING) lúc chờ: không gửi, như notify() lúc tạo tin.
   */
  private async phoneOfLog(logId: string): Promise<{ phone: string | null; reason: string; declined?: true }> {
    const NO_PHONE = 'Không còn số điện thoại của khách để gửi ZNS';
    const log = await this.prisma.notificationLog.findUnique({ where: { id: logId }, select: { userId: true, templateCode: true } });
    if (!log) return { phone: null, reason: NO_PHONE };
    if (BUY_INVITE_CODES.has(log.templateCode) && (await orderingPaused(this.config))) {
      return { phone: null, reason: 'Đang tạm ngưng đặt hàng: tin mời mua không gửi', declined: true };
    }
    if (await this.suppressedByPendingDeletion(log.userId, log.templateCode)) {
      return { phone: null, reason: 'Khách có yêu cầu xoá tài khoản đang chờ xử lý: tin tiếp thị không gửi' };
    }
    const user = await this.prisma.user.findUnique({
      where: { id: log.userId },
      select: { phone: true, mergedIntoId: true, isBlocked: true, notifyPromo: true, notifyGarden: true, notifySocial: true },
    });
    // Khách có thể tắt nhóm tin sau lúc xếp job (job hẹn tới hết giờ nghỉ hay lượt retry): tin tiếp thị không được gửi khi không còn đồng ý. Tin giao dịch không bị chặn.
    if (user && !isAllowedByPrefs(log.templateCode, user)) {
      // Tài khoản khoá/xoá ẩn danh không phải là khách "tắt nhóm tin": không ghi lý do rút đồng ý không có thật vào log.
      const reason = user.isBlocked ? 'Tài khoản đã bị khoá: tin tiếp thị không gửi' : 'Khách đã tắt nhóm tin này sau khi tin được xếp hàng';
      return { phone: null, reason, declined: true };
    }
    if (user?.phone) return { phone: user.phone, reason: NO_PHONE };
    // Khách bị gộp tài khoản giữa lúc xếp job và lúc gửi (nguồn bị gỡ số): tin giao dịch đi theo gốc gộp, kẻo tin mất hẳn.
    if (!user?.mergedIntoId) return { phone: null, reason: NO_PHONE };
    if (notificationCategory(log.templateCode) !== 'TRANSACTIONAL') {
      return { phone: null, reason: 'Tài khoản đã gộp: tin tiếp thị không gửi sang số của tài khoản gốc (đồng ý nhận tin không được chuyển theo)' };
    }
    const rootId = await resolveMergedUserId(this.prisma, log.userId);
    if (!rootId || rootId === log.userId) return { phone: null, reason: NO_PHONE };
    const root = await this.prisma.user.findUnique({ where: { id: rootId }, select: { phone: true } });
    return { phone: root?.phone ?? null, reason: NO_PHONE };
  }

  /**
   * Ghi kết cục chưa gửi được (RETRYING còn lượt, FAILED hết lượt) bằng MỘT câu UPDATE, không ghi đè log đã SENT. RETRYING chỉ từ PENDING/RETRYING:
   * log đã đóng FAILED bởi sự kiện failed/cron (đã nhả khoá) không được worker cũ mở lại. FAILED nhả luôn khoá
   * chống trùng trong cùng câu (`<khoá>:failed:<id>`, cùng quy tắc releasedPayload): job completed vẫn retry tay được, log FAILED còn khoá
   * nguyên thì lần chạy lại gửi tiếp dù nơi gọi đã gửi tin cùng sự kiện bằng log khác. Trả số dòng đã ghi (0 = log đã SENT, hoặc đã đóng khi ghi RETRYING, hoặc biến mất).
   */
  private async writeFailure(logId: string, status: 'RETRYING' | 'FAILED', error: string): Promise<number> {
    const release = status === 'FAILED';
    return this.prisma.$executeRaw`
      UPDATE notification_logs
         SET status = ${status}, "error" = ${error},
             payload = CASE
               WHEN ${release}::boolean AND jsonb_typeof(payload -> 'dedupeKey') = 'string' AND (payload ->> 'dedupeKey') !~ ':failed:[^:]+$'
               THEN jsonb_set(payload, '{dedupeKey}', to_jsonb((payload ->> 'dedupeKey') || ':failed:' || id))
               ELSE payload END
       WHERE id = ${logId}
         AND (CASE WHEN ${release}::boolean THEN status <> 'SENT' ELSE status IN ('PENDING', 'RETRYING') END)`;
  }

  /**
   * Hai log ZNS cùng (khách, dedupeKey) chỉ được gửi một. Quyết định và nhận log nằm trong CÙNG một transaction giữ khoá advisory
   * theo (khách, khoá), nên không phụ thuộc thứ tự sentAt/commit; khoá nhả ngay khi transaction xong, không giữ trong lúc gọi Zalo:
   * - có log khác đã SENT: bỏ qua (SKIPPED);
   * - có log khác đang RETRYING (đang gửi hoặc chờ thử lại): hoãn (RETRY, không đóng, BullMQ thử lại sau); tới lượt cuối vẫn
   *   vậy thì đóng FAILED có lý do, vì gửi tiếp là đánh cược gửi đôi;
   * - còn lại (log khác PENDING/FAILED hẳn/không có): nhận log này (RETRYING) rồi gửi.
   * NONE = không có khoá để so (tin thường, khoá đã nhả) hoặc log không còn nhận được: đi tiếp đường nhận log thường.
   */
  private async claimUnderDedupeLock(logId: string, finalAttempt: boolean): Promise<'NONE' | 'CLAIMED' | 'SKIPPED' | 'RETRY' | 'FAILED'> {
    const mine = await this.prisma.notificationLog.findUnique({ where: { id: logId }, select: { userId: true, status: true, payload: true } });
    const payload = mine?.payload as { dedupeKey?: unknown; dedupeWithinMs?: unknown } | null | undefined;
    const key = payload?.dedupeKey;
    if (!mine || typeof key !== 'string' || /:failed:[^:]+$/.test(key) || !['PENDING', 'RETRYING'].includes(mine.status)) return 'NONE';
    const withinMs = typeof payload?.dedupeWithinMs === 'number' && payload.dedupeWithinMs > 0 ? payload.dedupeWithinMs : null;
    const closable = { id: logId, status: { in: ['PENDING', 'RETRYING'] } };
    // Log có thể mang id nguồn (xếp trước khi gộp) trong khi log cùng sự kiện nằm ở id đích hoặc ngược lại: khoá và so theo tài khoản đích + cả họ đã gộp.
    const canonical = await canonicalUserId(this.prisma, mine.userId);
    const family = await this.mergedFamily(canonical);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`zns-send:${canonical}:${key}`}))`;
      const others = await tx.notificationLog.findMany({
        where: {
          userId: family.length > 1 ? { in: family } : canonical,
          channel: 'ZNS',
          id: { not: logId },
          payload: { path: ['dedupeKey'], equals: key },
          status: { in: ['SENT', 'RETRYING'] },
          ...(withinMs != null ? { sentAt: { gte: new Date(Date.now() - withinMs) } } : {}),
        },
        select: { id: true, status: true },
      });
      const sent = others.find((o) => o.status === 'SENT');
      if (sent) {
        await tx.notificationLog.updateMany({
          where: closable,
          data: { status: 'FAILED', error: `Bỏ qua: tin cho cùng sự kiện đã gửi ở log ${sent.id}.`, payload: releasedPayload(mine.payload, logId) },
        });
        return 'SKIPPED' as const;
      }
      if (others.length > 0) {
        if (!finalAttempt) return 'RETRY' as const;
        await tx.notificationLog.updateMany({
          where: closable,
          data: { status: 'FAILED', error: `Không gửi: log ${others[0]!.id} cùng sự kiện vẫn đang gửi hoặc thử lại sau nhiều lượt chờ.`, payload: releasedPayload(mine.payload, logId) },
        });
        return 'FAILED' as const;
      }
      const claimed = await tx.notificationLog.updateMany({ where: closable, data: { status: 'RETRYING' } });
      return claimed.count > 0 ? ('CLAIMED' as const) : ('NONE' as const);
    });
  }

  /**
   * Đóng log ZNS mà job BullMQ đã chết hẳn (hết lượt, stalled quá giới hạn, hoặc không còn trong Redis) và không ai ghi kết cục.
   * CAS theo trạng thái cũ (`from`: nơi gọi chỉ đóng từ trạng thái nó đã dựa vào để quyết, vd log vừa sang RETRYING thì không đóng theo bằng chứng của PENDING): hai đường cùng đóng (sự kiện của worker, cron quét, hai bản API) chỉ một lần ghi, log đã SENT/FAILED không đổi.
   * Log mang dedupeKey thì nhả khoá như dispatchZns (`<khoá>:failed:<id>`, giữ `data` và `dedupeWithinMs`): log FAILED đã không chặn dedupeWhere
   * nên khoá không cần nhả để tin sau đi được, nhưng job sống lại (khôi phục Redis, retry tay) mà log FAILED còn khoá nguyên thì deliverZns gửi
   * tiếp trong lúc khoá đã mở cho log mới = gửi đôi; nhả khoá thì deliverZns trả SKIPPED. Tiền tố khoá còn trong chuỗi nên vẫn đối soát được.
   * Không gọi Zalo và không tạo job.
   * `olderThan`: chỉ đóng khi `sentAt` cũ hơn mốc (CAS cho bước hết hạn RETRYING 24 giờ của ZnsStuckLogCron, không đóng log vừa sang lượt thử mới).
   */
  async closeStuckZnsLog(
    logId: string,
    reason: string,
    from: readonly string[] = ['PENDING', 'RETRYING'],
    opts: { olderThan?: Date; keepError?: boolean } = {},
  ): Promise<boolean> {
    const log = await this.prisma.notificationLog.findUnique({ where: { id: logId }, select: { payload: true, ...(opts.keepError ? { error: true } : {}) } });
    if (!log) return false;
    // Chỉ closer ghi payload của log đang PENDING/RETRYING nên đọc rồi ghi kèm CAS theo status là đủ; key đã nhả (đường khác đóng trước) thì không nhả lần hai.
    const released = releasedPayload(log.payload, logId);
    const release = released ? { payload: released } : {};
    // keepError: giữ lỗi cũ (tiền tố đối soát, lỗi lần thử trước) sau lý do mới để admin đối soát vẫn đọc được; CAS theo đúng chuỗi đã đọc nên lượt thử mới ghi lỗi khác giữa chừng thì không bị đè.
    const prior = opts.keepError ? (log as { error?: string | null }).error ?? null : null;
    const closed = await this.prisma.notificationLog.updateMany({
      where: {
        id: logId,
        status: { in: [...from] },
        ...(opts.olderThan ? { sentAt: { lt: opts.olderThan } } : {}),
        ...(opts.keepError ? { error: prior } : {}),
      },
      data: { status: 'FAILED', error: prior ? `${reason} | ${prior.slice(0, 500)}` : reason, ...release },
    });
    return closed.count > 0;
  }

  /**
   * Log mà cron không đoán được kết cục (Zalo có thể đã nhận tin): giữ nguyên status, ghi tiền tố chờ đối soát vào `error` (giữ lỗi cũ phía sau)
   * để các lượt quét sau không xét lại và không để chúng chiếm hết mỗi lượt. CAS theo status đã thấy; true chỉ khi vừa đánh dấu.
   */
  async markZnsLogForReview(logId: string, seenStatus: string, note: string): Promise<boolean> {
    const mark = `${ZNS_REVIEW_PREFIX}${note}`;
    const updated = await this.prisma.$executeRaw`
      UPDATE notification_logs
         SET "error" = ${mark} || CASE WHEN "error" IS NULL THEN '' ELSE ' | ' || "error" END
       WHERE id = ${logId} AND status = ${seenStatus} AND channel = 'ZNS' AND ("error" IS NULL OR "error" NOT LIKE ${`${ZNS_REVIEW_PREFIX}%`})`;
    return updated > 0;
  }

  /** Job đã hoàn tất và báo SENT (Zalo đã nhận) mà log còn RETRYING vì markZnsSent ghi lỗi: ghi nốt SENT, chỉ từ RETRYING. */
  async markStuckZnsSent(logId: string): Promise<boolean> {
    return (await this.writeSent(logId, 'RETRYING')) > 0;
  }

  /**
   * Ghi SENT. Log đã bị đóng và nhả khoá (`<khoá>:failed:<id>`, xem closeStuckZnsLog) mà worker còn sống vẫn gọi Zalo thành công thì phải
   * khôi phục khoá gốc ngay trong CÙNG câu UPDATE: nếu không, log SENT mang khoá đã nhả sẽ không còn bị dedupeWhere/claimUnderDedupeLock
   * thấy và lần notify(retryZns) sau cùng khoá gửi tin lần nữa. Chỉ khôi phục khoá đã nhả của chính log này; `data`, `dedupeWithinMs` giữ nguyên.
   * `onlyFrom`: chỉ ghi khi log đang ở trạng thái đó (CAS); bỏ trống là ghi vô điều kiện như đường gửi thường. Trả số dòng đã ghi.
   */
  private async writeSent(logId: string, onlyFrom?: string): Promise<number> {
    const suffix = `:failed:${logId}`;
    return this.prisma.$executeRaw`
      UPDATE notification_logs
         SET status = 'SENT', "error" = NULL,
             payload = CASE
               WHEN jsonb_typeof(payload -> 'dedupeKey') = 'string' AND right(payload ->> 'dedupeKey', ${suffix.length}::int) = ${suffix}
               THEN jsonb_set(payload, '{dedupeKey}', to_jsonb(left(payload ->> 'dedupeKey', length(payload ->> 'dedupeKey') - ${suffix.length}::int)))
               ELSE payload END
       WHERE id = ${logId} AND (${onlyFrom ?? null}::text IS NULL OR status = ${onlyFrom ?? null}::text)`;
  }

  /**
   * Zalo đã nhận tin. Ghi SENT lỗi (DB chớp tắt) mà ném ra thì BullMQ chạy lại job và khách nhận tin lần hai, nên thử lại vài lần
   * rồi nuốt lỗi: log còn RETRYING (nhận lúc bắt đầu) là dấu vết đủ để admin đối chiếu, tin đôi thì không gỡ được.
   */
  private async markZnsSent(logId: string): Promise<void> {
    const delays = NotificationsService.SENT_WRITE_RETRY_DELAYS_MS;
    for (let attempt = 0; ; attempt++) {
      try {
        // $executeRaw không ném khi không trúng dòng nào (khác update của Prisma ném P2025): log biến mất sau khi Zalo đã nhận thì phải lên log lỗi.
        if ((await this.writeSent(logId)) === 0) {
          this.logger.error(`ZNS log ${logId} đã gửi thành công nhưng không còn dòng log để ghi SENT.`);
        }
        return;
      } catch (err) {
        if (attempt >= delays.length) {
          this.logger.error(`ZNS log ${logId} đã gửi thành công nhưng ghi SENT lỗi sau ${attempt + 1} lần: ${safeErrorText(err)}`);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
      }
    }
  }

  /** Số tin ZNS khuyến mãi bị cổng đồng ý chặn từ lúc tiến trình khởi động (chỉ để log/quan sát; không lưu DB). */
  private promoZnsBlocked = 0;

  /** Cờ cổng đồng ý tin khuyến mãi (mặc định tắt; đọc lỗi hoặc không có config = tắt như cũ). */
  async promoRequireConfirmed(): Promise<boolean> {
    return loadPromoRequireConfirmed(this.config);
  }

  /**
   * Chỉ đọc, cho admin: số khách đang bật nhận khuyến mãi (mặc định từ trước) nhưng chưa có mốc đồng ý, tức số khách sẽ NGỪNG nhận ZNS khuyến mãi và
   * nhắc mua lại khi bật cổng. Số chính chỉ tính khách đăng nhập thật, chưa khoá, chưa gộp (không đếm khách vãng lai `guest_`).
   */
  async promoConsentGap(): Promise<{
    flagEnabled: boolean;
    /** Khách đăng nhập thật, chưa khoá, chưa bị gộp: số khách THỰC SỰ sẽ ngừng nhận ZNS khuyến mãi và nhắc mua lại khi bật cổng. */
    notifyPromoWithoutConfirmation: number;
    /** Trong số trên, khách có SĐT (kênh ZNS tới được). */
    withPhone: number;
    /** Số dòng users thô notifyPromo=true mà notifyPromoAt=null, gồm cả khách vãng lai (guest_), tài khoản đã gộp và tài khoản khoá. */
    rawRows: number;
    /** Chỉ của tiến trình này, về 0 khi khởi động lại; không dùng để quyết định. */
    znsBlockedSinceStart: number;
  }> {
    const gapWhere = { notifyPromo: true, notifyPromoAt: null } as const;
    const real = { AND: [SIGNED_IN_ACTIVE_USER_WHERE, { ...gapWhere, mergedIntoId: null }] };
    const [flagEnabled, notifyPromoWithoutConfirmation, withPhone, rawRows] = await Promise.all([
      this.promoRequireConfirmed(),
      this.prisma.user.count({ where: real }),
      this.prisma.user.count({ where: { AND: [real, { phone: { not: null } }] } }),
      this.prisma.user.count({ where: gapWhere }),
    ]);
    return { flagEnabled, notifyPromoWithoutConfirmation, withPhone, rawRows, znsBlockedSinceStart: this.promoZnsBlocked };
  }

  /**
   * Bằng chứng đồng ý nhận tin ưu đãi của chính khách, cho ô "Đăng ký nhận tin" (tubu-w142). `promo` là công tắc `notifyPromo` (mặc định true từ trước khi có
   * bằng chứng); `confirmedAt` null nghĩa là khách CHƯA từng bấm đồng ý hay tắt kể từ khi có cột: ô mời khách xác nhận rõ ràng thay vì coi mặc định là đồng ý.
   * Chỉ đọc; không lộ nơi hay phiên bản của công tắc khác.
   */
  async promoConsent(userId: string): Promise<{ promo: boolean; confirmedAt: string | null; source: string | null; textVersion: string | null }> {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { notifyPromo: true, notifyPromoAt: true, notifyPromoSource: true, notifyPromoTextVersion: true },
    });
    return { promo: u.notifyPromo, confirmedAt: u.notifyPromoAt ? u.notifyPromoAt.toISOString() : null, source: u.notifyPromoSource, textVersion: u.notifyPromoTextVersion };
  }

  async getPrefs(userId: string): Promise<NotificationPrefs> {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    return { notifyPromo: u.notifyPromo, notifyGarden: u.notifyGarden, notifySocial: u.notifySocial };
  }

  /**
   * Mỗi công tắc khách gửi lên được ghi kèm bằng chứng đồng ý: thời điểm, nguồn (`settings` mặc định) và phiên bản câu chữ khách thấy.
   * Client chưa gửi `textVersion` là bản cũ chỉ có công tắc gộp "Nhắc nhở Vườn Xanh & tương tác bài viết" (NOTIFY_PREFS_LEGACY_TEXT_VERSION):
   * đổi công tắc đó là đổi cả tin tương tác bài viết, đúng như câu chữ khách thấy.
   */
  updatePrefs(userId: string, patch: NotificationPrefsPatch): Promise<NotificationPrefs> {
    const at = new Date();
    const source = patch.source ?? 'settings';
    const textVersion = patch.textVersion ?? NOTIFY_PREFS_LEGACY_TEXT_VERSION;
    const values: Partial<NotificationPrefs> = {
      notifyPromo: patch.notifyPromo,
      notifyGarden: patch.notifyGarden,
      notifySocial: patch.notifySocial ?? (patch.textVersion === undefined ? patch.notifyGarden : undefined),
    };
    const data: Prisma.UserUpdateInput = {};
    for (const key of ['notifyPromo', 'notifyGarden', 'notifySocial'] as const) {
      const value = values[key];
      if (value === undefined) continue;
      Object.assign(data, { [key]: value, [`${key}At`]: at, [`${key}Source`]: source, [`${key}TextVersion`]: textVersion });
    }
    return this.prisma.user.update({
      where: { id: userId },
      data,
      select: { notifyPromo: true, notifyGarden: true, notifySocial: true },
    });
  }

  listForUser(userId: string) {
    return this.prisma.notificationLog.findMany({
      where: { userId, channel: 'INAPP' },
      orderBy: { sentAt: 'desc' },
      take: 50,
    });
  }

  async markRead(userId: string, id: string): Promise<{ ok: boolean }> {
    // updateMany match 0 dòng (id không tồn tại, hoặc thuộc user khác) trước đây vẫn trả
    // {ok:true} — dùng count thật của updateMany để phản ánh đúng có match hay không.
    const result = await this.prisma.notificationLog.updateMany({
      where: { id, userId, status: { not: NOTIFICATION_DISMISSED } },
      data: { status: 'READ' },
    });
    return { ok: result.count > 0 };
  }

  /** Chỉ chạm tin INAPP chưa đọc của chính khách; gọi lại khi không còn tin chưa đọc trả count 0. */
  async markAllRead(userId: string): Promise<{ ok: true; count: number }> {
    const result = await this.prisma.notificationLog.updateMany({
      where: { userId, channel: 'INAPP', status: { notIn: ['READ', NOTIFICATION_DISMISSED] } },
      data: { status: 'READ' },
    });
    return { ok: true, count: result.count };
  }

  /** Xoá MỘT tin khỏi hộp thư của chính khách (ẩn mềm, xem NOTIFICATION_DISMISSED). Tin của khách khác, kênh khác hay không tồn tại: ok=false. Gọi lại: ok=false, không lỗi. */
  async dismiss(userId: string, id: string): Promise<{ ok: boolean }> {
    const result = await this.prisma.notificationLog.updateMany({
      where: { id, userId, channel: 'INAPP', status: { not: NOTIFICATION_DISMISSED } },
      data: { status: NOTIFICATION_DISMISSED },
    });
    return { ok: result.count > 0 };
  }

  /** "Xoá tin đã đọc": chỉ tin INAPP ĐÃ ĐỌC của chính khách; tin chưa đọc không bao giờ bị xoá ở đây. */
  async dismissRead(userId: string): Promise<{ ok: true; count: number }> {
    const result = await this.prisma.notificationLog.updateMany({
      where: { userId, channel: 'INAPP', status: 'READ' },
      data: { status: NOTIFICATION_DISMISSED },
    });
    return { ok: true, count: result.count };
  }

  /**
   * Thân tin của mẫu với dữ liệu này, dựng đúng như tin trong app (cùng bảng mẫu, cùng cache), cho kênh ngoài app mà nơi gọi tự gửi
   * (tin Zalo OA). Thiếu mẫu thì null: nơi gọi bỏ kênh đó thay vì gửi câu mặc định chung chung ra ngoài app.
   */
  async renderBody(templateCode: string, data: Record<string, string>): Promise<string | null> {
    const tpl = await getTemplateCached(this.prisma, templateCode);
    return tpl ? ((await this.pausedBody(templateCode, data)) ?? this.render(tpl.bodyTemplate, data)) : null;
  }

  /** Đọc khoá lỗi thì dùng chữ mẫu: mất tin về việc đã xảy ra (mã nhóm đã cấp không được báo lại) tệ hơn một câu mời thừa. */
  private async pausedBody(templateCode: string, data: Record<string, string>): Promise<string | null> {
    const build = PAUSED_BODIES[templateCode];
    if (!build) return null;
    const paused = await orderingPaused(this.config).catch((err: unknown) => {
      this.logger.warn(`Đọc khoá tạm ngưng cho ${templateCode} lỗi, dùng chữ mẫu: ${safeErrorText(err)}`);
      return false;
    });
    return paused ? build(data) : null;
  }

  /** Xem thử thân tin trong app đúng như notify lưu, kể cả che chữ tự do và câu thay khi thiếu mẫu. */
  async previewBody(templateCode: string, data: Record<string, string>): Promise<string> {
    return this.bodyOf(await getTemplateCached(this.prisma, templateCode), maskFreeTextForCustomer(templateCode, data));
  }

  /** Mẫu này có đi thêm qua ZNS không (kênh ZNS và đã gắn mã). */
  async hasZnsTemplate(templateCode: string): Promise<boolean> {
    return znsTemplateIdOf(await getTemplateCached(this.prisma, templateCode)) !== null;
  }

  private bodyOf(tpl: { bodyTemplate: string } | null, data: Record<string, string>): string {
    return tpl ? this.render(tpl.bodyTemplate, data) : MISSING_TEMPLATE_BODY;
  }

  private render(template: string, data: Record<string, string>): string {
    return template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => data[k] ?? '');
  }
}
