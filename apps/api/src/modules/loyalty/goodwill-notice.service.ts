import { safeErrorText } from '../../common/prisma-log-safe';
import { Injectable, Logger, Optional } from '@nestjs/common';
import type { GoodwillKind } from '@tubutree/shared-types';
import { formatVndDigits, formatVndText } from '../../common/format-vnd';
import { isZaloAccountId } from '../../common/real-user';
import { warnThrottled } from '../../common/warn-throttled';
import { captureServerError } from '../../config/sentry';
import { PrismaService } from '../../prisma/prisma.service';
import { ZaloOaMessageClient } from '../integrations/zalo-oa/zalo-oa-message.client';
import { NotificationsService } from '../notifications/notifications.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { GOODWILL_OA_ENABLED_KEY } from './goodwill-oa-switch';

export { GOODWILL_OA_ENABLED_KEY };

/** Kênh của dòng notification_logs ghi kết cục tin Zalo OA (hộp tin trong app chỉ đọc INAPP, trang mẫu tin chỉ đếm INAPP/ZNS). */
export const GOODWILL_OA_CHANNEL = 'ZALO_OA';

/** Zalo chỉ nhận tin tư vấn (oa/message/cs) trong 48 giờ sau lần khách nhắn OA gần nhất (như trả lời tự động CSKH). */
export const OA_CS_WINDOW_MS = 48 * 60 * 60 * 1000;

/** Một lần tặng đã ghi sổ. `grantId` là id dòng admin_audit_logs, giữ nguyên khi gửi lại cùng Idempotency-Key. */
export interface GoodwillNoticeInput {
  grantId: string;
  userId: string;
  kind: GoodwillKind;
  amount: number;
  orderCode: string | null;
}

export type GoodwillInAppOutcome = 'SENT' | 'QUEUED' | 'LOST';

/**
 * SENT: Zalo nhận tin. SKIPPED_*: không gửi, lý do ghi ở cột `error` của log (khách không đăng nhập bằng Zalo, OA chưa có token, thiếu
 * mẫu tin, khách không nhắn OA trong 48 giờ, khách không quan tâm OA hoặc Zalo không trả lời rõ, admin tắt GOODWILL_OA_ENABLED_KEY, đang giờ nghỉ Zalo). DUPLICATE: lần tặng này đã có tin OA.
 * FAILED: Zalo từ chối, lỗi mạng hay lỗi DB.
 */
export type GoodwillOaOutcome =
  | 'SENT'
  | 'SKIPPED_NO_ZALO'
  | 'SKIPPED_NOT_CONFIGURED'
  | 'SKIPPED_NO_TEMPLATE'
  | 'SKIPPED_OUTSIDE_WINDOW'
  | 'SKIPPED_NOT_FOLLOWER'
  | 'SKIPPED_DISABLED'
  | 'SKIPPED_QUIET_HOURS'
  | 'DUPLICATE'
  | 'FAILED';

/** Mẫu tin và dữ liệu của lần tặng: lý do nội bộ của quản trị viên không bao giờ nằm ở đây. */
export function goodwillNotice(g: Pick<GoodwillNoticeInput, 'kind' | 'amount' | 'orderCode'>): { templateCode: string; data: Record<string, string> } {
  const order_note = g.orderCode ? ` cho đơn ${g.orderCode}` : '';
  return g.kind === 'POINTS'
    ? { templateCode: 'GOODWILL_POINTS_CREDITED', data: { points: formatVndDigits(g.amount), order_note } }
    : { templateCode: 'GOODWILL_WALLET_CREDITED', data: { amount: formatVndText(g.amount), order_note } };
}

/**
 * Báo khách khi quản trị viên tặng thiện chí (w76-03, PO 30/11): tin trong app luôn có, thêm tin Zalo OA khi khách đang quan tâm OA và
 * Zalo còn cho gửi tin tư vấn. Không gửi ZNS (tin trong app đi với `inAppOnly`, kể cả khi ai đó gắn mã ZNS cho mẫu). Cả hai hàm không ném:
 * lần tặng đã ghi sổ, lỗi báo tin chỉ ghi log.
 */
@Injectable()
export class GoodwillNoticeService {
  private readonly logger = new Logger(GoodwillNoticeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly oa: ZaloOaMessageClient,
    @Optional() private readonly config?: SystemConfigService,
  ) {}

  private async oaEnabled(): Promise<boolean> {
    if (!this.config) return true;
    try {
      return (await this.config.get<unknown>(GOODWILL_OA_ENABLED_KEY, true)) !== false;
    } catch (err) {
      // Mặc định true: nếu admin đã TẮT tin OA mà đọc cờ lỗi, tin vẫn đi, nên để lại dấu vết (có giới hạn, lặp theo từng lượt tặng).
      warnThrottled(this.logger, 'goodwill-oa-flag', `Không đọc được cờ tin Zalo OA báo tặng thiện chí, giữ mặc định bật: ${safeErrorText(err)}`);
      return true;
    }
  }

  /** Tin trong app. Chống trùng theo lần tặng: gọi lại (lần gửi lại cùng Idempotency-Key) không tạo tin thứ hai. */
  async sendInApp(g: GoodwillNoticeInput): Promise<GoodwillInAppOutcome> {
    try {
      const notice = goodwillNotice(g);
      return await this.notifications.notifyWithRetry(g.userId, notice.templateCode, notice.data, { dedupeKey: dedupeKeyOf(g), inAppOnly: true }, `goodwill=${g.grantId}`);
    } catch (err) {
      this.fail('Tin trong app', g, err);
      return 'LOST';
    }
  }

  async sendOa(g: GoodwillNoticeInput): Promise<GoodwillOaOutcome> {
    try {
      const notice = goodwillNotice(g);
      return await this.trySendOa(g.userId, notice.templateCode, notice.data, dedupeKeyOf(g));
    } catch (err) {
      this.fail('Tin Zalo OA', g, err);
      return 'FAILED';
    }
  }

  private fail(what: string, g: GoodwillNoticeInput, err: unknown): void {
    this.logger.error(`${what} báo tặng thiện chí ${g.grantId} lỗi: ${safeErrorText(err)}`);
    captureServerError(err);
  }

  private async trySendOa(userId: string, templateCode: string, data: Record<string, string>, dedupeKey: string): Promise<GoodwillOaOutcome> {
    const skip = async (outcome: GoodwillOaOutcome, reason: string): Promise<GoodwillOaOutcome> => {
      await this.prisma.notificationLog.create({ data: { userId, templateCode, channel: GOODWILL_OA_CHANNEL, status: 'SKIPPED', error: reason, payload: { data, dedupeKey } } });
      return outcome;
    };
    if (!(await this.oaEnabled())) return skip('SKIPPED_DISABLED', 'oa_disabled');
    // Tin OA đi ngay hoặc không đi (không có hàng đợi để hẹn giờ): trong giờ nghỉ Zalo thì bỏ, tin trong app đã báo khách.
    if ((await this.notifications.quietDelayMs()) > 0) return skip('SKIPPED_QUIET_HOURS', 'quiet_hours');
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { zaloId: true } });
    if (!isZaloAccountId(user?.zaloId)) return skip('SKIPPED_NO_ZALO', 'no_zalo');
    if (!(await this.oa.isConfigured())) return skip('SKIPPED_NOT_CONFIGURED', 'oa_not_configured');
    const body = await this.notifications.renderBody(templateCode, data);
    if (!body) return skip('SKIPPED_NO_TEMPLATE', 'no_template');
    const recipient = await this.recentOaSender(user.zaloId);
    if (!recipient) return skip('SKIPPED_OUTSIDE_WINDOW', 'outside_cs_window');
    const follow = await this.oa.followerStatus(recipient);
    if (follow !== 'FOLLOWER') return skip('SKIPPED_NOT_FOLLOWER', follow === 'NOT_FOLLOWER' ? 'not_follower' : 'follow_unknown');

    // Giành lượt trước khi gọi Zalo: cùng lần tặng chỉ một tin OA, kể cả khi bị gọi hai lần song song. Tiến trình chết sau khi gửi thì log
    // còn PENDING và không lượt nào gửi lại (thà thiếu một tin còn hơn gửi đôi).
    const claimed = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`notify:${userId}:${dedupeKey}:oa`}))`;
      const seen = await tx.notificationLog.findFirst({
        where: { userId, channel: GOODWILL_OA_CHANNEL, status: { in: ['PENDING', 'SENT'] }, payload: { path: ['dedupeKey'], equals: dedupeKey } },
        select: { id: true },
      });
      if (seen) return null;
      return tx.notificationLog.create({
        data: { userId, templateCode, channel: GOODWILL_OA_CHANNEL, status: 'PENDING', payload: { body, data, dedupeKey } },
        select: { id: true },
      });
    });
    if (!claimed) return 'DUPLICATE';
    const ok = await this.oa.sendText(recipient, body);
    await this.prisma.notificationLog.update({ where: { id: claimed.id }, data: ok ? { status: 'SENT' } : { status: 'FAILED', error: 'oa_send_failed' } });
    return ok ? 'SENT' : 'FAILED';
  }

  /**
   * Id phía OA của khách nếu khách nhắn OA trong 48 giờ qua, không thì null. `users.zaloId` là id theo ứng dụng (đăng nhập Zalo); webhook OA
   * lưu `sender.id` (id theo OA) và cả thân sự kiện, trong đó có `user_id_by_app`. Lọc theo giờ trước để dùng chỉ mục createdAt.
   */
  private async recentOaSender(zaloId: string): Promise<string | null> {
    const seen = await this.prisma.oaInboundMessage.findFirst({
      where: { createdAt: { gte: new Date(Date.now() - OA_CS_WINDOW_MS) }, rawPayload: { path: ['user_id_by_app'], equals: zaloId } },
      orderBy: { createdAt: 'desc' },
      select: { zaloUserId: true },
    });
    return seen?.zaloUserId ?? null;
  }
}

function dedupeKeyOf(g: GoodwillNoticeInput): string {
  return `goodwill:${g.grantId}`;
}
