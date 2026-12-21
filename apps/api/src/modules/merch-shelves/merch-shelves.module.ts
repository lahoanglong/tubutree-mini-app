import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { MerchOrderService } from './merch-order.service';
import { MerchShelvesController } from './merch-shelves.controller';
import { MerchShelvesService } from './merch-shelves.service';

@Module({
  imports: [CatalogModule],
  controllers: [MerchShelvesController],
  providers: [MerchShelvesService, MerchOrderService],
})
export class MerchShelvesModule {}
