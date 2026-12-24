import { Body, Controller, Delete, Get, Header, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ImportSearchStatsDto, SearchExportQuery, SearchOverviewQuery, SearchPeriodQuery } from './dto/search-stats.dto';
import { SearchStatsService } from './search-stats.service';

/** Màn "Cẩm nang › Google": số liệu Search Console do ADMIN tải lên. Nhân viên không vào được, kể cả nhóm MARKETING. */
@Roles('ADMIN')
@Controller('admin/search-stats')
export class SearchStatsController {
  constructor(private readonly stats: SearchStatsService) {}

  @Get()
  overview(@Query() q: SearchOverviewQuery) {
    return this.stats.overview(q.from && q.to ? { from: q.from, to: q.to } : undefined);
  }

  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  exportCsv(@Query() q: SearchExportQuery) {
    return this.stats.exportCsv(q, q.kind);
  }

  @Post('import')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  importCsv(@Body() dto: ImportSearchStatsDto, @CurrentUser('sub') adminId: string) {
    return this.stats.importCsv(dto, dto.files, adminId);
  }

  @Delete()
  remove(@Query() q: SearchPeriodQuery) {
    return this.stats.remove(q);
  }
}
