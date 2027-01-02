import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { isMssConfigured, readMssEnv } from './mss-config';
import { MSS_ORDER_MIRROR_KEY } from './mss-flag-keys';
import { registerOrderMirrorTouch, unregisterOrderMirrorTouch } from './mss-order-mirror.touch';
import { safeErrorText } from '../../../common/prisma-log-safe';

/**
 * Số `sequence` đầu tiên của một dòng mới = số giây từ 2026-01-01. MSS chỉ nhận số lớn hơn số đã có (tối đa 2 tỉ): dòng bị xoá rồi tạo lại
 * (xoá tay rồi tạo lại) không quay về 1 để rồi bị MSS bỏ qua mãi, vì thời gian đã đi tiếp. Khôi phục DB từ bản sao cũ thì dòng cũ về cùng số cũ: MSS trả applied:false tới khi đơn đổi đủ lần. Lần đổi sau chỉ +1; tới 2 tỉ còn hàng chục năm.
 */
export function mirrorSequenceBase(now: number = Date.now()): number {
  return Math.max(1, Math.floor((now - Date.UTC(2026, 0, 1)) / 1000) + 1);
}

export type MirrorTouchOutcome = 'recorded' | 'flag_off' | 'not_configured' | 'error';

/**
 * Ghi "đơn này vừa đổi" cho luồng phản chiếu sang MSS (TB-48). Gọi SAU khi transaction đặt đơn / đổi trạng thái / nhận tiền đã commit,
 * không bao giờ từ trong transaction và không bao giờ ném: lỗi DB ở đây không ảnh hưởng đơn khách, nhưng lần đổi đó không vào hàng chờ; `MssOrderMirrorReconciler`
 * quét định kỳ đơn có `updatedAt` mới hơn bản đã gửi và touch bù (cả đơn đổi lúc cờ tắt). Cờ `mss.order_mirror_enabled` tắt (hoặc thiếu biến MSS) thì không ghi dòng nào.
 *
 * Một dòng mỗi đơn (unique orderId): lần đổi sau tăng `sequence` của cùng dòng bằng một câu upsert nguyên tử. Dòng đang SENDING giữ
 * SENDING (sender sẽ thấy `sequence` đã nhích và gửi lại bản mới nhất), dòng DEAD/SKIPPED/SENT được kéo về PENDING.
 */
@Injectable()
export class MssOrderMirrorRecorder implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(MssOrderMirrorRecorder.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  private readonly hook = (id: string) => this.touch(id);

  onModuleInit(): void {
    registerOrderMirrorTouch(this.hook);
  }

  /** Gỡ ở bước tắt cuối (sau khi HTTP server đã đóng): gỡ ở onModuleDestroy thì yêu cầu còn chạy lúc pm2 reload mất touch. */
  onApplicationShutdown(): void {
    unregisterOrderMirrorTouch(this.hook);
  }

  async touch(orderId: string): Promise<MirrorTouchOutcome> {
    try {
      if ((await this.config.get<unknown>(MSS_ORDER_MIRROR_KEY, false)) !== true) return 'flag_off';
      if (!isMssConfigured(readMssEnv())) return 'not_configured';
      await this.prisma.$executeRaw`
        INSERT INTO "mss_order_mirror_outbox" ("id", "orderId", "orderCode", "sequence", "status", "attempts", "nextAttemptAt", "sentSequence", "createdAt", "updatedAt")
        SELECT ${randomUUID()}, o."id", o."code", ${mirrorSequenceBase()}::int, 'PENDING', 0, (now() AT TIME ZONE 'UTC'), 0, (now() AT TIME ZONE 'UTC'), (now() AT TIME ZONE 'UTC') FROM "orders" o WHERE o."id" = ${orderId} AND NOT o."isTest"
        ON CONFLICT ("orderId") DO UPDATE SET
          "sequence" = "mss_order_mirror_outbox"."sequence" + 1,
          "status" = CASE WHEN "mss_order_mirror_outbox"."status" = 'SENDING' THEN 'SENDING' ELSE 'PENDING' END,
          "attempts" = CASE WHEN "mss_order_mirror_outbox"."status" = 'SENDING' THEN "mss_order_mirror_outbox"."attempts" ELSE 0 END,
          "nextAttemptAt" = CASE WHEN "mss_order_mirror_outbox"."status" = 'SENDING' THEN "mss_order_mirror_outbox"."nextAttemptAt" ELSE (now() AT TIME ZONE 'UTC') END,
          "updatedAt" = (now() AT TIME ZONE 'UTC')`;
      return 'recorded';
    } catch (err) {
      this.logger.warn(`Không ghi được dòng phản chiếu đơn MSS (order=${orderId}), job đối soát sẽ bù: ${safeErrorText(err)}`);
      return 'error';
    }
  }

  /** Nhiều đơn của một lần đặt (đơn tách theo nơi giao). Mỗi đơn độc lập, một đơn lỗi không chặn đơn khác. */
  async touchMany(orderIds: readonly string[]): Promise<void> {
    for (const id of orderIds) await this.touch(id);
  }
}
