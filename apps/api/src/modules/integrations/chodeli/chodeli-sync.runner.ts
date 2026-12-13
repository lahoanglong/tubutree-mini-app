import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../../common/cron-tz';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyAdmins } from '../../../common/notify-admins';
import { vnDateKey } from '../../../common/vn-time';
import { OPS_NOTICE_MAX, opsAlertLine } from '../../ops/ops-alert-line';
import { NotificationsService } from '../../notifications/notifications.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { ChodeliMenuClient } from './chodeli-client';
import { FOOD_SYNC_ENABLED_KEY, isOn } from './chodeli-flags';
import { ChodeliSyncError, ChodeliSyncService, type ChodeliSyncSummary } from './chodeli-sync.service';

/** 19:40 giờ VN: sau 19:30, lúc ERP Chợ Deli đã có giá mới trong ngày. Chạy lại cũng an toàn: lượt không đổi gì thì không ghi gì. */
export const CHODELI_SYNC_CRON = '0 40 19 * * *';
const LIST_CAP = 50;

/** Kết quả gọn cho admin: số đếm và mã sản phẩm/lý do, không có dữ liệu khách. */
export interface ChodeliSyncReport {
  mode: 'dry-run' | 'apply';
  written: { created: number; updated: number; deactivated: number };
  planned: { create: number; update: number; deactivate: number; reject: number; nameChangePending: number; missingImage: number; heldInactive: number };
  haltedReason: string | null;
  create: string[];
  update: string[];
  deactivate: string[];
  reject: { id: string | null; reason: string }[];
  /** Món bị TẮT vì giá (giá ERP tăng quá ngưỡng, hoặc feed có giá lẻ mà thiếu giá của món): cần người xem. Mã sản phẩm và lý do, không có dữ liệu khách. */
  heldOff?: { sku: string; reason: string }[];
}

export function toReport(s: ChodeliSyncSummary): ChodeliSyncReport {
  const p = s.plan;
  return {
    mode: s.mode,
    written: s.written,
    planned: { create: p.create.length, update: p.update.length, deactivate: p.deactivate.length, reject: p.reject.length, nameChangePending: p.nameChangePending.length, missingImage: p.missingImage.length, heldInactive: p.heldInactive.length },
    haltedReason: p.haltedReason,
    create: p.create.slice(0, LIST_CAP).map((c) => c.sku),
    update: p.update.slice(0, LIST_CAP).map((u) => u.sku),
    deactivate: p.deactivate.slice(0, LIST_CAP).map((d) => d.sku),
    reject: p.reject.slice(0, LIST_CAP).map((r) => ({ id: r.externalId, reason: r.reason })),
    heldOff: p.deactivate.filter((d) => d.reason !== 'MISSING_FROM_FEED').slice(0, LIST_CAP).map((d) => ({ sku: d.sku, reason: d.reason })),
  };
}

/**
 * Chạy đồng bộ thực đơn Chợ Deli → khu thực phẩm Tubu từ trong API: lịch hằng ngày và nút chạy tay của admin. Cùng ChodeliSyncService với dòng lệnh
 * (dry-run mặc định, `apply` cần cờ `food.sync.enabled` bật). Chợ Deli chỉ bị ĐỌC.
 */
@Injectable()
export class ChodeliSyncRunner {
  private readonly logger = new Logger(ChodeliSyncRunner.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  private branchCode(): string {
    return (process.env.CHODELI_BRANCH_CODE ?? '').trim();
  }

  async run(apply: boolean): Promise<ChodeliSyncReport> {
    const branch = this.branchCode();
    if (!branch) throw new ChodeliSyncError('storefront_not_set', 'CHODELI_BRANCH_CODE chưa đặt trên máy chủ');
    const service = new ChodeliSyncService(this.prisma, { get: <T>(k: string, fb?: T) => this.config.get<T>(k, fb as T) }, new ChodeliMenuClient(process.env.CHODELI_BASE_URL));
    return toReport(await service.run({ apply, branchCode: branch }));
  }

  @Cron(CHODELI_SYNC_CRON, { name: 'chodeli.food-sync', timeZone: CRON_TZ })
  @TrackCron()
  async daily(): Promise<void> {
    if (!isOn(await this.config.get<unknown>(FOOD_SYNC_ENABLED_KEY, false))) return markCronSkipped('DISABLED');
    if (!this.branchCode()) return markCronSkipped('NOT_CONFIGURED');
    try {
      const r = await this.run(true);
      this.logger.log(`chodeli sync: tạo ${r.written.created}, sửa ${r.written.updated}, tắt ${r.written.deactivated}, từ chối ${r.planned.reject}`);
      await this.alertHeldOff(r);
    } catch (err) {
      this.logger.error(`chodeli sync lỗi: ${err instanceof Error ? err.message : 'không rõ'}`);
      throw err;
    }
  }

  /** Món bị tắt vì giá: báo hộp thư admin (một lần mỗi ngày). Không báo được thì chỉ ghi log, không làm hỏng lượt đã ghi. */
  private async alertHeldOff(r: ChodeliSyncReport): Promise<void> {
    const held = r.heldOff ?? [];
    if (r.mode !== 'apply' || held.length === 0) return;
    try {
      const title = 'Thực phẩm: món bị tắt vì giá';
      const skus = held.slice(0, 3).map((h) => h.sku.replace(/^CDL-/, '')).join(', ');
      const summary = opsAlertLine({
        name: title,
        detail: `${held.length} món (${skus}${held.length > 3 ? '…' : ''}): giá ERP tăng quá ngưỡng hoặc thiếu giá lẻ`,
        where: 'Admin › Đồng bộ thực đơn Chợ Deli',
        max: OPS_NOTICE_MAX - title.length - 2,
      });
      await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        { template: 'OPS_HEALTH_ALERT', subject: 'món thực phẩm bị tắt vì giá', dedupeKey: `food-sync-held:${vnDateKey()}`, data: () => ({ title, summary }) },
      );
    } catch (err) {
      this.logger.warn(`Không báo được admin về món bị tắt vì giá: ${err instanceof Error ? err.message : 'không rõ'}`);
    }
  }
}
