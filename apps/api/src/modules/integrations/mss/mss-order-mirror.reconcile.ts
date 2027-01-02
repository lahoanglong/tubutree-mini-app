import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../../common/cron-tz';
import { runExclusive } from '../../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { isMssConfigured, readMssEnv } from './mss-config';
import { MSS_ORDER_MIRROR_KEY } from './mss-flag-keys';
import { MssOrderMirrorRecorder } from './mss-order-mirror.recorder';
import { safeErrorText } from '../../../common/prisma-log-safe';

/** Số đơn touch bù tối đa mỗi lượt. */
export const MIRROR_RECONCILE_CAP = 100;
/**
 * Hàng chờ (PENDING) tối đa khi bù: sender chỉ gửi 20 dòng/phút, nếu bù 200 dòng/phút thì đơn thật mới đặt phải xếp sau cả đống bù hàng giờ.
 * Số dòng được bù mỗi lượt = min(trần, MAX_PENDING - số PENDING hiện có); hàng chờ đầy thì chờ lượt sau.
 */
export const MIRROR_RECONCILE_MAX_PENDING = 100;
/** Dòng DEAD `retries_exhausted` (MSS tắt/lỗi khoá lúc đó) thử lại sau chừng này giờ kể từ lần chết, để đơn không đổi nữa vẫn được gửi khi MSS sống lại. */
export const MIRROR_RECONCILE_DEAD_RETRY_HOURS = 6;
/** Đơn chưa có dòng outbox chỉ được bù nếu tạo trong chừng này ngày (đi theo chỉ mục createdAt); lịch sử cũ hơn không tự đổ sang MSS. */
export const MIRROR_RECONCILE_LOOKBACK_DAYS = 14;
const SWEEP_EVERY_MINUTES = 5;

/**
 * Đối soát bản sao đơn sang MSS (W343d). Lần touch có thể mất (lỗi DB sau commit, process chết giữa chừng) hoặc không được ghi vì cờ đang
 * tắt; không có job này thì đơn đó lệch MSS vĩnh viễn tới lần đổi sau. Job tìm hai loại đơn rồi gọi `MssOrderMirrorRecorder.touch` (cùng
 * câu upsert, cùng sequence), không tự gửi gì:
 *  1. đơn đã có dòng outbox mà `orders.updatedAt` mới hơn bản sender đã xử lý (`syncedOrderUpdatedAt`, ghi cả khi SENT, SKIPPED, DEAD), và dòng
 *     DEAD `retries_exhausted` đã nằm quá 6 giờ (MSS từng tắt). Dòng PENDING/SENDING bỏ qua vì sender sẽ gửi bản mới nhất lúc đọc đơn;
 *  2. đơn tạo trong cửa sổ lookback mà chưa có dòng nào (mất touch lúc đặt đơn, hoặc đặt lúc cờ tắt).
 * Không bù đơn của tài khoản đã xoá/ẩn danh (`users.metadata.anonymizedAt`): SĐT khách vãng lai còn trên đơn không được đẩy sang MSS lần đầu sau khi xoá.
 * Chạy mỗi 5 phút và ngay khi thấy cờ bật (khởi động hoặc bật lại); chạm trần thì lượt kế tiếp quét tiếp. Cờ tắt hoặc thiếu biến MSS: không làm gì.
 */
@Injectable()
export class MssOrderMirrorReconciler {
  private readonly logger = new Logger(MssOrderMirrorReconciler.name);
  private running = false;
  private flagWasOn = false;
  private more = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly recorder: MssOrderMirrorRecorder,
  ) {}

  @Cron('* * * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async tick(): Promise<void> {
    if (this.running) {
      markCronSkipped('RUNNING');
      return;
    }
    this.running = true;
    try {
      const now = new Date();
      const flagOn = (await this.config.get<unknown>(MSS_ORDER_MIRROR_KEY, false)) === true;
      if (!this.shouldSweep(flagOn, now)) return;
      const run = await runExclusive(this.prisma, 'cron:mss.order_mirror_reconcile', () => this.runOnce(now));
      if (!run.acquired) {
        markCronSkipped('LOCKED');
        return;
      }
      if (run.value.touched > 0) this.logger.log(`mss_order_mirror_reconcile ${JSON.stringify(run.value)}`);
    } catch (err) {
      this.logger.error(`Đối soát phản chiếu đơn MSS lỗi: ${safeErrorText(err)}`);
    } finally {
      this.running = false;
    }
  }

  /** Quét khi: lần đầu thấy cờ bật (khởi động hoặc bật lại), lượt trước chạm trần, hoặc tới mốc 5 phút. Cờ tắt thì quên trạng thái "đã bật". */
  shouldSweep(flagOn: boolean, now: Date): boolean {
    if (!flagOn) {
      this.flagWasOn = false;
      return false;
    }
    const first = !this.flagWasOn;
    this.flagWasOn = true;
    return first || this.more || now.getUTCMinutes() % SWEEP_EVERY_MINUTES === 0;
  }

  /** Lượt sau quét tiếp không đợi mốc 5 phút. */
  markMore(): void {
    this.more = true;
  }

  async runOnce(now: Date): Promise<{ touched: number; capped: boolean }> {
    if ((await this.config.get<unknown>(MSS_ORDER_MIRROR_KEY, false)) !== true || !isMssConfigured(readMssEnv())) return { touched: 0, capped: false };
    // Chỉ xoá yêu cầu "quét tiếp" khi lượt thật sự chạy (đã giữ khoá cron), không phải lúc quyết định.
    this.more = false;
    const pendingRows = await this.prisma.$queryRaw<{ n: bigint | number }[]>`SELECT count(*) AS n FROM "mss_order_mirror_outbox" WHERE "status" = 'PENDING'`;
    const cap = Math.min(MIRROR_RECONCILE_CAP, MIRROR_RECONCILE_MAX_PENDING - Number(pendingRows[0]?.n ?? 0));
    if (cap <= 0) {
      this.markMore();
      return { touched: 0, capped: true };
    }
    const deadRetryBefore = new Date(now.getTime() - MIRROR_RECONCILE_DEAD_RETRY_HOURS * 3_600_000);
    const changed = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT o."id" FROM "mss_order_mirror_outbox" m JOIN "orders" o ON o."id" = m."orderId" JOIN "users" u ON u."id" = o."userId"
      WHERE o."backendRoute" <> 'MSS' AND u."metadata"->>'anonymizedAt' IS NULL
        AND ((m."status" IN ('SENT', 'DEAD', 'SKIPPED')
              AND o."updatedAt" > COALESCE(m."syncedOrderUpdatedAt", CASE WHEN m."status" = 'SENT' THEN m."sentAt" ELSE m."updatedAt" END))
          OR (m."status" = 'DEAD' AND m."lastError" = 'retries_exhausted' AND m."updatedAt" < ${deadRetryBefore}))
      ORDER BY m."updatedAt" ASC LIMIT ${cap}`;
    const ids = new Set(changed.map((r) => r.id));
    if (ids.size < cap) {
      const cutoff = new Date(now.getTime() - MIRROR_RECONCILE_LOOKBACK_DAYS * 86_400_000);
      const missing = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT o."id" FROM "orders" o JOIN "users" u ON u."id" = o."userId"
        WHERE o."createdAt" > ${cutoff} AND o."backendRoute" <> 'MSS' AND NOT o."isTest" AND u."metadata"->>'anonymizedAt' IS NULL
          AND NOT EXISTS (SELECT 1 FROM "mss_order_mirror_outbox" m WHERE m."orderId" = o."id")
        ORDER BY o."createdAt" ASC LIMIT ${cap - ids.size}`;
      for (const r of missing) ids.add(r.id);
    }
    let touched = 0;
    for (const id of ids) {
      if ((await this.recorder.touch(id)) === 'recorded') touched++;
    }
    const capped = ids.size >= cap;
    if (capped) {
      this.markMore();
      this.logger.warn(`Đối soát phản chiếu đơn MSS chạm trần ${cap} đơn/lượt (hàng chờ còn chỗ), lượt kế tiếp quét tiếp`);
    }
    return { touched, capped };
  }
}
