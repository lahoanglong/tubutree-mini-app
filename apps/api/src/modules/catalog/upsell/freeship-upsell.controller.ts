import { Controller, Get, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import {
  FREESHIP_UPSELL_EXCLUDE_MAX,
  FREESHIP_UPSELL_ZONES,
  PRODUCT_SLUGS_QUERY_MAX_CHARS,
  type FreeshipUpsellZone,
} from '@tubutree/shared-types';
import { MaxCsvItems } from '../../../common/decorators/max-csv-items.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import { PublicCache } from '../../../common/decorators/public-cache.decorator';
import { parseExcludeSlugs } from './freeship-upsell';
import { FreeshipUpsellService } from './freeship-upsell.service';

export class FreeshipUpsellQuery {
  /** Số còn thiếu để Miễn phí giao hàng (đồng), đúng số app đang hiện trên thanh tiến độ. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  gap!: number;

  /** Slug các món đã có trong giỏ, cách nhau bằng dấu phẩy (tối đa `FREESHIP_UPSELL_EXCLUDE_MAX`). */
  @IsOptional()
  @IsString()
  @MaxLength(PRODUCT_SLUGS_QUERY_MAX_CHARS)
  @MaxCsvItems(FREESHIP_UPSELL_EXCLUDE_MAX)
  exclude?: string;

  /** Khu có kiện riêng (`food`, `flower`): gợi ý hàng của gian hàng khu đó, `gap` là số còn thiếu tới mốc miễn phí giao của gian hàng. Bỏ trống = hàng Tubu Tree giao. */
  @IsOptional()
  @IsIn(FREESHIP_UPSELL_ZONES)
  zone?: FreeshipUpsellZone;

  /**
   * Gian hàng của kiện đang nhắm (đi cùng `zone`): một khu có thể có nhiều gian hàng, mỗi gian hàng một kiện và một mốc, món gian hàng khác không bù được mốc này.
   * Chỉ lọc trong kho hàng công khai của khu, nên id lạ chỉ ra danh sách rỗng.
   */
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  storefront?: string;
}

@Controller('upsell')
export class FreeshipUpsellController {
  constructor(private readonly upsell: FreeshipUpsellService) {}

  // Công khai (giỏ khách chưa đăng nhập trên web cũng gọi được) và không đọc người gọi: kết quả chỉ phụ thuộc tham số nên cache chung như /products.
  @Public()
  @PublicCache('CATALOG')
  @Get('freeship')
  freeship(@Query() query: FreeshipUpsellQuery) {
    return this.upsell.addons(
      query.gap,
      parseExcludeSlugs(query.exclude),
      query.zone,
      query.storefront,
    );
  }
}
