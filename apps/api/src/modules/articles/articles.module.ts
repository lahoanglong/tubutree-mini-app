import { Module } from '@nestjs/common';
import { AiAdvisorModule } from '../ai-advisor/ai-advisor.module';
import { CatalogModule } from '../catalog/catalog.module';
import { PlacesModule } from '../places/places.module';
import { ArticleAiService } from './article-ai.service';
import { ArticleCommentsAdminController } from './article-comments-admin.controller';
import { ArticleCommentsController } from './article-comments.controller';
import { ArticleCommentsService } from './article-comments.service';
import { ArticleHealthController } from './article-health.controller';
import { ArticleHealthService } from './article-health.service';
import { ArticleQualityService } from './article-quality.service';
import { ArticleSearchStats, StoredArticleSearchStats } from './article-search-stats';
import { ArticleTopicsAdminController } from './article-topics-admin.controller';
import { ArticleTopicsService } from './article-topics.service';
import { ArticlesAdminController } from './articles-admin.controller';
import { ArticlesController } from './articles.controller';
import { ArticlesService } from './articles.service';

@Module({
  imports: [CatalogModule, AiAdvisorModule, PlacesModule],
  controllers: [ArticlesController, ArticleCommentsController, ArticlesAdminController, ArticleCommentsAdminController, ArticleTopicsAdminController, ArticleHealthController],
  providers: [ArticlesService, ArticleQualityService, ArticleTopicsService, ArticleAiService, ArticleCommentsService, ArticleHealthService, { provide: ArticleSearchStats, useClass: StoredArticleSearchStats }],
  exports: [ArticleHealthService, ArticleQualityService],
})
export class ArticlesModule {}
