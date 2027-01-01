import { Module } from '@nestjs/common';
import { ReviewsService } from './reviews.service';
import { ReviewsController } from './reviews.controller';
import { ReviewReminderService } from './review-reminder.service';
import { ReviewHelpfulService } from './review-helpful.service';
import { ReviewShopReplyService } from './review-shop-reply.service';
import { AiAdvisorModule } from '../ai-advisor/ai-advisor.module';
import { ReviewSummaryService } from './review-summary.service';

@Module({
  imports: [AiAdvisorModule],
  controllers: [ReviewsController],
  providers: [ReviewsService, ReviewReminderService, ReviewHelpfulService, ReviewShopReplyService, ReviewSummaryService],
  exports: [ReviewsService],
})
export class ReviewsModule {}
