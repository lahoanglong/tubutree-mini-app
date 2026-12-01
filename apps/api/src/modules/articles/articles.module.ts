import { Module } from '@nestjs/common';
import { AiAdvisorModule } from '../ai-advisor/ai-advisor.module';
import { CatalogModule } from '../catalog/catalog.module';
import { ArticleAiService } from './article-ai.service';
import { ArticleTopicsAdminController } from './article-topics-admin.controller';
import { ArticleTopicsService } from './article-topics.service';
import { ArticlesAdminController } from './articles-admin.controller';
import { ArticlesController } from './articles.controller';
import { ArticlesService } from './articles.service';

@Module({
  imports: [CatalogModule, AiAdvisorModule],
  controllers: [ArticlesController, ArticlesAdminController, ArticleTopicsAdminController],
  providers: [ArticlesService, ArticleTopicsService, ArticleAiService],
})
export class ArticlesModule {}
