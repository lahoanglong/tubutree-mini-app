import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { ArticleTopicsAdminController } from './article-topics-admin.controller';
import { ArticleTopicsService } from './article-topics.service';
import { ArticlesAdminController } from './articles-admin.controller';
import { ArticlesController } from './articles.controller';
import { ArticlesService } from './articles.service';

@Module({
  imports: [CatalogModule],
  controllers: [ArticlesController, ArticlesAdminController, ArticleTopicsAdminController],
  providers: [ArticlesService, ArticleTopicsService],
})
export class ArticlesModule {}
