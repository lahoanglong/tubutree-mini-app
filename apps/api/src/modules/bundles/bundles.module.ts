import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { StorefrontModule } from '../storefront/storefront.module';
import { BundlesAdminController } from './bundles-admin.controller';
import { BundlesAdminService } from './bundles-admin.service';
import { BundlesController } from './bundles.controller';
import { BundlesService } from './bundles.service';
import { GiftAiComboService } from './gift-ai-combo.service';
import { TetGiftSetsService } from './tet-gift-sets.service';

// ComboService (StorefrontModule) chỉ dùng hàm thuần `bundle-read`/`bundle-rules`, không import module này: khỏi vòng phụ thuộc. Combo quà AI cần nó để
// tính mã như giỏ (StorefrontModule chỉ nhập Wallet và ImageRegistry).
@Module({
  imports: [CatalogModule, StorefrontModule],
  controllers: [BundlesController, BundlesAdminController],
  providers: [BundlesService, BundlesAdminService, GiftAiComboService, TetGiftSetsService],
  exports: [BundlesService],
})
export class BundlesModule {}
