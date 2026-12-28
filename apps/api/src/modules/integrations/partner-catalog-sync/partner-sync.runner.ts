import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../../common/cron-tz';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';
import { notifyAdmins } from '../../../common/notify-admins';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { vnDateKey } from '../../../common/vn-time';
import { PrismaService } from '../../../prisma/prisma.service';
import { CatalogService } from '../../catalog/catalog.service';
import { HomeService } from '../../catalog/home.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { OPS_NOTICE_MAX, opsAlertLine } from '../../ops/ops-alert-line';
import { SystemConfigService } from '../../system-config/system-config.service';
import { ChodeliMenuClient } from '../chodeli/chodeli-client';
import { PARTNER_SYNC_ENABLED_KEY, PARTNER_SYNC_FULL_KEY, partnerSyncOn } from './partner-sync.flags';
import type { PartnerFeed, PartnerSource } from './partner-sync.plan';
import { PartnerSyncError, PartnerSyncService, type PartnerSyncOptions, type PartnerSyncReport } from './partner-sync.service';
import { fetchChodeliFeed, fetchLvebFeed, lvebFetchText } from './partner-sync.sources';

/** 19:50 giờ VN: sau lúc ERP có giá DAILY mới (19:30). */
export const PARTNER_SYNC_CHODELI_CRON = '0 50 19 * * *';
/** 05:30 giờ VN: trước giờ mở bán hoa, lúc web LVEB vắng khách. */
export const PARTNER_SYNC_LVEB_CRON = '0 30 5 * * *';
export const PARTNER_SOURCES: readonly PartnerSource[] = ['chodeli', 'lveb'];

export interface PartnerSyncRunView {
  id: string;
  mode: string;
  trigger: string;
  status: string;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  report: PartnerSyncReport | null;
}

export interface PartnerSyncOverview {
  enabled: boolean;
  /** true: chỉ khớp giá món đã có (mặc định). */
  priceOnly: boolean;
  /** `missingEnv`: tên biến môi trường nguồn cần mà máy chủ chưa đặt (chỉ tên, không giá trị). */
  sources: { source: PartnerSource; missingEnv: string[]; latest: PartnerSyncRunView | null; lastApply: PartnerSyncRunView | null }[];
  run: PartnerSyncRunView | null;
}

const SOURCE_ENV: Record<PartnerSource, readonly string[]> = { chodeli: ['CHODELI_BASE_URL', 'CHODELI_BRANCH_CODE'], lveb: [] };
const missingEnv = (source: PartnerSource): string[] => SOURCE_ENV[source].filter((k) => (process.env[k] ?? '').trim() === '');

function assertSourceConfigured(source: PartnerSource): void {
  const missing = missingEnv(source);
  if (missing.length > 0) throw new PartnerSyncError('source_not_configured', `Máy chủ thiếu biến ${missing.join(', ')}`);
}

const RUN_SELECT = { id: true, mode: true, trigger: true, status: true, error: true, startedAt: true, finishedAt: true, report: true } as const;

/**
 * Lịch tự chạy và nút "Đồng bộ ngay" của đồng bộ danh mục đối tác. Cả hai cần cờ `catalog.partner_sync.enabled` để GHI; xem thử luôn được.
 * Nút admin chỉ mở lượt rồi trả mã lượt ngay (lượt LVEB đọc vài trăm trang web, quá lâu cho một yêu cầu HTTP); trang admin hỏi lại kết quả.
 */
@Injectable()
export class PartnerSyncRunner {
  private readonly logger = new Logger(PartnerSyncRunner.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  service(): PartnerSyncService {
    return new PartnerSyncService(this.prisma, { get: <T>(k: string, fb?: T) => this.config.get<T>(k, fb as T) }, (source) => this.fetchFeed(source));
  }

  private async fetchFeed(source: PartnerSource): Promise<PartnerFeed> {
    if (source === 'lveb') return fetchLvebFeed(lvebFetchText());
    assertSourceConfigured(source);
    return fetchChodeliFeed(new ChodeliMenuClient(process.env.CHODELI_BASE_URL), (process.env.CHODELI_BRANCH_CODE ?? '').trim());
  }

  /** Mở lượt (lỗi cờ/đang chạy ném ngay cho admin thấy), chạy phần còn lại ở nền. */
  async start(source: PartnerSource, opts: PartnerSyncOptions, actorId: string): Promise<{ runId: string }> {
    assertSourceConfigured(source);
    const svc = this.service();
    if (opts.apply && opts.confirmRunId) await svc.confirmedSkus(source, opts.confirmRunId);
    const runId = await svc.claim(source, opts.apply ? 'apply' : 'dry-run', 'admin', actorId);
    void svc
      .execute(runId, source, { ...opts, actorId })
      .then((r) => this.afterRun(r))
      .catch((err: unknown) => this.logger.warn(`partner sync ${source} (admin) lỗi: ${safeErrorText(err)}`));
    return { runId };
  }

  async overview(runId?: string): Promise<PartnerSyncOverview> {
    const enabled = partnerSyncOn(await this.config.get<unknown>(PARTNER_SYNC_ENABLED_KEY, false));
    const priceOnly = !partnerSyncOn(await this.config.get<unknown>(PARTNER_SYNC_FULL_KEY, false));
    const run = runId ? await this.prisma.partnerCatalogSyncRun.findUnique({ where: { id: runId }, select: RUN_SELECT }) : null;
    const sources = await Promise.all(
      PARTNER_SOURCES.map(async (source) => {
        const [latest, lastApply] = await Promise.all([
          this.prisma.partnerCatalogSyncRun.findFirst({ where: { source }, orderBy: { startedAt: 'desc' }, select: RUN_SELECT }),
          this.prisma.partnerCatalogSyncRun.findFirst({ where: { source, mode: 'apply', status: 'DONE' }, orderBy: { startedAt: 'desc' }, select: RUN_SELECT }),
        ]);
        return { source, missingEnv: missingEnv(source), latest: latest && view(latest), lastApply: lastApply && view(lastApply) };
      }),
    );
    return { enabled, priceOnly, sources, run: run && view(run) };
  }

  @Cron(PARTNER_SYNC_CHODELI_CRON, { name: 'partner-sync.chodeli', timeZone: CRON_TZ })
  @TrackCron()
  async chodeliDaily(): Promise<void> {
    await this.daily('chodeli');
  }

  @Cron(PARTNER_SYNC_LVEB_CRON, { name: 'partner-sync.lveb', timeZone: CRON_TZ })
  @TrackCron()
  async lvebDaily(): Promise<void> {
    await this.daily('lveb');
  }

  async daily(source: PartnerSource): Promise<void> {
    if (!partnerSyncOn(await this.config.get<unknown>(PARTNER_SYNC_ENABLED_KEY, false))) return markCronSkipped('DISABLED');
    let report: PartnerSyncReport;
    try {
      report = await this.service().run(source, { apply: true }, 'cron');
    } catch (err) {
      if (err instanceof PartnerSyncError && (err.code === 'already_running' || err.code === 'other_sync_on' || err.code === 'sync_disabled')) return markCronSkipped(err.code.toUpperCase());
      this.logger.error(`partner sync ${source} lỗi: ${safeErrorText(err)}`);
      await this.alert(source, `lượt tự chạy lỗi, chưa ghi gì (${safeErrorText(err).slice(0, 80)})`);
      throw err;
    }
    this.afterRun(report);
    const parts: string[] = [];
    const { short } = report.feed;
    if (short) parts.push(`nguồn chỉ còn ${short.now} món có giá, lượt trước ${short.before}, nên chưa ghi giá món nào`);
    else if (report.feed.baseline === null && report.planned.missing) parts.push(`lượt đầu, chưa có lượt trước để so: ${report.planned.missing} món không có giá ở nguồn`);
    if (report.halted.includes('TOO_MANY_HIDES')) parts.push(`${report.planned.hideBlocked} món vắng ở nguồn, quá ngưỡng nên chưa ẩn món nào`);
    if (report.halted.includes('TOO_MANY_CREATES')) parts.push(`${report.planned.createBlocked} món mới, quá ngưỡng nên chưa tạo món nào`);
    if (report.halted.includes('TOO_MANY_PRICES')) parts.push(`${report.planned.priceBlocked} món đổi giá cùng lúc, quá ngưỡng nên chưa đổi giá món nào`);
    if (report.halted.includes('EMPTY_FEED')) parts.push(report.priceOnly ? 'nguồn không trả giá món nào nên chưa đổi giá' : 'nguồn trả danh mục trống nên chưa ẩn món nào');
    else if (report.halted.includes('FEED_INCOMPLETE') && !(short && report.priceOnly))
      parts.push(`nguồn đọc chưa trọn (${feedErrorText(report.feed)}) nên ${report.priceOnly ? 'có món chưa được khớp giá' : 'chưa ẩn món nào'}`);
    if (report.planned.reject > 0) {
      const refs = report.samples.reject.slice(0, 3).map((r) => r.ref);
      parts.push(`${report.planned.reject} dòng giữ nguyên (giá lệch quá 5 lần, đổi đơn vị, mã trùng…)${refs.length > 0 ? `: ${refs.join(', ')}` : ''}`);
    }
    // Đứng cuối vì tin bị cắt ở 200 ký tự; món đã báo thì không báo lại, số đang chờ có ở thẻ Đồng bộ đối tác.
    if (report.planned.photoNew) parts.push(`thêm ${report.planned.photoNew} món ERP không gửi ảnh, bấm "Đồng bộ ngay" để xem tên và chọn gỡ hay giữ`);
    if (parts.length > 0) await this.alert(source, parts.join('; '));
  }

  private afterRun(r: PartnerSyncReport): void {
    const w = r.written;
    this.logger.log(
      `partner sync ${r.source} ${r.mode}: kế hoạch giá ${r.planned.price}, tồn +${r.planned.stockUp}/-${r.planned.stockOut}, mới ${r.planned.create}, ẩn ${r.planned.hide}, hiện lại ${r.planned.unhide}, nhận mã ${r.planned.adopt}, bỏ ${r.planned.reject}` +
        (r.mode === 'apply' ? `; đã ghi giá ${w.price}, tồn ${w.stock}, mới ${w.create}, ẩn ${w.hide}, hiện lại ${w.unhide}, nhận mã ${w.adopt}, đổi ảnh ${w.photo ?? 0}, va chạm ${w.conflict}` : '') +
        (r.halted.length ? `; dừng ${r.halted.join(',')}` : ''),
    );
    if (r.mode === 'apply' && w.price + w.stock + w.create + w.hide + w.unhide + w.adopt + (w.clearSale ?? 0) + (w.photo ?? 0) > 0) this.invalidateListings();
  }

  /** Danh sách/Trang chủ giữ bộ đệm vài chục giây: món vừa ẩn/đổi giá thì dựng lại ngay. Lấy lười qua ModuleRef để không kéo vòng import. */
  private invalidateListings(): void {
    const steps: Array<[string, () => void]> = [
      ['CatalogService', () => this.moduleRef?.get(CatalogService, { strict: false }).invalidateCategoryCache()],
      ['HomeService', () => this.moduleRef?.get(HomeService, { strict: false }).invalidateStatic()],
    ];
    for (const [name, run] of steps) {
      try {
        run();
      } catch {
        this.logger.debug(`Không có ${name} để xoá bộ đệm; bộ đệm tự hết hạn.`);
      }
    }
  }

  private async alert(source: PartnerSource, detail: string): Promise<void> {
    try {
      const title = source === 'chodeli' ? 'Đồng bộ Chợ Deli cần xem' : 'Đồng bộ Hoa LVEB cần xem';
      const summary = opsAlertLine({ name: title, detail, where: 'Admin › Cấu hình › Đồng bộ đối tác', max: OPS_NOTICE_MAX - title.length - 2 });
      await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        { template: 'OPS_HEALTH_ALERT', subject: title, dedupeKey: `partner-sync:${source}:${vnDateKey()}`, data: () => ({ title, summary }) },
      );
    } catch (err) {
      this.logger.warn(`Không báo được admin về đồng bộ ${source}: ${safeErrorText(err)}`);
    }
  }
}

/** Tin báo ngắn nên chỉ nêu trang đầu, bỏ tên miền; đủ danh sách nằm trong báo cáo lượt. */
function feedErrorText({ errors, errorCount }: PartnerSyncReport['feed']): string {
  const first = errors?.[0];
  if (!first) return 'trang lỗi hoặc dòng sai khuôn';
  const others = (errorCount ?? errors.length) - 1;
  return `${first.url.replace(/^https?:\/\/[^/]+/, '')}: ${first.reason}${others > 0 ? `, và ${others} trang khác` : ''}`;
}

function view(r: { id: string; mode: string; trigger: string; status: string; error: string | null; startedAt: Date; finishedAt: Date | null; report: unknown }): PartnerSyncRunView {
  return { ...r, startedAt: r.startedAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null, report: (r.report as PartnerSyncReport | null) ?? null };
}
