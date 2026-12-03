import { Module } from '@nestjs/common';
import { ReviewsService } from './reviews.service';
import { ReviewsController } from './reviews.controller';
import { ReviewReminderService } from './review-reminder.service';

@Module({
  controllers: [ReviewsController],
  providers: [ReviewsService, ReviewReminderService],
})
export class ReviewsModule {}
