import { Module } from '@nestjs/common';
import { RestockAlertsController } from './restock-alerts.controller';
import { RestockAlertsDispatcher } from './restock-alerts.dispatcher';
import { RestockAlertsService } from './restock-alerts.service';
import { RestockGuestController, RestockGuestWaitersController } from './restock-guest.controller';
import { RestockGuestCron } from './restock-guest.cron';
import { RestockGuestService } from './restock-guest.service';
import { RestockPlannerController } from './restock-planner.controller';
import { RestockPlannerService } from './restock-planner.service';

@Module({
  controllers: [RestockAlertsController, RestockGuestController, RestockGuestWaitersController, RestockPlannerController],
  providers: [RestockAlertsService, RestockAlertsDispatcher, RestockGuestService, RestockGuestCron, RestockPlannerService],
})
export class RestockAlertsModule {}
