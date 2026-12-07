import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { MEMBER_PRICE_MAX_PRODUCTS, MemberPricingService } from './member-pricing.service';

export class MemberPricesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MEMBER_PRICE_MAX_PRODUCTS)
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(64, { each: true })
  @Matches(/^[A-Za-z0-9_-]+$/, { each: true })
  productIds!: string[];
}

/**
 * Giá thành viên: chỉ cho khách đã đăng nhập (guard mặc định toàn app, KHÔNG có @Public) và chỉ khi cờ `pricing.member_price_enabled` bật (cờ tắt: 404).
 * Phản hồi riêng từng khách nên `private, no-store`, không `@PublicCache`; các route giá công khai (danh mục, chi tiết, feed, sitemap) không gọi service này.
 */
@Controller('me/member-prices')
export class MemberPricingController {
  constructor(private readonly memberPricing: MemberPricingService) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  prices(@CurrentUser('sub') userId: string, @Body() dto: MemberPricesDto) {
    return this.memberPricing.prices(userId, dto.productIds);
  }
}
