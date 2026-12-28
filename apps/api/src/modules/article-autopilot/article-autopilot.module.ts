import { Module } from '@nestjs/common';
import { AiAdvisorModule } from '../ai-advisor/ai-advisor.module';
import { ArticleIdeasModule } from '../article-ideas/article-ideas.module';
import { ArticlesModule } from '../articles/articles.module';
import { ArticleAutopilotController } from './article-autopilot.controller';
import { ArticleAutopilotService } from './article-autopilot.service';

@Module({
  imports: [AiAdvisorModule, ArticleIdeasModule, ArticlesModule],
  controllers: [ArticleAutopilotController],
  providers: [ArticleAutopilotService],
})
export class ArticleAutopilotModule {}
