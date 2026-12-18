import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../../common/cron-tz';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyAdmins } from '../../../common/notify-admins';
import { vnDateKey } from '../../../common/vn-time';
import { OPS_NOTICE_MAX, opsAlertLine } from '../../ops/ops-alert-line';
import { NotificationsService } from '../../notifications/notifications.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { ChodeliMenuClient } from './chodeli-client';
import {
  FOOD_MUAHO_ENABLED_KEY,
  FOOD_SYNC_ENABLED_KEY,
  FOOD_SYNC_SCHEDULE_KEY,
  isOn,
} from './chodeli-flags';
import { ChodeliMuaHoSyncService } from './chodeli-muaho-sync.service';
import {
  ChodeliSyncError,
  ChodeliSyncService,
  type ChodeliSyncSummary,
} from './chodeli-sync.service';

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
  /** Số dòng feed bị từ chối vì thiếu giá lẻ khi feed đã có `priceB2c`: feed null hàng loạt thì không món nào bán được, phải có người biết. */
  b2cMissing?: number;
  /** Số dòng feed bị từ chối vì giá lệch quá tỉ lệ trần (nghi đổi đơn vị): món giữ giá cũ và vẫn bán, nên phải có người biết. */
  priceJump?: number;
}

/** Từ chừng này dòng thiếu giá lẻ trở lên mới báo admin: một món mới chưa có giá lẻ không được gây một tin mỗi ngày. */
export const B2C_MISSING_ALERT_MIN = 5;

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
    heldOff: p.heldOff.slice(0, LIST_CAP),
    b2cMissing: p.reject.filter((r) => r.reason === 'PRICE_B2C_MISSING').length,
    priceJump: p.reject.filter((r) => r.reason === 'PRICE_JUMP').length,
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
    // Cần cả hai: cờ lịch riêng (mặc định tắt) và cờ ghi của đồng bộ. Cờ ghi một mình chỉ mở lệnh chạy tay.
    if (!isOn(await this.config.get<unknown>(FOOD_SYNC_SCHEDULE_KEY, false)) || !isOn(await this.config.get<unknown>(FOOD_SYNC_ENABLED_KEY, false))) return markCronSkipped('DISABLED');
    if (!this.branchCode()) return markCronSkipped('NOT_CONFIGURED');
    try {
      const r = await this.run(true);
      this.logger.log(`chodeli sync: tạo ${r.written.created}, sửa ${r.written.updated}, tắt ${r.written.deactivated}, từ chối ${r.planned.reject}`);
      await this.alertHeldOff(r);
    } catch (err) {
      this.logger.error(`chodeli sync lỗi: ${safeErrorText(err)}`);
      throw err;
    } finally {
      await this.runMuaHo();
    }
  }

  /**
   * Hàng Mua hộ đi sau thực đơn, cùng khoá gian hàng, thêm cờ riêng `food.muaho.enabled` (mặc định tắt). Lỗi ở đây không ném: thực đơn (nguồn giá của
   * đơn) không bao giờ hỏng theo; thay vào đó báo hộp thư admin như lượt thực đơn.
   */
  private async runMuaHo(): Promise<void> {
    if (!isOn(await this.config.get<unknown>(FOOD_MUAHO_ENABLED_KEY, false))) return;
    try {
      const service = new ChodeliMuaHoSyncService(
        this.prisma,
        { get: <T>(k: string, fb?: T) => this.config.get<T>(k, fb as T) },
        new ChodeliMenuClient(process.env.CHODELI_BASE_URL),
      );
      const s = await service.run({ apply: true, branchCode: this.branchCode() });
      const p = s.plan;
      this.logger.log(
        `chodeli mua-ho sync: tạo ${s.written.created}, sửa ${s.written.updated}, tắt ${s.written.deactivated}, từ chối ${p.reject.length}, sửa tay ${p.editedOnTubu.length}, vướng chữ ${p.claimsBlocked.length}${p.claimsBlocked.length > 0 ? ` (${p.claimsBlocked.slice(0, 5).map((b) => `${b.sku}:${b.action}`).join(', ')})` : ''}${p.haltedReason ? `, dừng tắt (${p.haltedReason})` : ''}`,
      );
      const held = p.deactivate.filter((d) => d.reason === 'PRICE_JUMP_HELD').map((d) => d.sku);
      const jumps = p.reject.filter((r) => r.reason === 'PRICE_JUMP').length;
      const parts: string[] = [];
      if (p.haltedReason === 'TOO_MANY_DEACTIVATIONS')
        parts.push('quá nhiều món rời danh mục nên chưa tắt món nào');
      else if (p.haltedReason === 'EMPTY_FEED')
        parts.push('danh mục Mua hộ ERP trống nên chưa tắt món nào');
      if (held.length > 0)
        parts.push(
          `${held.length} món (${held
            .slice(0, 3)
            .map((s) => s.replace(/^CDL-/, ''))
            .join(', ')}${held.length > 3 ? '…' : ''}) tắt vì ERP tăng giá quá ngưỡng`,
        );
      if (jumps > 0)
        parts.push(`${jumps} dòng giá lệch quá 5 lần bị bỏ, món giữ giá cũ và vẫn bán`);
      if (parts.length > 0) await this.alertMuaHo(parts.join('; '));
    } catch (err) {
      this.logger.error(`chodeli mua-ho sync lỗi: ${safeErrorText(err)}`);
      await this.alertMuaHo(`lượt đồng bộ lỗi, chưa ghi gì (${safeErrorText(err).slice(0, 80)})`);
    }
  }

  private async alertMuaHo(detail: string): Promise<void> {
    try {
      const title = 'Mua hộ: đồng bộ cần xem';
      const summary = opsAlertLine({
        name: title,
        detail,
        where: 'Admin › Đồng bộ thực đơn Chợ Deli',
        max: OPS_NOTICE_MAX - title.length - 2,
      });
      await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        {
          template: 'OPS_HEALTH_ALERT',
          subject: 'đồng bộ Mua hộ cần xem',
          dedupeKey: `food-muaho-sync:${vnDateKey()}`,
          data: () => ({ title, summary }),
        },
      );
    } catch (err) {
      this.logger.warn(`Không báo được admin về đồng bộ Mua hộ: ${safeErrorText(err)}`);
    }
  }

  /** Báo hộp thư admin (một lần mỗi ngày) khi lượt này có món bị tắt/giữ vì giá, lượt bị dừng, hoặc feed thiếu giá lẻ hàng loạt. Không báo được thì chỉ ghi log, không làm hỏng lượt đã ghi. */
  private async alertHeldOff(r: ChodeliSyncReport): Promise<void> {
    const held = r.heldOff ?? [];
    const b2cMissing = (r.b2cMissing ?? 0) >= B2C_MISSING_ALERT_MIN ? (r.b2cMissing ?? 0) : 0;
    const priceJump = r.priceJump ?? 0;
    if (r.mode !== 'apply' || (held.length === 0 && b2cMissing === 0 && priceJump === 0 && !r.haltedReason)) return;
    try {
      const stopped = r.haltedReason !== null;
      const title = stopped ? 'Thực phẩm: đồng bộ dừng, chưa tắt món nào' : held.length > 0 ? 'Thực phẩm: món bị tắt vì giá' : 'Thực phẩm: giá từ ERP cần xem';
      const skus = held.slice(0, 3).map((h) => h.sku.replace(/^CDL-/, '')).join(', ');
      const parts: string[] = [];
      if (r.haltedReason === 'TOO_MANY_DEACTIVATIONS') parts.push('quá nhiều món cần tắt nên dừng lượt');
      else if (r.haltedReason === 'EMPTY_FEED') parts.push('thực đơn ERP trống nên dừng lượt');
      else if (r.haltedReason === 'UNIDENTIFIED_ROWS') parts.push('feed có dòng không nhận dạng được nên dừng lượt');
      if (held.length > 0) parts.push(`${held.length} món (${skus}${held.length > 3 ? '…' : ''}) giá ERP tăng quá ngưỡng hoặc thiếu giá lẻ`);
      if (b2cMissing > 0) parts.push(`${b2cMissing} dòng feed thiếu giá lẻ`);
      if (priceJump > 0) parts.push(`${priceJump} dòng feed bị từ chối vì giá lệch quá 5 lần (nghi đổi đơn vị), món giữ giá cũ và vẫn bán`);
      const summary = opsAlertLine({
        name: title,
        detail: parts.join('; '),
        where: 'Admin › Đồng bộ thực đơn Chợ Deli',
        max: OPS_NOTICE_MAX - title.length - 2,
      });
      await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        { template: 'OPS_HEALTH_ALERT', subject: stopped ? 'đồng bộ thực phẩm dừng' : held.length > 0 ? 'món thực phẩm bị tắt vì giá' : 'giá thực phẩm từ ERP cần xem', dedupeKey: `food-sync-held:${vnDateKey()}`, data: () => ({ title, summary }) },
      );
    } catch (err) {
      this.logger.warn(`Không báo được admin về món bị tắt vì giá: ${safeErrorText(err)}`);
    }
  }
}
