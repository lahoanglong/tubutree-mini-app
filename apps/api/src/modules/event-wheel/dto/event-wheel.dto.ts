import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { THEME_KEYS } from '../event-wheel.rules';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MESSAGE = 'Đường dẫn chỉ gồm chữ thường không dấu, số và dấu gạch ngang.';

export class SpinDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{8,64}$/) key!: string;
}

export class EventSlugDto {
  @IsString() @MaxLength(120) slug!: string;
}

export class EventGiftCartDto {
  @IsBoolean() on!: boolean;
}

export class EventConfigDto {
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Màu nền dạng #rrggbb.' })
  color?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  rules?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(1000, { each: true })
  milestones?: number[];
}

export class UpdateSeasonalEventDto {
  @IsOptional()
  @IsString()
  @Matches(SLUG_RE, { message: SLUG_MESSAGE })
  @MaxLength(120)
  slug?: string;
  @IsOptional() @IsString() @MaxLength(160) title?: string;
  @IsOptional() @IsIn(THEME_KEYS) themeKey?: string;
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(500)
  @Matches(/^https:\/\//, { message: 'Ảnh banner phải là link https.' })
  bannerImage?: string | null;
  @IsOptional() @Type(() => Date) @IsDate() startsAt?: Date;
  @IsOptional() @Type(() => Date) @IsDate() endsAt?: Date;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) freeshipThresholdVnd?: number;
  @IsOptional() @IsInt() @Min(1) @Max(365) giftClaimExpireDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) maxPhysicalGiftsPerUser?: number;
  @IsOptional() @ValidateNested() @Type(() => EventConfigDto) config?: EventConfigDto;
}

export class CreateSeasonalEventDto extends UpdateSeasonalEventDto {
  @IsString() @Matches(SLUG_RE, { message: SLUG_MESSAGE }) @MaxLength(120) declare slug: string;
  @IsString() @MaxLength(160) declare title: string;
  @Type(() => Date) @IsDate() declare startsAt: Date;
  @Type(() => Date) @IsDate() declare endsAt: Date;
}

export class CloneSeasonalEventDto {
  @IsString() @Matches(SLUG_RE, { message: SLUG_MESSAGE }) @MaxLength(120) slug!: string;
  @IsString() @MaxLength(160) title!: string;
  @IsOptional() @IsIn(THEME_KEYS) themeKey?: string;
  @Type(() => Date) @IsDate() startsAt!: Date;
  @Type(() => Date) @IsDate() endsAt!: Date;
}

export const PRIZE_TYPES = ['PHYSICAL_GIFT', 'VOUCHER', 'POINTS', 'EXTRA_SPIN'] as const;

export class SavePrizeDto {
  @IsOptional() @IsString() @MaxLength(64) id?: string;
  @IsString() @MaxLength(120) label!: string;
  @IsIn(PRIZE_TYPES) type!: (typeof PRIZE_TYPES)[number];
  /** Quà vật lý: SKU của biến thể giao kèm đơn. */
  @IsOptional() @IsString() @MaxLength(120) sku?: string;
  /** Voucher: mã giảm giá mẫu để chép điều kiện. */
  @IsOptional() @IsString() @MaxLength(120) couponCode?: string;
  @IsOptional() @IsInt() @Min(1) @Max(10_000_000) pointsAmount?: number;
  @IsInt() @Min(0) @Max(1_000_000) weight!: number;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(10_000_000) totalQuota?:
    | number
    | null;
  @IsOptional() @IsBoolean() isMilestoneReward?: boolean;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(1) @Max(1000) milestoneAt?:
    | number
    | null;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) sortOrder?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class SaveMissionDto {
  @IsString()
  @Matches(
    /^(?:FOLLOW_[A-Z0-9_]{1,60}|LOGIN_BONUS|VIEW_PRODUCTS_3|DAILY_CHECKIN|REFER_FRIEND|ORDER_199K)$/,
    { message: 'Mã nhiệm vụ không hợp lệ. Nhiệm vụ kênh ngoài bắt đầu bằng FOLLOW_.' },
  )
  code!: string;
  @IsString() @MaxLength(160) title!: string;
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(500)
  @Matches(/^https:\/\//, { message: 'Link nhiệm vụ phải bắt đầu bằng https://.' })
  url?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(1000) targetCount?: number;
  @IsInt() @Min(0) @Max(100) ticketsReward!: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000) maxCompletions?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) sortOrder?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
