import { Module } from '@nestjs/common';
import { AiAdvisorModule } from '../ai-advisor/ai-advisor.module';
import { CatalogModule } from '../catalog/catalog.module';
import { PlacesModule } from '../places/places.module';
import { ArticleAiService } from './article-ai.service';
import { ArticleCommentsAdminController } from './article-comments-admin.controller';
import { ArticleCommentsController } from './article-comments.controller';
import { ArticleCommentsService } from './article-comments.service';
import { ArticleQualityService } from './article-quality.service';
import { ArticleTopicsAdminController } from './article-topics-admin.controller';
import { ArticleTopicsService } from './article-topics.service';
import { ArticlesAdminController } from './articles-admin.controller';
import { ArticlesController } from './articles.controller';
import { ArticlesService } from './articles.service';

@Module({
  imports: [CatalogModule, AiAdvisorModule, PlacesModule],
  controllers: [ArticlesController, ArticleCommentsController, ArticlesAdminController, ArticleCommentsAdminController, ArticleTopicsAdminController],
  providers: [ArticlesService, ArticleQualityService, ArticleTopicsService, ArticleAiService, ArticleCommentsService],
})
export class ArticlesModule {}
