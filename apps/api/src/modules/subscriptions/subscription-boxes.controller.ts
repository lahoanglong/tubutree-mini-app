import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, Min, ValidateNested } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OptionalNotNull } from '../../common/decorators/optional-not-null.decorator';
import { MAX_SUBSCRIPTION_QUANTITY, SUBSCRIPTION_INTERVAL_WEEKS, SUBSCRIPTION_PAYMENT_METHODS, type SubscriptionPaymentMethod } from './subscriptions.service';
import { SubscriptionBoxesService } from './subscription-boxes.service';
import { MAX_BOX_ITEMS } from './subscription-box-rules';
import { assertWebOrderPath } from '../orders/zalo-cod-hold';

export class BoxItemDto {
  @IsString() variationId!: string;
  @IsInt() @Min(1) @Max(MAX_SUBSCRIPTION_QUANTITY) quantity!: number;
}
export class CreateBoxDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_BOX_ITEMS) @ValidateNested({ each: true }) @Type(() => BoxItemDto) items!: BoxItemDto[];
  @IsIn(SUBSCRIPTION_INTERVAL_WEEKS) intervalWeeks!: number;
  @IsString() addressId!: string;
  /** YYYY-MM-DD giờ Việt Nam; bỏ trống = giao đơn đầu ngay. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) startDate?: string;
  @IsOptional() @IsIn(SUBSCRIPTION_PAYMENT_METHODS) paymentMethod?: SubscriptionPaymentMethod;
}
export class UpdateBoxDto {
  @OptionalNotNull() @IsString() addressId?: string;
  @OptionalNotNull() @IsIn(SUBSCRIPTION_INTERVAL_WEEKS) intervalWeeks?: number;
  @OptionalNotNull() @IsIn(SUBSCRIPTION_PAYMENT_METHODS) paymentMethod?: SubscriptionPaymentMethod;
  @OptionalNotNull() @Matches(/^\d{4}-\d{2}-\d{2}$/) nextRunDate?: string;
  @OptionalNotNull() @IsISO8601({ strict: true }) expectedNextRunAt?: string;
}
export class BoxSkipDto {
  @OptionalNotNull() @IsISO8601({ strict: true }) expectedNextRunAt?: string;
}
export class BoxStatusDto {
  @IsIn(['ACTIVE', 'PAUSED', 'CANCELLED']) status!: 'ACTIVE' | 'PAUSED' | 'CANCELLED';
}

/** Hộp định kỳ nhiều món (W209). Mọi tuyến trả 404 "chưa mở" khi cờ `subscriptions.box_enabled` tắt. */
@Controller('me/subscriptions/boxes')
export class SubscriptionBoxesController {
  constructor(private readonly boxes: SubscriptionBoxesService) {}

  @Get()
  list(@CurrentUser('sub') userId: string) {
    return this.boxes.list(userId);
  }

  @Post()
  create(@CurrentUser('sub') userId: string, @Body() dto: CreateBoxDto) {
    assertWebOrderPath();
    return this.boxes.create(userId, dto);
  }

  @Patch(':id')
  update(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: UpdateBoxDto) {
    return this.boxes.update(userId, id, dto);
  }

  @Post(':id/items')
  addItem(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: BoxItemDto) {
    assertWebOrderPath();
    return this.boxes.addItem(userId, id, dto);
  }

  @Delete(':id/items/:subscriptionId')
  removeItem(@CurrentUser('sub') userId: string, @Param('id') id: string, @Param('subscriptionId') subscriptionId: string) {
    return this.boxes.removeItem(userId, id, subscriptionId);
  }

  @Post(':id/status')
  setStatus(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: BoxStatusDto) {
    return this.boxes.setStatus(userId, id, dto.status);
  }

  @Post(':id/skip')
  skip(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: BoxSkipDto) {
    return this.boxes.skipCycle(userId, id, dto?.expectedNextRunAt);
  }

  @Post(':id/run-now')
  runNow(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    assertWebOrderPath();
    return this.boxes.runNow(userId, id);
  }
}
