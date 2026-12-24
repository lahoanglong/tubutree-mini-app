import { Module } from '@nestjs/common';
import { SearchStatsController } from './search-stats.controller';
import { SearchStatsService } from './search-stats.service';

@Module({
  controllers: [SearchStatsController],
  providers: [SearchStatsService],
})
export class SearchStatsModule {}
