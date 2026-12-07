import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../../common/cron-tz';
import { runExclusive } from '../../../common/cron-leader/run-exclusive';
import { markCronSkipped, noteCronError, TrackCron } from '../../../common/cron-run/track-cron';
import { PrismaService } from '../../../prisma/prisma.service';
import { PACKING_PHOTOS_DAYS_KEY, PACKING_PHOTOS_ENABLED_KEY, PACKING_PHOTOS_PURGE_KEY } from '../../system-config/packing-photos';
import { SystemConfigService } from '../../system-config/system-config.service';
import { PackingStorage } from './packing-storage.service';

const DEFAULT_DAYS = 90;
export const PACKING_PHOTOS_MIN_DAYS = 30;
/** Ảnh tải lên dở (xin URL nhưng không bao giờ xác nhận) quá chừng này thì dọn. 7 ngày thay vì 1: nhân viên xác nhận muộn (mất mạng, mở lại máy) vẫn kịp. */
export const PACKING_PENDING_MAX_AGE_MS = 7 * 24 * 3_600_000;
/** Xác nhận từ chối dòng PENDING cũ hơn mức này, kém hạn dọn 1 ngày: dòng xác nhận được thì dọn không bao giờ chạm tới, nên không còn đua "xác nhận vừa qua HEAD, dọn vừa xoá tệp". */
export const PACKING_CONFIRM_MAX_AGE_MS = PACKING_PENDING_MAX_AGE_MS - 24 * 3_600_000;
export const PACKING_CLEANUP_BATCH = 100;
/** Trần số lô mỗi loại mỗi đêm (5.000 dòng): đủ gỡ tồn đọng mà không giữ khoá cron quá lâu. */
export const PACKING_CLEANUP_MAX_BATCHES = 50;
const DAY_MS = 24 * 3_600_000;

export interface PackingCleanupStats {
  purge: boolean;
  pendingFound: number;
  expiredFound: number;
  deleted: number;
  failed: number;
  firstError?: string;
  /** Công tắc xoá bị tắt giữa lúc đang chạy nên lượt dừng trước khi hết việc; chạy trọn thì không có trường này. */
  stoppedEarly?: boolean;
  /** Đã chạy hết trần số lô mà loại ảnh nào đó vẫn còn việc: đêm sau làm tiếp. */
  hitBatchCap?: boolean;
}

/** Số ngày giữ đọc từ cấu hình, kẹp xuống sàn 30: lỡ đặt 0/1 ngày thì không xoá sạch ảnh ngay đêm sau. Rác/không phải số: mặc định 90. */
export function packingRetentionDays(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : DEFAULT_DAYS;
  return Math.max(PACKING_PHOTOS_MIN_DAYS, n);
}

/**
 * Dọn ảnh đóng gói (TB-88, hạn lưu). Ảnh có thể lộ nhãn giao hàng của khách nên không giữ mãi. Chạy 04:50 mỗi đêm; cờ `retention.packing_photos_purge_enabled`
 * TẮT (mặc định) thì chỉ ĐẾM. Bật: xoá tệp trên kho trước, chỉ khi xoá được mới xoá dòng (lỗi kho → giữ dòng, đêm sau thử lại), theo lô giới hạn.
 * Dọn hai loại: (1) PENDING quá 7 ngày (không xác nhận), (2) UPLOADED quá số ngày giữ tính từ lúc xác nhận (kể cả ảnh đã ẩn).
 */
@Injectable()
export class PackingPhotoCleanupService {
  private readonly logger = new Logger(PackingPhotoCleanupService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PackingStorage,
    private readonly config: SystemConfigService,
  ) {}

  @Cron('50 4 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async tick(): Promise<void> {
    if (this.running) {
      markCronSkipped('RUNNING');
      return;
    }
    this.running = true;
    try {
      // Tính năng ảnh chưa từng bật thì không có gì để dọn.
      if ((await this.config.get<unknown>(PACKING_PHOTOS_ENABLED_KEY, false)) !== true && (await this.config.get<unknown>(PACKING_PHOTOS_PURGE_KEY, false)) !== true) return;
      if (!this.storage.isConfigured()) {
        markCronSkipped('NOT_CONFIGURED');
        return;
      }
      const run = await runExclusive(this.prisma, 'cron:packing.photo_cleanup', () => this.runOnce(new Date()));
      if (!run.acquired) {
        markCronSkipped('LOCKED');
        return;
      }
      if (run.value.hitBatchCap || run.value.stoppedEarly) {
        const why = [run.value.hitBatchCap ? 'hết trần số lô, còn việc cho đêm sau' : '', run.value.stoppedEarly ? 'dừng sớm vì công tắc xoá bị tắt giữa lúc chạy (chưa hết việc)' : ''].filter(Boolean).join('; ');
        this.logger.warn(`packing_photo_cleanup ${why}: ${JSON.stringify(run.value)}`);
      } else this.logger.log(`packing_photo_cleanup ${JSON.stringify(run.value)}`);
      if (run.value.failed > 0) {
        // Xoá tệp lỗi (vd. khoá R2 thiếu quyền xoá) phải làm cron đỏ, không để màn sức khoẻ vẫn xanh.
        const line = `Dọn ảnh đóng gói: ${run.value.failed} tệp không xoá được (${run.value.firstError ?? '?'})`;
        this.logger.error(line);
        noteCronError(line);
      }
    } catch (err) {
      this.logger.error(`Dọn ảnh đóng gói lỗi: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.running = false;
    }
  }

  private async readSettings(): Promise<{ purge: boolean; days: number }> {
    const purge = (await this.config.get<unknown>(PACKING_PHOTOS_PURGE_KEY, false)) === true;
    const days = packingRetentionDays(await this.config.get<unknown>(PACKING_PHOTOS_DAYS_KEY, DEFAULT_DAYS));
    return { purge, days };
  }

  private wheres(now: Date, days: number) {
    const pendingCutoff = new Date(now.getTime() - PACKING_PENDING_MAX_AGE_MS);
    const expiredCutoff = new Date(now.getTime() - days * DAY_MS);
    return {
      pendingWhere: { status: 'PENDING' as const, createdAt: { lt: pendingCutoff } },
      expiredWhere: { status: 'UPLOADED' as const, OR: [{ confirmedAt: { lt: expiredCutoff } }, { confirmedAt: null, createdAt: { lt: expiredCutoff } }] },
    };
  }

  async runOnce(now: Date): Promise<PackingCleanupStats> {
    const first = await this.readSettings();
    const { purge } = first;
    const stats: PackingCleanupStats = { purge, pendingFound: 0, expiredFound: 0, deleted: 0, failed: 0 };
    if (!purge) {
      const { pendingWhere, expiredWhere } = this.wheres(now, first.days);
      [stats.pendingFound, stats.expiredFound] = await Promise.all([this.prisma.packingPhoto.count({ where: pendingWhere }), this.prisma.packingPhoto.count({ where: expiredWhere })]);
      return stats;
    }
    for (const kind of ['pending', 'expired'] as const) {
      const field = kind === 'pending' ? 'pendingFound' : 'expiredFound';
      const failedIds: string[] = [];
      for (let batch = 0; batch < PACKING_CLEANUP_MAX_BATCHES; batch++) {
        // Xoá là không khôi phục được: công tắc và số ngày giữ đọc lại trước MỖI lô (lô đầu dùng giá trị vừa đọc), để chủ đổi giữa lúc đang chạy thì có hiệu lực ngay (công tắc còn được đọc lại trước từng dòng).
        const live = batch === 0 && kind === 'pending' ? first : await this.readSettings();
        if (!live.purge) return { ...stats, stoppedEarly: true };
        const w = this.wheres(now, live.days);
        const where = kind === 'pending' ? w.pendingWhere : w.expiredWhere;
        // Dòng xoá tệp lỗi được loại khỏi lô sau, để một dòng hỏng không chặn các dòng phía sau.
        const rows = await this.prisma.packingPhoto.findMany({
          where: failedIds.length ? { ...where, id: { notIn: failedIds } } : where,
          orderBy: { createdAt: 'asc' },
          take: PACKING_CLEANUP_BATCH,
          select: { id: true, objectKey: true },
        });
        stats[field] += rows.length;
        for (const row of rows) {
          // Xoá không khôi phục được: chủ tắt công tắc giữa lô thì dừng ngay ở dòng kế tiếp, không xoá nốt phần còn lại của lô.
          if ((await this.config.get<unknown>(PACKING_PHOTOS_PURGE_KEY, false)) !== true) return { ...stats, stoppedEarly: true };
          try {
            await this.storage.delete(row.objectKey);
          } catch (err) {
            stats.failed++;
            failedIds.push(row.id);
            stats.firstError ??= err instanceof Error ? err.message : String(err);
            continue;
          }
          // Chỉ xoá khi dòng vẫn ở đúng trạng thái đã chọn (đã xác nhận giữa chừng thì giữ).
          const res = await this.prisma.packingPhoto.deleteMany({ where: { id: row.id, status: where.status } });
          stats.deleted += res.count;
        }
        if (rows.length < PACKING_CLEANUP_BATCH) break;
        if (batch === PACKING_CLEANUP_MAX_BATCHES - 1) {
          // Lô thứ 50 vừa đầy chưa có nghĩa là còn việc: hỏi thêm một dòng cùng điều kiện (bỏ các dòng xoá lỗi) trước khi báo chạm trần.
          const more = await this.prisma.packingPhoto.findFirst({ where: failedIds.length ? { ...where, id: { notIn: failedIds } } : where, select: { id: true } });
          if (more) stats.hitBatchCap = true;
        }
      }
    }
    return stats;
  }
}
