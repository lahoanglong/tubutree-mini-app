import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { REVIEW_FUNNEL_ENABLED_KEY, REVIEW_FUNNEL_MAX_WEEKS } from './review-funnel';
import { loadCampaignWatch } from './campaign-watch';
import type { CustomerRefundKind, CustomerRefundStatus, PayoutStatus } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { vnDateKey } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import type { JwtPayload } from '@tubutree/shared-types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { seesFullOrderPhones } from './order-actor-transitions';
import { AdminService } from './admin.service';
import { ExportOrdersQuery } from './admin.controller';
import { orderItemCsvChunks } from './admin-order-items-export';
import { streamCsv } from './admin-export';
import { AdminReportsService } from './admin-reports.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { CART_ABANDON_DEFAULT_MAX_HOURS, CART_ABANDON_DEFAULT_MIN_HOURS, CART_ABANDON_MAX_HOURS_KEY, CART_ABANDON_MIN_HOURS_KEY } from '../lifecycle/remarketing.service';
import { IsCalendarDate } from '../../common/calendar-date';
import { EXPORT_MAX_DAYS, resolveReportRange } from './report-range';
import { paymentDiscountCsvChunks, payoutCsvChunks, payoutExportWhere, pitCsvChunks, refundCsvChunks, refundExportWhere } from './admin-finance-export';
import { ctvLinkCsvChunks } from './ctv-link-export';

/** Khoảng ngày giờ VN, tính cả hai đầu. Thiếu thì lấy 30 ngày gần nhất (resolveReportRange). */
export class ReportRangeQuery {
  @IsOptional() @IsCalendarDate() from?: string;
  @IsOptional() @IsCalendarDate() to?: string;
}

const PAYOUT_STATUSES = ['REQUESTED', 'APPROVED', 'PAID', 'REJECTED'] as const;
const REFUND_STATUSES = ['OPEN', 'UNVERIFIED', 'PENDING', 'PROCESSING', 'COMPLETED', 'DISMISSED'] as const;
const REFUND_KINDS = ['END_CUSTOMER', 'CANCEL', 'RETURN', 'LATE_PAYMENT', 'OVERPAYMENT'] as const;

/** Số tuần xem (1–26, mặc định 8). */
export class ReviewFunnelQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(REVIEW_FUNNEL_MAX_WEEKS) weeks?: number;
}

export class SourceReportQuery extends ReportRangeQuery {
  /** Chiều nhóm: nguồn chạm đầu (mặc định) hoặc chiến dịch chạm đầu (thẻ hộp hàng theo đợt). */
  @IsOptional() @IsIn(['source', 'campaign']) by?: 'source' | 'campaign';
}

export class PayoutExportQuery extends ReportRangeQuery {
  @IsOptional() @IsIn(PAYOUT_STATUSES) status?: PayoutStatus;
}

export class RefundExportQuery extends ReportRangeQuery {
  /** OPEN = mọi khoản còn việc (cùng tập với thẻ "Hoàn tiền khách"). */
  @IsOptional() @IsIn(REFUND_STATUSES) status?: 'OPEN' | CustomerRefundStatus;
  @IsOptional() @IsIn(REFUND_KINDS) kind?: CustomerRefundKind;
}

/**
 * Báo cáo và file xuất cho kế toán/marketing (D1-04, D2-02, D1-14). Doanh thu và file tài chính (số tiền, tài khoản ngân hàng,
 * thông tin thuế) chỉ ADMIN và KE_TOAN; marketing chỉ đọc bảng nguồn khách. CSKH/KHO không vào. Đặt ở controller riêng để không
 * đụng AdminController.
 */
@Roles('ADMIN')
@Controller('admin/reports')
export class AdminReportsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly admin: AdminService,
    private readonly reports: AdminReportsService,
    private readonly config: SystemConfigService,
  ) {}

  /** Doanh thu theo ngày × kênh trong khoảng ngày (tối đa 366 ngày) và các số KPI của khoảng đó. */
  @AllowStaff('KE_TOAN')
  @Get('revenue')
  revenue(@Query() q: ReportRangeQuery) {
    return this.reports.revenueReport(q);
  }

  /** Khách mới theo nguồn chạm đầu × tuần: đơn đầu, đơn hai trong 30 ngày, doanh thu (tối đa 180 ngày, mặc định 30 ngày). */
  @AllowStaff('MARKETING')
  @Get('sources')
  sources(@Query() q: SourceReportQuery) {
    return this.reports.sourceReport(q);
  }

  /** Tỉ lệ bỏ giỏ (chỉ đọc, chỉ số đếm không dữ liệu cá nhân): phễu giỏ → thanh toán → đơn, bước bỏ thanh toán, hiệu quả lượt nhắc. Tối đa 180 ngày, mặc định 30. */
  @AllowStaff('MARKETING')
  @Get('cart-abandonment')
  async cartAbandonment(@Query() q: ReportRangeQuery) {
    const minHours = await this.config.get<number>(CART_ABANDON_MIN_HOURS_KEY, CART_ABANDON_DEFAULT_MIN_HOURS);
    const maxHours = await this.config.get<number>(CART_ABANDON_MAX_HOURS_KEY, CART_ABANDON_DEFAULT_MAX_HOURS);
    return this.reports.cartAbandonmentReport(q, { minHours, maxHours });
  }

  /**
   * Phễu đánh giá (chỉ đọc, chỉ số đếm): đơn giao xong → đã mời → đã đánh giá → có ảnh theo tuần, và món bán nhiều mà ít đánh giá.
   * Cờ `admin.review_funnel_enabled` tắt (mặc định) thì chỉ trả `{ enabled: false }`, không chạy truy vấn nào.
   */
  @AllowStaff('MARKETING')
  @Get('review-funnel')
  async reviewFunnel(@Query() q: ReviewFunnelQuery) {
    if ((await this.config.get<boolean>(REVIEW_FUNNEL_ENABLED_KEY, false)) !== true) return { enabled: false as const };
    return this.reports.reviewFunnel(q.weeks);
  }

  /**
   * Trang "Theo dõi 12.12" (chỉ đọc, chỉ ADMIN): đơn theo giờ, tỉ lệ thanh toán cổng lỗi, món bán nhiều, hàng sắp hết, lỗi báo từ khách 5 phút gần nhất.
   * Cờ `admin.campaign_watch_enabled` tắt (mặc định) thì chỉ trả `{ enabled: false }`, không chạy truy vấn nào.
   */
  @Get('campaign-watch')
  campaignWatch() {
    return loadCampaignWatch(this.prisma, this.config);
  }

  /** CSV theo dòng hàng của đúng tập đơn mà `GET /admin/orders/export` xuất với cùng bộ lọc. */
  @AllowStaff('KE_TOAN')
  @Get('order-items/export')
  async exportOrderItems(@Query() q: ExportOrdersQuery, @Res() res: Response, @CurrentUser('role') role?: string, @CurrentUser('sub') actorId?: string) {
    // Cùng quy ước với GET /admin/orders/export: không phải ADMIN thì tìm SĐT phải gõ đủ số.
    const where = await this.admin.adminOrderWhere(q, { exactPhoneOnly: role !== 'ADMIN' });
    await streamCsv(res, `dong-hang-${vnDateKey()}.csv`, orderItemCsvChunks(this.prisma, where), (n) =>
      this.admin.recordExport(actorId ?? '', 'order-items/export', q, n),
    );
  }

  /** Khấu trừ TNCN của CTV theo người nhận, lệnh đã chi trong khoảng ngày chi (tối đa 366 ngày). */
  @AllowStaff('KE_TOAN')
  @Get('exports/tax')
  async exportTax(@Query() q: ReportRangeQuery, @Res() res: Response, @CurrentUser('sub') actorId?: string) {
    const range = resolveReportRange(q.from, q.to, { maxDays: EXPORT_MAX_DAYS });
    await streamCsv(res, `thue-tncn-ctv-${range.from}-${range.to}.csv`, pitCsvChunks(this.prisma, range), (n) =>
      this.admin.recordExport(actorId ?? '', 'exports/tax', { from: range.from, to: range.to }, n),
    );
  }

  /** Lệnh rút tiền (hoa hồng CTV và Ví Tubu) theo ngày yêu cầu, lọc trạng thái nếu có. */
  @AllowStaff('KE_TOAN')
  @Get('exports/payouts')
  async exportPayouts(@Query() q: PayoutExportQuery, @Res() res: Response, @CurrentUser('sub') actorId?: string) {
    const range = resolveReportRange(q.from, q.to, { maxDays: EXPORT_MAX_DAYS });
    await streamCsv(res, `lenh-rut-tien-${range.from}-${range.to}.csv`, payoutCsvChunks(this.prisma, payoutExportWhere(range, q.status)), (n) =>
      this.admin.recordExport(actorId ?? '', 'exports/payouts', { from: range.from, to: range.to, status: q.status }, n),
    );
  }

  /** Chiết khấu thanh toán đã xoá nợ đại lý (Nợ TK 635 / Có TK 131) theo ngày ghi sổ. Hoá đơn bán hàng không đổi. */
  @AllowStaff('KE_TOAN')
  @Get('exports/payment-discounts')
  async exportPaymentDiscounts(@Query() q: ReportRangeQuery, @Res() res: Response, @CurrentUser() viewer: JwtPayload) {
    const range = resolveReportRange(q.from, q.to, { maxDays: EXPORT_MAX_DAYS });
    await streamCsv(res, `chiet-khau-thanh-toan-${range.from}-${range.to}.csv`, paymentDiscountCsvChunks(this.prisma, range, { maskPhones: !seesFullOrderPhones(viewer) }), (n) =>
      this.admin.recordExport(viewer.sub, 'exports/payment-discounts', { from: range.from, to: range.to }, n),
    );
  }

  /**
   * Hoa hồng CTV theo link (ctv-link-export.ts): mỗi link một dòng lượt bấm, đơn, doanh số, hoa hồng theo trạng thái, cộng dòng "Không qua link"
   * của từng người. Số lũy kế tới lúc xuất nên không nhận khoảng ngày.
   */
  @AllowStaff('KE_TOAN')
  @Get('exports/ctv-links')
  async exportCtvLinks(@Res() res: Response, @CurrentUser() viewer: JwtPayload) {
    await streamCsv(res, `hoa-hong-ctv-theo-link-${vnDateKey()}.csv`, ctvLinkCsvChunks(this.prisma, { maskPhones: !seesFullOrderPhones(viewer) }), (n) =>
      this.admin.recordExport(viewer.sub, 'exports/ctv-links', {}, n),
    );
  }

  /** Khoản hoàn tiền khách theo ngày tạo khoản hoàn, lọc trạng thái/loại nếu có. */
  @AllowStaff('KE_TOAN')
  @Get('exports/refunds')
  async exportRefunds(@Query() q: RefundExportQuery, @Res() res: Response, @CurrentUser() viewer: JwtPayload) {
    const range = resolveReportRange(q.from, q.to, { maxDays: EXPORT_MAX_DAYS });
    await streamCsv(res, `hoan-tien-khach-${range.from}-${range.to}.csv`, refundCsvChunks(this.prisma, refundExportWhere(range, q.status, q.kind), { maskPhones: !seesFullOrderPhones(viewer) }), (n) =>
      this.admin.recordExport(viewer.sub, 'exports/refunds', { from: range.from, to: range.to, status: q.status, kind: q.kind }, n),
    );
  }
}
