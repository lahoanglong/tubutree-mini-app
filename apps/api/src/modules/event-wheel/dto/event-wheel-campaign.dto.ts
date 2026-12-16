import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsNumber, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class PrizeRateDto {
  @IsString() @MaxLength(64) id!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) ratePct!: number;
}

export class SetPrizeRatesDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => PrizeRateDto) rates!: PrizeRateDto[];
}

export class MissionActiveDto {
  @IsString() @Matches(/^(?:FOLLOW_[A-Z0-9_]{1,60}|LOGIN_BONUS|VIEW_PRODUCTS_3|DAILY_CHECKIN|REFER_FRIEND|ORDER_199K)$/, { message: 'Mã nhiệm vụ không hợp lệ.' }) code!: string;
  @IsBoolean() isActive!: boolean;
}

export class SetMissionsActiveDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => MissionActiveDto) items!: MissionActiveDto[];
}
