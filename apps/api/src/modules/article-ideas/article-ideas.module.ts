import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { ArticleIdeasAdminController } from './article-ideas-admin.controller';
import { ArticleIdeasService } from './article-ideas.service';

@Module({
  imports: [CatalogModule],
  controllers: [ArticleIdeasAdminController],
  providers: [ArticleIdeasService],
  exports: [ArticleIdeasService],
})
export class ArticleIdeasModule {}
