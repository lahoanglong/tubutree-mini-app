import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { VITAL_EVENT_NAMES } from '../analytics/vitals/vitals-rules';
import { ORDER2_BLOCK_MARKER_SQL } from '../referral/order2-guard-stats';
import { SystemConfigService } from '../system-config/system-config.service';
import { CHAT_RETENTION_KEY, RECALL_TOMBSTONE_TTL_MS } from '../support-chat/support-chat.config';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { runExclusive } from '../../common/cron-leader/run-exclusive';

export const RETENTION_LOCK_KEY = 'cron:data-retention.cleanup';
export const BATCH_SIZE = 5_000;
export const BATCH_PAUSE_MS = 200;
// Dừng giữa chừng nếu chạy quá lâu: phần còn lại để đêm sau thay vì đè lên giờ cao điểm buổi sáng.
export const MAX_RUN_MS = 90 * 60_000;

/** Số ngày giữ SĐT của đơn ngoài app sau khi claim của nó về trạng thái cuối (CREDITED, VOIDED, REVERSED, LAPSED). */
export const EXTERNAL_PHONE_AFTER_FINAL_DAYS = 7;
/**
 * Số ngày giữ số đo tốc độ trên máy khách (`web_vital`, `mini_vital`). Thẻ Tốc độ trên máy khách chỉ đọc cửa sổ 7/28 ngày và không có snapshot
 * ngày nào cần chờ, nên không giữ tới hạn chung của analytics_events.
 */
export const PERF_VITALS_DAYS = 90;

export type RetentionTargetKey = 'analytics_events' | 'notification_logs' | 'webhook_events' | 'refresh_tokens' | 'support_chat' | 'cashback_clicks';

/** Sàn tối thiểu: lỡ đặt 0/1 ngày trong tab Cấu hình thì không xoá sạch bảng ngay đêm sau. */
export const RETENTION_POLICY: Record<RetentionTargetKey, { configKey: string; defaultDays: number; minDays: number }> = {
  analytics_events: { configKey: 'retention.analytics_events_days', defaultDays: 395, minDays: 90 },
  notification_logs: { configKey: 'retention.notification_logs_days', defaultDays: 180, minDays: 30 },
  webhook_events: { configKey: 'retention.webhook_events_days', defaultDays: 90, minDays: 14 },
  refresh_tokens: { configKey: 'retention.refresh_sessions_days', defaultDays: 30, minDays: 7 },
  support_chat: { configKey: CHAT_RETENTION_KEY, defaultDays: 365, minDays: 90 },
  cashback_clicks: { configKey: 'retention.cashback_clicks_days', defaultDays: 180, minDays: 60 },
};

export function resolveRetentionDays(target: RetentionTargetKey, raw: unknown): number {
  const { defaultDays, minDays } = RETENTION_POLICY[target];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return defaultDays;
  return Math.max(minDays, Math.floor(raw));
}

/**
 * `set`: thay vì xoá dòng thì ghi đè cột (xoá thông tin cá nhân nhưng giữ dòng).
 * `key`: cột khoá chính để chọn lô, mặc định `id`; bảng khoá theo cột khác phải khai ở đây.
 */
type Cleanup = { table: string; where: Prisma.Sql; set?: Prisma.Sql; label?: string; key?: string };
type RunOpts = {
  now?: Date;
  batchSize?: number;
  pauseMs?: number;
  maxRunMs?: number;
  /** Chỉ đếm số dòng sẽ bị xoá/ghi đè ở mỗi mục, không sửa dòng nào; không lấy khoá lượt chạy nên chạy được lúc cron đang chạy thật. */
  dryRun?: boolean;
};
/** Trần thời gian cho một lệnh đếm của dryRun. */
const DRY_RUN_COUNT_TIMEOUT_MS = 20_000;
/**
 * Số đếm của các mục KHÔNG cộng được với nhau: analytics_events (đã chốt snapshot, quá hạn chung) và analytics_events.perf_vitals
 * (cùng bảng, quá hạn riêng ngắn hơn) có thể cùng đếm một dòng; tổng thật bé hơn tổng hai mục.
 */
const DRY_RUN_NOTES = ['analytics_events và analytics_events.perf_vitals cùng một bảng: một dòng có thể nằm trong cả hai số, đừng cộng hai mục.'];

/** Postgres 57014 (query_canceled) do statement_timeout; Prisma ghi mã trong meta hoặc trong chữ lỗi. */
function isStatementTimeout(err: unknown): boolean {
  const e = err as { code?: string; meta?: { code?: string; message?: string }; message?: string } | null;
  if (!e) return false;
  if (e.meta?.code === '57014' || e.code === '57014') return true;
  return /statement timeout|canceling statement/i.test(`${e.message ?? ''} ${e.meta?.message ?? ''}`);
}

export type RetentionResult =
  | { skipped: 'RUNNING' | 'LOCKED' }
  | { deleted: Record<string, number | 'timeout'>; truncated: boolean; dryRun?: true; notes?: string[] };

/**
 * Dọn bảng log phình vô hạn theo lô nhỏ (C-046, Q-21). Mỗi lô là một câu DELETE riêng có LIMIT rồi nghỉ ngắn,
 * không giữ khoá dòng lâu và không làm WAL/vacuum bùng nổ. Không có ORDER BY: Postgres dừng quét ngay khi đủ
 * LIMIT dòng khớp nên lô đầu rẻ kể cả khi cột thời gian chưa có index.
 *
 * Chỉ dòng ĐÃ QUÁ HẠN bị xoá — dòng còn hạn không bao giờ lọt vào điều kiện, nên chạy lại là idempotent.
 */
@Injectable()
export class DataRetentionService {
  private readonly logger = new Logger(DataRetentionService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly systemConfig: SystemConfigService,
  ) {}

  // Sau cron retention 03:00 (đã đọc refresh_tokens của hôm qua để tính DAU) và trước giờ cao điểm sáng.
  @Cron('0 30 4 * * *', { name: 'data-retention.cleanup', timeZone: 'Asia/Ho_Chi_Minh' })
  @TrackCron()
  async handleCron(): Promise<void> {
    try {
      const res = await this.runAll();
      if ('skipped' in res) {
        this.logger.log(`Bỏ qua dọn dữ liệu cũ: ${res.skipped}.`);
        return;
      }
      this.logger.log(`Dọn dữ liệu cũ xong: ${JSON.stringify(res.deleted)}${res.truncated ? ' (dừng sớm do quá thời lượng)' : ''}.`);
    } catch (err) {
      this.logger.error(`Cron dọn dữ liệu cũ lỗi: ${err instanceof Error ? err.stack ?? err.message : err}`);
    }
  }

  async runAll(opts: RunOpts = {}): Promise<RetentionResult> {
    // Chỉ đọc: không cần khoá lượt chạy, và không được chiếm cờ `running` của lượt chạy thật.
    if (opts.dryRun) return { ...(await this.cleanupAll(opts)), dryRun: true, notes: DRY_RUN_NOTES };
    if (this.running) { markCronSkipped('RUNNING'); return { skipped: 'RUNNING' }; }
    this.running = true;
    try {
      // Khoá lượt chạy (cron_leases), không giữ kết nối DB: nhiều instance cùng lên lịch thì chỉ một chạy.
      const run = await runExclusive(this.prisma, RETENTION_LOCK_KEY, () => this.cleanupAll(opts));
      if (!run.acquired) { markCronSkipped('LOCKED'); return { skipped: 'LOCKED' as const }; }
      return run.value;
    } finally {
      this.running = false;
    }
  }

  private async cleanupAll(opts: RunOpts): Promise<{ deleted: Record<string, number | 'timeout'>; truncated: boolean }> {
    const now = opts.now ?? new Date();
    const batchSize = opts.batchSize ?? BATCH_SIZE;
    const pauseMs = opts.pauseMs ?? BATCH_PAUSE_MS;
    const deadline = Date.now() + (opts.maxRunMs ?? MAX_RUN_MS);
    const targets = Object.keys(RETENTION_POLICY) as RetentionTargetKey[];
    const deleted: Record<string, number | 'timeout'> = {};
    let truncated = false;

    for (const [i, target] of targets.entries()) {
      // Mỗi bảng chỉ được dùng phần ngân sách còn lại chia đều cho các bảng chưa chạy: bảng tồn đọng lớn
      // (lần dọn đầu của analytics_events) không nuốt hết thời gian để các bảng sau chỉ xoá được một lô.
      const now0 = Date.now();
      const targetDeadline = Math.min(deadline, now0 + Math.max(0, deadline - now0) / (targets.length - i));
      try {
        const days = await this.days(target);
        const cutoff = new Date(now.getTime() - days * 86_400_000);
        for (const c of this.cleanups(target, cutoff, now)) {
          const key = c.label ?? c.table;
          if (opts.dryRun) {
            const n = await this.countMatching(c);
            // Một mục đếm quá lâu thì ghi 'timeout' (không đoán số), các mục khác vẫn đếm tiếp.
            const prev = deleted[key];
            deleted[key] = n === 'timeout' || prev === 'timeout' ? 'timeout' : (prev ?? 0) + n;
            continue;
          }
          const res = await this.deleteInBatches(c, batchSize, pauseMs, targetDeadline);
          const prev = deleted[key];
          deleted[key] = (typeof prev === 'number' ? prev : 0) + res.count;
          if (res.truncated) truncated = true;
        }
      } catch (err) {
        // Một bảng lỗi không chặn các bảng còn lại.
        this.logger.error(`Dọn ${target} lỗi: ${err instanceof Error ? err.message : err}`);
      }
    }
    return { deleted, truncated };
  }

  private async days(target: RetentionTargetKey): Promise<number> {
    const { configKey, defaultDays } = RETENTION_POLICY[target];
    return resolveRetentionDays(target, await this.systemConfig.get<unknown>(configKey, defaultDays));
  }

  private cleanups(target: RetentionTargetKey, cutoff: Date, now: Date): Cleanup[] {
    switch (target) {
      case 'analytics_events': {
        const vitalsCutoff = new Date(now.getTime() - PERF_VITALS_DAYS * 86_400_000);
        // Chỉ xoá khi số tổng hợp của NGÀY (giờ VN) đó đã chốt: retention_daily_snapshot VÀ funnel_daily_snapshot (phễu mua theo
        // phiên đọc từ chính analytics_events, AnalyticsAggregationService ghi và bù các ngày còn thiếu mỗi đêm). Cohort tháng chỉ đọc bảng
        // orders nên không chặn ở đây. Mốc là receivedAt (giờ server) vì occurredAt do client tự khai.
        return [
          {
            table: 'analytics_events',
            where: Prisma.sql`"receivedAt" < ${cutoff} AND NOT ${ORDER2_BLOCK_MARKER_SQL} AND EXISTS (
              SELECT 1 FROM retention_daily_snapshot s
              WHERE s."date" = ((analytics_events."receivedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
            ) AND EXISTS (
              SELECT 1 FROM funnel_daily_snapshot f
              WHERE f."date" = ((analytics_events."receivedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
            )`,
          },
          {
            table: 'analytics_events',
            label: 'analytics_events.perf_vitals',
            // Chỉ theo `receivedAt` (giờ server, có index riêng): `occurredAt` do máy khách tự khai, khai giờ tương lai thì dòng không bao giờ bị dọn.
            where: Prisma.sql`"eventName" IN (${Prisma.join(VITAL_EVENT_NAMES)}) AND "receivedAt" < ${vitalsCutoff}`,
          },
        ];
      }
      case 'notification_logs':
        return [{ table: 'notification_logs', where: Prisma.sql`"sentAt" < ${cutoff}` }];
      case 'webhook_events': {
        // SĐT của đơn chat/điện thoại chỉ cần tới khi claim về trạng thái cuối: sau đó giữ thêm ngần này ngày (để xử lý khiếu nại) rồi xoá.
        // Mốc là `updatedAt` của claim: claim ở trạng thái cuối không còn bị sửa nên mốc đứng yên.
        const finalClaimCutoff = new Date(now.getTime() - EXTERNAL_PHONE_AFTER_FINAL_DAYS * 86_400_000);
        const guestHardCutoff = new Date(now.getTime() - 2 * (now.getTime() - cutoff.getTime()));
        return [
          { table: 'pancake_webhook_events', where: Prisma.sql`"receivedAt" < ${cutoff}` },
          { table: 'gomdon_webhook_events', where: Prisma.sql`"receivedAt" < ${cutoff}` },
          { table: 'oa_inbound_messages', where: Prisma.sql`"createdAt" < ${cutoff}` },
          // Cùng hạn với payload thô của webhook: SĐT người mua của đơn ngoài app không giữ lâu hơn bản gốc. Giữ dòng đơn (mã vận đơn,
          // trạng thái, tiền hàng); claim còn chờ xử lý thì giữ SĐT vì bước ghép theo SĐT cần tới.
          {
            table: 'external_orders',
            label: 'external_orders.phone',
            set: Prisma.sql`"phone" = NULL, "phoneMask" = NULL`,
            where: Prisma.sql`("phone" IS NOT NULL OR "phoneMask" IS NOT NULL) AND "updatedAt" < ${cutoff} AND NOT EXISTS (
              SELECT 1 FROM external_points_claims c
              WHERE c."externalOrderId" = external_orders.id AND c."state" IN ('PENDING', 'REVIEW', 'HELD_NO_MEMBER')
            )`,
          },
          {
            table: 'external_orders',
            label: 'external_orders.phone_after_final',
            set: Prisma.sql`"phone" = NULL, "phoneMask" = NULL`,
            where: Prisma.sql`("phone" IS NOT NULL OR "phoneMask" IS NOT NULL) AND EXISTS (
              SELECT 1 FROM external_points_claims c
              WHERE c."externalOrderId" = external_orders.id
                AND c."state" IN ('CREDITED', 'VOIDED', 'REVERSED', 'LAPSED') AND c."updatedAt" < ${finalClaimCutoff}
            )`,
          },
          // Bản chép SĐT lúc tạo claim (để liên kết) theo cùng luật: bỏ khi claim đã xong 7 ngày, hoặc (claim chat) khi đơn đã mất SĐT. Claim quét vãng lai còn chờ phải giữ SĐT: đơn sàn che số luôn có phone NULL.
          {
            table: 'external_points_claims',
            label: 'external_points_claims.order_phone',
            set: Prisma.sql`"orderPhone" = NULL`,
            where: Prisma.sql`"orderPhone" IS NOT NULL AND (
              ("state" IN ('CREDITED', 'VOIDED', 'REVERSED', 'LAPSED') AND "updatedAt" < ${finalClaimCutoff})
              OR ("kind" <> 'SCAN' AND EXISTS (SELECT 1 FROM external_orders o WHERE o.id = external_points_claims."externalOrderId" AND o."phone" IS NULL))
            )`,
          },
          // r49: lượt quét của khách vãng lai mang SĐT gõ tay trong `userId` ('guest:<SĐT>'). Xoá khi đã xử lý xong (hoặc không phải lượt chờ
          // tìm đơn) và quá hạn giữ webhook; lượt UNMATCHED còn mở giữ lại vì cron tìm đơn (chỉ 3 ngày) và khoá "một lần chờ mỗi mã" cần tới.
          // R61 C2: lượt mở không ai xử lý vẫn mang SĐT gõ tay: quá 2 lần hạn giữ thì xoá hẳn (mã được giải phóng cho người gửi sau).
          {
            table: 'external_claim_attempts',
            label: 'external_claim_attempts.guest',
            where: Prisma.sql`"userId" LIKE 'guest:%' AND (("createdAt" < ${cutoff} AND ("resolvedAt" IS NOT NULL OR "result" <> 'UNMATCHED')) OR "createdAt" < ${guestHardCutoff})`,
          },
          // Ảnh đơn khách gửi để tích điểm (R52) có thể lộ tên, địa chỉ người nhận: chỉ giữ tới khi nhân viên đã quyết (duyệt, kể cả đang giữ
          // điểm chờ khách đăng nhập, hoặc từ chối) thêm cùng ngần ấy ngày (khiếu nại), rồi bỏ ảnh. Giữ dòng (mã, điểm, người duyệt) cho đối soát.
          {
            table: 'external_photo_claims',
            label: 'external_photo_claims.photos',
            set: Prisma.sql`"photos" = '{}'`,
            where: Prisma.sql`cardinality("photos") > 0 AND "state" IN ('HELD', 'CREDITED', 'VOIDED') AND "updatedAt" < ${finalClaimCutoff}`,
          },
        ];
      }
      case 'refresh_tokens':
        return [
          {
            table: 'refresh_tokens',
            where: Prisma.sql`(("revokedAt" IS NOT NULL AND "revokedAt" < ${cutoff}) OR "expiresAt" < ${cutoff})`,
          },
        ];
      case 'cashback_clicks':
        // Click còn giao dịch trỏ tới (mọi trạng thái) phải giữ: postback đến sau tìm click theo utmTraceId để cập nhật giao dịch PENDING,
        // và danh sách giao dịch của admin lấy sàn từ click. Giao dịch chỉ giữ clickId dạng chuỗi, không có khoá ngoại.
        return [
          {
            table: 'cashback_clicks',
            where: Prisma.sql`"clickedAt" < ${cutoff} AND NOT EXISTS (
              SELECT 1 FROM cashback_transactions t WHERE t."clickId" = cashback_clicks.id
            )`,
          },
        ];
      case 'support_chat':
        // Hội thoại giữ lại để mã của khách không đổi.
        return [
          { table: 'support_messages', where: Prisma.sql`"createdAt" < ${cutoff}` },
          { table: 'support_forwards', where: Prisma.sql`"createdAt" < ${cutoff}` },
          // Tombstone thu hồi chỉ cần vài ngày, không theo số ngày lưu tin cấu hình.
          {
            table: 'support_recall_tombstones',
            key: 'zaloMsgId',
            where: Prisma.sql`"createdAt" < ${new Date(now.getTime() - RECALL_TOMBSTONE_TTL_MS)}`,
          },
        ];
    }
  }

  /** Số dòng mà `deleteInBatches` sẽ đụng tới (cùng điều kiện `where`), đọc một lần, không sửa gì. */
  private async countMatching(c: Cleanup): Promise<number | 'timeout'> {
    const table = Prisma.raw(`"${c.table}"`);
    try {
      // COUNT(*) không LIMIT trên bảng lớn có thể chạy rất lâu và giữ kết nối: chặn bằng statement_timeout chỉ trong giao dịch đếm này (set_config(..., true) = SET LOCAL).
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(DRY_RUN_COUNT_TIMEOUT_MS)}, true)`;
        const rows = await tx.$queryRaw<Array<{ n: bigint | number }>>`SELECT COUNT(*) AS n FROM ${table} WHERE ${c.where}`;
        return Number(rows[0]?.n ?? 0);
      });
    } catch (err) {
      if (isStatementTimeout(err)) return 'timeout';
      throw err;
    }
  }

  private async deleteInBatches(
    c: Cleanup,
    batchSize: number,
    pauseMs: number,
    deadline: number,
  ): Promise<{ count: number; truncated: boolean }> {
    // Tên bảng và cột lấy từ danh sách cố định ở cleanups(), không bao giờ từ input ngoài.
    const table = Prisma.raw(`"${c.table}"`);
    const key = Prisma.raw(`"${c.key ?? 'id'}"`);
    let count = 0;
    for (;;) {
      const n = c.set
        ? await this.prisma.$executeRaw`
            UPDATE ${table} SET ${c.set} WHERE ${key} IN (SELECT ${key} FROM ${table} WHERE ${c.where} LIMIT ${batchSize})`
        : await this.prisma.$executeRaw`
            DELETE FROM ${table} WHERE ${key} IN (SELECT ${key} FROM ${table} WHERE ${c.where} LIMIT ${batchSize})`;
      count += n;
      if (n < batchSize) return { count, truncated: false };
      if (Date.now() >= deadline) return { count, truncated: true };
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
}
