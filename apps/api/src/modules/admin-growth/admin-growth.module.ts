import { Module } from '@nestjs/common';
import { ClipsModule } from '../clips/clips.module';
import { AdminGrowthController } from './admin-growth.controller';
import { AdminGrowthService } from './admin-growth.service';
import { WeeklyReportService } from './weekly-report.service';

/** PurchaseFunnelService đến từ AnalyticsModule (@Global), dùng chung bộ đệm với bảng Theo dõi 72h. */
@Module({
  imports: [ClipsModule],
  controllers: [AdminGrowthController],
  providers: [AdminGrowthService, WeeklyReportService],
})
export class AdminGrowthModule {}
