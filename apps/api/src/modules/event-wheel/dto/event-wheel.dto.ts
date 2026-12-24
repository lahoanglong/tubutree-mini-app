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
import { OptionalNotNull } from '../../../common/decorators/optional-not-null.decorator';
import { THEME_KEYS } from '../event-wheel.rules';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MESSAGE = 'Đường dẫn chỉ gồm chữ thường không dấu, số và dấu gạch ngang.';

/** Nguồn khách vào trang quay, máy khách đọc từ link (?src, utm_*, ref). Dạng bẩn bị bỏ ở service, ở đây chỉ chặn chuỗi quá dài. */
class WheelAttributionDto {
  @OptionalNotNull() @IsString() @MaxLength(40) source?: string;
  @OptionalNotNull() @IsString() @MaxLength(40) campaign?: string;
  @OptionalNotNull() @IsString() @MaxLength(40) medium?: string;
  @OptionalNotNull() @IsString() @MaxLength(64) ref?: string;
  @OptionalNotNull() @IsIn(['web', 'miniapp']) platform?: 'web' | 'miniapp';
}

export class SpinDto extends WheelAttributionDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{8,64}$/) key!: string;
}

export class EventSlugDto {
  @IsString() @MaxLength(120) slug!: string;
}

export class EventGiftCartDto extends WheelAttributionDto {
  @IsBoolean() on!: boolean;
}

export class TierRulesDto {
  @IsInt() @Min(1) @Max(1000) loyalOrders!: number;
  @IsInt() @Min(1) @Max(3650) loyalWindowDays!: number;
  @IsInt() @Min(1) @Max(1_000_000_000) loyalSpendVnd!: number;
}

/** Trọng số của một giải cho từng hạng khách: Mới, Đã mua, Thân thiết. */
export class TierWeightsDto {
  @IsInt() @Min(0) @Max(1_000_000) new!: number;
  @IsInt() @Min(0) @Max(1_000_000) buyer!: number;
  @IsInt() @Min(0) @Max(1_000_000) loyal!: number;
}

export class EventConfigDto {
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Màu nền dạng #rrggbb.' })
  color?: string | null;
  @OptionalNotNull()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  rules?: string[];
  @OptionalNotNull()
  @IsArray()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(1000, { each: true })
  milestones?: number[];
  @OptionalNotNull() @IsInt() @Min(1) @Max(1_000_000_000) pointsTotalCap?: number;
  @OptionalNotNull() @IsInt() @Min(1) @Max(1_000_000_000) pointsPerUserCap?: number;
  /** Suất từng giải và trần tổng điểm mở dần theo giờ, dư cộng dồn sang sau. */
  @OptionalNotNull() @IsBoolean() dailyPacing?: boolean;
  @OptionalNotNull() @IsBoolean() requireZalo?: boolean;
  @OptionalNotNull() @ValidateNested() @Type(() => TierRulesDto) tiers?: TierRulesDto;
}

class SeasonalEventFieldsDto {
  @OptionalNotNull() @IsIn(THEME_KEYS) themeKey?: string;
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(500)
  @Matches(/^https:\/\//, { message: 'Ảnh banner phải là link https.' })
  bannerImage?: string | null;
  @OptionalNotNull() @IsBoolean() isActive?: boolean;
  @OptionalNotNull() @IsInt() @Min(0) @Max(100_000_000) freeshipThresholdVnd?: number;
  @OptionalNotNull() @IsInt() @Min(1) @Max(365) giftClaimExpireDays?: number;
  @OptionalNotNull() @IsInt() @Min(0) @Max(100) maxPhysicalGiftsPerUser?: number;
  @OptionalNotNull() @ValidateNested() @Type(() => EventConfigDto) config?: EventConfigDto;
}

export class UpdateSeasonalEventDto extends SeasonalEventFieldsDto {
  @OptionalNotNull()
  @IsString()
  @Matches(SLUG_RE, { message: SLUG_MESSAGE })
  @MaxLength(120)
  slug?: string;
  @OptionalNotNull() @IsString() @MaxLength(160) title?: string;
  @OptionalNotNull() @Type(() => Date) @IsDate() startsAt?: Date;
  @OptionalNotNull() @Type(() => Date) @IsDate() endsAt?: Date;
}

// Không kế thừa Update: luật "bỏ trống được" của lớp cha sẽ áp cả cho bốn trường bắt buộc khi tạo.
export class CreateSeasonalEventDto extends SeasonalEventFieldsDto {
  @IsString() @Matches(SLUG_RE, { message: SLUG_MESSAGE }) @MaxLength(120) slug!: string;
  @IsString() @MaxLength(160) title!: string;
  @Type(() => Date) @IsDate() startsAt!: Date;
  @Type(() => Date) @IsDate() endsAt!: Date;
}

export class CloneSeasonalEventDto {
  @IsString() @Matches(SLUG_RE, { message: SLUG_MESSAGE }) @MaxLength(120) slug!: string;
  @IsString() @MaxLength(160) title!: string;
  @OptionalNotNull() @IsIn(THEME_KEYS) themeKey?: string;
  @Type(() => Date) @IsDate() startsAt!: Date;
  @Type(() => Date) @IsDate() endsAt!: Date;
}

export const PRIZE_TYPES = ['PHYSICAL_GIFT', 'VOUCHER', 'POINTS', 'EXTRA_SPIN', 'NONE'] as const;

export class SavePrizeDto {
  @OptionalNotNull() @IsString() @MaxLength(64) id?: string;
  @IsString() @MaxLength(120) label!: string;
  /** Nhãn trên ô vòng quay: tối đa 2 dòng ngăn bằng "/", mỗi dòng ≤12 ký tự. null hoặc rỗng = để app tự rút gọn từ tên. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @Matches(/^(?:[^/]{1,12}(?:\/[^/]{1,12})?)?$/, { message: 'Nhãn ngắn tối đa 2 dòng, mỗi dòng không quá 12 ký tự, ngăn dòng bằng dấu /.' })
  shortLabel?: string | null;
  @IsIn(PRIZE_TYPES) type!: (typeof PRIZE_TYPES)[number];
  /** Quà vật lý: SKU của biến thể giao kèm đơn. */
  @OptionalNotNull() @IsString() @MaxLength(120) sku?: string;
  /** Voucher: mã giảm giá mẫu để chép điều kiện. */
  @OptionalNotNull() @IsString() @MaxLength(120) couponCode?: string;
  @OptionalNotNull() @IsInt() @Min(1) @Max(10_000_000) pointsAmount?: number;
  @IsInt() @Min(0) @Max(1_000_000) weight!: number;
  /** null = mọi hạng dùng `weight`. */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @ValidateNested() @Type(() => TierWeightsDto) tierWeights?:
    | TierWeightsDto
    | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(10_000_000) totalQuota?:
    | number
    | null;
  @OptionalNotNull() @IsBoolean() isMilestoneReward?: boolean;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(1) @Max(1000) milestoneAt?:
    | number
    | null;
  @OptionalNotNull() @IsInt() @Min(0) @Max(100_000) sortOrder?: number;
  @OptionalNotNull() @IsBoolean() isActive?: boolean;
}

/** Mã nhiệm vụ hợp lệ: một nguồn cho mọi DTO ghi nhiệm vụ (lưu từng cái, bật/tắt hàng loạt ở Campaign Manager). */
export const MISSION_CODE_PATTERN = /^(?:FOLLOW_[A-Z0-9_]{1,60}|LOGIN_BONUS|VIEW_PRODUCTS_3|DAILY_CHECKIN|REFER_FRIEND|FRIEND_FIRST_ORDER|ORDER_199K)$/;

export class SaveMissionDto {
  @IsString()
  @Matches(MISSION_CODE_PATTERN, { message: 'Mã nhiệm vụ không hợp lệ. Nhiệm vụ kênh ngoài bắt đầu bằng FOLLOW_.' })
  code!: string;
  @IsString() @MaxLength(160) title!: string;
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(500)
  @Matches(/^https:\/\//, { message: 'Link nhiệm vụ phải bắt đầu bằng https://.' })
  url?: string | null;
  @OptionalNotNull() @IsInt() @Min(1) @Max(1000) targetCount?: number;
  @IsInt() @Min(0) @Max(100) ticketsReward!: number;
  @OptionalNotNull() @IsInt() @Min(1) @Max(1000) maxCompletions?: number;
  @OptionalNotNull() @IsInt() @Min(0) @Max(100_000) sortOrder?: number;
  @OptionalNotNull() @IsBoolean() isActive?: boolean;
}
