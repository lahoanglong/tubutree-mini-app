import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { FLOWER_OCCASIONS, type FlowerOccasionKey } from '@tubutree/shared-types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Trim } from '../../common/decorators/trim.decorator';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard';
import { UserThrottlerGuard } from './ai-advisor.controller';
import { CARD_TONES, FLOWER_MAX_BUDGET, FLOWER_MIN_BUDGET, MEALKIT_MAX_BUDGET, MEALKIT_MIN_BUDGET, type CardTone } from './concierge-picker';
import { ConciergeService } from './concierge.service';

const OCCASIONS = FLOWER_OCCASIONS.map((o) => o.key);

class FlowerPickDto {
  @IsIn(OCCASIONS) occasion!: FlowerOccasionKey;
  @IsInt() @Min(FLOWER_MIN_BUDGET) @Max(FLOWER_MAX_BUDGET) budget!: number;
}

class MealKitDto {
  @IsInt() @Min(MEALKIT_MIN_BUDGET) @Max(MEALKIT_MAX_BUDGET) budget!: number;
}

class FlowerCardDto {
  @IsIn(OCCASIONS) occasion!: FlowerOccasionKey;
  @IsOptional() @Trim() @IsString() @MaxLength(60) recipient?: string;
  @IsIn(CARD_TONES) tone!: CardTone;
  @IsOptional() @Trim() @IsString() @MaxLength(120) note?: string;
}

/** Trợ lý chọn hoa, giỏ bữa cơm và viết thiệp. 10 lượt/phút/user như chat; viết thiệp còn có trần giờ riêng trong service. */
@Controller('ai-advisor')
// Route @Public bỏ qua JwtAuthGuard toàn cục nên req.user trống: OptionalJwtAuthGuard gắn lại người đã đăng nhập trước khi đếm lượt, để họ được tính theo
// tài khoản như trước chứ không chung lượt IP với cả mạng di động.
@UseGuards(OptionalJwtAuthGuard, UserThrottlerGuard)
@Throttle({ default: { limit: 10, ttl: 60_000 } })
export class ConciergeController {
  constructor(private readonly concierge: ConciergeService) {}

  // Chọn hoa và giỏ bữa cơm chỉ đọc hàng đang bán công khai (như trang khu): khách chưa đăng nhập cũng xem được, giới hạn lượt theo IP.
  // Viết thiệp gọi LLM nên vẫn cần đăng nhập.
  @Public()
  @Post('flower-pick')
  flowerPick(@Body() dto: FlowerPickDto) {
    return this.concierge.pickFlowers(dto.occasion, dto.budget);
  }

  @Public()
  @Post('meal-kit')
  mealKit(@Body() dto: MealKitDto) {
    return this.concierge.mealKit(dto.budget);
  }

  @Post('flower-card')
  flowerCard(@CurrentUser('sub') userId: string, @Body() dto: FlowerCardDto) {
    return this.concierge.writeCard(userId, dto);
  }
}
