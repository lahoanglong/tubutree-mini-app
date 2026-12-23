import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { OptionalNotNull } from '../../../common/decorators/optional-not-null.decorator';
import { Trim } from '../../../common/decorators/trim.decorator';
import { PaginationQuery } from '../../../common/pagination';

export const PLACE_SLUG_MAX = 80;
export const PLACE_NAME_MAX = 120;
export const PLACE_AREA_MAX = 120;
export const PLACE_KIND_MAX = 60;
export const PLACE_NOTE_MAX = 600;
export const PLACE_HOURS_MAX = 160;
export const PLACE_PHOTO_MAX = 2000;
/** Hạn kiểm lại được chọn, tính bằng ngày. */
export const PLACE_CHECK_DAYS = [30, 90, 180] as const;
export type PlaceCheckDays = (typeof PLACE_CHECK_DAYS)[number];
export const PLACE_VIEWS = ['all', 'due', 'deleted'] as const;
export type PlaceView = (typeof PLACE_VIEWS)[number];

const GOOGLE_PLACE_ID = /^[A-Za-z0-9_-]{10,255}$/;
const GOOGLE_PLACE_ID_MSG = 'Mã địa điểm Google chỉ gồm chữ, số, gạch nối và gạch dưới (vd ChIJ...).';
/** `kind` ở các DTO khác là bộ lọc hoặc enum nên không có nhãn chung; ở đây là ô ADMIN gõ tay. */
const KIND_EMPTY = { message: 'Loại không được để trống.' };
const KIND_LONG = { message: `Loại không được dài quá ${PLACE_KIND_MAX} ký tự.` };
const filled =(_: unknown, v: unknown) => v !== null && v !== undefined && v !== '';

export class CreatePlaceDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(PLACE_SLUG_MAX) slug!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(PLACE_NAME_MAX) name!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(PLACE_AREA_MAX) area!: string;
  @Trim() @IsString(KIND_EMPTY) @IsNotEmpty(KIND_EMPTY) @MaxLength(PLACE_KIND_MAX, KIND_LONG) kind!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(PLACE_NOTE_MAX) note!: string;
  /** Ba ô dưới: null hoặc rỗng là bỏ trống. */
  @Trim() @ValidateIf(filled) @IsString() @MaxLength(255) @Matches(GOOGLE_PLACE_ID, { message: GOOGLE_PLACE_ID_MSG }) googlePlaceId?: string | null;
  @Trim() @ValidateIf(filled) @IsString() @MaxLength(PLACE_PHOTO_MAX) photoUrl?: string | null;
  @Trim() @ValidateIf(filled) @IsString() @MaxLength(PLACE_HOURS_MAX) openingHours?: string | null;
  /** Từ cảnh báo ADMIN đã tích xác nhận; không lưu vào DB. */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(120, { each: true }) warnAck?: string[];
}

export class UpdatePlaceDto {
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(PLACE_SLUG_MAX) slug?: string;
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(PLACE_NAME_MAX) name?: string;
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(PLACE_AREA_MAX) area?: string;
  @OptionalNotNull() @Trim() @IsString(KIND_EMPTY) @IsNotEmpty(KIND_EMPTY) @MaxLength(PLACE_KIND_MAX, KIND_LONG) kind?: string;
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(PLACE_NOTE_MAX) note?: string;
  @Trim() @ValidateIf(filled) @IsString() @MaxLength(255) @Matches(GOOGLE_PLACE_ID, { message: GOOGLE_PLACE_ID_MSG }) googlePlaceId?: string | null;
  @Trim() @ValidateIf(filled) @IsString() @MaxLength(PLACE_PHOTO_MAX) photoUrl?: string | null;
  @Trim() @ValidateIf(filled) @IsString() @MaxLength(PLACE_HOURS_MAX) openingHours?: string | null;
  @OptionalNotNull() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(120, { each: true }) warnAck?: string[];
}

export class CheckPlaceDto {
  @Type(() => Number) @IsInt() @IsIn(PLACE_CHECK_DAYS) days!: PlaceCheckDays;
}

export class PlaceListQuery extends PaginationQuery {
  @IsOptional() @IsIn(PLACE_VIEWS) view: PlaceView = 'all';
  /** Chỉ lấy các slug này (phân cách bằng dấu phẩy): form bài viết dùng để xem trước và báo thẻ gõ sai. */
  @IsOptional() @IsString() @MaxLength(4000) slugs?: string;
}
