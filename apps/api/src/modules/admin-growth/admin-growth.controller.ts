import { Controller, Get, Query } from '@nestjs/common';
import { toGrowthWindowDays } from '@tubutree/shared-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminGrowthService } from './admin-growth.service';
import { WeeklyReportService } from './weekly-report.service';

@Roles('ADMIN')
@Controller('admin/growth')
export class AdminGrowthController {
  constructor(
    private readonly growth: AdminGrowthService,
    private readonly weeklyReport: WeeklyReportService,
  ) {}

  /** Tuần đã đóng gần nhất (thứ Hai tới Chủ nhật, giờ VN) so với tuần trước: phễu, đơn, nguồn, bài, cụm tìm không ra. Chỉ số đếm. */
  @Get('weekly')
  weekly() {
    return this.weeklyReport.weekly();
  }

  /** Phễu mua, tỷ lệ mua lần 2, người chơi game đặt đơn và số theo ngày cho 7 hoặc 30 ngày (giá trị khác 30 coi là 7). Chỉ số đếm. */
  @Get('overview')
  overview(@Query('days') days?: string) {
    return this.growth.overview(toGrowthWindowDays(days));
  }
}
