import { Module } from '@nestjs/common';
import { EmptyPlaceLiveProvider, PLACE_LIVE_PROVIDER } from './place-live.provider';
import { PlacesAdminController } from './places-admin.controller';
import { PlacesService } from './places.service';

@Module({
  controllers: [PlacesAdminController],
  providers: [PlacesService, { provide: PLACE_LIVE_PROVIDER, useClass: EmptyPlaceLiveProvider }],
  exports: [PlacesService],
})
export class PlacesModule {}
