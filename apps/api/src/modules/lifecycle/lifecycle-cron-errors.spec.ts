import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { CronAwareLogger } from '../../common/cron-run/cron-aware-logger';
import { setCronRunSink, type CronRunReport } from '../../common/cron-run/track-cron';
import { BrandFollowDigestService } from './brand-follow-digest.service';
import { CouponClaimExpiryService } from './coupon-claim-expiry.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';

/**
 * Hai cron hằng ngày bắt lỗi rồi chỉ ghi log (mẫu chung của repo). Log lỗi trong một lượt @TrackCron() làm lượt đó thành ERRORS:
 * cron_runs tăng consecutiveFailures và báo admin (OPS_CRON_FAILED), nên tab Sức khoẻ không xanh khi cron hỏng mỗi ngày.
 * Spec này giữ cho điều đó không bị mất khi ai đó sửa khối catch.
 */
describe('cron nhắc mã sắp hết hạn và bản tin nhãn: lỗi thật hiện thành ERRORS', () => {
  const reports: CronRunReport[] = [];
  beforeEach(() => {
    reports.length = 0;
    setCronRunSink({ record: (r) => void reports.push(r) });
    Logger.overrideLogger(new CronAwareLogger());
    jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });
  afterEach(() => {
    setCronRunSink(undefined);
    Logger.overrideLogger(['error']);
    jest.restoreAllMocks();
  });

  const failingConfig = () => ({ get: jest.fn().mockRejectedValue(new Error('db down')) }) as unknown as SystemConfigService;
  const deps = () => [{} as PrismaService, failingConfig(), {} as NotificationsService] as const;

  it('nhắc mã sắp hết hạn: lỗi giữa chừng → outcome ERRORS, có dòng lỗi, không phải OK', async () => {
    const svc = new CouponClaimExpiryService(...deps());
    expect(await svc.sendClaimExpiryNotices()).toEqual({ skipped: 'ERROR' });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ outcome: 'ERRORS', errorCount: 1 });
    expect(reports[0]!.errorLine).toContain('sendClaimExpiryNotices lỗi: db down');
  });

  it('bản tin nhãn theo dõi: lỗi giữa chừng → outcome ERRORS, có dòng lỗi, không phải OK', async () => {
    const svc = new BrandFollowDigestService(...deps());
    expect(await svc.sendDigests()).toEqual({ skipped: 'ERROR' });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ outcome: 'ERRORS', errorCount: 1 });
    expect(reports[0]!.errorLine).toContain('sendDigests lỗi: db down');
  });

  it('cờ tắt (chạy bình thường, không lỗi): SKIPPED, không tính là hỏng', async () => {
    const off = { get: jest.fn().mockResolvedValue(false) } as unknown as SystemConfigService;
    await new CouponClaimExpiryService({} as PrismaService, off, {} as NotificationsService).sendClaimExpiryNotices();
    await new BrandFollowDigestService({} as PrismaService, off, {} as NotificationsService).sendDigests();
    expect(reports.map((r) => r.outcome)).toEqual(['SKIPPED', 'SKIPPED']);
  });
});
