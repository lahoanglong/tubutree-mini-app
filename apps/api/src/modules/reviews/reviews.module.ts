import { Module } from '@nestjs/common';
import { ReviewsService } from './reviews.service';
import { ReviewsController } from './reviews.controller';
import { ReviewReminderService } from './review-reminder.service';
import { ReviewHelpfulService } from './review-helpful.service';
import { ReviewShopReplyService } from './review-shop-reply.service';

@Module({
  controllers: [ReviewsController],
  providers: [ReviewsService, ReviewReminderService, ReviewHelpfulService, ReviewShopReplyService],
  exports: [ReviewsService],
})
export class ReviewsModule {}
