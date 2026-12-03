import { Controller, Get, Query } from '@nestjs/common';
import type { CohortRepeatRowDTO, FunnelDailyDTO } from '@tubutree/shared-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { COHORT_LOOKBACK_MONTHS } from './analytics-aggregation.service';
import { cohortRowView, funnelDailySince, funnelDailyView } from './analytics-snapshot-view';
import { LaunchWatchService } from './launch-watch.service';
import { PurchaseFunnelService } from './purchase-funnel.service';
import { couponAbuseReport } from './coupon-abuse-report';

@Roles('ADMIN')
@Controller('admin/analytics')
export class AnalyticsAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly launchWatch: LaunchWatchService,
    private readonly purchaseFunnel: PurchaseFunnelService,
  ) {}

  /** Chỉ số tổng hợp (không có thông tin cá nhân) để theo dõi tuần đầu sau launch: phễu Đổi rác, chống gian lận, đơn thứ hai. */
  @Get('launch-watch')
  launchWatchSnapshot() {
    return this.launchWatch.getSnapshot();
  }

  /** Phễu mua theo phiên (web và Mini App) cho 72 giờ / 7 ngày / 30 ngày: chỉ số đếm, không có định danh khách. */
  @Get('purchase-funnel')
  purchaseFunnelSnapshot() {
    return this.purchaseFunnel.getSnapshot();
  }

  /** Báo cáo nghi một người dùng mã nhiều tài khoản (tubu-w125): chỉ đọc, từ sự kiện `coupon_abuse_flag` máy chủ ghi. Có mã người dùng nội bộ, không có SĐT/địa chỉ. */
  @Get('coupon-abuse')
  couponAbuse(@Query('days') days?: string) {
    return couponAbuseReport(this.prisma, days);
  }

  @Get('retention-daily')
  async retentionDaily(@Query('days') days = '30') {
    const n = Math.min(90, Math.max(1, Number(days) || 30));
    const since = new Date();
    since.setUTCDate(since.getUTCDate() - n);
    const rows = await this.prisma.retentionDailySnapshot.findMany({
      where: { date: { gte: since } },
      orderBy: { date: 'asc' },
    });
    // Prisma Decimal (decimal.js) serialize qua JSON.stringify ra STRING (toJSON = valueOf trả
    // string), không phải number — trả thẳng rows thì FE gọi `.toFixed()` trên chuỗi sẽ crash.
    // Ép về number ở đây để khớp interface RetentionDailyRow (ordersPerBuyerMtd: number) bên FE.
    return rows.map((r) => ({ ...r, ordersPerBuyerMtd: Number(r.ordersPerBuyerMtd) }));
  }

  /** Cohort tháng (khách mua lần đầu trong tháng) và % đặt đơn thứ 2 trong 30/60/90 ngày, tháng mới nhất trước. Job 03:00 ghi. */
  @Get('cohort-repeat')
  async cohortRepeat(@Query('months') months = '12'): Promise<CohortRepeatRowDTO[]> {
    const n = Math.min(COHORT_LOOKBACK_MONTHS, Math.max(1, Number(months) || 12));
    const rows = await this.prisma.cohortRepeatSnapshot.findMany({ orderBy: { cohortMonth: 'desc' }, take: n });
    return rows.map(cohortRowView);
  }

  /** Phễu mua đã chốt theo từng ngày VN (giữ được sau khi sự kiện thô bị dọn), ngày tăng dần. */
  @Get('funnel-daily')
  async funnelDaily(@Query('days') days = '30'): Promise<FunnelDailyDTO[]> {
    const n = Math.min(90, Math.max(1, Number(days) || 30));
    const rows = await this.prisma.funnelDailySnapshot.findMany({
      where: { date: { gte: funnelDailySince(n) } },
      orderBy: { date: 'asc' },
      select: { date: true, step: true, entrySource: true, count: true },
    });
    return funnelDailyView(rows);
  }
}
