import { Module } from '@nestjs/common';
import { ZaloOaMessageClient } from '../integrations/zalo-oa/zalo-oa-message.client';
import { EventQuestsAdminController } from './event-quests-admin.controller';
import { EventQuestsAdminService } from './event-quests-admin.service';
import { EventQuestsController } from './event-quests.controller';
import { EventQuestsService } from './event-quests.service';

/** Tách khỏi EventWheelModule: chỉ ghi dòng vào sổ lượt chung (seasonal_event_ticket_ledger) dưới cùng khoá người dùng. */
@Module({
  controllers: [EventQuestsController, EventQuestsAdminController],
  providers: [EventQuestsService, EventQuestsAdminService, ZaloOaMessageClient],
})
export class EventQuestsModule {}
