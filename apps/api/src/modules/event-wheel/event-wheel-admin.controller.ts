import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  CloneSeasonalEventDto,
  CreateSeasonalEventDto,
  SaveMissionDto,
  SavePrizeDto,
  UpdateSeasonalEventDto,
} from './dto/event-wheel.dto';
import { SetMissionsActiveDto, SetPrizeRatesDto } from './dto/event-wheel-campaign.dto';
import { EventWheelAdminService } from './event-wheel-admin.service';
import { EventWheelCampaignService } from './event-wheel-campaign.service';

@Roles('ADMIN')
@Controller('admin/event-wheel')
export class EventWheelAdminController {
  constructor(
    private readonly admin: EventWheelAdminService,
    private readonly campaign: EventWheelCampaignService,
  ) {}

  @Get('events')
  list() {
    return this.admin.list();
  }

  @Post('events')
  create(@Body() dto: CreateSeasonalEventDto) {
    return this.admin.create(dto);
  }

  @Post('seed-christmas')
  seedChristmas() {
    return this.admin.seedChristmas();
  }

  @Post('presets/xmas-2026')
  presetXmas2026() {
    return this.admin.presetXmas2026();
  }

  /** Ô chọn quà hiện vật: phân loại đang bán, còn hàng; kèm tổng để báo số món thêm sau "Đồng bộ từ Pancake" (POST /pancake/sync). */
  @Get('gift-products')
  giftProducts(@Query('q') q?: string) {
    return this.admin.giftProducts(typeof q === 'string' ? q.slice(0, 80) : '');
  }

  @Get('events/:id')
  detail(@Param('id') id: string) {
    return this.admin.detail(id);
  }

  @Patch('events/:id')
  update(@Param('id') id: string, @Body() dto: UpdateSeasonalEventDto) {
    return this.admin.update(id, dto);
  }

  @Post('events/:id/clone')
  clone(@Param('id') id: string, @Body() dto: CloneSeasonalEventDto) {
    return this.admin.clone(id, dto);
  }

  @Put('events/:id/prizes')
  savePrize(@Param('id') id: string, @Body() dto: SavePrizeDto) {
    return this.admin.savePrize(id, dto);
  }

  @Put('events/:id/missions')
  saveMission(@Param('id') id: string, @Body() dto: SaveMissionDto) {
    return this.admin.saveMission(id, dto);
  }

  @Get('events/:id/stats')
  stats(@Param('id') id: string) {
    return this.admin.stats(id);
  }

  @Get('events/:id/campaign')
  campaignOverview(@Param('id') id: string) {
    return this.campaign.overview(id);
  }

  @Put('events/:id/rates')
  setRates(@Param('id') id: string, @Body() dto: SetPrizeRatesDto) {
    return this.campaign.setRates(id, dto);
  }

  @Put('events/:id/missions-active')
  setMissionsActive(@Param('id') id: string, @Body() dto: SetMissionsActiveDto) {
    return this.campaign.setMissionsActive(id, dto);
  }
}
