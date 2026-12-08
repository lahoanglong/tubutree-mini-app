import { Controller, Get, Param, Query } from '@nestjs/common';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PricingPreviewService } from './pricing-preview.service';

export class PricingPreviewQuery {
  /** Chọn một khách để xem giá thành viên của họ (mã khách, không phải SĐT hay tên). */
  @IsOptional() @IsString() @MaxLength(64) @Matches(/^[A-Za-z0-9_-]+$/) userId?: string;
}

/** Màn Admin xem trước giá và nhật ký đổi luật giá. Chỉ ADMIN, chỉ đọc. `changes` đứng trước `:productId` để không bị nuốt thành mã sản phẩm. */
@Roles('ADMIN')
@Controller('admin/pricing-preview')
export class PricingPreviewController {
  constructor(private readonly preview: PricingPreviewService) {}

  @Get('changes')
  changes() {
    return this.preview.recentChanges();
  }

  @Get(':productId')
  one(@Param('productId') productId: string, @Query() q: PricingPreviewQuery) {
    return this.preview.preview(productId, q.userId);
  }
}
