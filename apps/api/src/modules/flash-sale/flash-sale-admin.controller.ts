import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { emptyToUndefined } from '../../common/cursor-page-query.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { Trim } from '../../common/decorators/trim.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '@tubutree/shared-types';
import type { CouponActor } from '../admin/coupon-input-rules';
import { PG_INT_MAX } from '../admin/admin.controller';
import { FLASH_ADMIN_CURSOR_RE, FlashSaleService } from './flash-sale.service';
import { OptionalNotNull } from '../../common/decorators/optional-not-null.decorator';
import { IsZonedDateString } from '../../common/decorators/zoned-date-string.decorator';

export class CreateSaleDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(200) title!: string;
  @IsDateString() @IsZonedDateString() startAt!: string;
  @IsDateString() @IsZonedDateString() endAt!: string;
}
/** `?status&take&cursor` của tab Giờ vàng; không truyền cả ba thì giữ kết quả cũ (toàn bộ đợt kèm item). */
export class ListFlashSalesQuery {
  @IsOptional() @Transform(emptyToUndefined) @IsIn(['open', 'ended', 'all']) status?: 'open' | 'ended' | 'all';
  @IsOptional() @Transform(emptyToUndefined) @Matches(/^[1-9]\d{0,3}$/, { message: 'Số dòng mỗi trang phải là số nguyên dương.' }) take?: string;
  @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(100) @Matches(FLASH_ADMIN_CURSOR_RE, { message: 'Con trỏ trang không hợp lệ.' }) cursor?: string;
}
export class UpdateSaleDto {
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(200) title?: string;
  @OptionalNotNull() @IsDateString() @IsZonedDateString() startAt?: string;
  @OptionalNotNull() @IsDateString() @IsZonedDateString() endAt?: string;
  @OptionalNotNull() @IsBoolean() isActive?: boolean;
}
export class AddItemDto {
  @IsString() @MaxLength(64) variationId!: string;
  @IsInt() @Min(1) @Max(PG_INT_MAX) flashPrice!: number;
  @IsInt() @Min(1) quota!: number;
  @IsOptional() @IsInt() @Min(1) perUserLimit?: number;
  @IsOptional() @IsInt() @Min(-1000) @Max(1000) sortOrder?: number;
}
class GenerateSlotsDto {
  @IsInt() @Min(1) @Max(7) days!: number;
}
class UpdateItemDto {
  @IsInt() @Min(-1000) @Max(1000) sortOrder!: number;
}

const actorOf = (user: JwtPayload): CouponActor => ({ id: user.sub, staff: user.role !== 'ADMIN' });

@Roles('ADMIN')
@AllowStaff('MARKETING')
@Controller('admin/flash-sales')
export class FlashSaleAdminController {
  constructor(private readonly flashSale: FlashSaleService) {}

  @Get()
  list(@Query() q: ListFlashSalesQuery) {
    if (q.status === undefined && q.take === undefined && q.cursor === undefined) return this.flashSale.listSales();
    return this.flashSale.listSalesPage(q);
  }

  // Sau các route cố định của GET (hiện chỉ có `list`), nên không nuốt đường dẫn nào khác.
  @Get(':id')
  getOne(@Param('id') id: string) {
    return this.flashSale.getSale(id);
  }

  @Post()
  create(@CurrentUser('sub') adminId: string, @Body() dto: CreateSaleDto) {
    return this.flashSale.createSale(adminId, dto);
  }

  // Đặt trước các route `:id/...` để chữ "generate-slots" không bị hiểu là id.
  @Post('generate-slots')
  generateSlots(@CurrentUser('sub') adminId: string, @Body() dto: GenerateSlotsDto) {
    return this.flashSale.generateSlots(adminId, dto.days);
  }

  @Patch(':id')
  update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdateSaleDto) {
    return this.flashSale.updateSale(id, dto, actorOf(user));
  }

  @Delete(':id')
  removeSale(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.flashSale.deleteSale(id, actorOf(user));
  }

  @Post(':id/items')
  addItem(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: AddItemDto) {
    return this.flashSale.addItem(id, dto, actorOf(user));
  }

  @Patch('items/:itemId')
  updateItem(@CurrentUser() user: JwtPayload, @Param('itemId') itemId: string, @Body() dto: UpdateItemDto) {
    return this.flashSale.setItemSortOrder(itemId, dto.sortOrder, actorOf(user));
  }

  @Delete('items/:itemId')
  removeItem(@CurrentUser() user: JwtPayload, @Param('itemId') itemId: string) {
    return this.flashSale.removeItem(itemId, actorOf(user));
  }
}
