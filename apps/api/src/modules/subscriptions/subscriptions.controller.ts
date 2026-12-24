import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CursorPageQuery } from '../../common/cursor-page-query.dto';
import { clampTake } from '../../common/pagination';
import { FLOWER_DELIVERY_SLOTS } from '@tubutree/shared-types';
import {
  ANY_SUBSCRIPTION_INTERVAL_WEEKS,
  MAX_SUBSCRIPTION_QUANTITY,
  SUBSCRIPTION_PAYMENT_METHODS,
  SubscriptionsService,
  type SubscriptionPaymentMethod,
} from './subscriptions.service';
import { OptionalNotNull } from '../../common/decorators/optional-not-null.decorator';
import { assertWebOrderPath } from '../orders/zalo-cod-hold';

export class CreateSubDto {
  @IsString() @MaxLength(64) variationId!: string;
  @IsInt() @Min(1) @Max(MAX_SUBSCRIPTION_QUANTITY) quantity!: number;
  /** Hàng Tubu 4/6/8/10; gói Thực phẩm/Hoa 1/2/4 theo chương trình (dịch vụ kiểm theo loại gói). */
  @IsIn(ANY_SUBSCRIPTION_INTERVAL_WEEKS) intervalWeeks!: number;
  @IsString() addressId!: string;
  /** YYYY-MM-DD giờ Việt Nam; bỏ trống = giao đơn đầu ngay. Gói Thực phẩm/Hoa: ngày giao kỳ đầu. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) startDate?: string;
  @IsOptional() @IsIn(SUBSCRIPTION_PAYMENT_METHODS) paymentMethod?: SubscriptionPaymentMethod;
  /** Chỉ gói Hoa: khung giờ giao. */
  @IsOptional() @IsIn(FLOWER_DELIVERY_SLOTS) deliverySlot?: string;
  /** Chỉ gói Hoa: lời chúc in thiệp mỗi kỳ (dịch vụ kiểm ≤ 200 ký tự sau khi bỏ ký tự ẩn). */
  @IsOptional() @IsString() @MaxLength(800) cardMessage?: string | null;
}
export class UpdateSubDto {
  @OptionalNotNull() @IsInt() @Min(1) @Max(MAX_SUBSCRIPTION_QUANTITY) quantity?: number;
  @OptionalNotNull() @IsString() addressId?: string;
  @OptionalNotNull() @IsIn(ANY_SUBSCRIPTION_INTERVAL_WEEKS) intervalWeeks?: number;
  @OptionalNotNull() @IsIn(SUBSCRIPTION_PAYMENT_METHODS) paymentMethod?: SubscriptionPaymentMethod;
  /** Dời ngày giao kỳ tới: YYYY-MM-DD giờ Việt Nam, từ ngày mai tới `RESCHEDULE_MAX_DAYS_AHEAD` ngày tới. */
  @OptionalNotNull() @Matches(/^\d{4}-\d{2}-\d{2}$/) nextRunDate?: string;
  /** Gói Thực phẩm/Hoa: dời theo ngày GIAO (YYYY-MM-DD giờ Việt Nam, từ ngày kia), thay cho `nextRunDate`. */
  @OptionalNotNull() @Matches(/^\d{4}-\d{2}-\d{2}$/) nextDeliveryDate?: string;
  /** `nextRunAt` của gói như màn hình đang hiện; bắt buộc khi gửi `nextRunDate`/`nextDeliveryDate`. Lệch bản trong DB (cron vừa ra đơn kỳ) thì 409. */
  @OptionalNotNull() @IsISO8601({ strict: true }) expectedNextRunAt?: string;
  /** Chỉ gói Hoa. */
  @OptionalNotNull() @IsIn(FLOWER_DELIVERY_SLOTS) deliverySlot?: string;
  /** Chỉ gói Hoa; null hoặc chuỗi rỗng = bỏ lời chúc. */
  @IsOptional() @IsString() @MaxLength(800) cardMessage?: string | null;
}
export class SkipSubDto {
  /** `nextRunAt` của gói như thẻ đang hiện. Lệch bản trong DB (cron 03:00 vừa ra đơn kỳ đó) thì 409, không bỏ qua kỳ sau. Thiếu (ZMP cũ không gửi thân) thì bỏ kỳ đang có. */
  @OptionalNotNull() @IsISO8601({ strict: true }) expectedNextRunAt?: string;
}
class StatusDto {
  @IsIn(['ACTIVE', 'PAUSED', 'CANCELLED']) status!: 'ACTIVE' | 'PAUSED' | 'CANCELLED';
}

@Controller('me/subscriptions')
export class SubscriptionsController {
  constructor(private readonly subs: SubscriptionsService) {}

  @Get()
  list(@CurrentUser('sub') userId: string, @Query() query: CursorPageQuery) {
    return this.subs.list(userId, { take: clampTake(query.take, 100, 200), cursor: query.cursor });
  }

  /** Gợi ý giao định kỳ theo nhịp mua (cờ subscriptions.smart_interval_enabled). Khai trước các route `:id`. */
  @Get('suggestions')
  suggestions(@CurrentUser('sub') userId: string) {
    return this.subs.suggestions(userId);
  }

  /** Gói chương trình mới có được tặng Điểm Xanh chào gói không, theo từng chương trình (phiếu đăng ký chỉ hứa khi true). Khai trước các route `:id`. */
  @Get('program-welcome')
  programWelcome(@CurrentUser('sub') userId: string) {
    return this.subs.programWelcome(userId);
  }

  @Post()
  create(@CurrentUser('sub') userId: string, @Body() dto: CreateSubDto) {
    assertWebOrderPath();
    return this.subs.create(userId, dto);
  }

  @Patch(':id')
  update(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: UpdateSubDto) {
    return this.subs.update(userId, id, dto);
  }

  @Post(':id/status')
  setStatus(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: StatusDto) {
    return this.subs.setStatus(userId, id, dto.status);
  }

  @Post(':id/skip')
  skipCycle(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: SkipSubDto) {
    return this.subs.skipCycle(userId, id, dto?.expectedNextRunAt);
  }

  /** "Đặt kỳ này ngay": ra đơn kỳ tới ngay hôm nay, kỳ sau tính lại từ hôm nay. */
  @Post(':id/run-now')
  runNow(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    assertWebOrderPath();
    return this.subs.runNow(userId, id);
  }
}
