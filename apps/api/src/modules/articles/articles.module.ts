import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { ArticlesAdminController } from './articles-admin.controller';
import { ArticlesController } from './articles.controller';
import { ArticlesService } from './articles.service';

@Module({
  imports: [CatalogModule],
  controllers: [ArticlesController, ArticlesAdminController],
  providers: [ArticlesService],
})
export class ArticlesModule {}
