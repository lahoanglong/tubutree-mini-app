import { Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module';
import { CommunityFeedController } from './community-feed.controller';
import { CommunityFeedService } from './community-feed.service';
import { CommunityRewardService } from './community-reward.service';
import { ProductQuestionsController } from './product-questions.controller';
import { ProductQuestionsService } from './product-questions.service';

@Module({
  imports: [WalletModule],
  controllers: [CommunityFeedController, ProductQuestionsController],
  providers: [CommunityFeedService, CommunityRewardService, ProductQuestionsService],
  exports: [CommunityFeedService],
})
export class FeedModule {}
