import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Public } from '../../../common/decorators/public.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { LINK_URL_MAX, MARKETPLACE_PLATFORMS, SHOP_NAME_MAX, type MarketplacePlatform } from './marketplace-links.core';
import { MarketplaceLinksService } from './marketplace-links.service';

export class MarketplaceClickDto {
  @IsIn(MARKETPLACE_PLATFORMS) platform!: MarketplacePlatform;
}

export class MarketplaceLinkDto {
  @IsIn(MARKETPLACE_PLATFORMS) platform!: MarketplacePlatform;
  @IsString() @MaxLength(LINK_URL_MAX) url!: string;
  @IsString() @MaxLength(SHOP_NAME_MAX) shopName!: string;
}

export class SaveMarketplaceLinksDto {
  @IsArray() @ArrayMaxSize(MARKETPLACE_PLATFORMS.length) @ValidateNested({ each: true }) @Type(() => MarketplaceLinkDto) links!: MarketplaceLinkDto[];
}

@ApiTags('catalog')
@Controller('products/:productId')
export class MarketplaceLinksController {
  constructor(private readonly svc: MarketplaceLinksService) {}

  @Public()
  @Get('marketplace-links')
  links(@Param('productId') productId: string) {
    return this.svc.forCustomer(productId);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('marketplace-clicks')
  @HttpCode(204)
  async click(@Param('productId') productId: string, @Body() dto: MarketplaceClickDto) {
    await this.svc.countClick(productId, dto.platform);
  }
}

@ApiTags('admin-catalog')
@Roles('ADMIN')
@Controller('admin/catalog-products/:id/marketplace-links')
export class MarketplaceLinksAdminController {
  constructor(private readonly svc: MarketplaceLinksService) {}

  @Get()
  get(@Param('id') id: string) {
    return this.svc.forAdmin(id);
  }

  @Put()
  save(@Param('id') id: string, @Body() dto: SaveMarketplaceLinksDto) {
    return this.svc.save(id, dto.links);
  }
}
