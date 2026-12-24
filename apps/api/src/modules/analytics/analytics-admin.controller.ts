import { Controller, Get, Query } from '@nestjs/common';
import { FUNNEL_SOURCE_DIMENSIONS, type CohortRepeatRowDTO, type FunnelDailyDTO, type FunnelSourceDimension } from '@tubutree/shared-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { COHORT_LOOKBACK_MONTHS } from './analytics-aggregation.service';
import { cohortRowView, funnelDailySince, funnelDailyView } from './analytics-snapshot-view';
import { LaunchWatchService } from './launch-watch.service';
import { PurchaseFunnelService, WINDOWS, type Window } from './purchase-funnel.service';
import { couponAbuseReport } from './coupon-abuse-report';
import { ZoneCheckoutFunnelService } from './zone-checkout-funnel';

@Roles('ADMIN')
@Controller('admin/analytics')
export class AnalyticsAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly launchWatch: LaunchWatchService,
    private readonly purchaseFunnel: PurchaseFunnelService,
    private readonly zoneFunnel: ZoneCheckoutFunnelService,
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

  /**
   * Phễu mua chia theo kênh vào (`by=source` nguồn chạm đầu | `by=campaign` chiến dịch | `by=link` link người bán gửi tay) cho một cửa sổ
   * (`window=h72|d7|d30`). Chỉ đọc, chỉ số đếm; tham số lạ rơi về `d7` và `source` thay vì trả 400 (thẻ admin luôn có số để xem).
   */
  @Get('funnel-by-source')
  purchaseFunnelBySource(@Query('window') window?: string, @Query('by') by?: string) {
    const w: Window = (WINDOWS as readonly string[]).includes(window ?? '') ? (window as Window) : 'd7';
    if (by === 'link') return this.purchaseFunnel.getBySource(w, by);
    const d: FunnelSourceDimension = (FUNNEL_SOURCE_DIMENSIONS as readonly string[]).includes(by ?? '') ? (by as FunnelSourceDimension) : 'source';
    return this.purchaseFunnel.getBySource(w, d);
  }

  /** Số phiên bấm mở Mini App trên web, mở được và đặt được đơn, chia theo cách mở, cho một cửa sổ. Chỉ đọc, chỉ số đếm; cửa sổ lạ rơi về `d7`. */
  @Get('web-to-mini')
  webToMini(@Query('window') window?: string) {
    const w: Window = (WINDOWS as readonly string[]).includes(window ?? '') ? (window as Window) : 'd7';
    return this.purchaseFunnel.getWebToMini(w);
  }

  /**
   * Phễu thanh toán theo ba khu (Gia dụng, Thực phẩm, Hoa) cho một cửa sổ (`window=h72|d7|d30`): xem trang sản phẩm, thêm giỏ, có địa chỉ giao hợp lệ,
   * đặt xong đơn. Chỉ đọc, chỉ số đếm; cửa sổ lạ rơi về `d7`.
   */
  @Get('zone-funnel')
  zoneCheckoutFunnel(@Query('window') window?: string) {
    const w: Window = (WINDOWS as readonly string[]).includes(window ?? '') ? (window as Window) : 'd7';
    return this.zoneFunnel.get(w);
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
