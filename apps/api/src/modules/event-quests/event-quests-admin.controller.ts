import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { SaveQuestDto, SaveQuestSettingsDto } from './event-quests.dto';
import { EventQuestsAdminService } from './event-quests-admin.service';

@Roles('ADMIN')
@Controller('admin/event-quests')
export class EventQuestsAdminController {
  constructor(private readonly admin: EventQuestsAdminService) {}

  @Get('events/:id')
  detail(@Param('id') id: string) {
    return this.admin.detail(id);
  }

  @Put('events/:id/settings')
  saveSettings(@Param('id') id: string, @Body() dto: SaveQuestSettingsDto) {
    return this.admin.saveSettings(id, dto);
  }

  @Put('events/:id/quests')
  saveQuest(@Param('id') id: string, @Body() dto: SaveQuestDto) {
    return this.admin.saveQuest(id, dto);
  }

  @Post('events/:id/preset')
  preset(@Param('id') id: string) {
    return this.admin.presetDefault(id);
  }

  @Post('events/:id/copy-from/:sourceId')
  copyFrom(@Param('id') id: string, @Param('sourceId') sourceId: string) {
    return this.admin.copyFrom(id, sourceId);
  }
}
