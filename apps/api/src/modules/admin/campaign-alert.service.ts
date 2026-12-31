import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../common/cron-tz';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { RunLease } from '../../common/cron-leader/run-lease';
import { notifyAdmins } from '../../common/notify-admins';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OPS_NOTICE_MAX, OPS_WHERE, opsAlertLine } from '../ops/ops-alert-line';
import { serverErrorWindow, type ServerErrorWindow } from '../ops/server-error-window';
import { SystemConfigService } from '../system-config/system-config.service';
import { NOT_PILOT_CLEANED_SQL } from './admin-revenue';
import {
  CAMPAIGN_ALERT_COOLDOWN_MS,
  CAMPAIGN_ALERT_CRON,
  CAMPAIGN_ALERT_DEFAULTS,
  CAMPAIGN_ALERT_ENABLED_KEY,
  CAMPAIGN_ALERT_ORDER_DROP_PCT_KEY,
  CAMPAIGN_ALERT_ORDER_MIN_BASELINE_KEY,
  CAMPAIGN_ALERT_PAY_FAIL_PCT_KEY,
  CAMPAIGN_ALERT_PAY_MIN_SAMPLE_KEY,
  CAMPAIGN_ALERT_SERVER_ERRORS_KEY,
  CAMPAIGN_ALERT_WINDOW_MINUTES,
  evaluateCampaignAlerts,
  pickThreshold,
  type CampaignAlert,
  type CampaignAlertMetrics,
  type CampaignAlertThresholds,
} from './campaign-alert';

const ALERT_TITLE = 'Chiến dịch 12.12';
const DAY_MS = 86_400_000;

/**
 * Cảnh báo tự động 12.12 (W281), SAU CỜ `admin.campaign_alert_enabled` (mặc định TẮT: cron chỉ ghi lượt bỏ qua, không truy vấn, không gửi).
 * Cờ bật thì mỗi 5 phút đo: đơn cổng thanh toán lỗi (15 phút), phản hồi 5xx (5 phút), đơn 15 phút so với cùng 15 phút hôm qua; vượt ngưỡng
 * thì báo ADMIN bằng thông báo trong app (kênh nội bộ OPS_HEALTH_ALERT). KHÔNG gửi khách. Mỗi loại tối đa một tin mỗi 30 phút, chung mọi replica
 * (khoá cron_leases giữ nguyên tới hết hạn). Chỉ đọc đơn; lời báo không chứa tên khách hay mã đơn. Best-effort: lỗi chỉ ghi log.
 */
@Injectable()
export class CampaignAlertService {
  private readonly logger = new Logger(CampaignAlertService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  protected serverErrors: Pick<ServerErrorWindow, 'snapshotAsync'> = serverErrorWindow;

  @Cron(CAMPAIGN_ALERT_CRON, { timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 2 })
  async check(): Promise<void> {
    if (!(await this.run())) markCronSkipped('NOT_CONFIGURED');
  }

  /** false = cờ tắt (không làm gì). */
  async run(now: Date = new Date()): Promise<boolean> {
    if ((await this.config.get<boolean>(CAMPAIGN_ALERT_ENABLED_KEY, false)) !== true) return false;
    const thresholds = await this.thresholds();
    const metrics = await this.metrics(now);
    for (const alert of evaluateCampaignAlerts(metrics, thresholds)) await this.send(alert);
    return true;
  }

  async thresholds(): Promise<CampaignAlertThresholds> {
    const d = CAMPAIGN_ALERT_DEFAULTS;
    const [payFailPct, payMinSample, serverErrors, orderDropPct, orderMinBaseline] = await Promise.all([
      this.config.get<unknown>(CAMPAIGN_ALERT_PAY_FAIL_PCT_KEY, d.payFailPct),
      this.config.get<unknown>(CAMPAIGN_ALERT_PAY_MIN_SAMPLE_KEY, d.payMinSample),
      this.config.get<unknown>(CAMPAIGN_ALERT_SERVER_ERRORS_KEY, d.serverErrors),
      this.config.get<unknown>(CAMPAIGN_ALERT_ORDER_DROP_PCT_KEY, d.orderDropPct),
      this.config.get<unknown>(CAMPAIGN_ALERT_ORDER_MIN_BASELINE_KEY, d.orderMinBaseline),
    ]);
    return {
      payFailPct: pickThreshold(payFailPct, d.payFailPct, 100),
      payMinSample: pickThreshold(payMinSample, d.payMinSample, 10_000),
      serverErrors: pickThreshold(serverErrors, d.serverErrors, 100_000),
      orderDropPct: pickThreshold(orderDropPct, d.orderDropPct, 100),
      orderMinBaseline: pickThreshold(orderMinBaseline, d.orderMinBaseline, 100_000),
    };
  }

  async metrics(now: Date): Promise<CampaignAlertMetrics> {
    const win = CAMPAIGN_ALERT_WINDOW_MINUTES * 60_000;
    const since = new Date(now.getTime() - win);
    const prevSince = new Date(since.getTime() - DAY_MS);
    const prevUntil = new Date(now.getTime() - DAY_MS);
    const [pay, orders] = await Promise.all([
      this.prisma.$queryRaw<{ attempts: number; failed: number }[]>`
        SELECT COUNT(*)::int AS attempts,
               (COUNT(*) FILTER (WHERE o."paymentStatus" = 'FAILED' OR (o.status = 'CANCELLED' AND o."paymentStatus" = 'UNPAID')))::int AS failed
          FROM orders o
         WHERE o."createdAt" >= ${since} AND o."createdAt" < ${now}
           AND o."paymentMethod" IN ('ZALOPAY', 'VNPAY')
           AND (${NOT_PILOT_CLEANED_SQL}) AND o."deletedAt" IS NULL`,
      this.prisma.$queryRaw<{ current: number; baseline: number }[]>`
        SELECT (COUNT(*) FILTER (WHERE o."createdAt" >= ${since} AND o."createdAt" < ${now}))::int AS current,
               (COUNT(*) FILTER (WHERE o."createdAt" >= ${prevSince} AND o."createdAt" < ${prevUntil}))::int AS baseline
          FROM orders o
         WHERE o."createdAt" >= ${prevSince} AND o."createdAt" < ${now}
           AND (${NOT_PILOT_CLEANED_SQL}) AND o."deletedAt" IS NULL`,
    ]);
    return {
      payment: { attempts: pay[0]?.attempts ?? 0, failed: pay[0]?.failed ?? 0 },
      serverErrors5m: (await this.serverErrors.snapshotAsync(now, 0)).total,
      orders: { current: orders[0]?.current ?? 0, baseline: orders[0]?.baseline ?? 0 },
    };
  }

  private async send(alert: CampaignAlert): Promise<void> {
    try {
      const lease = await RunLease.tryAcquire(this.prisma, `alert:campaign-watch:${alert.kind}`, CAMPAIGN_ALERT_COOLDOWN_MS);
      if (!lease) return;
      this.logger.warn(`[CẢNH BÁO 12.12] ${alert.detail}`);
      const summary = opsAlertLine({ name: ALERT_TITLE, detail: alert.detail, where: alert.kind === 'SERVER_ERRORS' ? OPS_WHERE.tech : OPS_WHERE.orders, max: OPS_NOTICE_MAX - ALERT_TITLE.length - 2 });
      await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        { template: 'OPS_HEALTH_ALERT', subject: `cảnh báo 12.12 (${alert.kind})`, data: () => ({ title: ALERT_TITLE, summary }) },
      );
    } catch (err) {
      this.logger.warn(`Không báo được cảnh báo 12.12 (${alert.kind}): ${err instanceof Error ? err.message : err}`);
    }
  }
}
