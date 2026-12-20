import { Module } from '@nestjs/common';
import { EventWheelShareController } from './event-wheel-share.controller';
import { EventWheelShareService } from './event-wheel-share';

/** Thẻ chia sẻ lượt trúng: module riêng để không chạm controller/module chính của vòng quay. */
@Module({
  controllers: [EventWheelShareController],
  providers: [EventWheelShareService],
})
export class EventWheelShareModule {}
