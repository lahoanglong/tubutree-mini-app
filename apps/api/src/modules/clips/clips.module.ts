import { Module } from '@nestjs/common';
import { VideoStorage } from './video-storage.service';

@Module({
  providers: [VideoStorage],
  exports: [VideoStorage],
})
export class ClipsModule {}
