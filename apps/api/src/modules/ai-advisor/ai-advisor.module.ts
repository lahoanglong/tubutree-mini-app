import { Module } from '@nestjs/common';
import { FaqModule } from '../faq/faq.module';
import { AdvisorStatsController } from './advisor-stats.controller';
import { AdvisorStatsService } from './advisor-stats.service';
import { AiAdvisorController } from './ai-advisor.controller';
import { AiAdvisorService } from './ai-advisor.service';
import { AnthropicClient } from './anthropic.client';
import { ConciergeController } from './concierge.controller';
import { ConciergeService } from './concierge.service';
import { CopyAiService } from './copy-ai.service';
import { IngredientOcrService } from './ingredient-ocr.service';
import { ReviewImageClassifierService } from './review-image-classifier.service';
import { LlmClient } from './llm.client';
import { StoryAiService } from './story-ai.service';

@Module({
  imports: [FaqModule],
  controllers: [AiAdvisorController, AdvisorStatsController, ConciergeController],
  providers: [AiAdvisorService, ConciergeService, AdvisorStatsService, LlmClient, AnthropicClient, StoryAiService, CopyAiService, IngredientOcrService, ReviewImageClassifierService],
  exports: [AiAdvisorService, AnthropicClient, StoryAiService, CopyAiService, IngredientOcrService, ReviewImageClassifierService],
})
export class AiAdvisorModule {}
