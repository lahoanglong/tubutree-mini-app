import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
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
  saveSettings(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: SaveQuestSettingsDto) {
    return this.admin.saveSettings(adminId, id, dto);
  }

  @Put('events/:id/quests')
  saveQuest(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: SaveQuestDto) {
    return this.admin.saveQuest(adminId, id, dto);
  }

  @Post('events/:id/preset')
  preset(@CurrentUser('sub') adminId: string, @Param('id') id: string) {
    return this.admin.presetDefault(adminId, id);
  }

  @Post('events/:id/copy-from/:sourceId')
  copyFrom(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Param('sourceId') sourceId: string) {
    return this.admin.copyFrom(adminId, id, sourceId);
  }
}
