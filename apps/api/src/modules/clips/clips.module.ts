import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { ClipsAdminController } from './clips-admin.controller';
import { ClipsController } from './clips.controller';
import { ContentEventsController, ContentStatsController } from './content-events.controller';
import { ContentEventsService } from './content-events.service';
import { ClipsService } from './clips.service';
import { VideoStorage } from './video-storage.service';

@Module({
  imports: [CatalogModule],
  controllers: [ClipsController, ClipsAdminController, ContentEventsController, ContentStatsController],
  providers: [ClipsService, ContentEventsService, VideoStorage],
  exports: [VideoStorage],
})
export class ClipsModule {}
