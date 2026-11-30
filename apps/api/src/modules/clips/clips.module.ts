import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { ClipsAdminController } from './clips-admin.controller';
import { ClipsController } from './clips.controller';
import { ClipsService } from './clips.service';
import { VideoStorage } from './video-storage.service';

@Module({
  imports: [CatalogModule],
  controllers: [ClipsController, ClipsAdminController],
  providers: [ClipsService, VideoStorage],
  exports: [VideoStorage],
})
export class ClipsModule {}
