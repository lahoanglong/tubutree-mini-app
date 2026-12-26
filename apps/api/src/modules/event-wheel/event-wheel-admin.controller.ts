import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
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
  create(@CurrentUser('sub') adminId: string, @Body() dto: CreateSeasonalEventDto) {
    return this.admin.create(adminId, dto);
  }

  @Post('seed-christmas')
  seedChristmas(@CurrentUser('sub') adminId: string) {
    return this.admin.seedChristmas(adminId);
  }

  @Post('presets/xmas-2026')
  presetXmas2026(@CurrentUser('sub') adminId: string) {
    return this.admin.presetXmas2026(adminId);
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
  update(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: UpdateSeasonalEventDto) {
    return this.admin.update(adminId, id, dto);
  }

  @Post('events/:id/clone')
  clone(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: CloneSeasonalEventDto) {
    return this.admin.clone(adminId, id, dto);
  }

  @Put('events/:id/prizes')
  savePrize(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: SavePrizeDto) {
    return this.admin.savePrize(adminId, id, dto);
  }

  @Put('events/:id/missions')
  saveMission(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: SaveMissionDto) {
    return this.admin.saveMission(adminId, id, dto);
  }

  @Get('events/:id/stats')
  stats(@Param('id') id: string) {
    return this.admin.stats(id);
  }

  @Get('events/:id/history')
  history(@Param('id') id: string, @Query('cursor') cursor?: string) {
    return this.admin.history(id, typeof cursor === 'string' && cursor ? cursor.slice(0, 64) : undefined);
  }

  @Get('events/:id/campaign')
  campaignOverview(@Param('id') id: string) {
    return this.campaign.overview(id);
  }

  @Put('events/:id/rates')
  setRates(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: SetPrizeRatesDto) {
    return this.campaign.setRates(adminId, id, dto);
  }

  @Put('events/:id/missions-active')
  setMissionsActive(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: SetMissionsActiveDto) {
    return this.campaign.setMissionsActive(adminId, id, dto);
  }
}
