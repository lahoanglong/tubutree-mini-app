import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { isMssConfigured, readMssEnv } from './mss-config';
import { MSS_ORDER_MIRROR_KEY } from './mss-flag-keys';

export type MirrorTouchOutcome = 'recorded' | 'flag_off' | 'not_configured' | 'error';

/**
 * Ghi "đơn này vừa đổi" cho luồng phản chiếu sang MSS (TB-48). Gọi SAU khi transaction đặt đơn / đổi trạng thái / nhận tiền đã commit,
 * không bao giờ từ trong transaction và không bao giờ ném: lỗi DB ở đây chỉ làm bản sao MSS chậm một nhịp, đơn khách không bị ảnh
 * hưởng. Cờ `mss.order_mirror_enabled` tắt (hoặc thiếu biến MSS) thì không ghi dòng nào.
 *
 * Một dòng mỗi đơn (unique orderId): lần đổi sau tăng `sequence` của cùng dòng bằng một câu upsert nguyên tử. Dòng đang SENDING giữ
 * SENDING (sender sẽ thấy `sequence` đã nhích và gửi lại bản mới nhất), dòng DEAD/SKIPPED/SENT được kéo về PENDING.
 */
@Injectable()
export class MssOrderMirrorRecorder {
  private readonly logger = new Logger(MssOrderMirrorRecorder.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async touch(orderId: string): Promise<MirrorTouchOutcome> {
    try {
      if ((await this.config.get<unknown>(MSS_ORDER_MIRROR_KEY, false)) !== true) return 'flag_off';
      if (!isMssConfigured(readMssEnv())) return 'not_configured';
      await this.prisma.$executeRaw`
        INSERT INTO "mss_order_mirror_outbox" ("id", "orderId", "orderCode", "sequence", "status", "attempts", "nextAttemptAt", "sentSequence", "createdAt", "updatedAt")
        SELECT ${randomUUID()}, o."id", o."code", 1, 'PENDING', 0, NOW(), 0, NOW(), NOW() FROM "orders" o WHERE o."id" = ${orderId}
        ON CONFLICT ("orderId") DO UPDATE SET
          "sequence" = "mss_order_mirror_outbox"."sequence" + 1,
          "status" = CASE WHEN "mss_order_mirror_outbox"."status" = 'SENDING' THEN 'SENDING' ELSE 'PENDING' END,
          "attempts" = CASE WHEN "mss_order_mirror_outbox"."status" = 'SENDING' THEN "mss_order_mirror_outbox"."attempts" ELSE 0 END,
          "nextAttemptAt" = CASE WHEN "mss_order_mirror_outbox"."status" = 'SENDING' THEN "mss_order_mirror_outbox"."nextAttemptAt" ELSE NOW() END,
          "updatedAt" = NOW()`;
      return 'recorded';
    } catch (err) {
      this.logger.warn(`Không ghi được dòng phản chiếu đơn MSS (order=${orderId}): ${err instanceof Error ? err.message : String(err)}`);
      return 'error';
    }
  }

  /** Nhiều đơn của một lần đặt (đơn tách theo nơi giao). Mỗi đơn độc lập, một đơn lỗi không chặn đơn khác. */
  async touchMany(orderIds: readonly string[]): Promise<void> {
    for (const id of orderIds) await this.touch(id);
  }
}
