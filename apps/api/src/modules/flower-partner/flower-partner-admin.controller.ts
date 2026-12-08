import { Body, Controller, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsObject, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AllowStaff } from '../../common/staff-permissions';
import { FLOWER_MAX_ITEMS } from './flower-catalog-plan';
import { flowerReconciliationCsv } from './flower-reconcile';
import { FlowerPartnerAdminService } from './flower-partner-admin.service';

export class FlowerCatalogDto {
  @IsArray() @ArrayMaxSize(FLOWER_MAX_ITEMS) items!: unknown[];
}
export class FlowerCatalogApplyDto extends FlowerCatalogDto {
  /** Bản tóm tắt dry-run admin vừa xem. */
  @IsObject() expect!: Record<string, unknown>;
}
export class FlowerPhotoDto {
  @IsString() @MaxLength(500) url!: string;
}
class FlowerReconcileQuery {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) from!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) to!: string;
  @IsOptional() @IsString() format?: string;
}

/** Admin khu Hoa (La Vie Est Belle - Flower & Gift): nhập danh mục, ảnh trước khi giao, đối soát chiết khấu. */
@Controller('admin/flower')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class FlowerPartnerAdminController {
  constructor(private readonly flower: FlowerPartnerAdminService) {}

  @Post('catalog/dry-run')
  dryRun(@Body() dto: FlowerCatalogDto) {
    return this.flower.dryRun(dto.items);
  }

  @Post('catalog/apply')
  apply(@Body() dto: FlowerCatalogApplyDto) {
    return this.flower.apply(dto.items, dto.expect);
  }

  @Post('orders/:code/photo')
  photo(@Param('code') code: string, @Body() dto: FlowerPhotoDto, @CurrentUser() user: { id?: string } | undefined) {
    return this.flower.attachPreDeliveryPhoto(code, dto.url, user?.id ?? null);
  }

  @AllowStaff('KE_TOAN')
  @Get('reconciliation')
  reconciliation(@Query() q: FlowerReconcileQuery) {
    return this.flower.reconciliation(q.from, q.to);
  }

  @AllowStaff('KE_TOAN')
  @Get('reconciliation.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async reconciliationCsv(@Query() q: FlowerReconcileQuery) {
    return flowerReconciliationCsv(await this.flower.reconciliation(q.from, q.to));
  }
}
